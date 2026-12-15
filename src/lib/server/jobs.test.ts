import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db } from './db';
import { analysisTags, papers, searchCursors, searchJobs } from './db/schema';
import { parseTopicTerms, pipelineDelays, requestStop, runSearchJob } from './jobs';
import { isAiAvailable } from './settings';
import { INTERRUPTED_JOB_MESSAGE, jobQueue, recoverInterruptedJobs } from './job-queue';
import { searchByTopic, type OpenAlexWork } from './openalex';
import {
	classifyAnalysisFramework,
	evaluateKeywordRelevance,
	extractMetadata,
	filterRelevance
} from './gemini';
import { createProject, insertPaper } from '../../test/db';

vi.mock('./openalex', async (importOriginal) => ({
	...(await importOriginal<typeof import('./openalex')>()),
	searchByTopic: vi.fn()
}));

vi.mock('./settings', async (importOriginal) => ({
	...(await importOriginal<typeof import('./settings')>()),
	isAiAvailable: vi.fn()
}));

vi.mock('./gemini', () => ({
	filterRelevance: vi.fn(),
	extractMetadata: vi.fn(),
	classifyAnalysisFramework: vi.fn(),
	evaluateKeywordRelevance: vi.fn()
}));

function work(n: number): OpenAlexWork {
	return {
		id: `https://openalex.org/W${n}`,
		title: `Paper ${n}`,
		doi: `https://doi.org/10.1000/${n}`,
		publication_year: 2020 + n,
		abstract_inverted_index: { Algorithmic: [0], audits: [1] },
		authorships: [
			{
				author: { id: `https://openalex.org/A${n}`, display_name: `Author ${n}`, orcid: null },
				institutions: [],
				author_position: 'first'
			}
		],
		primary_location: {
			source: {
				id: 'https://openalex.org/S1',
				display_name: 'Journal One',
				issn_l: null,
				type: 'journal',
				host_organization_name: 'Pub'
			}
		},
		keywords: [{ id: 'k1', display_name: 'Fairness', score: 0.9 }],
		best_oa_location: null,
		primary_topic: null,
		open_access: null,
		cited_by_count: n
	};
}

const metadata = {
	summary: 'A summary',
	methodologySummary: 'Interviews',
	targetPopulation: 'Workers',
	focusedRegion: 'Europe',
	platformDomain: 'Hiring',
	extractedKeywords: ['audit']
};

async function createJob(projectId: string, values: Partial<typeof searchJobs.$inferInsert> = {}) {
	const [job] = await db
		.insert(searchJobs)
		.values({ projectId, type: 'topic', query: '', ...values })
		.returning();
	return job.id;
}

async function getJob(id: string) {
	const [job] = await db.select().from(searchJobs).where(eq(searchJobs.id, id));
	return job;
}

beforeAll(async () => {
	pipelineDelays.betweenFilterBatchesMs = 0;
	pipelineDelays.betweenExtractionsMs = 0;
});

beforeEach(() => {
	vi.mocked(isAiAvailable).mockReset().mockResolvedValue(true);
	vi.mocked(searchByTopic)
		.mockReset()
		.mockResolvedValue([work(1), work(2)]);
	vi.mocked(filterRelevance)
		.mockReset()
		.mockImplementation(async (batch) =>
			batch.map((p) => ({ id: p.id, isRelevant: true, confidence: 0.9, source: 'ai' as const }))
		);
	vi.mocked(extractMetadata).mockReset().mockResolvedValue(metadata);
	vi.mocked(classifyAnalysisFramework).mockReset().mockResolvedValue({ method: 'Qualitative' });
	vi.mocked(evaluateKeywordRelevance).mockReset().mockResolvedValue([]);
});

describe('runSearchJob', () => {
	it('stores the same work in every project that finds it', async () => {
		const projectA = await createProject('A', ['audit a']);
		const projectB = await createProject('B', ['audit b']);

		const jobA = await createJob(projectA);
		const jobB = await createJob(projectB);
		await runSearchJob(jobA);
		await runSearchJob(jobB);

		const inA = await db.select().from(papers).where(eq(papers.projectId, projectA));
		const inB = await db.select().from(papers).where(eq(papers.projectId, projectB));
		expect(inA.map((p) => p.openalexId).sort()).toEqual([
			'https://openalex.org/W1',
			'https://openalex.org/W2'
		]);
		expect(inB.map((p) => p.openalexId).sort()).toEqual([
			'https://openalex.org/W1',
			'https://openalex.org/W2'
		]);

		// A second search in the same project does not duplicate papers
		await runSearchJob(await createJob(projectA));
		expect(await db.select().from(papers).where(eq(papers.projectId, projectA))).toHaveLength(2);

		const job = await getJob(jobB);
		expect(job.status).toBe('completed');
		expect(job.relevantCount).toBe(2);
		expect(typeof job.relevantCount).toBe('number');
	});

	it('searches the typed topic terms, or the project keywords when the query is empty', async () => {
		const projectId = await createProject('Topic', ['kw one', 'kw two']);

		await runSearchJob(await createJob(projectId, { query: 'fairness, hiring bias' }));
		expect(vi.mocked(searchByTopic).mock.calls[0][0]).toEqual(['fairness', 'hiring bias']);

		await runSearchJob(await createJob(projectId, { query: '' }));
		expect(vi.mocked(searchByTopic).mock.calls[1][0].sort()).toEqual(['kw one', 'kw two']);
	});

	it('passes the topic scope on and keeps what later stages need to fetch full text', async () => {
		const projectId = await createProject('Corpus');
		vi.mocked(searchByTopic).mockResolvedValue([
			{
				...work(1),
				type: 'article',
				open_access: { oa_url: null, oa_status: 'gold' },
				best_oa_location: { pdf_url: 'https://x/1.pdf', landing_page_url: null, license: 'cc-by' },
				has_content: { pdf: true },
				referenced_works: ['https://openalex.org/W9']
			}
		]);
		await runSearchJob(
			await createJob(projectId, { query: 'q', maxResults: 300, openAccessOnly: true, titleAbstractOnly: true })
		);

		expect(vi.mocked(searchByTopic).mock.calls[0][1]).toMatchObject({
			maxResultsPerQuery: 300,
			openAccessOnly: true,
			titleAbstractOnly: true
		});
		const [paper] = await db.select().from(papers).where(eq(papers.projectId, projectId));
		expect(paper).toMatchObject({
			workType: 'article',
			oaStatus: 'gold',
			license: 'cc-by',
			pdfUrl: 'https://x/1.pdf',
			hasOpenalexPdf: true,
			referencedWorks: '["https://openalex.org/W9"]',
			relevanceConfidence: 0.9
		});
	});

	it('records who made each screening decision', async () => {
		const projectId = await createProject('Provenance');
		vi.mocked(filterRelevance).mockImplementation(async (batch) => [
			{ id: batch[0].id, isRelevant: false, confidence: 0.8, source: 'ai' },
			{ id: batch[1].id, isRelevant: true, confidence: 0, source: 'ai_fallback' }
		]);
		await runSearchJob(await createJob(projectId));

		const rows = await db.select().from(papers).where(eq(papers.projectId, projectId));
		const bySource = Object.fromEntries(rows.map((p) => [p.relevanceSource, p.isRelevant]));
		expect(bySource).toEqual({ ai: false, ai_fallback: true });

		const skipped = await createProject('Skip');
		await runSearchJob(await createJob(skipped, { skipRelevanceFilter: true }));
		const kept = await db.select().from(papers).where(eq(papers.projectId, skipped));
		expect(kept.every((p) => p.isRelevant === true && p.relevanceSource === 'auto_include')).toBe(
			true
		);
	});

	it('fails on an API error during screening and resumes on retry', async () => {
		const projectId = await createProject('Retry screening');
		vi.mocked(filterRelevance).mockRejectedValueOnce(new Error('rate limited'));

		const jobId = await createJob(projectId);
		await runSearchJob(jobId);
		let job = await getJob(jobId);
		expect(job.status).toBe('failed');
		expect(job.error).toContain('rate limited');
		expect(JSON.parse(job.completedPhases!)).toEqual(['search', 'store']);
		// Nothing was auto-included because of the outage
		const unscreened = await db
			.select()
			.from(papers)
			.where(and(eq(papers.projectId, projectId)));
		expect(unscreened.every((p) => p.isRelevant === null)).toBe(true);

		await runSearchJob(jobId);
		job = await getJob(jobId);
		expect(job.status).toBe('completed');
		expect(vi.mocked(searchByTopic)).toHaveBeenCalledTimes(1); // search phase not repeated
	});

	it('keeps the extraction phase open when papers fail, and retries only those', async () => {
		const projectId = await createProject('Retry extraction');
		vi.mocked(extractMetadata)
			.mockResolvedValueOnce(metadata)
			.mockRejectedValueOnce(new Error('timeout'));

		const jobId = await createJob(projectId);
		await runSearchJob(jobId);
		let job = await getJob(jobId);
		expect(job.status).toBe('failed');
		expect(job.error).toContain('1 of 2 papers');
		expect(JSON.parse(job.completedPhases!)).not.toContain('extract');

		await runSearchJob(jobId);
		job = await getJob(jobId);
		expect(job.status).toBe('completed');
		expect(vi.mocked(extractMetadata)).toHaveBeenCalledTimes(3);

		const rows = await db.select().from(papers).where(eq(papers.projectId, projectId));
		expect(rows.every((p) => p.summary === 'A summary')).toBe(true);
		// One tag per paper — retries never duplicate tags
		for (const p of rows) {
			expect(
				await db.select().from(analysisTags).where(eq(analysisTags.paperId, p.id))
			).toHaveLength(1);
		}
	});
});

describe('recoverInterruptedJobs', () => {
	it('continues interrupted and waiting jobs, but gives up on one that keeps being interrupted', async () => {
		const projectId = await createProject('Recovery');
		const running = await createJob(projectId, { status: 'extracting' });
		const waiting = await createJob(projectId, { status: 'pending' });
		const hopeless = await createJob(projectId, { status: 'searching', retryCount: 3 });

		await recoverInterruptedJobs();

		expect(await getJob(hopeless)).toMatchObject({
			status: 'failed',
			error: INTERRUPTED_JOB_MESSAGE
		});
		expect(jobQueue.has(running) && jobQueue.has(waiting)).toBe(true);
		for (const id of [running, waiting]) {
			await vi.waitFor(async () => expect((await getJob(id)).status).toBe('completed'), {
				timeout: 5000
			});
		}
		expect((await getJob(running)).retryCount).toBe(1);
	});
});

describe('without AI', () => {
	beforeEach(() => void vi.mocked(isAiAvailable).mockResolvedValue(false));

	it('finishes without errors or AI calls, and leaves the papers for a person', async () => {
		const projectId = await createProject('No AI');
		const jobId = await createJob(projectId, { screeningMode: 'ai' });
		await runSearchJob(jobId);

		const job = await getJob(jobId);
		expect(job).toMatchObject({ status: 'completed', error: null, relevantCount: 0 });
		expect(job.notice).toContain('AI is off');
		const rows = await db.select().from(papers).where(eq(papers.projectId, projectId));
		expect(rows.map((p) => p.isRelevant)).toEqual([null, null]);
		expect(filterRelevance).not.toHaveBeenCalled();
		expect(extractMetadata).not.toHaveBeenCalled();
	});

	it('says nothing about AI when the search never asked for it', async () => {
		const projectId = await createProject('Own screening');
		const jobId = await createJob(projectId, { screeningMode: 'none' });
		await runSearchJob(jobId);
		expect(await getJob(jobId)).toMatchObject({ status: 'completed', notice: null });
	});

	it('can include everything, without trying to extract details', async () => {
		const projectId = await createProject('Keep all');
		const jobId = await createJob(projectId, { screeningMode: 'include_all' });
		await runSearchJob(jobId);
		expect(await getJob(jobId)).toMatchObject({ status: 'completed', relevantCount: 2 });
		expect(extractMetadata).not.toHaveBeenCalled();
	});

	it('finishes a search that AI broke, once AI is turned off', async () => {
		const projectId = await createProject('Broken key');
		vi.mocked(isAiAvailable).mockResolvedValueOnce(true);
		vi.mocked(filterRelevance).mockRejectedValueOnce(new Error('invalid key'));
		const jobId = await createJob(projectId);
		await runSearchJob(jobId);
		expect((await getJob(jobId)).status).toBe('failed');

		await runSearchJob(jobId);
		expect(await getJob(jobId)).toMatchObject({ status: 'completed', error: null });
	});
});

describe('AI screening of papers already in the project', () => {
	it('screens what is waiting, respects manual decisions, and reads details of included papers', async () => {
		const projectId = await createProject('Screen later');
		const waiting = await insertPaper(projectId, { title: 'Waiting' });
		const rejected = await insertPaper(projectId, {
			title: 'Rejected by hand',
			isRelevant: false,
			relevanceSource: 'manual'
		});
		const kept = await insertPaper(projectId, {
			title: 'Kept by hand',
			isRelevant: true,
			relevanceSource: 'manual'
		});

		const jobId = await createJob(projectId, { type: 'ai_screening', screeningMode: 'ai' });
		await runSearchJob(jobId);

		expect((await getJob(jobId)).status).toBe('completed');
		expect(searchByTopic).not.toHaveBeenCalled();
		const rows = new Map(
			(await db.select().from(papers).where(eq(papers.projectId, projectId))).map((p) => [p.id, p])
		);
		const summary = 'A summary';
		expect(rows.get(waiting)).toMatchObject({ isRelevant: true, relevanceSource: 'ai', summary });
		expect(rows.get(rejected)).toMatchObject({
			isRelevant: false,
			relevanceSource: 'manual',
			summary: null
		});
		expect(rows.get(kept)).toMatchObject({ isRelevant: true, relevanceSource: 'manual', summary });
	});

	it('does not overrule a person who decides while the AI is still working', async () => {
		const projectId = await createProject('Race');
		const id = await insertPaper(projectId, { title: 'Contested' });
		vi.mocked(filterRelevance).mockImplementationOnce(async (batch) => {
			await db
				.update(papers)
				.set({ isRelevant: false, relevanceSource: 'manual' })
				.where(eq(papers.id, id));
			return batch.map((p) => ({
				id: p.id,
				isRelevant: true,
				confidence: 1,
				source: 'ai' as const
			}));
		});
		const jobId = await createJob(projectId, { type: 'ai_screening', screeningMode: 'ai' });
		await runSearchJob(jobId);
		const [paper] = await db.select().from(papers).where(eq(papers.id, id));
		expect(paper).toMatchObject({ isRelevant: false, relevanceSource: 'manual' });
		expect((await getJob(jobId)).relevantCount).toBe(0);
	});
});

describe('open access only', () => {
	it('limits AI screening to open-access papers', async () => {
		const projectId = await createProject('Screen open ones');
		const open = await insertPaper(projectId, { title: 'Open', oaStatus: 'gold' });
		const closed = await insertPaper(projectId, { title: 'Closed', oaStatus: 'closed' });
		const jobId = await createJob(projectId, {
			type: 'ai_screening',
			screeningMode: 'ai',
			openAccessOnly: true
		});
		await runSearchJob(jobId);

		expect(await getJob(jobId)).toMatchObject({ status: 'completed', relevantCount: 1 });
		const rows = await db.select().from(papers).where(eq(papers.projectId, projectId));
		const decisions = Object.fromEntries(rows.map((p) => [p.id, p.isRelevant]));
		expect(decisions).toEqual({ [open]: true, [closed]: null });
	});

	it('gives publisher searches with other limits their own place to continue from', async () => {
		const projectId = await createProject('Publisher');
		const requests: { filter: string; cursor: string | null }[] = [];
		vi.stubEnv('OPENALEX_API_KEY', 'test-key');
		vi.stubGlobal('fetch', async (url: string) => {
			const { pathname, searchParams } = new URL(url);
			if (pathname === '/publishers') {
				const publisher = { id: 'https://openalex.org/P1', display_name: 'Pub', works_count: 1 };
				return Response.json({ results: [publisher] });
			}
			const cursor = searchParams.get('cursor');
			requests.push({ filter: searchParams.get('filter')!, cursor });
			const start = cursor === '*' ? 0 : Number(cursor);
			return Response.json({
				meta: { count: 1000, next_cursor: String(start + 100) },
				results: Array.from({ length: 100 }, (_, i) => work(1000 + start + i))
			});
		});
		const search = async (openAccessOnly: boolean) => {
			requests.length = 0;
			const jobId = await createJob(projectId, {
				type: 'database',
				query: 'Pub',
				maxResults: 100,
				screeningMode: 'none',
				openAccessOnly
			});
			await runSearchJob(jobId);
			expect(await getJob(jobId)).toMatchObject({ status: 'completed', totalFound: 100 });
			return requests[0];
		};
		try {
			expect((await search(false)).cursor).toBe('*');
			const limited = await search(true);
			expect(limited.cursor).toBe('*');
			expect(limited.filter).toContain('open_access.is_oa:true');
			expect((await search(true)).cursor).toBe('100');
			expect((await search(false)).cursor).toBe('100');
		} finally {
			vi.unstubAllGlobals();
			vi.unstubAllEnvs();
		}
		const saved = await db.select().from(searchCursors).where(eq(searchCursors.projectId, projectId));
		expect(saved).toHaveLength(2);
	});
});

describe('when the AI provider keeps failing', () => {
	it('stops after a few papers instead of failing every one', async () => {
		const projectId = await createProject('Outage');
		for (let i = 0; i < 40; i++) {
			await insertPaper(projectId, { title: `P${i}`, isRelevant: true });
		}
		vi.mocked(extractMetadata).mockRejectedValue(new Error('service down'));
		const jobId = await createJob(projectId, { type: 'ai_screening', screeningMode: 'ai' });
		await runSearchJob(jobId);
		expect((await getJob(jobId)).error).toContain('service down');
		expect(vi.mocked(extractMetadata).mock.calls.length).toBeLessThan(10);
	});
});

describe('stopping', () => {
	it('keeps what was stored, and resumes from there', async () => {
		const projectId = await createProject('Stop');
		const jobId = await createJob(projectId);
		vi.mocked(searchByTopic).mockImplementationOnce(async () => {
			requestStop(jobId);
			return [work(1), work(2)];
		});
		await runSearchJob(jobId);
		expect(await getJob(jobId)).toMatchObject({ status: 'stopped', error: null });

		await runSearchJob(jobId);
		expect((await getJob(jobId)).status).toBe('completed');
		expect(searchByTopic).toHaveBeenCalledTimes(1);
	});
});

describe('parseTopicTerms', () => {
	it('splits on commas, semicolons and new lines', () => {
		expect(parseTopicTerms(' a , b;c\n d ')).toEqual(['a', 'b', 'c', 'd']);
		expect(parseTopicTerms('algorithmic fairness in hiring')).toEqual([
			'algorithmic fairness in hiring'
		]);
		expect(parseTopicTerms('  ')).toEqual([]);
	});
});
