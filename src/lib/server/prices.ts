/**
 * What each AI model costs.
 *
 * Providers report tokens, not money, so ResearchQ needs their prices. In order:
 *
 *   1. a price a person typed in (Spending page)
 *   2. published prices: the table below, copied from the providers' own price
 *      pages, and a public price list that is fetched once a day. Where both know
 *      a model and disagree, the higher one counts, so a spending cap still holds
 *      when one of them is out of date.
 *
 * A model nobody knows the price of is reported as such, never as free.
 */
import { env } from '$env/dynamic/private';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { AiProvider } from '$lib/settings';
import type { ModelPrice, PriceSource } from '$lib/spending';
import { db } from './db';
import { chunk } from './db/helpers';
import { appSettings, modelPrices } from './db/schema';

// ─── Built-in prices ───────────────────────────────────────────────

const price = (
	input: number,
	output: number,
	cacheRead: number,
	extra: Partial<ModelPrice> = {}
): ModelPrice => ({ input, output, cacheRead, ...extra });

const claude = (input: number, output: number, cacheRead: number) =>
	price(input, output, cacheRead, { cacheWrite: input * 1.25 });

/** OpenAI charges double for input and half as much again for output on prompts above 272,000 tokens. */
const gpt = (input: number, output: number, cacheRead: number, cacheWrite = input) =>
	price(input, output, cacheRead, {
		cacheWrite,
		long: {
			above: 271_999,
			input: input * 2,
			output: output * 1.5,
			cacheRead: cacheRead * 2,
			cacheWrite: cacheWrite * 2
		}
	});

/**
 * Read on 15 December 2026 from platform.claude.com/docs/en/about-claude/pricing,
 * ai.google.dev/gemini-api/docs/pricing and developers.openai.com/api/docs/pricing.
 */
const PUBLISHED: Record<string, ModelPrice> = {
	'anthropic/claude-fable-5-2': claude(8, 40, 0.2),
	'anthropic/claude-mythos-5-2': claude(8, 40, 0.2),
	'anthropic/claude-fable-5-1': claude(10, 50, 0.25),
	'anthropic/claude-mythos-5-1': claude(10, 50, 0.25),
	'anthropic/claude-fable-5': claude(10, 50, 1),
	'anthropic/claude-mythos-5': claude(10, 50, 1),
	'anthropic/claude-opus-5-5': claude(4, 20, 0.2),
	'anthropic/claude-opus-5': claude(5, 25, 0.5),
	'anthropic/claude-opus-4-8': claude(5, 25, 0.5),
	'anthropic/claude-opus-4-7': claude(5, 25, 0.5),
	'anthropic/claude-opus-4-6': claude(5, 25, 0.5),
	'anthropic/claude-opus-4-5': claude(5, 25, 0.5),
	'anthropic/claude-sonnet-5-5': claude(2, 10, 0.1),
	'anthropic/claude-sonnet-5': claude(2, 10, 0.2),
	'anthropic/claude-sonnet-4-6': claude(3, 15, 0.3),
	'anthropic/claude-sonnet-4-5': claude(3, 15, 0.3),
	'anthropic/claude-haiku-5-5': {
		...claude(0.1, 0.5, 0.01),
		long: { above: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 }
	},
	'anthropic/claude-haiku-4-5': claude(1, 5, 0.1),

	'google/gemini-4-carbon': price(4, 20, 0.2),
	'google/gemini-4-argon': price(4, 20, 0.2),
	'google/gemini-4-neon': price(3, 15, 0.15),
	'google/gemini-4-hydrogen': price(1.5, 7.5, 0.075),
	'google/gemini-3-8-flash': price(0.75, 3.75, 0.075),
	'google/gemini-3-6-flash': price(0.75, 3.75, 0.075),
	'google/gemini-3-5-flash-lite': price(0.3, 2.5, 0.03),
	'google/gemini-3-1-flash-lite': price(0.25, 1.5, 0.025),
	'google/gemini-3-1-pro': price(2, 12, 0.2, {
		long: { above: 200_000, input: 4, output: 18, cacheRead: 0.4 }
	}),

	'openai/gpt-6-3-astra': gpt(8, 40, 0.4, 10),
	'openai/gpt-6-2-astra': gpt(8, 40, 0.4, 10),
	'openai/gpt-6-2-sol': gpt(2, 10, 0.1, 2.5),
	'openai/gpt-6-1-sol': gpt(2, 10, 0.1, 2.5),
	'openai/gpt-6-1-terra': gpt(1, 5, 0.05, 1.25),
	'openai/gpt-6-astra': gpt(10, 50, 1, 12.5),
	'openai/gpt-6-sol': gpt(2, 10, 0.2, 2.5),
	'openai/gpt-6-luna': gpt(0.1, 0.5, 0.01, 0.125),
	'openai/gpt-5-6-sol': gpt(5, 30, 0.5, 6.25),
	'openai/gpt-5-6-terra': gpt(2, 12, 0.2, 2.5),
	'openai/gpt-5-6-luna': gpt(0.2, 1.2, 0.02, 0.25),
	'openai/gpt-5-5': gpt(5, 30, 0.5),
	'openai/gpt-5-5-pro': gpt(30, 180, 30),
	'openai/gpt-5-4': gpt(2.5, 15, 0.25),
	'openai/gpt-5-4-pro': gpt(30, 180, 30),
	'openai/gpt-5-4-mini': price(0.75, 4.5, 0.075),
	'openai/gpt-5-4-nano': price(0.2, 1.25, 0.02),
	'openai/gpt-5-2': price(1.75, 14, 0.175),
	'openai/gpt-5-2-pro': price(21, 168, 21),
	'openai/gpt-5-1': price(1.25, 10, 0.125),
	'openai/gpt-4-1': price(2, 8, 0.5),
	'openai/gpt-4-1-mini': price(0.4, 1.6, 0.1),
	'openai/gpt-4o': price(2.5, 10, 1.25, { maxOutput: 16_384 }),
	'openai/gpt-4o-mini': price(0.15, 0.6, 0.075, { maxOutput: 16_384 })
};

/** Increases the providers have announced, by the day they start. */
const ANNOUNCED: { from: string; models: Record<string, ModelPrice> }[] = [
	{
		from: '2027-01-01',
		models: {
			'google/gemini-3-8-flash': price(1.5, 7.5, 0.15),
			'google/gemini-3-6-flash': price(1.5, 7.5, 0.15)
		}
	}
];

function publishedPrice(key: string, today: string): ModelPrice | null {
	const changed = ANNOUNCED.filter((c) => c.from <= today && c.models[key]).at(-1);
	return changed?.models[key] ?? PUBLISHED[key] ?? null;
}

// ─── Model names ───────────────────────────────────────────────────

/**
 * One spelling for the many a model has: dated snapshots, dots or dashes, and
 * the "google/" prefix the gateway uses. "claude-haiku-4-5-20251001" and
 * "claude-haiku-4.5" are both "anthropic/claude-haiku-4-5".
 */
export function priceKey(provider: AiProvider, model: string): string {
	const id = model
		.trim()
		.toLowerCase()
		.replace(/-(\d{8}|\d{4}-\d{2}-\d{2})$/, '')
		.replace(/-preview(-.*)?$/, '')
		.replace(/\./g, '-');
	return provider === 'gateway' ? id : `${provider}/${id.replace(/^[^/]+\//, '')}`;
}

// ─── The public price list ─────────────────────────────────────────

/** Vercel's list of models and prices: public, no key, and covers every provider ResearchQ supports. */
const PRICE_LIST_URL = 'https://ai-gateway.vercel.sh/v1/models';
const MAX_AGE_MS = 24 * 3600_000;
const RETRY_MS = 3600_000;

// Not plain coercion, which would read a missing price (null) as free.
const number = z
	.union([z.string().min(1), z.number()])
	.transform(Number)
	.pipe(z.number().nonnegative());
const tiers = z.array(z.object({ cost: number, min: number.optional() })).optional();
const listedModel = z.object({
	id: z.string(),
	type: z.literal('language'),
	max_tokens: z.number().positive().optional(),
	pricing: z.object({
		input: number,
		output: number,
		input_cache_read: number.optional(),
		input_cache_write: number.optional(),
		input_tiers: tiers,
		output_tiers: tiers
	})
});

const perMillion = (usd: number) => Number((usd * 1e6).toFixed(6));

/** Reads the models whose price is stated plainly, and skips the rest. */
export function parsePriceList(body: unknown): Map<string, ModelPrice> {
	const list = z.object({ data: z.array(z.unknown()) }).parse(body).data;
	const prices = new Map<string, ModelPrice>();
	for (const entry of list) {
		const parsed = listedModel.safeParse(entry);
		if (!parsed.success) continue;
		const { id, max_tokens, pricing } = parsed.data;
		// The dearest rate above the first step, so a model with several steps is never undercounted.
		const steps = pricing.input_tiers?.slice(1) ?? [];
		const outputs = pricing.output_tiers?.slice(1) ?? [];
		const above = Math.min(...[...steps, ...outputs].map((s) => s.min ?? 0)) - 1;
		prices.set(priceKey('gateway', id), {
			input: perMillion(pricing.input),
			output: perMillion(pricing.output),
			cacheRead: perMillion(pricing.input_cache_read ?? pricing.input),
			cacheWrite: perMillion(pricing.input_cache_write ?? pricing.input),
			...(steps.length + outputs.length > 0
				? {
						long: {
							above: Math.max(0, above),
							input: perMillion(Math.max(pricing.input, ...steps.map((s) => s.cost))),
							output: perMillion(Math.max(pricing.output, ...outputs.map((s) => s.cost)))
						}
					}
				: {}),
			...(max_tokens ? { maxOutput: max_tokens } : {})
		});
	}
	return prices;
}

let nextCheck = 0;
let checking: Promise<void> | null = null;

async function fetchPriceList(): Promise<void> {
	const [newest] = await db
		.select({ at: modelPrices.fetchedAt })
		.from(modelPrices)
		.orderBy(desc(modelPrices.fetchedAt))
		.limit(1);
	const age = newest ? Date.now() - Date.parse(newest.at) : Infinity;
	if (age < MAX_AGE_MS) {
		nextCheck = Date.now() + MAX_AGE_MS - age;
		return;
	}

	// Unless this works, try again in an hour and keep using what is known.
	nextCheck = Date.now() + RETRY_MS;
	const res = await fetch(PRICE_LIST_URL, { signal: AbortSignal.timeout(10_000) });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	const prices = parsePriceList(await res.json());
	if (prices.size < 20) throw new Error('the list looks incomplete');

	const fetchedAt = new Date().toISOString();
	for (const rows of chunk([...prices], 100)) {
		for (const [model, value] of rows) {
			const set = { price: JSON.stringify(value), fetchedAt };
			await db
				.insert(modelPrices)
				.values({ model, ...set })
				.onConflictDoUpdate({ target: modelPrices.model, set });
		}
	}
	nextCheck = Date.now() + MAX_AGE_MS;
}

/** Updates the price list if it is more than a day old. Never throws: old prices beat no prices. */
export function refreshPrices(): Promise<void> {
	// For installations without internet access, and tests.
	if (env.PRICE_LIST === 'off' || Date.now() < nextCheck) return checking ?? Promise.resolve();
	checking ??= fetchPriceList()
		.catch((err) =>
			console.warn(
				'[prices] Could not update the price list:',
				err instanceof Error ? err.message : err
			)
		)
		.finally(() => (checking = null));
	return checking;
}

async function listedPrice(key: string): Promise<ModelPrice | null> {
	const [row] = await db.select().from(modelPrices).where(eq(modelPrices.model, key)).limit(1);
	return row ? (JSON.parse(row.price) as ModelPrice) : null;
}

// ─── Prices typed in by a person ───────────────────────────────────

const ownKey = (key: string) => `price.${key}`;

export async function saveOwnPrice(
	provider: AiProvider,
	model: string,
	value: { input: number; output: number } | null
): Promise<void> {
	const key = ownKey(priceKey(provider, model));
	if (!value) {
		await db.delete(appSettings).where(eq(appSettings.key, key));
		return;
	}
	const row = { value: JSON.stringify(value), updatedAt: new Date().toISOString() };
	await db
		.insert(appSettings)
		.values({ key, ...row })
		.onConflictDoUpdate({ target: appSettings.key, set: row });
}

async function ownPrice(key: string): Promise<ModelPrice | null> {
	const [row] = await db
		.select({ value: appSettings.value })
		.from(appSettings)
		.where(eq(appSettings.key, ownKey(key)))
		.limit(1);
	return row ? (JSON.parse(row.value) as ModelPrice) : null;
}

// ─── Looking a price up ────────────────────────────────────────────

export interface KnownPrice {
	price: ModelPrice;
	source: PriceSource;
}

/**
 * A model's price, or null if nobody knows it. With `wait: false` it answers from
 * what is already here, for pages that must not depend on another site.
 */
export async function findPrice(
	provider: AiProvider,
	model: string,
	{ wait = true } = {}
): Promise<KnownPrice | null> {
	const key = priceKey(provider, model);
	const own = await ownPrice(key);
	if (own) return { price: own, source: 'yours' };

	const published =
		provider === 'gateway' ? null : publishedPrice(key, new Date().toISOString().slice(0, 10));
	let listed = await listedPrice(key);
	const refresh = refreshPrices();
	if (wait && !published && !listed) {
		// Worth waiting for: this may be a model released since the last update.
		await refresh;
		listed = await listedPrice(key);
	}
	// A direct provider's model listed at $0 is a gateway promotion, not its price.
	if (listed && provider !== 'gateway' && listed.input + listed.output === 0) listed = null;

	const known = [published, listed].filter((p) => p !== null);
	if (known.length === 0) return null;
	const total = (p: ModelPrice) => p.input + p.output;
	const highest = known.reduce((a, b) => (total(b) > total(a) ? b : a));
	const maxOutput = published?.maxOutput ?? listed?.maxOutput;
	return {
		price: { ...highest, ...(maxOutput ? { maxOutput } : {}) },
		source: 'published'
	};
}

// ─── Arithmetic ────────────────────────────────────────────────────

export interface TokenUse {
	/** Input tokens that were neither read from nor written to a cache. */
	input: number;
	cacheRead?: number;
	cacheWrite?: number;
	/** Includes thinking, which every provider bills as output. */
	output: number;
}

/**
 * Cost in millionths of a dollar, rounded up. Dollars per million tokens times
 * tokens is already millionths, so whole numbers stay exact.
 */
export function costInMicros(price: ModelPrice, use: TokenUse): number {
	const { input, cacheRead = 0, cacheWrite = 0, output } = use;
	const isLong = price.long && input + cacheRead + cacheWrite > price.long.above;
	const rate = isLong ? price.long! : price;
	const micros =
		input * rate.input +
		cacheRead * (rate.cacheRead ?? rate.input) +
		cacheWrite * (rate.cacheWrite ?? rate.input) +
		output * rate.output;
	return Math.max(0, Math.ceil(micros - 1e-6));
}

/** The most a call can cost: every input token at the dearest input rate, and the longest answer. */
export function worstCaseMicros(
	price: ModelPrice,
	inputTokens: number,
	outputTokens: number
): number {
	const dearest = (p: { input: number; output: number; cacheWrite?: number }) => ({
		input: Math.max(p.input, p.cacheWrite ?? 0),
		output: p.output
	});
	return costInMicros(
		{
			...dearest(price),
			...(price.long ? { long: { above: price.long.above, ...dearest(price.long) } } : {})
		},
		{ input: inputTokens, output: outputTokens }
	);
}
