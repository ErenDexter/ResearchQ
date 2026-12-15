import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { aiErrorStatus, describeAiError } from '$lib/server/llm';
import { OpenAlexError } from '$lib/server/openalex';
import { draftSearches, suggestSearches } from '$lib/server/plan-suggestions';
import {
	countSearch,
	getPlanView,
	pausePlan,
	PlanError,
	refreshPlan,
	runPlan,
	settingsPatchSchema,
	updateSettings
} from '$lib/server/search-plan';
import { isAiAvailable } from '$lib/server/settings';
import { asSpendingCapError, spendingFor } from '$lib/server/spending';
import type { RequestHandler } from './$types';

const fail = (error: string, status = 400) => json({ error }, { status });

/** Answers what a person can fix with a message, and lets anything else surface as a server error. */
async function answer(run: () => Promise<unknown>): Promise<Response> {
	try {
		return json(await run());
	} catch (err) {
		if (err instanceof PlanError) return fail(err.message, err.status);
		const cap = asSpendingCapError(err);
		if (cap) return fail(cap.message, 409);
		throw err;
	}
}

/** The plan, with where each search stands. */
export const GET: RequestHandler = ({ params }) =>
	answer(async () => {
		await refreshPlan(params.id);
		return getPlanView(params.id);
	});

/** Changes the settings every search in the plan uses. Body: { settings: {...} } */
export const PATCH: RequestHandler = async ({ params, request }) => {
	const body = await request.json().catch(() => null);
	const parsed = settingsPatchSchema.safeParse(body?.settings);
	if (!parsed.success) return fail(parsed.error.issues[0].message);
	return answer(async () => {
		await updateSettings(params.id, parsed.data);
		return getPlanView(params.id);
	});
};

const actionSchema = z.discriminatedUnion('action', [
	z.object({ action: z.literal('run') }),
	z.object({ action: z.literal('pause') }),
	z.object({ action: z.literal('suggest'), request: z.string().max(1000).nullish() }),
	z.object({ action: z.literal('draft'), request: z.string().max(1000).nullish() }),
	z.object({
		action: z.literal('count'),
		query: z.string().max(2000),
		dateFrom: z.string().nullish(),
		dateTo: z.string().nullish()
	})
]);

/**
 * { action: 'run' }      starts the plan, or continues it from where it stopped
 * { action: 'pause' }    stops it; what was found is kept
 * { action: 'suggest' }  asks the AI for searches, counted on OpenAlex (nothing is saved)
 * { action: 'draft' }    the same, and adds the usable ones to the plan, with their counts
 * { action: 'count', query } how many papers OpenAlex has for a search
 */
export const POST: RequestHandler = async ({ params, request }) => {
	const parsed = actionSchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return fail('action must be one of: run, pause, suggest, draft, count');
	const body = parsed.data;

	switch (body.action) {
		case 'run':
			return answer(() => runPlan(params.id));
		case 'pause':
			return answer(() => pausePlan(params.id));
		case 'count':
			try {
				return await answer(() => countSearch(params.id, body));
			} catch (err) {
				if (err instanceof OpenAlexError) {
					return err.status === 400
						? fail(
								`OpenAlex couldn’t read this search: ${err.message.replace(/^OpenAlex \d+: /, '')}`
							)
						: fail(err.message, 502);
				}
				return fail(err instanceof Error ? err.message : String(err), 502);
			}
		case 'suggest':
		case 'draft':
			if (!(await isAiAvailable())) {
				return fail(
					'AI is off. Choose a provider and add its API key in Settings to get suggestions.',
					409
				);
			}
			try {
				return await answer(() =>
					spendingFor({ projectId: params.id }, async () => {
						if (body.action === 'suggest') return suggestSearches(params.id, body.request);
						const drafted = await draftSearches(params.id, body.request);
						return { ...drafted, plan: await getPlanView(params.id) };
					})
				);
			} catch (err) {
				const status = aiErrorStatus(err);
				if (status === 502) console.error('Suggesting searches failed:', err);
				return fail(await describeAiError(err), status);
			}
	}
};
