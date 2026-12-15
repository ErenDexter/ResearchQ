/** Settings vocabulary shared by the server and the Settings page. */

export const AI_PROVIDERS = ['anthropic', 'google', 'openai', 'gateway'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export interface AiProviderInfo {
	label: string;
	company: string;
	/** Used until the person picks another model. */
	defaultModel: string;
	keyUrl: string;
	keyPlaceholder: string;
}

export const AI_PROVIDER_INFO: Record<AiProvider, AiProviderInfo> = {
	anthropic: {
		label: 'Claude',
		company: 'Anthropic',
		defaultModel: 'claude-haiku-5-5',
		keyUrl: 'https://platform.claude.com/settings/keys',
		keyPlaceholder: 'sk-ant-…'
	},
	google: {
		label: 'Gemini',
		company: 'Google AI Studio',
		defaultModel: 'gemini-3.1-flash-lite',
		keyUrl: 'https://aistudio.google.com/apikey',
		keyPlaceholder: 'AIza…'
	},
	openai: {
		label: 'OpenAI',
		company: 'OpenAI',
		defaultModel: 'gpt-5.4-nano',
		keyUrl: 'https://platform.openai.com/api-keys',
		keyPlaceholder: 'sk-…'
	},
	gateway: {
		label: 'AI Gateway',
		company: 'Vercel',
		defaultModel: 'google/gemini-3.1-flash-lite',
		keyUrl: 'https://vercel.com/ai-gateway',
		keyPlaceholder: 'vck_…'
	}
};

export const FOLLOW_DIRECTIONS = ['references', 'cited_by', 'both'] as const;
export type FollowDirection = (typeof FOLLOW_DIRECTIONS)[number];

export const FOLLOW_LIMITS = {
	rounds: { min: 1, max: 5 },
	perRound: { min: 10, max: 1000 },
	minLinks: { min: 1, max: 20 }
} as const;

/** What the rest of the interface needs to know; contains no secrets. */
export interface Capabilities {
	/** An AI provider is chosen and has a key. */
	ai: boolean;
	aiLabel: string | null;
	/** New searches screen with AI unless the person says otherwise. */
	screenByDefault: boolean;
	openAlexKey: boolean;
	/** New searches skip papers behind a paywall unless the person says otherwise. */
	openAccessByDefault: boolean;
	follow: {
		enabled: boolean;
		direction: FollowDirection;
		rounds: number;
		perRound: number;
		minLinks: number;
	};
}

/** A secret as the browser sees it: never the value, only whether and where it is set. */
export interface SecretStatus {
	set: boolean;
	hint: string | null;
	source: 'settings' | 'environment' | null;
}

export interface SettingsView {
	ai: {
		provider: AiProvider | 'none';
		screenByDefault: boolean;
		keys: Record<AiProvider, SecretStatus>;
		models: Record<AiProvider, string>;
	};
	openAlex: { key: SecretStatus; email: string };
	search: { openAccessOnly: boolean };
	follow: Capabilities['follow'];
	downloads: { openAlex: boolean; openAccess: boolean; unpaywall: boolean; folder: string };
}

/** Fields the Settings page may send. A secret set to null is removed. */
export interface SettingsUpdate {
	ai?: {
		provider?: AiProvider | 'none';
		screenByDefault?: boolean;
		keys?: Partial<Record<AiProvider, string | null>>;
		models?: Partial<Record<AiProvider, string>>;
	};
	openAlex?: { key?: string | null; email?: string };
	search?: { openAccessOnly?: boolean };
	follow?: Partial<Capabilities['follow']>;
	downloads?: { openAlex?: boolean; openAccess?: boolean; unpaywall?: boolean };
}
