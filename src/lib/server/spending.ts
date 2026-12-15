/**
 * Keeps track of what ResearchQ spends, and keeps it under the cap.
 *
 * Every call that can cost money goes through here twice:
 *
 *   1. Before it starts, the most it can cost is put on hold. If the cap has no
 *      room for that, the call is never made and SpendingCapError is thrown.
 *   2. Afterwards the hold becomes the real cost, or is dropped if nothing was charged.
 *
 * Because the hold comes first, calls running side by side can't overshoot the cap
 * together. Holds are rows in the database, so a crash in the middle of a call doesn't
 * lose track of it: at the next start it counts at the most it can have cost.
 *
 * Money is counted in whole millionths of a dollar ("micros"), so nothing is lost to rounding.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { and, count, desc, eq, gte, inArray, lt, sql, sum } from 'drizzle-orm';
import { RetryError } from 'ai';
import { AI_PROVIDER_INFO, type AiProvider } from '$lib/settings';
import {
	AI_PURPOSES,
	CAP_PERIOD_LABELS,
	CAP_PERIODS,
	formatUsd,
	purposeLabel,
	SPENT_LABELS,
	type AiPurpose,
	type CapPeriod,
	type OpenAlexPurpose,
	type SpendingCap,
	type SpendingReport,
	type SpendingSummary
} from '$lib/spending';
import { db } from './db';
import { numeric } from './db/helpers';
import { apiUsage, appSettings, projects, searchJobs } from './db/schema';
import { costInMicros, findPrice, priceKey, worstCaseMicros } from './prices';
import { getAiConfig, getOpenAlexConfig } from './settings';
import { getAllowance, noteCall, refreshAllowance, wouldBeCharged } from './openalex-allowance';

const MICROS = 1_000_000;
const toUsd = (micros: number) => micros / MICROS;

// ─── Who is spending ───────────────────────────────────────────────

interface Spender {
	projectId?: string | null;
	jobId?: string | null;
}
const spender = new AsyncLocalStorage<Spender>();

/** Everything `run` spends is put down to this project and search. */
export function spendingFor<T>(who: Spender, run: () => Promise<T>): Promise<T> {
	return spender.run({ ...spender.getStore(), ...who }, run);
}

// ─── The cap ───────────────────────────────────────────────────────

/** A call that wasn't made, because it might have gone over the cap. Nothing was spent on it. */
export class SpendingCapError extends Error {
	constructor(
		message: string,
		/** For a search's record, which is read later: no amounts that go on changing. */
		readonly summary: string = message,
		/** The most the refused call could have cost. Null when its price isn't known. */
		readonly neededUsd: number | null = null
	) {
		super(message);
		this.name = 'SpendingCapError';
	}
}

/** Finds a SpendingCapError inside whatever the AI SDK wrapped it in. */
export function asSpendingCapError(err: unknown): SpendingCapError | null {
	const cause = RetryError.isInstance(err) ? err.lastError : err;
	return cause instanceof SpendingCapError ? cause : null;
}

export async function getCap(): Promise<SpendingCap | null> {
	const rows = await db
		.select()
		.from(appSettings)
		.where(inArray(appSettings.key, ['spending.cap_usd', 'spending.period']));
	const saved = new Map(rows.map((r) => [r.key, r.value]));
	const usd = Number(saved.get('spending.cap_usd'));
	if (!saved.has('spending.cap_usd') || !Number.isFinite(usd)) return null;
	return {
		usd,
		period: CAP_PERIODS.find((p) => p === saved.get('spending.period')) ?? 'month'
	};
}

export async function saveCap(cap: SpendingCap | null): Promise<void> {
	if (!cap) {
		await db.delete(appSettings).where(eq(appSettings.key, 'spending.cap_usd'));
	} else {
		// The period first: a cap must never apply, even briefly, to the wrong one.
		for (const [key, value] of [
			['spending.period', cap.period],
			['spending.cap_usd', String(cap.usd)]
		]) {
			const row = { value, updatedAt: new Date().toISOString() };
			await db
				.insert(appSettings)
				.values({ key, ...row })
				.onConflictDoUpdate({ target: appSettings.key, set: row });
		}
	}
	wakeWaiting();
}

/** First moment of the period, and of the next one. Both null for a cap without an end. */
function periodBounds(
	period: CapPeriod,
	now = new Date()
): { from: string | null; until: string | null } {
	if (period === 'total') return { from: null, until: null };
	const [year, month, day] = [now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()];
	const at = (ms: number) => new Date(ms).toISOString();
	return period === 'day'
		? { from: at(Date.UTC(year, month, day)), until: at(Date.UTC(year, month, day + 1)) }
		: { from: at(Date.UTC(year, month, 1)), until: at(Date.UTC(year, month + 1, 1)) };
}

const total = (column: typeof apiUsage.costMicros | typeof apiUsage.freeMicros) =>
	numeric(sql`COALESCE(${sum(column)}, 0)`);

/** What the period has cost so far, and what calls in progress may still add. */
async function tally(period: CapPeriod): Promise<{ spent: number; held: number }> {
	const { from } = periodBounds(period);
	const rows = await db
		.select({ status: apiUsage.status, micros: total(apiUsage.costMicros) })
		.from(apiUsage)
		.where(from ? gte(apiUsage.createdAt, from) : undefined)
		.groupBy(apiUsage.status);
	const of = (status: string) => rows.find((r) => r.status === status)?.micros ?? 0;
	return { spent: of('done'), held: of('held') };
}

const dateLabel = (iso: string) =>
	new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });

function capReached(cap: SpendingCap, spent: number, needed: number): SpendingCapError {
	const { until } = periodBounds(cap.period);
	const wait = until
		? cap.period === 'day'
			? ', or wait until midnight UTC'
			: `, or wait until ${dateLabel(until)}`
		: '';
	const so =
		spent >= cap.usd * MICROS
			? ''
			: ` The next step could cost up to ${formatUsd(toUsd(needed))}, which is more than is left.`;
	return new SpendingCapError(
		`Your spending cap is reached: ${formatUsd(toUsd(spent))} of ${formatUsd(cap.usd)} spent ${SPENT_LABELS[cap.period]}.${so} Raise the cap on the Spending page${wait}.`,
		`Stopped at your spending cap of ${formatUsd(cap.usd)} ${CAP_PERIOD_LABELS[cap.period]}.`,
		toUsd(needed)
	);
}

// ─── Holding money ─────────────────────────────────────────────────

/** Runs one at a time, so two calls can't both claim the last of the cap. */
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(run: () => Promise<T>): Promise<T> {
	const next = queue.then(run, run);
	queue = next.catch(() => {});
	return next;
}

let waiting: (() => void)[] = [];
function wakeWaiting(): void {
	for (const wake of waiting.splice(0)) wake();
}
/** Until a call in progress finishes, the cap changes, or two seconds have passed. */
const somethingChanges = () =>
	new Promise<void>((resolve) => {
		const timer = setTimeout(resolve, 2000);
		waiting.push(() => {
			clearTimeout(timer);
			resolve();
		});
	});

/** A call should have ended long before this. */
const ABANDONED_AFTER_MS = 30 * 60_000;

interface Charge {
	costMicros: number;
	freeMicros?: number;
	inputTokens?: number;
	outputTokens?: number;
	/** Whether it was charged isn't known, so this is the most it can be. */
	estimated?: boolean;
}

export interface Hold {
	/** Replaces the hold with what the call really cost. */
	settle(charge: Charge): Promise<void>;
	/** The call happened, but what it cost never arrived: count the whole hold. */
	settleUnknown(): Promise<void>;
	/** Nothing was charged. */
	release(): Promise<void>;
}

interface HoldRequest {
	service: string;
	model: string | null;
	purpose: AiPurpose | OpenAlexPurpose;
	micros: number;
	priced?: boolean;
}

/** The bookkeeping must not fail a call that has been paid for, so try hard and then move on. */
async function persist(what: string, write: () => Promise<unknown>): Promise<void> {
	for (let attempt = 1; ; attempt++) {
		try {
			await write();
			return;
		} catch (err) {
			if (attempt >= 4) {
				console.error(`[spending] Could not ${what}; it stays counted at its most:`, err);
				return;
			}
			await new Promise((resolve) => setTimeout(resolve, 100 * 4 ** (attempt - 1)));
		}
	}
}

/** A search's own total always comes from the records, so it can't drift from them. */
async function updateJobTotals(jobIds: string[]): Promise<void> {
	if (jobIds.length === 0) return;
	const totals = await db
		.select({ jobId: apiUsage.jobId, micros: total(apiUsage.costMicros) })
		.from(apiUsage)
		.where(and(inArray(apiUsage.jobId, jobIds), eq(apiUsage.status, 'done')))
		.groupBy(apiUsage.jobId);
	for (const { jobId, micros } of totals) {
		await db.update(searchJobs).set({ spentMicros: micros }).where(eq(searchJobs.id, jobId!));
	}
}

async function record(
	{ service, model, purpose, micros, priced = true }: HoldRequest,
	status: 'held' | 'done',
	freeMicros = 0
): Promise<string> {
	const who = spender.getStore();
	const id = crypto.randomUUID();
	await db.insert(apiUsage).values({
		id,
		createdAt: new Date().toISOString(),
		service,
		model,
		purpose,
		projectId: who?.projectId ?? null,
		jobId: who?.jobId ?? null,
		costMicros: micros,
		freeMicros,
		status,
		priced
	});
	return id;
}

/**
 * Puts the most a call can cost on hold. If the cap would fit it once calls in
 * progress turn out cheaper than their holds, waits for them.
 */
export async function hold(request: HoldRequest): Promise<Hold> {
	let id: string | null = null;
	while (id === null) {
		id = await oneAtATime(async () => {
			const cap = await getCap();
			if (cap) {
				const limit = Math.round(cap.usd * MICROS);
				const { spent, held } = await tally(cap.period);
				if (spent >= limit || spent + request.micros > limit) {
					throw capReached(cap, spent, request.micros);
				}
				if (spent + held + request.micros > limit) return null;
			}
			return record(request, 'held');
		});
		if (id === null) {
			await somethingChanges();
			await settleAbandoned(ABANDONED_AFTER_MS);
		}
	}

	const jobId = spender.getStore()?.jobId;
	const row = eq(apiUsage.id, id);
	const finish = async ({ estimated = false, freeMicros = 0, ...charge }: Charge) => {
		await persist('record a cost', () =>
			db
				.update(apiUsage)
				.set({ ...charge, freeMicros, estimated, status: 'done' })
				.where(row)
		);
		if (jobId) await persist('add up a search', () => updateJobTotals([jobId]));
		wakeWaiting();
	};
	return {
		settle: finish,
		settleUnknown: () => finish({ costMicros: request.micros, estimated: true }),
		release: async () => {
			await persist('drop a hold', () => db.delete(apiUsage).where(row));
			wakeWaiting();
		}
	};
}

/**
 * Holds whose call never reported back, because the server stopped in the middle.
 * The provider may have charged for them, so they count in full, marked as estimates.
 */
export async function settleAbandoned(olderThanMs = 0): Promise<void> {
	const settled = await db
		.update(apiUsage)
		.set({ status: 'done', estimated: true })
		.where(
			and(
				eq(apiUsage.status, 'held'),
				olderThanMs > 0
					? lt(apiUsage.createdAt, new Date(Date.now() - olderThanMs).toISOString())
					: undefined
			)
		)
		.returning({ jobId: apiUsage.jobId });
	if (settled.length === 0) return;
	console.warn(`[spending] ${settled.length} interrupted call(s) counted at the most they can have cost`);
	await updateJobTotals([...new Set(settled.flatMap((s) => s.jobId ?? []))]);
}

// ─── AI calls ──────────────────────────────────────────────────────

const unknownPrice = (model: string) =>
	new SpendingCapError(
		`ResearchQ doesn’t know what “${model}” costs, so it can’t keep to your spending cap. Enter its price on the Spending page, or choose another model in Settings.`
	);

/** Holds the most an AI call can cost. `inputTokens` should be a safe overestimate. */
export async function holdForAi(
	{ provider, model }: { provider: AiProvider; model: string },
	purpose: AiPurpose,
	inputTokens: number,
	maxOutputTokens: number
): Promise<Hold> {
	const known = await findPrice(provider, model);
	if (!known && (await getCap())) throw unknownPrice(model);
	return hold({
		service: provider,
		model,
		purpose,
		micros: known ? worstCaseMicros(known.price, inputTokens, maxOutputTokens) : 0,
		priced: !!known
	});
}

/** What screening one batch of papers can cost at most, for checking ahead. */
const TYPICAL_PROMPT_TOKENS = 15_000;

/**
 * Throws SpendingCapError if there is no room left for even one screening step.
 * Called before starting work, so nothing begins that would stop at once.
 */
export async function assertRoomForAi(options?: { wait: boolean }): Promise<void> {
	const cap = await getCap();
	if (!cap) return;
	const { spent } = await tally(cap.period);
	const config = await getAiConfig();
	let needed = 0;
	if (config) {
		const known = await findPrice(config.provider, config.model, options);
		if (!known) throw unknownPrice(config.model);
		const longest = AI_PURPOSES.screening.maxOutputTokens;
		needed = worstCaseMicros(
			known.price,
			TYPICAL_PROMPT_TOKENS,
			Math.min(longest, known.price.maxOutput ?? longest)
		);
	}
	const limit = Math.round(cap.usd * MICROS);
	if (spent >= limit || spent + needed > limit) {
		throw capReached(cap, spent, needed);
	}
}

/** Works out what calls made before this model's price was known have cost. */
export async function priceEarlierCalls(provider: AiProvider, model: string): Promise<void> {
	const known = await findPrice(provider, model);
	if (!known) return;
	const rows = await db
		.select()
		.from(apiUsage)
		.where(
			and(
				eq(apiUsage.service, provider),
				eq(apiUsage.priced, false),
				eq(apiUsage.status, 'done')
			)
		);
	const same = rows.filter((r) => r.model && priceKey(provider, r.model) === priceKey(provider, model));
	for (const row of same) {
		const costMicros = costInMicros(known.price, {
			input: row.inputTokens,
			output: row.outputTokens
		});
		await db.update(apiUsage).set({ costMicros, priced: true }).where(eq(apiUsage.id, row.id));
	}
	await updateJobTotals([...new Set(same.flatMap((r) => r.jobId ?? []))]);
}

/** Does that for every model whose price has become known since, from the daily price list. */
async function priceAllEarlierCalls(): Promise<void> {
	const models = await db
		.selectDistinct({ provider: apiUsage.service, model: apiUsage.model })
		.from(apiUsage)
		.where(and(eq(apiUsage.priced, false), eq(apiUsage.status, 'done')));
	for (const { provider, model } of models) {
		if (model) await priceEarlierCalls(provider as AiProvider, model);
	}
}

// ─── OpenAlex calls ────────────────────────────────────────────────

export interface OpenAlexCall {
	/** It went through. The response's headers say what it cost, if there are any. */
	done(headers: Headers | null): Promise<void>;
	/** It didn't. `mayBeCharged` when the answer was lost on the way back. */
	failed(mayBeCharged: boolean): Promise<void>;
}

/**
 * Announces an OpenAlex call that lists at `usd`. Calls inside the free daily
 * allowance are only noted. Calls paid from prepaid credit are held against the
 * cap first, and throw SpendingCapError if there is no room.
 */
export async function beginOpenAlexCall(
	apiKey: string | null,
	usd: number,
	purpose: OpenAlexPurpose
): Promise<OpenAlexCall> {
	const key = apiKey ?? '';
	const request = { service: 'openalex', model: null, purpose, micros: Math.round(usd * MICROS) };
	// Whether this call is free only matters for keeping to a cap.
	if (key && usd > 0 && !getAllowance(key) && (await getCap())) await refreshAllowance(key);
	const held = usd > 0 && wouldBeCharged(key, usd) ? await hold(request) : null;

	return {
		async done(headers) {
			const { costUsd, chargedUsd } = noteCall(key, usd, headers);
			const costMicros = Math.round(chargedUsd * MICROS);
			const freeMicros = Math.round(costUsd * MICROS) - costMicros;
			if (held) return held.settle({ costMicros, freeMicros });
			if (costMicros + freeMicros === 0) return;
			await persist('record an OpenAlex call', () =>
				record({ ...request, micros: costMicros }, 'done', freeMicros)
			);
			const jobId = spender.getStore()?.jobId;
			if (jobId && costMicros > 0) {
				await persist('add up a search', () => updateJobTotals([jobId]));
			}
		},
		async failed(mayBeCharged) {
			await (mayBeCharged ? held?.settleUnknown() : held?.release());
		}
	};
}

// ─── What the interface shows ──────────────────────────────────────

export async function getSpendingSummary(): Promise<SpendingSummary> {
	const cap = await getCap();
	const period = cap?.period ?? 'month';
	const { spent } = await tally(period);
	const blocked = cap
		? await assertRoomForAi({ wait: false }).then(
				() => null,
				(err) => {
					const reached = asSpendingCapError(err);
					return reached && { message: reached.message, neededUsd: reached.neededUsd };
				}
			)
		: null;
	return { cap, spentUsd: toUsd(spent), period, resetsAt: periodBounds(period).until, blocked };
}

const REPORT_DAYS = 30;

export async function getSpendingReport(range: 'month' | 'all'): Promise<SpendingReport> {
	await priceAllEarlierCalls();
	const { from } = periodBounds(range === 'month' ? 'month' : 'total');
	const inRange = and(
		eq(apiUsage.status, 'done'),
		from ? gte(apiUsage.createdAt, from) : undefined
	);
	const today = new Date();
	const firstDay = new Date(
		Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - REPORT_DAYS + 1)
	);
	const day = sql<string>`substr(${apiUsage.createdAt}, 1, 10)`;
	const usd = total(apiUsage.costMicros);

	const { apiKey } = await getOpenAlexConfig();
	const [summary, byDay, byPurpose, byProject, byModel, [extra], config] = await Promise.all([
		getSpendingSummary(),
		db
			.select({ day, usd })
			.from(apiUsage)
			.where(and(eq(apiUsage.status, 'done'), gte(apiUsage.createdAt, firstDay.toISOString())))
			.groupBy(day),
		db
			.select({ label: apiUsage.purpose, usd, calls: count() })
			.from(apiUsage)
			.where(inRange)
			.groupBy(apiUsage.purpose)
			.orderBy(desc(usd)),
		db
			.select({ id: apiUsage.projectId, name: projects.name, usd, calls: count() })
			.from(apiUsage)
			.leftJoin(projects, eq(projects.id, apiUsage.projectId))
			.where(inRange)
			.groupBy(apiUsage.projectId, projects.name)
			.orderBy(desc(usd)),
		db
			.select({
				provider: apiUsage.service,
				model: apiUsage.model,
				usd,
				calls: count(),
				inputTokens: numeric(sql`COALESCE(${sum(apiUsage.inputTokens)}, 0)`),
				outputTokens: numeric(sql`COALESCE(${sum(apiUsage.outputTokens)}, 0)`),
				unpricedCalls: numeric(sql`SUM(CASE WHEN ${apiUsage.priced} THEN 0 ELSE 1 END)`)
			})
			.from(apiUsage)
			.where(and(inRange, sql`${apiUsage.model} IS NOT NULL`))
			.groupBy(apiUsage.service, apiUsage.model)
			.orderBy(desc(usd)),
		db
			.select({
				estimated: numeric(
					sql`COALESCE(SUM(CASE WHEN ${apiUsage.estimated} THEN ${apiUsage.costMicros} ELSE 0 END), 0)`
				),
				free: total(apiUsage.freeMicros)
			})
			.from(apiUsage)
			.where(inRange),
		getAiConfig(),
		apiKey ? refreshAllowance(apiKey) : undefined
	]);

	const models: typeof byModel = [...byModel];
	if (config && !models.some((m) => m.provider === config.provider && m.model === config.model)) {
		models.push({
			provider: config.provider,
			model: config.model,
			usd: 0,
			calls: 0,
			inputTokens: 0,
			outputTokens: 0,
			unpricedCalls: 0
		});
	}

	const [{ spent: todayMicros }, { spent: monthMicros }, { spent: totalMicros }] =
		await Promise.all([tally('day'), tally('month'), tally('total')]);
	const spentOn = new Map(byDay.map((d) => [d.day, d.usd]));
	const row = (label: string, r: { usd: number; calls: number }) => ({
		label,
		usd: toUsd(r.usd),
		calls: r.calls
	});

	return {
		summary,
		todayUsd: toUsd(todayMicros),
		monthUsd: toUsd(monthMicros),
		totalUsd: toUsd(totalMicros),
		days: Array.from({ length: REPORT_DAYS }, (_, i) => {
			const date = new Date(firstDay.getTime() + i * 86_400_000).toISOString().slice(0, 10);
			return { date, usd: toUsd(spentOn.get(date) ?? 0) };
		}),
		purposes: byPurpose.map((r) => row(purposeLabel(r.label), r)),
		projects: byProject.map((r) =>
			row(r.name ?? (r.id ? 'A deleted project' : 'No project'), r)
		),
		models: await Promise.all(
			models.map(async (m) => {
				const provider = m.provider as AiProvider;
				const known = await findPrice(provider, m.model!, { wait: false });
				return {
					...m,
					model: m.model!,
					usd: toUsd(m.usd),
					providerLabel: AI_PROVIDER_INFO[provider]?.label ?? provider,
					price: known && {
						input: known.price.input,
						output: known.price.output,
						source: known.source
					},
					current: config?.provider === provider && config.model === m.model
				};
			})
		),
		estimatedUsd: toUsd(extra.estimated),
		openAlex: {
			hasKey: !!apiKey,
			freeUsd: toUsd(extra.free),
			allowance: getAllowance(apiKey ?? '')
		}
	};
}
