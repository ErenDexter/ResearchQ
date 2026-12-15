/** Spending vocabulary shared by the server and the interface. All amounts are US dollars. */

/** What money is spent on. The limit on an answer's length bounds what one call can cost. */
export const AI_PURPOSES = {
	screening: { label: 'Screening papers', maxOutputTokens: 16_000 },
	details: { label: 'Reading paper details', maxOutputTokens: 8_000 },
	dimensions: { label: 'Sorting papers by dimension', maxOutputTokens: 8_000 },
	keywords: { label: 'Checking new keywords', maxOutputTokens: 16_000 },
	review: { label: 'Drafting review sections', maxOutputTokens: 32_000 },
	gaps: { label: 'Finding gaps', maxOutputTokens: 16_000 },
	setup: { label: 'Setting up projects', maxOutputTokens: 16_000 },
	planning: { label: 'Suggesting searches', maxOutputTokens: 8_000 },
	test: { label: 'Testing keys', maxOutputTokens: 4_000 }
} as const;
export type AiPurpose = keyof typeof AI_PURPOSES;
export type OpenAlexPurpose = 'search' | 'pdf';

const OPENALEX_PURPOSE_LABELS: Record<OpenAlexPurpose, string> = {
	search: 'Searching OpenAlex',
	pdf: 'Downloading PDFs from OpenAlex'
};
export const purposeLabel = (purpose: string): string =>
	AI_PURPOSES[purpose as AiPurpose]?.label ??
	OPENALEX_PURPOSE_LABELS[purpose as OpenAlexPurpose] ??
	purpose;

/** How often the cap starts again from zero. Days and months are UTC, like the providers' own. */
export const CAP_PERIODS = ['day', 'month', 'total'] as const;
export type CapPeriod = (typeof CAP_PERIODS)[number];
export const CAP_PERIOD_LABELS: Record<CapPeriod, string> = {
	day: 'a day',
	month: 'a month',
	total: 'in total'
};
/** "$4.20 spent this month" */
export const SPENT_LABELS: Record<CapPeriod, string> = {
	day: 'today',
	month: 'this month',
	total: 'in total'
};

export interface SpendingCap {
	usd: number;
	period: CapPeriod;
}

/** The short version, shown on every page. */
export interface SpendingSummary {
	cap: SpendingCap | null;
	/** Spent in the cap's period, or this month when there is no cap. */
	spentUsd: number;
	period: CapPeriod;
	/** When the period ends, for caps that start again. */
	resetsAt: string | null;
	/** Why AI is held back right now, or null when it can run. */
	blocked: {
		message: string;
		/** The most the next step could cost. Null when the model's price isn't known. */
		neededUsd: number | null;
	} | null;
}

/** US dollars per million tokens. */
export interface ModelPrice {
	input: number;
	output: number;
	cacheRead?: number;
	cacheWrite?: number;
	/** Some models charge more for the whole call once the prompt passes a length. */
	long?: { above: number; input: number; output: number; cacheRead?: number; cacheWrite?: number };
	/** The longest answer the model can give, in tokens. */
	maxOutput?: number;
}

/** yours = typed in by a person; published = the provider's price page or a current price list. */
export type PriceSource = 'yours' | 'published';

export interface SpendingRow {
	label: string;
	usd: number;
	calls: number;
}

export interface ModelSpending {
	provider: string;
	providerLabel: string;
	model: string;
	usd: number;
	calls: number;
	inputTokens: number;
	outputTokens: number;
	/** Calls made before the model's price was known, which count as $0. */
	unpricedCalls: number;
	price: { input: number; output: number; source: PriceSource } | null;
	/** The model chosen in Settings. */
	current: boolean;
}

export interface SpendingReport {
	summary: SpendingSummary;
	todayUsd: number;
	monthUsd: number;
	totalUsd: number;
	/** The last 30 days, oldest first, including days without spending. */
	days: { date: string; usd: number }[];
	purposes: SpendingRow[];
	projects: SpendingRow[];
	models: ModelSpending[];
	/** Part of the total that is an upper estimate, for calls cut off before they reported a cost. */
	estimatedUsd: number;
	openAlex: {
		hasKey: boolean;
		/** Usage the free daily allowance covered, so nothing was charged. */
		freeUsd: number;
		allowance: { limitUsd: number; leftUsd: number; prepaidUsd: number; resetsAt: string } | null;
	};
}

/** $12.30, and more digits for the small amounts single calls cost. */
export function formatUsd(usd: number): string {
	if (usd > 0 && usd < 0.0001) return '<$0.0001';
	const digits = usd === 0 || usd >= 0.1 ? 2 : usd >= 0.01 ? 3 : 4;
	return `$${usd.toLocaleString('en', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}
