/**
 * Installation-wide settings.
 *
 * The Settings page is the normal way to configure ResearchQ; its values live
 * in the app_settings table. Environment variables still work as a fallback,
 * so existing .env files and hosted deployments keep running unchanged. A value
 * saved in the app always wins over the environment.
 *
 * Secrets stay on the server: views sent to the browser only say whether a key
 * is set and show its last four characters.
 */
import { env } from '$env/dynamic/private';
import { eq } from 'drizzle-orm';
import { isAbsolute, resolve } from 'node:path';
import { z } from 'zod';
import {
	AI_PROVIDER_INFO,
	AI_PROVIDERS,
	FOLLOW_DIRECTIONS,
	FOLLOW_LIMITS,
	type AiProvider,
	type Capabilities,
	type SecretStatus,
	type SettingsUpdate,
	type SettingsView
} from '$lib/settings';
import { db } from './db';
import { appSettings } from './db/schema';

const KEY_ENV: Record<AiProvider, string> = {
	anthropic: 'ANTHROPIC_API_KEY',
	google: 'GOOGLE_GENERATIVE_AI_API_KEY',
	openai: 'OPENAI_API_KEY',
	gateway: 'AI_GATEWAY_KEY'
};

type Stored = Map<string, string>;

let warnedAboutMissingTable = false;

async function readStored(): Promise<Stored> {
	try {
		const rows = await db.select().from(appSettings);
		return new Map(rows.map((r) => [r.key, r.value]));
	} catch (err) {
		// Postgres deployment that has not run `pnpm db:push:pg` since upgrading.
		if (!warnedAboutMissingTable) {
			warnedAboutMissingTable = true;
			console.error(
				'[settings] Could not read app_settings; using environment variables only:',
				err
			);
		}
		return new Map();
	}
}

const flag = (stored: Stored, key: string, fallback: boolean) =>
	stored.has(key) ? stored.get(key) === 'true' : fallback;

function integer(
	stored: Stored,
	key: string,
	fallback: number,
	limits: { min: number; max: number }
) {
	const value = Number(stored.get(key));
	return Number.isInteger(value) && value >= limits.min && value <= limits.max ? value : fallback;
}

const secret = (stored: Stored, key: string, envName: string) =>
	stored.get(key) || env[envName]?.trim() || null;

function secretStatus(stored: Stored, key: string, envName: string): SecretStatus {
	const value = secret(stored, key, envName);
	if (!value) return { set: false, hint: null, source: null };
	return {
		set: true,
		hint: value.length >= 12 ? value.slice(-4) : null,
		source: stored.get(key) ? 'settings' : 'environment'
	};
}

const isProvider = (value: unknown): value is AiProvider =>
	(AI_PROVIDERS as readonly unknown[]).includes(value);

const aiKey = (stored: Stored, provider: AiProvider) =>
	secret(stored, `ai.key.${provider}`, KEY_ENV[provider]);

function resolveProvider(stored: Stored): AiProvider | 'none' {
	const saved = stored.get('ai.provider');
	if (saved === 'none' || isProvider(saved)) return saved;
	if (isProvider(env.LLM_PROVIDER)) return env.LLM_PROVIDER;
	// Nothing chosen yet: use whichever provider has a key.
	return (
		(['gateway', 'google', 'anthropic', 'openai'] as const).find((p) => aiKey(stored, p)) ?? 'none'
	);
}

/** Model IDs may be written with or without their "google/"-style prefix; only the gateway needs it. */
function normalizeModel(provider: AiProvider, id: string): string {
	if (provider !== 'gateway') return id.replace(/^[^/]+\//, '');
	return id.includes('/') ? id : `google/${id}`;
}

function resolveModel(stored: Stored, provider: AiProvider): string {
	const saved = stored.get(`ai.model.${provider}`);
	if (saved) return normalizeModel(provider, saved);
	// LLM belongs to the provider the environment selects, never to another one.
	if (env.LLM && provider === (env.LLM_PROVIDER || 'gateway'))
		return normalizeModel(provider, env.LLM);
	return AI_PROVIDER_INFO[provider].defaultModel;
}

// ─── What other server modules use ─────────────────────────────────

export interface AiConfig {
	provider: AiProvider;
	apiKey: string;
	model: string;
}

/** The AI provider to use, or null when AI is off or has no key. */
export async function getAiConfig(): Promise<AiConfig | null> {
	const stored = await readStored();
	const provider = resolveProvider(stored);
	if (provider === 'none') return null;
	const apiKey = aiKey(stored, provider);
	return apiKey ? { provider, apiKey, model: resolveModel(stored, provider) } : null;
}

export const isAiAvailable = async () => (await getAiConfig()) !== null;

/** The stored key for a provider, whether or not it is the active one. */
export async function getAiKey(provider: AiProvider): Promise<string | null> {
	return aiKey(await readStored(), provider);
}

export async function getOpenAlexConfig(): Promise<{
	apiKey: string | null;
	email: string | null;
}> {
	const stored = await readStored();
	return {
		apiKey: secret(stored, 'openalex.key', 'OPENALEX_API_KEY'),
		email: stored.get('openalex.email') || env.OPENALEX_EMAIL?.trim() || null
	};
}

/** Where downloaded PDFs are kept. Set by the server's owner, not from the browser. */
export function getPapersFolder(): string {
	const folder = env.PAPERS_DIR || './data/papers';
	return isAbsolute(folder) ? folder : resolve(process.cwd(), folder);
}

export async function getDownloadSources() {
	const stored = await readStored();
	return {
		openAlex: flag(stored, 'downloads.openalex', true),
		openAccess: flag(stored, 'downloads.open_access', true),
		unpaywall: flag(stored, 'downloads.unpaywall', true)
	};
}

function followSettings(stored: Stored): Capabilities['follow'] {
	const direction = stored.get('follow.direction');
	return {
		enabled: flag(stored, 'follow.enabled', false),
		direction: (FOLLOW_DIRECTIONS as readonly unknown[]).includes(direction)
			? (direction as Capabilities['follow']['direction'])
			: 'references',
		rounds: integer(stored, 'follow.rounds', 2, FOLLOW_LIMITS.rounds),
		perRound: integer(stored, 'follow.per_round', 100, FOLLOW_LIMITS.perRound),
		minLinks: integer(stored, 'follow.min_links', 2, FOLLOW_LIMITS.minLinks)
	};
}

export async function getCapabilities(): Promise<Capabilities> {
	const stored = await readStored();
	const provider = resolveProvider(stored);
	const ai = provider !== 'none' && !!aiKey(stored, provider);
	return {
		ai,
		aiLabel: ai ? AI_PROVIDER_INFO[provider].label : null,
		screenByDefault: ai && flag(stored, 'ai.screen_by_default', true),
		openAlexKey: !!secret(stored, 'openalex.key', 'OPENALEX_API_KEY'),
		openAccessByDefault: flag(stored, 'search.open_access_only', false),
		follow: followSettings(stored)
	};
}

// ─── The Settings page ─────────────────────────────────────────────

export async function getSettingsView(): Promise<SettingsView> {
	const stored = await readStored();
	const perProvider = <T>(value: (provider: AiProvider) => T) =>
		Object.fromEntries(AI_PROVIDERS.map((p) => [p, value(p)])) as Record<AiProvider, T>;

	return {
		ai: {
			provider: resolveProvider(stored),
			screenByDefault: flag(stored, 'ai.screen_by_default', true),
			keys: perProvider((p) => secretStatus(stored, `ai.key.${p}`, KEY_ENV[p])),
			models: perProvider((p) => resolveModel(stored, p))
		},
		openAlex: {
			key: secretStatus(stored, 'openalex.key', 'OPENALEX_API_KEY'),
			email: stored.get('openalex.email') ?? env.OPENALEX_EMAIL ?? ''
		},
		search: { openAccessOnly: flag(stored, 'search.open_access_only', false) },
		follow: followSettings(stored),
		downloads: { ...(await getDownloadSources()), folder: getPapersFolder() }
	};
}

// Keys travel in HTTP headers and URLs, so stray spaces or line breaks from copying must go.
const secretField = z
	.string()
	.transform((s) => s.trim())
	.pipe(
		z
			.string()
			.min(8, 'That key looks too short')
			.max(500)
			.regex(/^[\x21-\x7e]+$/, 'A key cannot contain spaces')
	)
	.nullable()
	.optional();
const modelField = z.string().trim().max(200).optional();
const range = ({ min, max }: { min: number; max: number }) =>
	z.number().int().min(min).max(max).optional();

const updateSchema = z.strictObject({
	ai: z
		.strictObject({
			provider: z.enum([...AI_PROVIDERS, 'none']).optional(),
			screenByDefault: z.boolean().optional(),
			keys: z
				.strictObject({
					anthropic: secretField,
					google: secretField,
					openai: secretField,
					gateway: secretField
				})
				.optional(),
			models: z
				.strictObject({
					anthropic: modelField,
					google: modelField,
					openai: modelField,
					gateway: modelField
				})
				.optional()
		})
		.optional(),
	openAlex: z
		.strictObject({
			key: secretField,
			email: z.union([z.literal(''), z.email('Enter a full email address')]).optional()
		})
		.optional(),
	search: z.strictObject({ openAccessOnly: z.boolean().optional() }).optional(),
	follow: z
		.strictObject({
			enabled: z.boolean().optional(),
			direction: z.enum(FOLLOW_DIRECTIONS).optional(),
			rounds: range(FOLLOW_LIMITS.rounds),
			perRound: range(FOLLOW_LIMITS.perRound),
			minLinks: range(FOLLOW_LIMITS.minLinks)
		})
		.optional(),
	downloads: z
		.strictObject({
			openAlex: z.boolean().optional(),
			openAccess: z.boolean().optional(),
			unpaywall: z.boolean().optional()
		})
		.optional()
});

export class InvalidSettingsError extends Error {}

/** Saves the given fields and leaves the others alone. */
export async function saveSettings(input: unknown): Promise<void> {
	const parsed = updateSchema.safeParse(input);
	if (!parsed.success)
		throw new InvalidSettingsError(parsed.error.issues[0]?.message ?? 'Invalid settings');
	const update: SettingsUpdate = parsed.data;

	const changes: Record<string, string | number | boolean | null | undefined> = {
		'ai.provider': update.ai?.provider,
		'ai.screen_by_default': update.ai?.screenByDefault,
		'openalex.key': update.openAlex?.key,
		'openalex.email': update.openAlex?.email === '' ? null : update.openAlex?.email,
		'search.open_access_only': update.search?.openAccessOnly,
		'follow.enabled': update.follow?.enabled,
		'follow.direction': update.follow?.direction,
		'follow.rounds': update.follow?.rounds,
		'follow.per_round': update.follow?.perRound,
		'follow.min_links': update.follow?.minLinks,
		'downloads.openalex': update.downloads?.openAlex,
		'downloads.open_access': update.downloads?.openAccess,
		'downloads.unpaywall': update.downloads?.unpaywall
	};
	for (const provider of AI_PROVIDERS) {
		changes[`ai.key.${provider}`] = update.ai?.keys?.[provider];
		// An emptied model field means "back to the default".
		const model = update.ai?.models?.[provider];
		changes[`ai.model.${provider}`] = model === '' ? null : model;
	}

	for (const [key, value] of Object.entries(changes)) {
		if (value === undefined) continue;
		if (value === null) {
			await db.delete(appSettings).where(eq(appSettings.key, key));
			continue;
		}
		const row = { value: String(value), updatedAt: new Date().toISOString() };
		await db
			.insert(appSettings)
			.values({ key, ...row })
			.onConflictDoUpdate({ target: appSettings.key, set: row });
	}
}
