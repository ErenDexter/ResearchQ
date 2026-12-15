import { json } from '@sveltejs/kit';
import { createGateway } from 'ai';
import { AI_PROVIDERS, type AiProvider } from '$lib/settings';
import { getAiKey } from '$lib/server/settings';
import type { RequestHandler } from './$types';

async function getJson<T>(url: string, headers: Record<string, string>): Promise<T> {
	const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return res.json() as Promise<T>;
}

/** Text models this key can use, straight from the provider, so the list never goes stale. */
async function listModels(provider: AiProvider, apiKey: string): Promise<string[]> {
	switch (provider) {
		case 'anthropic': {
			const { data } = await getJson<{ data: { id: string }[] }>(
				'https://api.anthropic.com/v1/models?limit=100',
				{ 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
			);
			return data.map((m) => m.id);
		}
		case 'google': {
			const { models } = await getJson<{
				models: { name: string; supportedGenerationMethods?: string[] }[];
			}>('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', {
				'x-goog-api-key': apiKey
			});
			return models
				.filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
				.map((m) => m.name.replace(/^models\//, ''))
				.filter((id) => !/image|tts|audio|embedding|robotics|live/.test(id));
		}
		case 'openai': {
			const { data } = await getJson<{ data: { id: string }[] }>(
				'https://api.openai.com/v1/models',
				{
					Authorization: `Bearer ${apiKey}`
				}
			);
			return data
				.map((m) => m.id)
				.filter((id) => /^(gpt|o\d|chatgpt)/.test(id))
				.filter((id) => !/image|tts|audio|realtime|transcribe|search|instruct|embedding/.test(id))
				.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
		}
		case 'gateway': {
			const { models } = await createGateway({ apiKey }).getAvailableModels();
			return models.filter((m) => !m.modelType || m.modelType === 'language').map((m) => m.id);
		}
	}
}

export const GET: RequestHandler = async ({ url }) => {
	const provider = url.searchParams.get('provider') as AiProvider;
	if (!AI_PROVIDERS.includes(provider)) return json({ error: 'Unknown provider' }, { status: 400 });
	const apiKey = await getAiKey(provider);
	if (!apiKey) return json({ models: [] });
	try {
		return json({ models: await listModels(provider, apiKey) });
	} catch (err) {
		// The list is a convenience: the model can always be typed by hand.
		console.warn(
			`[settings] Could not list ${provider} models:`,
			err instanceof Error ? err.message : err
		);
		return json({ models: [] });
	}
};
