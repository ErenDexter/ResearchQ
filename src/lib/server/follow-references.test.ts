import { beforeEach, describe, expect, it, vi } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import { db } from './db';
import { papers, searchJobs } from './db/schema';
import { findLinkedWorks, type FollowOptions } from './follow-references';
import { pipelineDelays, runSearchJob } from './jobs';
import { getWorksByIds, getWorksCiting, type OpenAlexWork } from './openalex';
import { filterRelevance } from './gemini';
import { isAiAvailable } from './settings';
import { createProject, insertPaper } from '../../test/db';

vi.mock('./openalex', async (importOriginal) => ({
	...(await importOriginal<typeof import('./openalex')>()),
	getWorksByIds: vi.fn(),
	getWorksCiting: vi.fn()
}));
vi.mock('./settings', async (importOriginal) => ({
	...(await importOriginal<typeof import('./settings')>()),
	isAiAvailable: vi.fn()
}));
vi.mock('./gemini', () => ({
	filterRelevance: vi.fn(),
	extractMetadata: vi.fn(async () => ({
		summary: 's',
		methodologySummary: '',
		targetPopulation: '',
		focusedRegion: '',
		platformDomain: '',
		extractedKeywords: []
	})),
	classifyAnalysisFramework: vi.fn(async () => ({})),
	evaluateKeywordRelevance: vi.fn(async () => [])
}));

const PREFIX = 'https://openalex.org/';
const url = (id: string) => PREFIX + id;

/** A small citation graph: paper → its reference list. W900s are closed access, W1000+ are old. */
const graph: Record<string, string[]> = {};

function work(id: string): OpenAlexWork {
	const n = Number(id.slice(1));
	return {
		id: url(id),
		title: `Paper ${id}`,
		doi: null,
		publication_year: n >= 1000 ? 1980 : 2020,
		abstract_inverted_index: null,
		authorships: [],
		primary_location: null,
		keywords: [],
		best_oa_location: null,
		primary_topic: null,
		open_access: { is_oa: !(n >= 900 && n < 1000), oa_url: null },
		referenced_works: (graph[id] ?? []).map(url)
	};
}

async function addPaper(projectId: string, id: string, isRelevant: boolean | null = true) {
	await insertPaper(projectId, {
		title: id,
		openalexId: url(id),
		isRelevant,
		referencedWorks: JSON.stringify((graph[id] ?? []).map(url))
	});
}

const options = (projectId: string, overrides: Partial<FollowOptions> = {}): FollowOptions => ({
	projectId,
	start: 'included',
	direction: 'references',
	limit: 100,
	minLinks: 2,
	openAccessOnly: false,
	dateFrom: null,
	dateTo: null,
	...overrides
});
const ids = (works: { id: string }[]) => works.map((w) => w.id.replace(PREFIX, ''));

beforeEach(() => {
	pipelineDelays.betweenExtractionsMs = 0;
	pipelineDelays.betweenFilterBatchesMs = 0;
	for (const key of Object.keys(graph)) delete graph[key];
	vi.mocked(isAiAvailable).mockReset().mockResolvedValue(false);
	vi.mocked(getWorksByIds)
		.mockReset()
		// OpenAlex returns results in its own order, not the order asked for.
		.mockImplementation(async (wanted) =>
			[...wanted].reverse().map((id) => work(id.replace(PREFIX, '')))
		);
	vi.mocked(getWorksCiting).mockReset().mockResolvedValue([]);
	vi.mocked(filterRelevance)
		.mockReset()
		.mockImplementation(async (batch) =>
			batch.map((p) => ({ id: p.id, isRelevant: true, confidence: 1, source: 'ai' as const }))
		);
});

describe('findLinkedWorks', () => {
	it('ranks by the number of linked papers and skips papers the project has, even excluded ones', async () => {
		Object.assign(graph, {
			W1: ['W10', 'W11', 'W12', 'W13'],
			W2: ['W10', 'W11', 'W13'],
			W3: ['W10', 'W2', 'W13']
		});
		const projectId = await createProject('Rank');
		for (const id of ['W1', 'W2', 'W3']) await addPaper(projectId, id);
		await addPaper(projectId, 'W13', false);

		const result = await findLinkedWorks(options(projectId));
		expect(ids(result.works)).toEqual(['W10', 'W11']);
		expect(result.works.map((w) => w.link_count)).toEqual([3, 2]);
		expect(result.candidates).toBe(3);
	});

	it('starts only from the papers asked for', async () => {
		Object.assign(graph, { W1: ['W10'], W2: ['W20'], W3: ['W30'] });
		const projectId = await createProject('Start');
		await addPaper(projectId, 'W1', true);
		await addPaper(projectId, 'W2', null);
		await addPaper(projectId, 'W3', false);
		const included = await findLinkedWorks(options(projectId, { minLinks: 1 }));
		expect(ids(included.works)).toEqual(['W10']);
		const wider = await findLinkedWorks(options(projectId, { minLinks: 1, start: 'not_excluded' }));
		expect(ids(wider.works).sort()).toEqual(['W10', 'W20']);
	});

	it('applies the search’s filters and limit, moving down the ranking to fill it', async () => {
		graph.W1 = ['W900', 'W1001', 'W10', 'W11', 'W12'];
		const projectId = await createProject('Filters');
		await addPaper(projectId, 'W1');
		const result = await findLinkedWorks(
			options(projectId, { openAccessOnly: true, dateFrom: '2000-01-01', limit: 2 })
		);
		expect(ids(result.works)).toEqual(['W10', 'W11']);
	});

	it('follows papers that cite yours, counting links in both directions together', async () => {
		Object.assign(graph, { W1: ['W10'], W2: ['W10'], W50: ['W1', 'W2'], W51: ['W1'] });
		vi.mocked(getWorksCiting).mockResolvedValue([work('W50'), work('W51')]);
		const projectId = await createProject('Both');
		await addPaper(projectId, 'W1');
		await addPaper(projectId, 'W2');
		const citing = await findLinkedWorks(options(projectId, { direction: 'cited_by' }));
		expect(ids(citing.works)).toEqual(['W50']);
		const both = await findLinkedWorks(options(projectId, { direction: 'both' }));
		expect(ids(both.works).sort()).toEqual(['W10', 'W50']);
	});

	it('fetches reference lists once for papers stored by an older version', async () => {
		graph.W1 = ['W10'];
		const projectId = await createProject('Upgrade');
		await insertPaper(projectId, { title: 'Old', openalexId: url('W1'), isRelevant: true });
		expect(ids((await findLinkedWorks(options(projectId))).works)).toEqual(['W10']);
		vi.mocked(getWorksByIds).mockClear();
		await findLinkedWorks(options(projectId));
		expect(vi.mocked(getWorksByIds).mock.calls.flatMap(([wanted]) => wanted)).not.toContain(
			url('W1')
		);
	});
});

describe('following references in rounds', () => {
	async function runAll(projectId: string, values: Partial<typeof searchJobs.$inferInsert>) {
		const [job] = await db
			.insert(searchJobs)
			.values({
				projectId,
				type: 'follow_references',
				query: 'included',
				round: 1,
				followMinLinks: 1,
				...values
			})
			.returning();
		for (let next: string | null = job.id; next; ) next = await runSearchJob(next);
		return db
			.select()
			.from(searchJobs)
			.where(eq(searchJobs.projectId, projectId))
			.orderBy(asc(searchJobs.round));
	}

	it('goes exactly as deep as asked, from the papers each round included', async () => {
		Object.assign(graph, { W1: ['W10'], W10: ['W100'], W100: ['W200'], W200: ['W300'] });
		vi.mocked(isAiAvailable).mockResolvedValue(true);
		const projectId = await createProject('Rounds');
		await addPaper(projectId, 'W1');

		const jobs = await runAll(projectId, { followRounds: 1, screeningMode: 'ai' });
		expect(jobs.map((j) => [j.round, j.followRounds, j.status])).toEqual([
			[1, 1, 'completed'],
			[2, 0, 'completed']
		]);
		const stored = await db.select().from(papers).where(eq(papers.projectId, projectId));
		expect(ids(stored.map((p) => ({ id: p.openalexId! }))).sort()).toEqual(['W1', 'W10', 'W100']);
		expect(stored.find((p) => p.openalexId === url('W10'))?.linkCount).toBe(1);
	});

	it('stops early when a round finds nothing relevant', async () => {
		Object.assign(graph, { W1: ['W10'], W10: ['W100'] });
		vi.mocked(isAiAvailable).mockResolvedValue(true);
		vi.mocked(filterRelevance).mockImplementation(async (batch) =>
			batch.map((p) => ({ id: p.id, isRelevant: false, confidence: 1, source: 'ai' as const }))
		);
		const projectId = await createProject('Dry');
		await addPaper(projectId, 'W1');
		const jobs = await runAll(projectId, { followRounds: 3, screeningMode: 'ai' });
		expect(jobs).toHaveLength(1);
		expect(jobs[0].notice).toContain('nothing relevant');
	});

	it('works without AI, following papers nobody has excluded', async () => {
		Object.assign(graph, { W1: ['W10'], W10: ['W100'] });
		const projectId = await createProject('Manual');
		await addPaper(projectId, 'W1', null);
		const jobs = await runAll(projectId, {
			query: 'not_excluded',
			followRounds: 1,
			screeningMode: 'none'
		});
		expect(jobs.every((j) => j.status === 'completed' && j.error === null)).toBe(true);
		const stored = await db.select().from(papers).where(eq(papers.projectId, projectId));
		expect(stored).toHaveLength(3);
	});

	it('explains an empty result', async () => {
		const projectId = await createProject('Empty');
		const [job] = await runAll(projectId, {});
		expect(job).toMatchObject({ status: 'completed', totalFound: 0 });
		expect(job.statusMessage).toContain('Include some papers first');
	});
});
