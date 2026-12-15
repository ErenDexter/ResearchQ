import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { count, eq } from 'drizzle-orm';
import { runState } from '$lib/search-plan';
import { db } from './db';
import {
	papers,
	projectDimensions,
	projects,
	searchJobs,
	searchPlans,
	searchSteps
} from './db/schema';
import { findLinkedWorks } from './follow-references';
import {
	classifyAnalysisFramework,
	evaluateKeywordRelevance,
	extractMetadata,
	filterRelevance
} from './gemini';
import { jobQueue } from './job-queue';
import { pipelineDelays } from './jobs';
import { generateStructured } from './llm';
import { countTopicMatches, OpenAlexError, searchByTopic, type OpenAlexWork } from './openalex';
import { draftSearches, suggestSearches } from './plan-suggestions';
import { exportProtocol, importIntoPlan, importProtocol } from './protocol';
import {
	addSearches,
	advancePlans,
	getPlanView,
	pausePlan,
	PlanError,
	removeSearch,
	runPlan,
	updateSearch,
	updateSettings,
	watchPlans
} from './search-plan';
import { isAiAvailable } from './settings';
import { SpendingCapError } from './spending';
import { createProject } from '../../test/db';

vi.mock('./openalex', async (importOriginal) => ({
	...(await importOriginal<typeof import('./openalex')>()),
	searchByTopic: vi.fn(),
	countTopicMatches: vi.fn()
}));
vi.mock('./follow-references', () => ({ findLinkedWorks: vi.fn() }));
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
vi.mock('./llm', async (importOriginal) => ({
	...(await importOriginal<typeof import('./llm')>()),
	generateStructured: vi.fn()
}));

function work(n: number): OpenAlexWork {
	return {
		id: `https://openalex.org/W${n}`,
		title: `Paper ${n}`,
		doi: `https://doi.org/10.1000/${n}`,
		publication_year: 2020,
		abstract_inverted_index: { Biomass: [0], conversion: [1] },
		authorships: [],
		primary_location: null,
		keywords: [],
		best_oa_location: null,
		primary_topic: null,
		open_access: null,
		cited_by_count: n
	} as unknown as OpenAlexWork;
}

/** What each search finds, by its terms. */
let results: Record<string, OpenAlexWork[]> = {};
const searched = () => vi.mocked(searchByTopic).mock.calls.map(([terms]) => terms.join(','));
const includeAll = async (batch: { id: string }[]) =>
	batch.map((p) => ({ id: p.id, isRelevant: true, confidence: 0.9, source: 'ai' as const }));

/** Waits until the queue has nothing left to run. */
async function settle() {
	for (let i = 0; i < 1000; i++) {
		const { currentJobId, queueLength } = jobQueue.getStatus();
		if (!currentJobId && queueLength === 0) return;
		await new Promise((resolve) => setTimeout(resolve, 2));
	}
	throw new Error('The queue never went quiet');
}

let projectCount = 0;
async function planWith(queries: string[], settings: Parameters<typeof updateSettings>[1] = {}) {
	const projectId = await createProject(`Plan ${++projectCount}`, []);
	await updateSettings(projectId, {
		screening: 'ai',
		openAccessOnly: false,
		titleAbstractOnly: true,
		...settings,
		follow: { enabled: false, ...settings.follow }
	});
	await addSearches(
		projectId,
		queries.map((query, i) => ({ label: `S${i + 1}`, query }))
	);
	return projectId;
}

const jobsOf = async (projectId: string) =>
	(await db.select({ n: count() }).from(searchJobs).where(eq(searchJobs.projectId, projectId)))[0]
		.n;

beforeAll(async () => {
	pipelineDelays.betweenFilterBatchesMs = 0;
	pipelineDelays.betweenExtractionsMs = 0;
	await watchPlans();
	await watchPlans(); // twice is harmless: plans still move on once per job
});

beforeEach(() => {
	results = {};
	vi.mocked(isAiAvailable).mockReset().mockResolvedValue(true);
	vi.mocked(searchByTopic)
		.mockReset()
		.mockImplementation(async (terms) => results[terms.join(',')] ?? []);
	vi.mocked(filterRelevance).mockReset().mockImplementation(includeAll);
	vi.mocked(extractMetadata).mockReset().mockResolvedValue({
		summary: 'A summary',
		methodologySummary: 'Simulation',
		targetPopulation: '',
		focusedRegion: '',
		platformDomain: '',
		extractedKeywords: []
	});
	vi.mocked(classifyAnalysisFramework).mockReset().mockResolvedValue({});
	vi.mocked(evaluateKeywordRelevance).mockReset().mockResolvedValue([]);
	vi.mocked(findLinkedWorks)
		.mockReset()
		.mockResolvedValue({ works: [], startingPapers: 0, candidates: 0 });
	vi.mocked(countTopicMatches).mockReset();
	vi.mocked(generateStructured).mockReset();
});

describe('running a plan', () => {
	it('runs its searches one at a time, in order, and counts each paper once', async () => {
		results = { alpha: [work(1), work(2)], beta: [work(2), work(3)], gamma: [work(4)] };
		const projectId = await planWith(['alpha', 'beta', 'gamma']);
		const jobsWhenSearched: number[] = [];
		vi.mocked(searchByTopic).mockImplementation(async (terms) => {
			jobsWhenSearched.push(await jobsOf(projectId));
			return results[terms.join(',')] ?? [];
		});

		await runPlan(projectId);
		await settle();

		const plan = await getPlanView(projectId);
		expect(plan.status).toBe('done');
		expect(searched()).toEqual(['alpha', 'beta', 'gamma']);
		// Each search is only created once the one before it has finished.
		expect(jobsWhenSearched).toEqual([1, 2, 3]);
		expect(plan.searches.map((s) => [s.run?.found, s.run?.added, s.run?.included])).toEqual([
			[2, 2, 2],
			[2, 1, 1],
			[1, 1, 1]
		]);
		expect(plan.totals).toMatchObject({ found: 5, added: 4, included: 4, unscreened: 0 });
	});

	it('passes the plan’s limits to every search', async () => {
		const projectId = await planWith(['alpha'], { openAccessOnly: true, screening: 'include_all' });
		await updateSearch(projectId, (await getPlanView(projectId)).searches[0].id, {
			maxResults: 120,
			dateFrom: '2015-01-01'
		});
		await runPlan(projectId);
		await settle();
		const [job] = await db.select().from(searchJobs).where(eq(searchJobs.projectId, projectId));
		expect(job).toMatchObject({
			type: 'topic',
			query: 'alpha',
			maxResults: 120,
			dateFrom: '2015-01-01',
			openAccessOnly: true,
			titleAbstractOnly: true,
			screeningMode: 'include_all',
			followRounds: 0
		});
	});

	it('pauses at the spending cap, keeps what was found, and continues that same search', async () => {
		results = { alpha: [work(11)], beta: [work(12), work(13)], gamma: [work(14)] };
		vi.mocked(filterRelevance).mockImplementation(async (batch) => {
			if (batch.some((p) => p.title === 'Paper 12')) {
				throw new SpendingCapError('Stopped at your spending cap of $1.00 a month.');
			}
			return includeAll(batch);
		});
		const projectId = await planWith(['alpha', 'beta', 'gamma']);

		await runPlan(projectId);
		await settle();
		let plan = await getPlanView(projectId);
		expect(plan.status).toBe('paused');
		expect(plan.message).toMatch(/“S2” stopped at your spending cap/);
		expect(plan.searches.map((s) => runState(s.run))).toEqual(['done', 'cap', 'not_run']);
		// What the stopped search found is kept, waiting to be screened.
		expect(plan.searches[1].run).toMatchObject({ added: 2, unscreened: 2 });
		const stoppedJob = plan.searches[1].run!.jobId;

		// Nothing moves on by itself while paused.
		await advancePlans();
		await settle();
		expect(runState((await getPlanView(projectId)).searches[2].run)).toBe('not_run');

		vi.mocked(filterRelevance).mockImplementation(includeAll);
		await runPlan(projectId);
		await settle();
		plan = await getPlanView(projectId);
		expect(plan.status).toBe('done');
		expect(plan.message).toBeNull();
		expect(plan.searches[1].run).toMatchObject({
			jobId: stoppedJob,
			status: 'completed',
			included: 2
		});
		// Continued from its checkpoint: OpenAlex wasn't asked again.
		expect(searched()).toEqual(['alpha', 'beta', 'gamma']);
	});

	it('pauses when a search fails, and retries it on continue', async () => {
		results = { alpha: [work(21)], beta: [work(22)] };
		vi.mocked(searchByTopic).mockImplementationOnce(async () => {
			throw new Error('OpenAlex 500: down for maintenance');
		});
		const projectId = await planWith(['alpha', 'beta']);

		await runPlan(projectId);
		await settle();
		let plan = await getPlanView(projectId);
		expect(plan.status).toBe('paused');
		expect(plan.message).toMatch(/^“S1” failed: .*maintenance.* Press Continue/);
		expect(runState(plan.searches[1].run)).toBe('not_run');

		await runPlan(projectId);
		await settle();
		plan = await getPlanView(projectId);
		expect(plan.status).toBe('done');
		expect(plan.searches.map((s) => s.run?.added)).toEqual([1, 1]);
	});

	it('pausing stops the waiting search, and continuing picks it up', async () => {
		results = { alpha: [work(31)] };
		// Something else is running, so the plan's search waits in the queue.
		const other = await createProject('Busy', ['busy']);
		let release!: () => void;
		vi.mocked(searchByTopic).mockImplementationOnce(
			() => new Promise((resolve) => (release = () => resolve([])))
		);
		const [blocker] = await db
			.insert(searchJobs)
			.values({ projectId: other, type: 'topic', query: 'busy', screeningMode: 'none' })
			.returning();
		jobQueue.enqueue(blocker.id);

		const projectId = await planWith(['alpha']);
		await runPlan(projectId);
		let plan = await pausePlan(projectId);
		expect(plan.status).toBe('paused');
		expect(plan.searches[0].run).toMatchObject({ status: 'stopped' });

		release();
		await settle();
		expect((await getPlanView(projectId)).status).toBe('paused');

		await runPlan(projectId);
		await settle();
		plan = await getPlanView(projectId);
		expect(plan.status).toBe('done');
		expect(plan.searches[0].run).toMatchObject({ status: 'completed', added: 1 });
	});

	it('refuses to start an empty plan', async () => {
		const projectId = await planWith([]);
		await expect(runPlan(projectId)).rejects.toThrow(PlanError);
	});
});

describe('following reference lists at the end', () => {
	const follow = { enabled: true, rounds: 1, perRound: 50, minLinks: 2 };

	it('follows the included papers once every search is done', async () => {
		results = { alpha: [work(41)], beta: [work(42)] };
		const order: string[] = [];
		vi.mocked(searchByTopic).mockImplementation(async (terms) => {
			order.push(terms.join(','));
			return results[terms.join(',')] ?? [];
		});
		vi.mocked(findLinkedWorks).mockImplementation(async (options) => {
			order.push('follow');
			expect(options).toMatchObject({ start: 'included', limit: 50, minLinks: 2 });
			return { works: [{ ...work(43), link_count: 2 }], startingPapers: 2, candidates: 1 };
		});
		const projectId = await planWith(['alpha', 'beta'], { follow });

		await runPlan(projectId);
		await settle();
		const plan = await getPlanView(projectId);
		expect(order).toEqual(['alpha', 'beta', 'follow']);
		expect(plan.status).toBe('done');
		expect(plan.followRounds).toHaveLength(1);
		expect(plan.followRounds[0]).toMatchObject({ status: 'completed', added: 1, included: 1 });
		expect(plan.totals).toMatchObject({ added: 3, included: 3 });
	});

	it('waits for a person to screen before following, then follows on continue', async () => {
		results = { alpha: [work(51), work(52)] };
		vi.mocked(findLinkedWorks).mockResolvedValue({ works: [], startingPapers: 1, candidates: 0 });
		const projectId = await planWith(['alpha'], { screening: 'none', follow });

		await runPlan(projectId);
		await settle();
		let plan = await getPlanView(projectId);
		expect(plan.status).toBe('waiting');
		expect(plan.message).toMatch(/^2 papers are waiting to be screened/);
		expect(findLinkedWorks).not.toHaveBeenCalled();

		await db.update(papers).set({ isRelevant: true }).where(eq(papers.title, 'Paper 51'));
		await runPlan(projectId);
		await settle();
		plan = await getPlanView(projectId);
		expect(findLinkedWorks).toHaveBeenCalledOnce();
		expect(plan.status).toBe('done');
	});

	it('doesn’t follow when nothing is included', async () => {
		results = { alpha: [work(61)] };
		vi.mocked(filterRelevance).mockImplementation(async (batch) =>
			batch.map((p) => ({ id: p.id, isRelevant: false, confidence: 0.9, source: 'ai' as const }))
		);
		const projectId = await planWith(['alpha'], { follow });
		await runPlan(projectId);
		await settle();
		const plan = await getPlanView(projectId);
		expect(plan.status).toBe('paused');
		expect(plan.message).toMatch(/No papers are included yet/);
		expect(findLinkedWorks).not.toHaveBeenCalled();
	});

	it('follows again after a search is added to a finished plan', async () => {
		results = { alpha: [work(71)], beta: [work(72)] };
		const projectId = await planWith(['alpha'], { follow });
		await runPlan(projectId);
		await settle();
		expect(findLinkedWorks).toHaveBeenCalledTimes(1);

		await addSearches(projectId, [{ query: 'beta' }]);
		expect((await getPlanView(projectId)).status).toBe('planning');
		await runPlan(projectId);
		await settle();
		const plan = await getPlanView(projectId);
		expect(searched()).toEqual(['alpha', 'beta']);
		expect(findLinkedWorks).toHaveBeenCalledTimes(2);
		expect(plan.status).toBe('done');
	});
});

describe('after a restart', () => {
	it('starts the next search when the last one finished just before the restart', async () => {
		results = { beta: [work(81)] };
		const projectId = await planWith(['alpha', 'beta']);
		const plan = await getPlanView(projectId);
		// As left behind: the first search completed, the plan still says running.
		const [done] = await db
			.insert(searchJobs)
			.values({ projectId, type: 'topic', query: 'alpha', status: 'completed' })
			.returning();
		await db
			.update(searchSteps)
			.set({ jobId: done.id })
			.where(eq(searchSteps.id, plan.searches[0].id));
		await db.update(searchPlans).set({ status: 'running' }).where(eq(searchPlans.id, plan.id));

		await advancePlans();
		await settle();
		const after = await getPlanView(projectId);
		expect(searched()).toEqual(['beta']);
		expect(after.status).toBe('done');
	});

	it('queues a search again that was waiting when the server stopped', async () => {
		results = { alpha: [work(91)] };
		const projectId = await planWith(['alpha']);
		const plan = await getPlanView(projectId);
		const [pending] = await db
			.insert(searchJobs)
			.values({ projectId, type: 'topic', query: 'alpha', status: 'pending', screeningMode: 'ai' })
			.returning();
		await db
			.update(searchSteps)
			.set({ jobId: pending.id })
			.where(eq(searchSteps.id, plan.searches[0].id));
		await db.update(searchPlans).set({ status: 'running' }).where(eq(searchPlans.id, plan.id));

		await advancePlans();
		await settle();
		const after = await getPlanView(projectId);
		expect(after.searches[0].run).toMatchObject({ jobId: pending.id, status: 'completed' });
		expect(after.status).toBe('done');
	});
});

describe('changing a plan', () => {
	it('checks every search before saving any, and skips ones already in the plan', async () => {
		const projectId = await planWith(['alpha']);
		await expect(addSearches(projectId, [{ query: 'beta' }, { query: '   ' }])).rejects.toThrow(
			'Search 2: Every search needs search terms.'
		);
		expect((await getPlanView(projectId)).searches).toHaveLength(1);

		const result = await addSearches(projectId, [
			{ query: 'ALPHA ' },
			{ query: 'beta', maxResults: 99999 }
		]);
		expect(result).toEqual({ added: 1, skipped: 1 });
		const plan = await getPlanView(projectId);
		expect(plan.searches.map((s) => [s.label, s.maxResults])).toEqual([
			['S1', 300],
			['Search 2', 10_000]
		]);
	});

	it('runs a changed search again, keeping the papers it found before', async () => {
		results = { alpha: [work(101)], 'alpha OR omega': [work(102)] };
		const projectId = await planWith(['alpha']);
		await runPlan(projectId);
		await settle();
		const before = await getPlanView(projectId);

		// A new name doesn't change what it finds.
		await updateSearch(projectId, before.searches[0].id, { label: 'Renamed' });
		expect((await getPlanView(projectId)).searches[0].run?.jobId).toBe(
			before.searches[0].run?.jobId
		);

		await updateSearch(projectId, before.searches[0].id, { query: 'alpha OR omega' });
		let plan = await getPlanView(projectId);
		expect(plan.status).toBe('planning');
		expect(plan.searches[0]).toMatchObject({ label: 'Renamed', run: null });

		await runPlan(projectId);
		await settle();
		plan = await getPlanView(projectId);
		expect(plan.searches[0].run?.added).toBe(1);
		const titles = (await db.select().from(papers).where(eq(papers.projectId, projectId))).map(
			(p) => p.title
		);
		expect(titles.sort()).toEqual(['Paper 101', 'Paper 102']);
	});

	it('moves searches, and refuses to change or remove one that is running', async () => {
		const projectId = await planWith(['alpha', 'beta', 'gamma']);
		const ids = (await getPlanView(projectId)).searches.map((s) => s.id);
		await updateSearch(projectId, ids[2], { move: 'up' });
		await updateSearch(projectId, ids[0], { move: 'up' }); // already first
		expect((await getPlanView(projectId)).searches.map((s) => s.label)).toEqual(['S1', 'S3', 'S2']);

		const [running] = await db
			.insert(searchJobs)
			.values({ projectId, type: 'topic', query: 'alpha', status: 'searching' })
			.returning();
		await db.update(searchSteps).set({ jobId: running.id }).where(eq(searchSteps.id, ids[0]));
		await expect(updateSearch(projectId, ids[0], { query: 'changed' })).rejects.toMatchObject({
			status: 409
		});
		await expect(removeSearch(projectId, ids[0])).rejects.toMatchObject({ status: 409 });
		await updateSearch(projectId, ids[0], { label: 'Still fine' });

		await removeSearch(projectId, ids[1]);
		expect((await getPlanView(projectId)).searches.map((s) => s.label)).toEqual([
			'Still fine',
			'S3'
		]);
		await db.update(searchJobs).set({ status: 'completed' }).where(eq(searchJobs.id, running.id));
	});
});

describe('protocol files', () => {
	/** The layout of corpus/protocol.json, written before ResearchQ could read protocols. */
	const earlierLayout = {
		project: {
			name: 'Biorefinery process knowledge base',
			description: 'Open-access biorefinery processes.'
		},
		relevanceDefinition: 'A paper is relevant if it describes a conversion step.',
		relevanceCriteria: { relevant: ['Presents a flowsheet'], notRelevant: ['Covers only policy'] },
		dimensions: [
			{ name: 'corpus_group', label: 'Corpus group', description: 'flowsheet, unit_operation, …' },
			{ name: 'feedstock', label: 'Feedstock', description: 'e.g. rice straw' }
		],
		search: { openAccessOnly: true, titleAbstractOnly: true, follow: { enabled: false } },
		followReferences: {
			openAccessOnly: true,
			follow: { enabled: true, direction: 'references', rounds: 2, perRound: 100, minLinks: 3 }
		},
		queries: [
			{
				id: 'A1-superstructure',
				maxResults: 500,
				query: '(biorefinery OR biomass) AND superstructure'
			},
			{ id: 'A2-simulation', maxResults: 500, query: 'biorefinery AND "Aspen Plus"' }
		]
	};

	it('makes a project from the earlier corpus/protocol.json layout', async () => {
		const { projectId, name, searches } = await importProtocol(earlierLayout);
		expect(name).toBe('Biorefinery process knowledge base');
		expect(searches).toBe(2);

		const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
		expect(JSON.parse(project.relevanceCriteria!)).toEqual(earlierLayout.relevanceCriteria);
		const dims = await db
			.select()
			.from(projectDimensions)
			.where(eq(projectDimensions.projectId, projectId));
		expect(dims.map((d) => d.name).sort()).toEqual(['corpus_group', 'feedstock']);

		const plan = await getPlanView(projectId);
		expect(plan.settings).toMatchObject({
			openAccessOnly: true,
			titleAbstractOnly: true,
			follow: { enabled: true, direction: 'references', rounds: 2, perRound: 100, minLinks: 3 }
		});
		expect(plan.searches.map((s) => [s.label, s.maxResults])).toEqual([
			['A1-superstructure', 500],
			['A2-simulation', 500]
		]);

		// Importing again makes a second project rather than touching the first.
		expect((await importProtocol(earlierLayout)).name).toBe(
			'Biorefinery process knowledge base (2)'
		);
	});

	it('exports what it imports, with what each search found', async () => {
		results = { alpha: [work(111), work(112)] };
		const projectId = await planWith(['alpha']);
		await runPlan(projectId);
		await settle();

		const exported = await exportProtocol(projectId);
		expect(exported).toMatchObject({
			format: 'researchq-search-protocol',
			version: 1,
			queries: [
				{
					label: 'S1',
					query: 'alpha',
					maxResults: 300,
					lastRun: { status: 'completed', found: 2, added: 2, included: 2 }
				}
			],
			totals: { found: 2, added: 2, included: 2 }
		});

		const copy = await importProtocol(JSON.parse(JSON.stringify(exported)));
		const plan = await getPlanView(copy.projectId);
		expect(plan.searches.map((s) => [s.label, s.query, s.run])).toEqual([['S1', 'alpha', null]]);
		expect(plan.settings).toEqual((await getPlanView(projectId)).settings);
	});

	it('leaves nothing behind when a file can’t be read', async () => {
		const before = (await db.select({ n: count() }).from(projects))[0].n;
		await expect(importProtocol({ project: { name: '' } })).rejects.toThrow(/project name/);
		await expect(
			importProtocol({
				...earlierLayout,
				queries: [...earlierLayout.queries, { id: 'B1', query: ' ' }]
			})
		).rejects.toThrow('“B1”: Every search needs search terms.');
		await expect(importProtocol({ ...earlierLayout, format: 'something-else' })).rejects.toThrow(
			PlanError
		);
		expect((await db.select({ n: count() }).from(projects))[0].n).toBe(before);
	});

	it('adds a file’s searches to an existing plan', async () => {
		const projectId = await planWith(['(biorefinery OR biomass) AND superstructure']);
		expect(await importIntoPlan(projectId, earlierLayout)).toEqual({ added: 1, skipped: 1 });
		expect((await getPlanView(projectId)).settings.follow.enabled).toBe(true);
	});
});

describe('suggested searches', () => {
	const counts: Record<string, number> = {
		'"process simulation" AND biorefinery': 400,
		'superstructure AND biorefinery AND "P-graph"': 4,
		'superstructure AND biorefinery': 250,
		'techno-economic biorefinery': 300
	};

	beforeEach(() => {
		vi.mocked(countTopicMatches).mockImplementation(async (terms) => {
			const n = counts[terms.join(',')];
			if (n === undefined) throw new OpenAlexError(400, 'OpenAlex 400: Invalid query', 0);
			return { total: n * 2, withinLimits: n };
		});
	});

	it('counts each suggestion, and revises the ones that find too little', async () => {
		const projectId = await planWith(['"process simulation" AND biorefinery']);
		vi.mocked(generateStructured)
			.mockResolvedValueOnce({
				searches: [
					{
						label: 'Simulation',
						query: '"process simulation" AND biorefinery',
						note: 'Already planned.'
					},
					{
						label: 'Superstructure',
						query: 'superstructure AND biorefinery AND "P-graph"',
						note: 'Synthesis.'
					},
					{ label: 'Economics', query: 'techno-economic, biorefinery', note: 'Costs.' }
				]
			})
			.mockResolvedValueOnce({
				searches: [
					{
						label: 'Superstructure',
						query: 'superstructure AND biorefinery',
						note: 'Synthesis, broader.'
					}
				]
			});

		const suggestions = await suggestSearches(projectId, 'focus on process synthesis');

		// The prompt says what is planned already and what the person asked for.
		const prompt = vi.mocked(generateStructured).mock.calls[0][2];
		expect(prompt).toContain('- "process simulation" AND biorefinery');
		expect(prompt).toContain('focus on process synthesis');
		expect(vi.mocked(generateStructured).mock.calls[1][2]).toContain('4 matching papers');
		expect(suggestions).toEqual([
			{
				label: 'Superstructure',
				query: 'superstructure AND biorefinery',
				note: 'Synthesis, broader.',
				counts: { total: 500, withinLimits: 250 },
				problem: null,
				usable: true
			},
			// Commas would split it into two searches.
			{
				label: 'Economics',
				query: 'techno-economic biorefinery',
				note: 'Costs.',
				counts: { total: 600, withinLimits: 300 },
				problem: null,
				usable: true
			}
		]);
	});

	it('keeps the first suggestions when revising them fails', async () => {
		const projectId = await planWith([]);
		vi.mocked(generateStructured)
			.mockResolvedValueOnce({ searches: [{ label: 'Odd', query: 'NOT (', note: 'Broken.' }] })
			.mockRejectedValueOnce(new SpendingCapError('Stopped at your spending cap.'));
		const [suggestion] = await suggestSearches(projectId);
		expect(suggestion).toMatchObject({
			query: 'NOT (',
			counts: null,
			problem: 'OpenAlex couldn’t read it: Invalid query',
			usable: false
		});
	});

	it('drafts the usable suggestions into the plan, with their counts', async () => {
		const projectId = await planWith([]);
		counts['nothing AND here'] = 0;
		vi.mocked(generateStructured)
			.mockResolvedValueOnce({
				searches: [
					{ label: 'Good', query: 'superstructure AND biorefinery', note: 'Synthesis.' },
					{ label: 'Empty', query: 'nothing AND here', note: 'Finds nothing.' },
					{ label: 'Broken', query: 'NOT (', note: 'Unreadable.' }
				]
			})
			// The revision doesn't help either of the two that miss.
			.mockResolvedValueOnce({
				searches: [
					{ label: 'Empty', query: 'nothing AND here', note: 'Finds nothing.' },
					{ label: 'Broken', query: 'NOT (', note: 'Unreadable.' }
				]
			});

		expect(await draftSearches(projectId)).toEqual({ added: 1, skipped: 0, leftOut: 2 });
		const [search] = (await getPlanView(projectId)).searches;
		expect(search).toMatchObject({
			label: 'Good',
			query: 'superstructure AND biorefinery',
			note: 'Synthesis.',
			counts: { total: 500, withinLimits: 250 },
			run: null
		});
		expect(search.countedAt).toBeTruthy();
	});

	it('keeps a search’s count only while it still describes the search', async () => {
		const projectId = await planWith([]);
		const counted = { total: 900, withinLimits: 400 };
		await addSearches(projectId, [{ label: 'One', query: 'alpha', counts: counted }]);
		const id = (await getPlanView(projectId)).searches[0].id;
		const countsNow = async () => (await getPlanView(projectId)).searches[0].counts;
		expect(await countsNow()).toEqual(counted);

		// Neither the name nor the number of papers kept changes what OpenAlex has.
		await updateSearch(projectId, id, { label: 'Renamed', maxResults: 100 });
		expect(await countsNow()).toEqual(counted);

		// New terms: the old count no longer applies, unless one comes with them.
		await updateSearch(projectId, id, { query: 'alpha AND beta' });
		expect(await countsNow()).toBeNull();
		await updateSearch(projectId, id, {
			query: 'alpha AND gamma',
			counts: { total: 50, withinLimits: 30 }
		});
		expect(await countsNow()).toEqual({ total: 50, withinLimits: 30 });

		// Other limits for the whole plan: counted under the old ones.
		await updateSettings(projectId, { screening: 'include_all' });
		expect(await countsNow()).toEqual({ total: 50, withinLimits: 30 });
		await updateSettings(projectId, { openAccessOnly: true });
		expect(await countsNow()).toBeNull();
	});
});
