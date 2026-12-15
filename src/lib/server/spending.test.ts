/**
 * Spending and its cap, exercised through the real provider SDKs. Only the
 * network is fake: it answers as the providers do, and counts what it would charge.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockLanguageModelV3 } from 'ai/test';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { CapPeriod } from '$lib/spending';
import { db } from './db';
import {
	analysisTags,
	apiUsage,
	appSettings,
	jobWorksCache,
	papers,
	projectDimensions,
	projects,
	searchJobs
} from './db/schema';
import { pipelineDelays, runSearchJob } from './jobs';
import { generateProse, generateStructured, metered } from './llm';
import { openAlexRetry } from './openalex';
import { forgetAllowance } from './openalex-allowance';
import { saveOwnPrice } from './prices';
import { saveSettings } from './settings';
import {
	asSpendingCapError,
	assertRoomForAi,
	beginOpenAlexCall,
	getSpendingReport,
	getSpendingSummary,
	hold,
	priceEarlierCalls,
	saveCap,
	settleAbandoned,
	SpendingCapError,
	spendingFor
} from './spending';
import { createProject, insertPaper } from '../../test/db';

// ─── A pretend Anthropic and OpenAlex ──────────────────────────────

const USE = { input: 4000, output: 600 };
/** claude-opus-5-5: $4 and $20 per million tokens. */
const OPUS_CALL = USE.input * 4 + USE.output * 20;

let answers = 0;
let charged = 0;
let inFlight = 0;
let mostInFlight = 0;
let delayMs = 0;
/** Set to make the next AI calls go wrong. */
let failures: (Response | Error)[] = [];
let openAlex: (url: URL) => Response;

const work = (n: number) => ({
	id: `https://openalex.org/W${n}`,
	title: `Paper ${n}`,
	publication_year: 2024,
	authorships: [],
	cited_by_count: 0,
	abstract_inverted_index: { Biorefinery: [0] }
});

function answer(body: string): object {
	if (body.includes('confidence')) {
		return {
			results: Array.from({ length: 15 }, (_, index) => ({ index, isRelevant: true, confidence: 0.9 }))
		};
	}
	if (body.includes('methodologySummary') && body.includes('extractedKeywords')) {
		return {
			summary: 'A summary',
			methodologySummary: 'Simulation',
			targetPopulation: 'Straw',
			focusedRegion: 'Asia',
			platformDomain: 'Energy',
			extractedKeywords: []
		};
	}
	return { scale: 'pilot' };
}

async function network(input: string | URL | Request, init?: RequestInit): Promise<Response> {
	const url = new URL(input instanceof Request ? input.url : input);
	if (url.hostname === 'api.openalex.org') return openAlex(url);
	if (url.hostname !== 'api.anthropic.com') throw new Error(`Unexpected request to ${url}`);

	inFlight++;
	mostInFlight = Math.max(mostInFlight, inFlight);
	if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
	inFlight--;

	const failure = failures.shift();
	if (failure instanceof Error) throw failure;
	if (failure) return failure;

	answers++;
	charged += OPUS_CALL;
	const body = String(init?.body);
	const value = answer(body);
	const usesTool = (JSON.parse(body).tools ?? []).length > 0;
	return Response.json({
		id: 'msg_1',
		type: 'message',
		role: 'assistant',
		model: 'claude-opus-5-5',
		content: [
			usesTool
				? { type: 'tool_use', id: 'toolu_1', name: 'json', input: value }
				: { type: 'text', text: JSON.stringify(value) }
		],
		stop_reason: usesTool ? 'tool_use' : 'end_turn',
		stop_sequence: null,
		usage: { input_tokens: USE.input, output_tokens: USE.output }
	});
}

const networkError = (code: string) =>
	Object.assign(new TypeError('fetch failed'), {
		cause: Object.assign(new Error(code), { code })
	});
const overloaded = () =>
	new Response(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'x' } }), {
		status: 529,
		headers: { 'content-type': 'application/json', 'retry-after-ms': '1' }
	});

const schema = z.object({ scale: z.string() });
const ask = () => generateStructured('dimensions', schema, 'Which scale?');
const records = () => db.select().from(apiUsage);
const spentMicros = async () =>
	(await records()).filter((r) => r.status === 'done').reduce((n, r) => n + r.costMicros, 0);
const cap = (usd: number, period: CapPeriod = 'month') => saveCap({ usd, period });

beforeEach(async () => {
	answers = charged = inFlight = mostInFlight = delayMs = 0;
	failures = [];
	openAlex = () => Response.json({ meta: { count: 0, next_cursor: null }, results: [] });
	openAlexRetry.baseDelayMs = 0;
	openAlexRetry.maxAttempts = 2;
	pipelineDelays.betweenExtractionsMs = pipelineDelays.betweenFilterBatchesMs = 0;
	forgetAllowance();
	await db.delete(apiUsage);
	await db.delete(appSettings);
	await saveSettings({
		ai: {
			provider: 'anthropic',
			keys: { anthropic: 'sk-ant-test-key' },
			models: { anthropic: 'claude-opus-5-5' }
		}
	});
	vi.stubGlobal('fetch', network);
	vi.spyOn(console, 'error').mockImplementation(() => {});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

// ─── Recording ─────────────────────────────────────────────────────

describe('recording what AI calls cost', () => {
	it('turns reported tokens into dollars, and notes who spent them', async () => {
		const projectId = await createProject('Spender');
		await spendingFor({ projectId }, ask);

		const [record] = await records();
		expect(record).toMatchObject({
			service: 'anthropic',
			model: 'claude-opus-5-5',
			purpose: 'dimensions',
			projectId,
			inputTokens: 4000,
			outputTokens: 600,
			costMicros: 28_000, // 4000 × $4 + 600 × $20, per million
			status: 'done',
			estimated: false
		});
		expect((await getSpendingSummary()).spentUsd).toBe(0.028);
	});

	it('records prose as well', async () => {
		await generateProse('review', 'Write.');
		expect((await records())[0]).toMatchObject({ purpose: 'review', costMicros: OPUS_CALL });
	});

	it('uses what the gateway says it charged, over any price list', async () => {
		const model = new MockLanguageModelV3({
			doGenerate: async () => ({
				content: [{ type: 'text', text: '{"scale":"lab"}' }],
				finishReason: { unified: 'stop', raw: 'stop' },
				usage: {
					inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
					outputTokens: { total: 10, text: 10, reasoning: 0 }
				},
				providerMetadata: { gateway: { cost: '0.0045405' } },
				warnings: []
			})
		});
		const config = { provider: 'gateway', model: 'someone/new-model' } as const;
		await generateStructured('details', schema, 'p', metered(model, config, 'details'));
		expect((await records())[0].costMicros).toBe(4541);
	});

	it('counts each attempt once, and errors not at all', async () => {
		failures = [overloaded(), overloaded()];
		await ask();
		expect(await records()).toHaveLength(1);
		expect(await spentMicros()).toBe(charged);

		failures = [new Response('{}', { status: 401 })];
		await expect(ask()).rejects.toThrow();
		failures = [networkError('ENOTFOUND'), networkError('ENOTFOUND'), networkError('ENOTFOUND')];
		await expect(ask()).rejects.toThrow();
		expect(await records()).toHaveLength(1);
	}, 20_000); // the SDK really waits between retries

	it('counts an answer lost on the way back at the most it can have cost', async () => {
		failures = [networkError('ECONNRESET')];
		await ask(); // the retry succeeds
		const [lost, good] = (await records()).sort((a, b) => Number(b.estimated) - Number(a.estimated));
		expect(lost).toMatchObject({ estimated: true, status: 'done' });
		expect(lost.costMicros).toBeGreaterThan(good.costMicros);
		expect((await getSpendingReport('month')).estimatedUsd).toBeGreaterThan(0.1);
	});

	it('stays on record when the project is deleted', async () => {
		const projectId = await createProject('Short-lived');
		await spendingFor({ projectId }, ask);
		await db.delete(projects).where(eq(projects.id, projectId));
		const report = await getSpendingReport('all');
		expect(report.totalUsd).toBe(0.028);
		expect(report.projects).toEqual([{ label: 'A deleted project', usd: 0.028, calls: 1 }]);
	});
});

// ─── The cap ───────────────────────────────────────────────────────

describe('the cap', () => {
	it('is never passed, however many calls race for the last of it', async () => {
		// One call is held at about $0.17 and costs $0.028.
		await cap(0.5);
		delayMs = 5;
		const results = await Promise.allSettled(Array.from({ length: 40 }, ask));

		const refused = results.filter((r) => r.status === 'rejected');
		expect(refused.length).toBeGreaterThan(0);
		for (const { reason } of refused) expect(asSpendingCapError(reason)).toBeInstanceOf(SpendingCapError);
		expect(answers).toBe(40 - refused.length);
		expect(await spentMicros()).toBe(charged);
		expect(charged).toBeLessThanOrEqual(500_000);
		// It stopped because the next call might not have fitted, not long before that.
		expect(charged + 200_000).toBeGreaterThan(500_000);
		expect((await records()).every((r) => r.status === 'done')).toBe(true);
	});

	it('waits for calls in progress rather than refusing what will fit', async () => {
		await cap(0.25); // room for one hold at a time, but for several real costs
		delayMs = 10;
		await Promise.all([ask(), ask(), ask()]);
		expect(answers).toBe(3);
		expect(mostInFlight).toBe(1);
	});

	it('makes no request at all once it is reached, and says what to do', async () => {
		await cap(0.03);
		const err = await ask().catch((e) => e);
		expect(answers).toBe(0);
		expect(err.message).toMatch(/^Your spending cap is reached: \$0\.00 of \$0\.030 spent this month\./);
		expect(err.message).toMatch(/could cost up to \$0\.1\d/);
		expect(err.message).toMatch(/Raise the cap on the Spending page, or wait until 1 /);
		expect((await getSpendingSummary()).blocked?.message).toContain('spending cap');
		await expect(assertRoomForAi()).rejects.toBeInstanceOf(SpendingCapError);
	});

	it('takes effect at once when it is raised, lowered or removed', async () => {
		await cap(0);
		await expect(ask()).rejects.toThrow('cap');
		await cap(10);
		await ask();
		await cap(0.01);
		await expect(ask()).rejects.toThrow('$0.028 of $0.010 spent');
		await saveCap(null);
		await ask();
		expect(answers).toBe(2);
		expect((await getSpendingSummary()).blocked).toBeNull();
	});

	it('starts again each month or day, unless it is for the total', async () => {
		vi.useFakeTimers({ now: new Date('2026-12-31T23:59:00Z'), toFake: ['Date'] });
		await cap(0.2);
		await ask();
		await ask();
		await expect(ask()).rejects.toThrow('wait until 1 January');
		expect((await getSpendingSummary()).resetsAt).toBe('2027-01-01T00:00:00.000Z');

		vi.setSystemTime(new Date('2027-01-01T00:00:01Z'));
		expect((await getSpendingSummary()).spentUsd).toBe(0);
		await ask();

		await cap(0.2, 'total');
		await expect(ask()).rejects.toThrow('$0.084 of $0.20 spent in total');
		await cap(0.2, 'day');
		await ask();
		expect(answers).toBe(4);
	});

	it('refuses a model whose price it doesn’t know, since it couldn’t keep to the cap', async () => {
		await saveSettings({ ai: { models: { anthropic: 'claude-nova-9' } } });
		await cap(5);
		await expect(ask()).rejects.toThrow('doesn’t know what “claude-nova-9” costs');
		expect(answers).toBe(0);

		// Without a cap it runs, and the cost is worked out once the price is known.
		await saveCap(null);
		await spendingFor({ projectId: null }, ask);
		expect((await getSpendingReport('month')).models[0]).toMatchObject({ usd: 0, unpricedCalls: 1 });
		await saveOwnPrice('anthropic', 'claude-nova-9', { input: 1, output: 10 });
		await priceEarlierCalls('anthropic', 'claude-nova-9');
		expect((await getSpendingReport('month')).models[0]).toMatchObject({
			usd: 0.01,
			unpricedCalls: 0,
			price: { source: 'yours' }
		});
		await cap(5);
		await ask();
	});

	it('still counts a call the server was killed in the middle of', async () => {
		const projectId = await createProject('Crash');
		const [job] = await db
			.insert(searchJobs)
			.values({ projectId, type: 'topic', query: 'x' })
			.returning();
		await spendingFor({ projectId, jobId: job.id }, () =>
			hold({ service: 'anthropic', model: 'claude-opus-5-5', purpose: 'details', micros: 90_000 })
		);
		// …and nothing more: the process is gone. The next start finds the hold.
		await settleAbandoned();
		expect((await records())[0]).toMatchObject({ status: 'done', estimated: true, costMicros: 90_000 });
		const [after] = await db.select().from(searchJobs).where(eq(searchJobs.id, job.id));
		expect(after.spentMicros).toBe(90_000);
	});

	it('doesn’t make calls it can’t keep track of', async () => {
		vi.spyOn(db, 'insert').mockImplementation(() => {
			throw new Error('database is locked');
		});
		await expect(ask()).rejects.toThrow('database is locked');
		expect(answers).toBe(0);
	});
});

// ─── OpenAlex ──────────────────────────────────────────────────────

describe('OpenAlex', () => {
	const headers = (cost: number, left: number, prepaid: number) =>
		new Headers({
			'x-ratelimit-cost-usd': String(cost),
			'x-ratelimit-limit-usd': '1',
			'x-ratelimit-remaining-usd': String(left),
			'x-ratelimit-prepaid-remaining-usd': String(prepaid),
			'x-ratelimit-reset': '3600'
		});

	it('inside the free allowance counts as use, not as spending', async () => {
		await cap(0);
		const call = await beginOpenAlexCall('key', 0.001, 'search');
		await call.done(headers(0.001, 0.999, 0));
		const report = await getSpendingReport('month');
		expect(report).toMatchObject({ totalUsd: 0, openAlex: { freeUsd: 0.001 } });
	});

	it('counts prepaid credit as spending, and holds it to the cap', async () => {
		await cap(0.015);
		await (await beginOpenAlexCall('key', 0.001, 'search')).done(headers(0.001, 0.004, 5));
		// Only $0.004 of the free allowance is left, so this PDF comes out of the $5 of credit.
		await (await beginOpenAlexCall('key', 0.01, 'pdf')).done(null);
		expect(await spentMicros()).toBe(10_000);
		await expect(beginOpenAlexCall('key', 0.01, 'pdf')).rejects.toBeInstanceOf(SpendingCapError);
		// A refused request is given back.
		await cap(0.025);
		await (await beginOpenAlexCall('key', 0.01, 'pdf')).failed(false);
		expect(await spentMicros()).toBe(10_000);
	});

	it('believes the balance OpenAlex reports over its own arithmetic', async () => {
		await (await beginOpenAlexCall('key', 0.001, 'search')).done(headers(0.001, 0.5, 5));
		await (await beginOpenAlexCall('key', 0.001, 'search')).done(headers(0.001, 0.5, 4.999));
		expect(await spentMicros()).toBe(1000);
	});
});

// ─── Whole searches ────────────────────────────────────────────────

describe('a search that reaches the cap', () => {
	async function setUp(name: string, count: number) {
		const projectId = await createProject(name);
		await db
			.insert(projectDimensions)
			.values({ projectId, name: 'scale', label: 'Scale', description: 'd', position: 0 });
		openAlex = (url) => {
			const size = Number(url.searchParams.get('per_page'));
			const page = Number(url.searchParams.get('page') ?? 1);
			const from = (page - 1) * size;
			return Response.json({
				meta: { count, next_cursor: null },
				results: Array.from({ length: Math.max(0, Math.min(size, count - from)) }, (_, i) =>
					work(from + i + 1)
				)
			});
		};
		const [{ id }] = await db
			.insert(searchJobs)
			.values({ projectId, type: 'topic', query: 'biorefinery', screeningMode: 'ai' })
			.returning();
		const job = async () => (await db.select().from(searchJobs).where(eq(searchJobs.id, id)))[0];
		const found = () => db.select().from(papers).where(eq(papers.projectId, projectId));
		return { projectId, id, job, found };
	}

	it('stops while screening, keeps every decision made, and continues without paying twice', async () => {
		const { id, job, found } = await setUp('Screening', 60);
		// Two batches fit: a batch is held at about $0.35 and costs $0.028.
		await cap(0.4);
		await runSearchJob(id);

		expect(await job()).toMatchObject({ status: 'stopped', stopReason: 'cap', error: null });
		expect((await job()).statusMessage).toBe(
			'Stopped at your spending cap of $0.40 a month. Everything found so far is saved, and you can continue from here.'
		);
		const afterStop = await found();
		expect(afterStop).toHaveLength(60);
		const decided = afterStop.filter((p) => p.isRelevant !== null).length;
		expect(decided).toBeGreaterThan(0);
		expect(decided).toBeLessThan(60);
		expect((await job()).spentMicros).toBe(charged);

		const before = answers;
		await cap(50);
		await runSearchJob(id);
		expect(await job()).toMatchObject({ status: 'completed', stopReason: null });
		// The batches left, then two calls for each of the 60 papers: nothing is done again.
		expect(answers - before).toBe((60 - decided) / 15 + 120);
		expect((await job()).spentMicros).toBe(charged);
		expect(await spentMicros()).toBe(charged);
	});

	it('stops while reading details without losing or repeating a paid answer', async () => {
		const { projectId, id, job, found } = await setUp('Details', 30);
		let stoppedHalfway = 0;
		// Each run gets room for one call more than the last, so some stop between a paper's two calls.
		for (let run = 0; run < 12 && (await job()).status !== 'completed'; run++) {
			const usd = charged / 1e6 + 0.4 + run * 0.028;
			await cap(usd);
			await runSearchJob(id);
			expect(charged).toBeLessThanOrEqual(usd * 1e6);
			// Every paid answer is on its paper already: two batches of screening, then details and tags.
			const rows = await found();
			const read = rows.filter((p) => p.summary !== null).length;
			const halfway = rows.filter((p) => p.needsDimensions).length;
			expect(answers).toBe(2 + read + (read - halfway));
			stoppedHalfway += halfway;
		}
		expect(stoppedHalfway).toBeGreaterThan(0);
		expect((await job()).status).toBe('completed');
		expect(answers).toBe(2 + 30 * 2);
		expect((await found()).every((p) => p.summary === 'A summary' && !p.needsDimensions)).toBe(true);
		const tags = await db
			.select({ id: analysisTags.id })
			.from(analysisTags)
			.innerJoin(papers, eq(papers.id, analysisTags.paperId))
			.where(eq(papers.projectId, projectId));
		expect(tags).toHaveLength(30);
	});

	it('doesn’t begin a search the cap would stop at once, and can finish it without AI', async () => {
		const { id, job, found } = await setUp('Nothing left', 10);
		await cap(0.01);
		const requests = vi.fn(openAlex);
		openAlex = requests;
		await runSearchJob(id);
		expect(await job()).toMatchObject({ status: 'stopped', stopReason: 'cap' });
		expect(requests).not.toHaveBeenCalled();

		await db.update(searchJobs).set({ screeningMode: 'none' }).where(eq(searchJobs.id, id));
		await runSearchJob(id);
		expect((await job()).status).toBe('completed');
		expect((await found()).map((p) => p.isRelevant)).toEqual(Array(10).fill(null));
		expect(answers).toBe(0);
	});

	it('keeps the pages it already had when OpenAlex breaks off, and finishes later', async () => {
		const { id, job, found } = await setUp('Cut off', 250);
		const serve = openAlex;
		openAlex = (url) =>
			Number(url.searchParams.get('page') ?? 1) < 3
				? serve(url)
				: Response.json({ message: 'budget' }, { status: 429, headers: { 'retry-after': '9999' } });
		await runSearchJob(id);
		expect((await job()).status).toBe('failed');
		expect((await job()).error).toContain('allowance');
		expect(await found()).toHaveLength(200);

		openAlex = serve;
		await db.update(searchJobs).set({ screeningMode: 'none' }).where(eq(searchJobs.id, id));
		await runSearchJob(id);
		expect(await job()).toMatchObject({ status: 'completed', totalFound: 250 });
		expect(await found()).toHaveLength(250);
		expect(await db.select().from(jobWorksCache).where(eq(jobWorksCache.jobId, id))).toHaveLength(0);
	});

	it('leaves papers a person already decided on alone', async () => {
		const projectId = await createProject('Manual');
		await insertPaper(projectId, { title: 'Kept', isRelevant: true, relevanceSource: 'manual' });
		await insertPaper(projectId, { title: 'Open' });
		const [{ id }] = await db
			.insert(searchJobs)
			.values({ projectId, type: 'ai_screening', query: '', screeningMode: 'ai' })
			.returning();
		await cap(0.2);
		await runSearchJob(id);
		const rows = await db.select().from(papers).where(eq(papers.projectId, projectId));
		expect(rows.find((p) => p.title === 'Kept')).toMatchObject({ relevanceSource: 'manual' });
	});
});
