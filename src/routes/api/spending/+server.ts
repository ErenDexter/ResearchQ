import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { AI_PROVIDERS } from '$lib/settings';
import { CAP_PERIODS } from '$lib/spending';
import { saveOwnPrice } from '$lib/server/prices';
import { getSpendingReport, priceEarlierCalls, saveCap } from '$lib/server/spending';
import type { RequestHandler } from './$types';

/** What was spent, on what, and how that compares with the cap. `?range=all` covers all time. */
export const GET: RequestHandler = async ({ url }) =>
	json(await getSpendingReport(url.searchParams.get('range') === 'all' ? 'all' : 'month'));

const usd = (what: string) =>
	z
		.number(`${what} must be a number`)
		.min(0, `${what} can’t be negative`)
		.max(1_000_000, `${what} is too large`);

const bodySchema = z
	.strictObject({
		/** null removes the cap. */
		cap: z
			.strictObject({ usd: usd('The cap'), period: z.enum(CAP_PERIODS) })
			.nullable()
			.optional(),
		/** Dollars per million tokens. A null price goes back to the published one. */
		price: z
			.strictObject({
				provider: z.enum(AI_PROVIDERS),
				model: z.string().trim().min(1).max(200),
				value: z.strictObject({ input: usd('A price'), output: usd('A price') }).nullable()
			})
			.optional()
	})
	.refine((body) => body.cap !== undefined || body.price, 'Send a cap or a price');

export const PATCH: RequestHandler = async ({ request, url }) => {
	const body = bodySchema.safeParse(await request.json().catch(() => null));
	if (!body.success) return json({ error: body.error.issues[0].message }, { status: 400 });
	const { cap, price } = body.data;
	if (cap !== undefined) await saveCap(cap);
	if (price) {
		await saveOwnPrice(price.provider, price.model, price.value);
		await priceEarlierCalls(price.provider, price.model);
	}
	return json(await getSpendingReport(url.searchParams.get('range') === 'all' ? 'all' : 'month'));
};
