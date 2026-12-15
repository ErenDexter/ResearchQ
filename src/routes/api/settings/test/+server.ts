import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { AI_PROVIDER_INFO, AI_PROVIDERS } from '$lib/settings';
import { createModel, describeAiError, generateStructured } from '$lib/server/llm';
import { testOpenAlexKey } from '$lib/server/openalex';
import { getAiKey, getOpenAlexConfig, getSettingsView } from '$lib/server/settings';
import type { RequestHandler } from './$types';

const bodySchema = z.union([
	z.object({ service: z.literal('openalex') }),
	z.object({ service: z.literal('ai'), provider: z.enum(AI_PROVIDERS) })
]);

const failed = (message: string) => json({ ok: false, message });

/** Makes one tiny real request with the saved key, so a wrong key or model shows up here first. */
export const POST: RequestHandler = async ({ request }) => {
	const body = bodySchema.safeParse(await request.json().catch(() => null));
	if (!body.success) return json({ error: 'Unknown service' }, { status: 400 });

	if (body.data.service === 'openalex') {
		const { apiKey } = await getOpenAlexConfig();
		if (!apiKey) return failed('Save a key first.');
		try {
			const { remainingUsd } = await testOpenAlexKey(apiKey);
			return json({
				ok: true,
				message:
					remainingUsd === null
						? 'The key works.'
						: `The key works. $${remainingUsd.toFixed(2)} left of today’s allowance, enough for about ${Math.floor(remainingUsd * 100)} PDFs.`
			});
		} catch (err) {
			return failed(err instanceof Error ? err.message : 'OpenAlex didn’t respond.');
		}
	}

	const { provider } = body.data;
	const apiKey = await getAiKey(provider);
	if (!apiKey) return failed('Save a key first.');
	const config = { provider, apiKey, model: (await getSettingsView()).ai.models[provider] };
	try {
		// The same kind of call screening makes, so passing here means screening will work.
		await generateStructured(
			'test',
			z.object({ ready: z.boolean() }),
			'Reply with {"ready": true}.',
			createModel(config, 'test')
		);
		return json({
			ok: true,
			message: `${AI_PROVIDER_INFO[provider].label} answered using ${config.model}.`
		});
	} catch (err) {
		return failed(await describeAiError(err, config));
	}
};
