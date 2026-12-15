import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_PROVIDER_INFO, AI_PROVIDERS } from '$lib/settings';
import { db } from './db';
import { appSettings, modelPrices } from './db/schema';
import {
	costInMicros,
	findPrice,
	parsePriceList,
	priceKey,
	refreshPrices,
	saveOwnPrice,
	worstCaseMicros
} from './prices';

const listed = (id: string, pricing: object, extra: object = {}) => ({
	id,
	type: 'language',
	pricing,
	...extra
});
const addToList = async (entries: object[]) => {
	for (const [model, price] of parsePriceList({ data: entries })) {
		await db
			.insert(modelPrices)
			.values({ model, price: JSON.stringify(price), fetchedAt: new Date().toISOString() });
	}
};

beforeEach(async () => {
	await db.delete(appSettings);
	await db.delete(modelPrices);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

describe('priceKey', () => {
	it('recognises a model under any of its names', () => {
		for (const name of ['claude-haiku-4-5', 'claude-haiku-4.5', 'claude-haiku-4-5-20251001']) {
			expect(priceKey('anthropic', name)).toBe('anthropic/claude-haiku-4-5');
		}
		expect(priceKey('openai', 'gpt-5.4-nano-2026-03-17')).toBe('openai/gpt-5-4-nano');
		expect(priceKey('google', 'gemini-2.5-flash-preview-09-2025')).toBe('google/gemini-2-5-flash');
		expect(priceKey('gateway', 'google/gemini-3.1-flash-lite')).toBe('google/gemini-3-1-flash-lite');
	});
});

describe('findPrice', () => {
	it('knows every default model without any price list', async () => {
		for (const provider of AI_PROVIDERS.filter((p) => p !== 'gateway')) {
			const known = await findPrice(provider, AI_PROVIDER_INFO[provider].defaultModel);
			expect(known?.price.input, provider).toBeGreaterThan(0);
			expect(known?.price.output, provider).toBeGreaterThan(0);
		}
	});

	it('uses the higher price where its sources disagree, so a cap still holds', async () => {
		await addToList([
			listed('openai/gpt-5.6-sol', { input: '0.000004', output: '0.00002' }),
			listed('anthropic/claude-haiku-5.5', { input: '0.0000002', output: '0.000001' })
		]);
		expect((await findPrice('openai', 'gpt-5.6-sol'))?.price).toMatchObject({ input: 5, output: 30 });
		expect((await findPrice('anthropic', 'claude-haiku-5-5'))?.price).toMatchObject({
			input: 0.2,
			output: 1
		});
	});

	it('applies an announced increase from the day it starts', async () => {
		vi.useFakeTimers({ now: new Date('2026-12-31T23:00:00Z'), toFake: ['Date'] });
		expect((await findPrice('google', 'gemini-3.8-flash'))?.price.input).toBe(0.75);
		vi.setSystemTime(new Date('2027-01-01T00:00:00Z'));
		expect((await findPrice('google', 'gemini-3.8-flash'))?.price.input).toBe(1.5);
	});

	it('lets a person set the price, also to zero, and go back', async () => {
		await saveOwnPrice('google', 'gemini-3.1-flash-lite', { input: 0, output: 0 });
		expect(await findPrice('google', 'gemini-3.1-flash-lite')).toMatchObject({
			source: 'yours',
			price: { input: 0, output: 0 }
		});
		await saveOwnPrice('google', 'gemini-3.1-flash-lite', null);
		expect((await findPrice('google', 'gemini-3.1-flash-lite'))?.source).toBe('published');
	});

	it('says so when it doesn’t know, instead of assuming a model is free', async () => {
		expect(await findPrice('openai', 'gpt-99-nova')).toBeNull();
		await addToList([listed('openai/gpt-99-nova', { input: '0', output: '0' })]);
		expect(await findPrice('openai', 'gpt-99-nova')).toBeNull();
	});
});

describe('the price list', () => {
	it('reads plain and stepped prices, and skips what it can’t read', () => {
		const prices = parsePriceList({
			data: [
				listed(
					'anthropic/claude-haiku-5.5',
					{
						input: '0.0000001',
						output: '0.0000005',
						input_cache_read: '0.00000001',
						input_tiers: [
							{ cost: '0.0000001', min: 0, max: 100001 },
							{ cost: '0.0000005', min: 100001 }
						],
						output_tiers: [
							{ cost: '0.0000005', min: 0, max: 100001 },
							{ cost: '0.0000025', min: 100001 }
						]
					},
					{ max_tokens: 128000 }
				),
				listed('x/no-price', {}),
				listed('x/null-price', { input: null, output: null }),
				{ id: 'x/picture', type: 'image', pricing: { input: '1', output: '1' } },
				'nonsense'
			]
		});
		expect([...prices.keys()]).toEqual(['anthropic/claude-haiku-5-5']);
		expect(prices.get('anthropic/claude-haiku-5-5')).toEqual({
			input: 0.1,
			output: 0.5,
			cacheRead: 0.01,
			cacheWrite: 0.1,
			long: { above: 100_000, input: 0.5, output: 2.5 },
			maxOutput: 128_000
		});
	});

	it('is fetched when needed, at most once a day, and survives the site being down', async () => {
		vi.stubEnv('PRICE_LIST', '');
		const models = Array.from({ length: 30 }, (_, i) =>
			listed(`openai/new-${i}`, { input: '0.000001', output: '0.000002' })
		);
		const fetchMock = vi.fn(async () => Response.json({ data: models }));
		vi.stubGlobal('fetch', fetchMock);

		vi.useFakeTimers({ now: new Date('2030-01-01T00:00:00Z'), toFake: ['Date'] });
		const [a, b] = await Promise.all([findPrice('openai', 'new-1'), findPrice('openai', 'new-2')]);
		expect([a?.price.input, b?.price.input]).toEqual([1, 1]);
		await findPrice('openai', 'never-heard-of-it');
		expect(fetchMock).toHaveBeenCalledTimes(1);

		// A day later the site is down: the old prices stay, and it isn't asked again at once.
		vi.setSystemTime(new Date('2030-01-02T01:00:00Z'));
		fetchMock.mockRejectedValue(new TypeError('fetch failed'));
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		await refreshPrices();
		await refreshPrices();
		expect((await findPrice('openai', 'new-1'))?.price.input).toBe(1);
		expect(fetchMock).toHaveBeenCalledTimes(2);

		// A broken answer must not replace good prices either.
		vi.setSystemTime(new Date('2030-01-02T03:00:00Z'));
		fetchMock.mockResolvedValue(Response.json({ data: [] }));
		await refreshPrices();
		expect((await findPrice('openai', 'new-1'))?.price.input).toBe(1);
		vi.restoreAllMocks();
	});

	it('never makes a page wait for it', async () => {
		vi.stubEnv('PRICE_LIST', '');
		vi.useFakeTimers({ now: new Date('2031-01-01T00:00:00Z'), toFake: ['Date'] });
		vi.stubGlobal('fetch', () => new Promise(() => {}));
		expect(await findPrice('openai', 'gpt-99-nova', { wait: false })).toBeNull();
	});
});

describe('costInMicros', () => {
	it('is exact, and charges the long rate only above the threshold', async () => {
		const { price } = (await findPrice('anthropic', 'claude-haiku-5-5'))!;
		// $0.10 and $0.50 per million tokens
		expect(costInMicros(price, { input: 1_000_000 / 10, output: 1_000_000 })).toBe(510_000);
		expect(costInMicros(price, { input: 100_000, output: 0 })).toBe(10_000);
		expect(costInMicros(price, { input: 100_001, output: 0 })).toBe(50_001);
		// The threshold looks at the whole prompt, cached parts included.
		expect(costInMicros(price, { input: 1, cacheRead: 100_000, output: 0 })).toBe(5001);
		expect(costInMicros(price, { input: 1, output: 0 })).toBe(1);
		expect(costInMicros(price, { input: 0, output: 0 })).toBe(0);
	});

	it('is never above the worst case', async () => {
		for (const [provider, model] of [
			['anthropic', 'claude-haiku-5-5'],
			['openai', 'gpt-5.6-luna'],
			['google', 'gemini-3.1-pro-preview']
		] as const) {
			const { price } = (await findPrice(provider, model))!;
			for (const tokens of [10, 99_999, 250_000, 400_000]) {
				const worst = worstCaseMicros(price, tokens, 5000);
				for (const use of [
					{ input: tokens, output: 5000 },
					{ input: 0, cacheWrite: tokens, output: 5000 },
					{ input: 0, cacheRead: tokens, output: 100 }
				]) {
					expect(costInMicros(price, use)).toBeLessThanOrEqual(worst);
				}
			}
		}
	});
});
