import { json } from '@sveltejs/kit';
import { z } from 'zod';
import {
	addSearches,
	getPlanView,
	PlanError,
	removeSearch,
	updateSearch
} from '$lib/server/search-plan';
import type { PlanSearchInput } from '$lib/search-plan';
import type { RequestHandler } from './$types';

const fail = (error: string, status = 400) => json({ error }, { status });

async function answer(run: () => Promise<unknown>): Promise<Response> {
	try {
		return json(await run());
	} catch (err) {
		if (err instanceof PlanError) return fail(err.message, err.status);
		throw err;
	}
}

const searchId = z.object({ searchId: z.string().min(1, 'searchId is required') });

/** Adds searches at the end of the plan. Body: { searches: [{ query, label?, maxResults?, dateFrom?, dateTo?, note? }] } */
export const POST: RequestHandler = async ({ params, request }) => {
	const body = await request.json().catch(() => null);
	const searches: unknown = Array.isArray(body?.searches) ? body.searches : body ? [body] : [];
	if (!Array.isArray(searches) || searches.length === 0) return fail('Send at least one search.');
	if (searches.length > 100) return fail('At most 100 searches can be added at once.');
	return answer(async () => {
		const result = await addSearches(params.id, searches as PlanSearchInput[]);
		return { ...result, plan: await getPlanView(params.id) };
	});
};

/** Changes one search, or moves it: { searchId, label?, query?, maxResults?, dateFrom?, dateTo?, note?, move?: 'up' | 'down' } */
export const PATCH: RequestHandler = async ({ params, request }) => {
	const body = await request.json().catch(() => null);
	const parsed = searchId.safeParse(body);
	if (!parsed.success) return fail(parsed.error.issues[0].message);
	const { searchId: id, ...patch } = body;
	return answer(async () => {
		await updateSearch(params.id, id, patch);
		return getPlanView(params.id);
	});
};

/** Takes a search out of the plan. Body: { searchId } */
export const DELETE: RequestHandler = async ({ params, request }) => {
	const parsed = searchId.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return fail(parsed.error.issues[0].message);
	return answer(async () => {
		await removeSearch(params.id, parsed.data.searchId);
		return getPlanView(params.id);
	});
};
