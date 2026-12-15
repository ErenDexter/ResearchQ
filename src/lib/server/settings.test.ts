import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './db';
import { appSettings } from './db/schema';
import {
	getAiConfig,
	getCapabilities,
	getOpenAlexConfig,
	getSettingsView,
	InvalidSettingsError,
	saveSettings
} from './settings';

beforeEach(async () => {
	await db.delete(appSettings);
});
afterEach(() => vi.unstubAllEnvs());

describe('AI settings', () => {
	it('is off, without errors, on a fresh install', async () => {
		expect(await getAiConfig()).toBeNull();
		expect(await getCapabilities()).toMatchObject({ ai: false, screenByDefault: false, openAlexKey: false });
	});

	it('uses the key and model saved in the app, with a default model', async () => {
		await saveSettings({ ai: { provider: 'anthropic', keys: { anthropic: '  sk-ant-1234567890\n' } } });
		expect(await getAiConfig()).toEqual({
			provider: 'anthropic',
			apiKey: 'sk-ant-1234567890',
			model: 'claude-haiku-5-5'
		});

		await saveSettings({ ai: { models: { anthropic: 'anthropic/claude-opus-5-5' } } });
		expect((await getAiConfig())?.model).toBe('claude-opus-5-5');
		await saveSettings({ ai: { models: { anthropic: '' } } });
		expect((await getAiConfig())?.model).toBe('claude-haiku-5-5');
	});

	it('keeps every provider’s key when switching, and can be turned off', async () => {
		await saveSettings({ ai: { provider: 'openai', keys: { openai: 'sk-openai-123', google: 'AIza-google-123' } } });
		await saveSettings({ ai: { provider: 'google' } });
		expect(await getAiConfig()).toMatchObject({ provider: 'google', apiKey: 'AIza-google-123' });
		await saveSettings({ ai: { provider: 'none' } });
		expect(await getAiConfig()).toBeNull();
		await saveSettings({ ai: { provider: 'openai' } });
		expect(await getAiConfig()).toMatchObject({ provider: 'openai', apiKey: 'sk-openai-123' });
	});

	it('treats a chosen provider without a key as off', async () => {
		await saveSettings({ ai: { provider: 'anthropic' } });
		expect(await getAiConfig()).toBeNull();
		expect((await getCapabilities()).ai).toBe(false);
	});
});

describe('environment fallback', () => {
	it('keeps existing .env installs working, and lets the app override them', async () => {
		vi.stubEnv('AI_GATEWAY_KEY', 'vck_environment');
		vi.stubEnv('LLM', 'gemini-3.8-flash');
		expect(await getAiConfig()).toEqual({
			provider: 'gateway',
			apiKey: 'vck_environment',
			model: 'google/gemini-3.8-flash'
		});

		await saveSettings({ ai: { keys: { gateway: 'vck_from_settings' } } });
		expect((await getAiConfig())?.apiKey).toBe('vck_from_settings');
		await saveSettings({ ai: { provider: 'none' } });
		expect(await getAiConfig()).toBeNull();
	});

	it('never applies the environment’s model to a different provider', async () => {
		vi.stubEnv('LLM_PROVIDER', 'google');
		vi.stubEnv('LLM', 'gemini-3.8-flash');
		await saveSettings({ ai: { provider: 'anthropic', keys: { anthropic: 'sk-ant-1234567890' } } });
		expect((await getAiConfig())?.model).toBe('claude-haiku-5-5');
	});
});

describe('what the browser sees', () => {
	it('never includes a key, only its last characters and where it came from', async () => {
		vi.stubEnv('OPENALEX_API_KEY', 'openalex-env-key-9876');
		await saveSettings({ ai: { keys: { anthropic: 'sk-ant-secret-value-abcd' } } });

		const view = await getSettingsView();
		expect(view.ai.keys.anthropic).toEqual({ set: true, hint: 'abcd', source: 'settings' });
		expect(view.openAlex.key).toEqual({ set: true, hint: '9876', source: 'environment' });
		expect(view.ai.keys.openai).toEqual({ set: false, hint: null, source: null });
		expect(JSON.stringify([view, await getCapabilities()])).not.toMatch(/secret-value|openalex-env/);
	});
});

describe('saveSettings', () => {
	it('remembers whether new searches look for open-access papers only', async () => {
		expect((await getCapabilities()).openAccessByDefault).toBe(false);
		await saveSettings({ search: { openAccessOnly: true } });
		expect((await getCapabilities()).openAccessByDefault).toBe(true);
		expect((await getSettingsView()).search.openAccessOnly).toBe(true);
	});

	it('changes only the fields it is given, and removes a key set to null', async () => {
		await saveSettings({ openAlex: { key: 'openalex-key-1', email: 'me@example.org' } });
		await saveSettings({ openAlex: { key: null } });
		expect(await getOpenAlexConfig()).toEqual({ apiKey: null, email: 'me@example.org' });
	});

	it('rejects bad input with a readable message and saves none of it', async () => {
		await expect(saveSettings({ openAlex: { email: 'nope' } })).rejects.toThrow('full email address');
		await expect(saveSettings({ openAlex: { key: 'has a space' } })).rejects.toThrow('cannot contain spaces');
		await expect(saveSettings({ follow: { rounds: 99 } })).rejects.toBeInstanceOf(InvalidSettingsError);
		await expect(saveSettings({ surprise: true })).rejects.toBeInstanceOf(InvalidSettingsError);
		expect(await db.select().from(appSettings)).toHaveLength(0);
	});
});
