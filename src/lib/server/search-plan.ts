/**
 * Search plans: a project's searches, run one after another through the job
 * queue, then the reference lists of the papers they included.
 *
 * Where a plan stands is read from its jobs, never kept alongside them, so it
 * survives restarts and crashes: after every job, and at start-up,
 * `advancePlans()` looks at each running plan and starts whatever comes next.
 * A stopped or failed search pauses the plan; continuing picks that same search
 * up from its checkpoint, so nothing is searched or paid for twice.
 */
import { and, asc, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { isFinished, SCREENING_MODES } from '$lib/search-jobs';
import {
	PLAN_MAX_RESULTS,
	type PlanRun,
	type PlanSearch,
	type PlanSearchInput,
	type PlanSettings,
	type PlanStatus,
	type PlanView,
	type SearchCounts
} from '$lib/search-plan';
import { FOLLOW_DIRECTIONS, FOLLOW_LIMITS, type Capabilities } from '$lib/settings';
import { plural } from '$lib/format';
import { db } from './db';
import { numeric } from './db/helpers';
import { papers, projects, searchJobs, searchPlans, searchSteps } from './db/schema';
import { continueJob, jobQueue } from './job-queue';
import { parseTopicTerms, withdrawStop } from './jobs';
import { countTopicMatches } from './openalex';
import { getCapabilities, isAiAvailable } from './settings';
import { assertRoomForAi, spendingFor } from './spending';

type PlanRow = typeof searchPlans.$inferSelect;
type StepRow = typeof searchSteps.$inferSelect;
type JobRow = typeof searchJobs.$inferSelect;

/** Something the person can fix, with the HTTP status that says so. */
export class PlanError extends Error {
	constructor(
		message: string,
		readonly status: 400 | 404 | 409 = 400
	) {
		super(message);
		this.name = 'PlanError';
	}
}

// ─── One change at a time ──────────────────────────────────────────
// A request and the queue must never both decide to start the next search.

let lock: Promise<unknown> = Promise.resolve();
function exclusive<T>(task: () => Promise<T>): Promise<T> {
	const run = lock.then(task);
	lock = run.catch(() => undefined);
	return run;
}

// ─── Settings ──────────────────────────────────────────────────────

const clamp = ({ min, max }: { min: number; max: number }) =>
	z.coerce.number().transform((n) => Math.min(max, Math.max(min, Math.round(n) || min)));

/** A change to a plan's settings; anything left out stays as it is. */
export const settingsPatchSchema = z.object({
	openAccessOnly: z.boolean().optional(),
	titleAbstractOnly: z.boolean().optional(),
	screening: z.enum(SCREENING_MODES).optional(),
	follow: z
		.object({
			enabled: z.boolean().optional(),
			direction: z.enum(FOLLOW_DIRECTIONS).optional(),
			rounds: clamp(FOLLOW_LIMITS.rounds).optional(),
			perRound: clamp(FOLLOW_LIMITS.perRound).optional(),
			minLinks: clamp(FOLLOW_LIMITS.minLinks).optional()
		})
		.optional()
});
export type PlanSettingsPatch = z.infer<typeof settingsPatchSchema>;

/** New plans start from the defaults in Settings, and keep them even if those change later. */
function defaultSettings(capabilities: Capabilities): PlanSettings {
	return {
		openAccessOnly: capabilities.openAccessByDefault,
		titleAbstractOnly: true,
		screening: capabilities.screenByDefault ? 'ai' : 'none',
		follow: { ...capabilities.follow }
	};
}

function mergeSettings(base: PlanSettings, patch: PlanSettingsPatch): PlanSettings {
	const defined = <T extends object>(o: T | undefined) =>
		Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined)) as Partial<T>;
	return {
		...base,
		...defined({ ...patch, follow: undefined }),
		follow: { ...base.follow, ...defined(patch.follow) }
	};
}

async function settingsOf(plan: PlanRow): Promise<PlanSettings> {
	const defaults = defaultSettings(await getCapabilities());
	let stored: unknown = {};
	try {
		stored = plan.settings ? JSON.parse(plan.settings) : {};
	} catch {
		// unreadable: the defaults apply
	}
	const parsed = settingsPatchSchema.safeParse(stored);
	return mergeSettings(defaults, parsed.success ? parsed.data : {});
}

// ─── Reading ───────────────────────────────────────────────────────

/** The project's plan, made the first time it is asked for. */
async function planOf(projectId: string): Promise<PlanRow> {
	const find = () =>
		db.select().from(searchPlans).where(eq(searchPlans.projectId, projectId)).limit(1);
	const [existing] = await find();
	if (existing) return existing;

	const [project] = await db
		.select({ id: projects.id })
		.from(projects)
		.where(eq(projects.id, projectId))
		.limit(1);
	if (!project) throw new PlanError('Project not found', 404);
	await db
		.insert(searchPlans)
		.values({
			projectId,
			name: 'Search plan',
			settings: JSON.stringify(defaultSettings(await getCapabilities()))
		})
		.onConflictDoNothing();
	const [plan] = await find();
	return plan;
}

const stepsOf = (planId: string) =>
	db
		.select()
		.from(searchSteps)
		.where(eq(searchSteps.planId, planId))
		.orderBy(asc(searchSteps.position), asc(searchSteps.createdAt));

async function jobById(id: string): Promise<JobRow | null> {
	const [job] = await db.select().from(searchJobs).where(eq(searchJobs.id, id)).limit(1);
	return job ?? null;
}

/** The reference following: its first round, then each round that round started. */
async function followChain(firstId: string | null): Promise<JobRow[]> {
	const chain: JobRow[] = [];
	for (let id = firstId; id && chain.length <= FOLLOW_LIMITS.rounds.max; ) {
		const job = await jobById(id);
		if (!job) break;
		chain.push(job);
		const [next] = await db
			.select({ id: searchJobs.id })
			.from(searchJobs)
			.where(eq(searchJobs.parentJobId, id))
			.limit(1);
		id = next?.id ?? null;
	}
	return chain;
}

type PaperCounts = { added: number; included: number; unscreened: number };

/** Papers each job added to the project, and what has been decided about them since. */
async function paperCounts(jobIds: string[]): Promise<Map<string, PaperCounts>> {
	if (jobIds.length === 0) return new Map();
	const rows = await db
		.select({
			jobId: papers.searchJobId,
			added: count(),
			included: numeric(sql`COALESCE(SUM(CASE WHEN ${papers.isRelevant} THEN 1 ELSE 0 END), 0)`),
			unscreened: numeric(
				sql`COALESCE(SUM(CASE WHEN ${papers.isRelevant} IS NULL THEN 1 ELSE 0 END), 0)`
			)
		})
		.from(papers)
		.where(inArray(papers.searchJobId, jobIds))
		.groupBy(papers.searchJobId);
	return new Map(rows.map(({ jobId, ...counts }) => [jobId ?? '', counts]));
}

function toRun(job: JobRow, counts: PaperCounts | undefined): PlanRun {
	const { added = 0, included = 0, unscreened = 0 } = counts ?? {};
	return {
		jobId: job.id,
		status: job.status,
		stopReason: job.stopReason,
		statusMessage: job.statusMessage,
		error: job.error,
		progressPct: job.progressPct,
		found: job.totalFound ?? 0,
		added,
		included,
		excluded: Math.max(0, added - included - unscreened),
		unscreened,
		spentMicros: job.spentMicros,
		createdAt: job.createdAt,
		completedAt: job.completedAt
	};
}

const labelOf = (step: StepRow, index: number) => step.label?.trim() || `Search ${index + 1}`;

export async function getPlanView(projectId: string): Promise<PlanView> {
	const plan = await planOf(projectId);
	const settings = await settingsOf(plan);
	const steps = await stepsOf(plan.id);
	const stepJobIds = steps.flatMap((s) => (s.jobId ? [s.jobId] : []));
	const jobs = stepJobIds.length
		? await db.select().from(searchJobs).where(inArray(searchJobs.id, stepJobIds))
		: [];
	const byId = new Map(jobs.map((j) => [j.id, j]));
	const follow = await followChain(plan.followJobId);
	const counts = await paperCounts([...stepJobIds, ...follow.map((j) => j.id)]);

	const searches: PlanSearch[] = steps.map((step, i) => {
		const job = step.jobId ? byId.get(step.jobId) : undefined;
		return {
			id: step.id,
			label: labelOf(step, i),
			query: step.query,
			maxResults: step.maxResults ?? PLAN_MAX_RESULTS.default,
			dateFrom: step.dateFrom,
			dateTo: step.dateTo,
			note: step.reason,
			position: i,
			counts:
				step.matches != null && step.matchesWithinLimits != null
					? { total: step.matches, withinLimits: step.matchesWithinLimits }
					: null,
			countedAt: step.countedAt,
			run: job ? toRun(job, counts.get(job.id)) : null
		};
	});
	const followRounds = follow.map((j) => toRun(j, counts.get(j.id)));
	const runs = [...searches.flatMap((s) => (s.run ? [s.run] : [])), ...followRounds];
	const sum = (pick: (r: PlanRun) => number) => runs.reduce((n, r) => n + pick(r), 0);

	return {
		id: plan.id,
		status: plan.status as PlanStatus,
		message: plan.message,
		settings,
		searches,
		followRounds,
		totals: {
			found: sum((r) => r.found),
			added: sum((r) => r.added),
			included: sum((r) => r.included),
			unscreened: sum((r) => r.unscreened),
			spentMicros: sum((r) => r.spentMicros)
		}
	};
}

// ─── Running ───────────────────────────────────────────────────────

async function setStatus(planId: string, status: PlanStatus, message: string | null) {
	await db
		.update(searchPlans)
		.set({
			status,
			message,
			completedAt: status === 'done' ? new Date().toISOString() : null
		})
		.where(eq(searchPlans.id, planId));
}

/** A job that should be waiting in the queue is, even after a restart. */
function keepQueued(job: JobRow, resume: boolean) {
	if (resume) withdrawStop(job.id);
	if ((job.status === 'pending' || job.status === 'queued') && !jobQueue.has(job.id)) {
		jobQueue.enqueue(job.id);
	}
}

function stoppedMessage(what: string, job: JobRow): string {
	if (job.status === 'failed') {
		return `${what} failed: ${job.error ?? 'something went wrong'} Press Continue to try again from where it stopped.`;
	}
	if (job.stopReason === 'cap') {
		return `${what} stopped at your spending cap. Everything found so far is saved. Raise the cap on the Spending page, then press Continue.`;
	}
	return `${what} was stopped. Everything found so far is saved. Press Continue to carry on from there.`;
}

async function startSearch(plan: PlanRow, step: StepRow, settings: PlanSettings): Promise<void> {
	const id = crypto.randomUUID();
	await db.insert(searchJobs).values({
		id,
		projectId: plan.projectId,
		type: 'topic',
		query: step.query,
		status: 'pending',
		maxResults: step.maxResults ?? PLAN_MAX_RESULTS.default,
		dateFrom: step.dateFrom,
		dateTo: step.dateTo,
		screeningMode: settings.screening,
		skipRelevanceFilter: settings.screening === 'include_all',
		openAccessOnly: settings.openAccessOnly,
		titleAbstractOnly: settings.titleAbstractOnly
	});
	await db.update(searchSteps).set({ jobId: id }).where(eq(searchSteps.id, step.id));
	// Reference lists followed before this search don't include what it finds, so they are followed again.
	if (plan.followJobId) {
		await db.update(searchPlans).set({ followJobId: null }).where(eq(searchPlans.id, plan.id));
	}
	jobQueue.enqueue(id);
}

async function startFollowing(plan: PlanRow, settings: PlanSettings): Promise<void> {
	const { follow } = settings;
	const id = crypto.randomUUID();
	await db.insert(searchJobs).values({
		id,
		projectId: plan.projectId,
		type: 'follow_references',
		query: 'included',
		status: 'pending',
		screeningMode: settings.screening,
		skipRelevanceFilter: settings.screening === 'include_all',
		openAccessOnly: settings.openAccessOnly,
		round: 1,
		followRounds: follow.rounds - 1,
		followDirection: follow.direction,
		followPerRound: follow.perRound,
		followMinLinks: follow.minLinks
	});
	await db.update(searchPlans).set({ followJobId: id }).where(eq(searchPlans.id, plan.id));
	jobQueue.enqueue(id);
}

const countProjectPapers = async (projectId: string, decided: 'included' | 'unscreened') => {
	const [{ n }] = await db
		.select({ n: count() })
		.from(papers)
		.where(
			and(
				eq(papers.projectId, projectId),
				decided === 'included' ? eq(papers.isRelevant, true) : isNull(papers.isRelevant)
			)
		);
	return n;
};

/**
 * Starts whatever comes next. `resume` is true when a person asked: then a
 * stopped search continues, and following doesn't wait for screening.
 */
async function advance(planId: string, resume: boolean): Promise<void> {
	const [plan] = await db.select().from(searchPlans).where(eq(searchPlans.id, planId)).limit(1);
	if (!plan || (!resume && plan.status !== 'running')) return;
	const settings = await settingsOf(plan);

	// Nothing else starts while reference lists are being followed.
	const chain = await followChain(plan.followJobId);
	const following = chain.find((j) => !isFinished(j.status));
	if (following) return keepQueued(following, resume);

	const steps = await stepsOf(plan.id);
	for (const [i, step] of steps.entries()) {
		const job = step.jobId ? await jobById(step.jobId) : null;
		if (!job) return startSearch(plan, step, settings);
		if (!isFinished(job.status)) return keepQueued(job, resume);
		if (job.status === 'completed') continue;
		if (resume) {
			await continueJob(job.id);
			return;
		}
		return setStatus(plan.id, 'paused', stoppedMessage(`“${labelOf(step, i)}”`, job));
	}

	if (!settings.follow.enabled) return setStatus(plan.id, 'done', null);

	if (chain.length === 0) {
		const unscreened = await countProjectPapers(plan.projectId, 'unscreened');
		if (unscreened > 0 && !resume) {
			return setStatus(
				plan.id,
				'waiting',
				`${plural(unscreened, 'paper')} ${unscreened === 1 ? 'is' : 'are'} waiting to be screened. Reference lists are followed from the papers you include, so screen them first, then press Continue.`
			);
		}
		if ((await countProjectPapers(plan.projectId, 'included')) === 0) {
			return setStatus(
				plan.id,
				'paused',
				'No papers are included yet, so there are no reference lists to follow. Include some, then press Continue.'
			);
		}
		return startFollowing(plan, settings);
	}

	const last = chain[chain.length - 1];
	if (last.status === 'completed') return setStatus(plan.id, 'done', null);
	if (resume) {
		await continueJob(last.id);
		return;
	}
	return setStatus(plan.id, 'paused', stoppedMessage('Following reference lists', last));
}

/** Moves every running plan on. Safe to call at any time, as often as wanted. */
export function advancePlans(): Promise<void> {
	return exclusive(async () => {
		const running = await db
			.select({ id: searchPlans.id })
			.from(searchPlans)
			.where(eq(searchPlans.status, 'running'));
		for (const { id } of running) {
			try {
				await advance(id, false);
			} catch (err) {
				const reason = err instanceof Error ? err.message : String(err);
				console.error(`[plan] Could not continue plan ${id}:`, err);
				await setStatus(id, 'paused', `The next search couldn’t start: ${reason}`);
			}
		}
	});
}

let watching = false;

/** From now on, moves plans on after every job; and once now, for any a restart left behind. */
export function watchPlans(): Promise<void> {
	if (!watching) {
		watching = true;
		jobQueue.onFinished(() => advancePlans());
	}
	return advancePlans();
}

/** Starts the plan, or continues it from where it stopped. */
export async function runPlan(projectId: string): Promise<PlanView> {
	await exclusive(async () => {
		const plan = await planOf(projectId);
		const settings = await settingsOf(plan);
		const steps = await stepsOf(plan.id);
		if (steps.length === 0 && !settings.follow.enabled) {
			throw new PlanError('Add a search to the plan first.');
		}
		// Refuse now rather than start something the cap would stop straight away.
		if (settings.screening === 'ai' && (await isAiAvailable())) await assertRoomForAi();
		await setStatus(plan.id, 'running', null);
		await advance(plan.id, true);
	});
	return getPlanView(projectId);
}

export async function pausePlan(projectId: string): Promise<PlanView> {
	await exclusive(async () => {
		const plan = await planOf(projectId);
		if (plan.status !== 'running' && plan.status !== 'waiting') return;
		await setStatus(
			plan.id,
			'paused',
			'Paused. Everything found so far is saved. Press Continue to carry on from here.'
		);
		const active = await activeJobOf(plan);
		if (active) await jobQueue.stop(active.id);
	});
	return getPlanView(projectId);
}

async function activeJobOf(plan: PlanRow): Promise<JobRow | null> {
	const following = (await followChain(plan.followJobId)).find((j) => !isFinished(j.status));
	if (following) return following;
	for (const step of await stepsOf(plan.id)) {
		const job = step.jobId ? await jobById(step.jobId) : null;
		if (job && !isFinished(job.status)) return job;
	}
	return null;
}

/** Brings a running plan up to date, in case a notice from the queue was missed. */
export async function refreshPlan(projectId: string): Promise<void> {
	const plan = await planOf(projectId);
	if (plan.status === 'running') await exclusive(() => advance(plan.id, false));
}

// ─── Changing ──────────────────────────────────────────────────────

const isoDate = z
	.union([z.literal(''), z.iso.date('Dates must be real dates, written YYYY-MM-DD')])
	.nullish()
	.transform((d) => d || null);

export const searchInputSchema = z.object({
	label: z
		.string()
		.nullish()
		.transform((l) => l?.trim().slice(0, 80) || null),
	query: z
		.string()
		.trim()
		.min(1, 'Every search needs search terms.')
		.max(2000, 'Search terms can be at most 2,000 characters long.'),
	maxResults: z.coerce
		.number()
		.nullish()
		.transform((n) =>
			n == null || Number.isNaN(n)
				? PLAN_MAX_RESULTS.default
				: Math.min(PLAN_MAX_RESULTS.max, Math.max(PLAN_MAX_RESULTS.min, Math.round(n)))
		),
	dateFrom: isoDate,
	dateTo: isoDate,
	note: z
		.string()
		.nullish()
		.transform((n) => n?.trim().slice(0, 600) || null),
	counts: z
		.object({
			total: z.number().int().min(0),
			withinLimits: z.number().int().min(0)
		})
		.nullish()
		.transform((c) => c ?? null)
});
type CleanInput = z.output<typeof searchInputSchema>;

/** Checks a list of searches, all of them before any is saved. */
export function cleanSearches(inputs: PlanSearchInput[]): CleanInput[] {
	return inputs.map((input, i) => {
		// Says which search is wrong: by its name, or its place in a list.
		const label = typeof input?.label === 'string' ? input.label.trim() : '';
		const where = label ? `“${label}”: ` : inputs.length > 1 ? `Search ${i + 1}: ` : '';
		const parsed = searchInputSchema.safeParse(input);
		if (!parsed.success) throw new PlanError(where + parsed.error.issues[0].message);
		if (parsed.data.dateFrom && parsed.data.dateTo && parsed.data.dateFrom > parsed.data.dateTo) {
			throw new PlanError(`${where}The start date is after the end date.`);
		}
		return parsed.data;
	});
}

/** A search's OpenAlex count as stored, or cleared when there is none. */
const countColumns = (counts: SearchCounts | null | undefined) => ({
	matches: counts?.total ?? null,
	matchesWithinLimits: counts?.withinLimits ?? null,
	countedAt: counts ? new Date().toISOString() : null
});

const sameQuery = (a: string) => a.replace(/\s+/g, ' ').trim().toLowerCase();

/** Adds searches at the end. A search already in the plan isn't added twice. */
export async function addSearches(
	projectId: string,
	inputs: PlanSearchInput[]
): Promise<{ added: number; skipped: number }> {
	const clean = cleanSearches(inputs);
	return exclusive(async () => {
		const plan = await planOf(projectId);
		const steps = await stepsOf(plan.id);
		const known = new Set(steps.map((s) => sameQuery(s.query)));
		let position = steps.reduce((max, s) => Math.max(max, s.position + 1), 0);
		let added = 0;
		for (const search of clean) {
			if (known.has(sameQuery(search.query))) continue;
			known.add(sameQuery(search.query));
			await db.insert(searchSteps).values({
				planId: plan.id,
				strategy: 'topic',
				label: search.label ?? `Search ${steps.length + added + 1}`,
				query: search.query,
				maxResults: search.maxResults,
				dateFrom: search.dateFrom,
				dateTo: search.dateTo,
				reason: search.note,
				...countColumns(search.counts),
				position: position++
			});
			added++;
		}
		if (added > 0 && plan.status === 'done') await setStatus(plan.id, 'planning', null);
		return { added, skipped: clean.length - added };
	});
}

async function stepOf(plan: PlanRow, searchId: string): Promise<StepRow> {
	const [step] = await db
		.select()
		.from(searchSteps)
		.where(and(eq(searchSteps.id, searchId), eq(searchSteps.planId, plan.id)))
		.limit(1);
	if (!step) throw new PlanError('This search is no longer in the plan.', 404);
	return step;
}

async function refuseWhileRunning(step: StepRow, doing: string) {
	const job = step.jobId ? await jobById(step.jobId) : null;
	if (job && !isFinished(job.status)) {
		throw new PlanError(`This search is running. Pause the plan before ${doing} it.`, 409);
	}
}

export const searchPatchSchema = searchInputSchema
	.partial()
	.extend({ move: z.enum(['up', 'down']).optional() });

/**
 * Changes a search. A search that has run, and is changed in what it looks
 * for, runs again; the papers it found before stay in the project.
 */
export async function updateSearch(
	projectId: string,
	searchId: string,
	patch: z.input<typeof searchPatchSchema>
): Promise<void> {
	const parsed = searchPatchSchema.safeParse(patch);
	if (!parsed.success) throw new PlanError(parsed.error.issues[0].message);
	const { move, ...given } = parsed.data;
	// Only what was sent changes.
	const fields = Object.fromEntries(
		Object.entries(given).filter(([key]) => key in patch)
	) as Partial<CleanInput>;

	await exclusive(async () => {
		const plan = await planOf(projectId);
		const step = await stepOf(plan, searchId);
		const next = {
			query: fields.query ?? step.query,
			maxResults: fields.maxResults ?? step.maxResults,
			dateFrom: 'dateFrom' in fields ? (fields.dateFrom ?? null) : step.dateFrom,
			dateTo: 'dateTo' in fields ? (fields.dateTo ?? null) : step.dateTo
		};
		if (next.dateFrom && next.dateTo && next.dateFrom > next.dateTo) {
			throw new PlanError('The start date is after the end date.');
		}
		const searchesAnew =
			next.query !== step.query ||
			next.maxResults !== step.maxResults ||
			next.dateFrom !== step.dateFrom ||
			next.dateTo !== step.dateTo;
		if (searchesAnew) await refuseWhileRunning(step, 'changing');
		// A count belongs to the exact terms and dates it was taken for.
		const countsStale =
			next.query !== step.query || next.dateFrom !== step.dateFrom || next.dateTo !== step.dateTo;

		await db
			.update(searchSteps)
			.set({
				...next,
				...('label' in fields ? { label: fields.label ?? step.label } : {}),
				...('note' in fields ? { reason: fields.note ?? null } : {}),
				...(fields.counts ? countColumns(fields.counts) : countsStale ? countColumns(null) : {}),
				...(searchesAnew ? { jobId: null } : {})
			})
			.where(eq(searchSteps.id, step.id));

		if (move) {
			const steps = await stepsOf(plan.id);
			const from = steps.findIndex((s) => s.id === step.id);
			const to = move === 'up' ? from - 1 : from + 1;
			if (to >= 0 && to < steps.length) {
				[steps[from], steps[to]] = [steps[to], steps[from]];
				for (const [position, s] of steps.entries()) {
					if (s.position !== position) {
						await db.update(searchSteps).set({ position }).where(eq(searchSteps.id, s.id));
					}
				}
			}
		}
		if (searchesAnew && plan.status === 'done') await setStatus(plan.id, 'planning', null);
	});
}

/** Takes a search out of the plan. The papers it found stay in the project. */
export async function removeSearch(projectId: string, searchId: string): Promise<void> {
	await exclusive(async () => {
		const plan = await planOf(projectId);
		const step = await stepOf(plan, searchId);
		await refuseWhileRunning(step, 'removing');
		await db.delete(searchSteps).where(eq(searchSteps.id, step.id));
	});
}

export async function updateSettings(projectId: string, patch: PlanSettingsPatch): Promise<void> {
	await exclusive(async () => {
		const plan = await planOf(projectId);
		const before = await settingsOf(plan);
		const after = mergeSettings(before, patch);
		await db
			.update(searchPlans)
			.set({ settings: JSON.stringify(after) })
			.where(eq(searchPlans.id, plan.id));
		// Counts were taken under the old limits.
		if (
			after.openAccessOnly !== before.openAccessOnly ||
			after.titleAbstractOnly !== before.titleAbstractOnly
		) {
			await db.update(searchSteps).set(countColumns(null)).where(eq(searchSteps.planId, plan.id));
		}
		// Following switched on after the plan finished: there is something left to do.
		if (plan.status === 'done' && after.follow.enabled && !before.follow.enabled) {
			await setStatus(plan.id, 'planning', null);
		}
	});
}

/** Replaces the plan's settings and adds the searches, e.g. from a protocol file. */
export async function applyToPlan(
	projectId: string,
	settings: PlanSettingsPatch,
	searches: PlanSearchInput[]
): Promise<{ added: number; skipped: number }> {
	cleanSearches(searches);
	await updateSettings(projectId, settings);
	return addSearches(projectId, searches);
}

// ─── Checking a search before it runs ──────────────────────────────

/** How many papers OpenAlex has for a search, with and without the plan's limits. */
export async function countSearch(
	projectId: string,
	input: { query: string; dateFrom?: string | null; dateTo?: string | null }
): Promise<SearchCounts> {
	const terms = parseTopicTerms(input.query ?? '');
	if (terms.length === 0) throw new PlanError('Write some search terms first.');
	const settings = await settingsOf(await planOf(projectId));
	return spendingFor({ projectId }, () =>
		countTopicMatches(terms, {
			titleAbstractOnly: settings.titleAbstractOnly,
			openAccessOnly: settings.openAccessOnly,
			dateFrom: input.dateFrom || null,
			dateTo: input.dateTo || null
		})
	);
}

export { settingsOf as planSettings, planOf as planRowOf };
