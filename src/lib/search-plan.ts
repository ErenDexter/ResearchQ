/**
 * Search plans: the searches a review needs, written down once and run in order,
 * then (optionally) the reference lists of what they included. Shared by the
 * server and the interface.
 */
import type { ScreeningMode } from './search-jobs';
import type { FollowDirection } from './settings';

/**
 * - planning — not started, or changed since it last ran
 * - running  — a search of the plan is queued or running
 * - paused   — stopped by a person, the spending cap or a failed search
 * - waiting  — the searches are done and papers wait for a person to screen them
 * - done     — every search, and the reference following, has finished
 */
export const PLAN_STATUSES = ['planning', 'running', 'paused', 'waiting', 'done'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export interface PlanSettings {
	openAccessOnly: boolean;
	titleAbstractOnly: boolean;
	screening: ScreeningMode;
	/** Reference following after the last search, starting from the included papers. */
	follow: {
		enabled: boolean;
		direction: FollowDirection;
		rounds: number;
		perRound: number;
		minLinks: number;
	};
}

export const PLAN_MAX_RESULTS = { min: 50, max: 10_000, default: 300 } as const;

/** What one run found. Papers are counted for the search that added them first. */
export interface PlanRun {
	jobId: string;
	status: string;
	stopReason: string | null;
	statusMessage: string | null;
	error: string | null;
	progressPct: number | null;
	/** What OpenAlex returned, including papers the project already had. */
	found: number;
	/** Papers this run added to the project. */
	added: number;
	/** Of those, how many are included, excluded and still to screen now. */
	included: number;
	excluded: number;
	unscreened: number;
	spentMicros: number;
	createdAt: string;
	completedAt: string | null;
}

export interface PlanSearch {
	id: string;
	label: string;
	query: string;
	maxResults: number;
	dateFrom: string | null;
	dateTo: string | null;
	/** Why it is in the plan. */
	note: string | null;
	position: number;
	/** What OpenAlex had for it when it was last checked, under the plan's current limits. */
	counts: SearchCounts | null;
	countedAt: string | null;
	run: PlanRun | null;
}

export interface PlanView {
	id: string;
	status: PlanStatus;
	message: string | null;
	settings: PlanSettings;
	searches: PlanSearch[];
	/** The reference following, one entry per round, once it has started. */
	followRounds: PlanRun[];
	totals: {
		found: number;
		added: number;
		included: number;
		unscreened: number;
		spentMicros: number;
	};
}

/** A search as written in a plan or a protocol file, before it is saved. */
export interface PlanSearchInput {
	label?: string | null;
	query: string;
	maxResults?: number | null;
	dateFrom?: string | null;
	dateTo?: string | null;
	note?: string | null;
	/** What OpenAlex had for exactly this search, under the plan's limits, if it was checked. */
	counts?: SearchCounts | null;
}

/** A suggested search, with what OpenAlex has for it. */
export interface SearchSuggestion {
	label: string;
	query: string;
	note: string;
	counts: SearchCounts | null;
	/** Why it couldn't be counted, e.g. OpenAlex didn't understand it. */
	problem: string | null;
	/** Worth adding: OpenAlex can read it and it finds something, or it couldn't be checked just now. */
	usable: boolean;
}

/** How many papers OpenAlex has for a query: all of them, and with the plan's limits. */
export interface SearchCounts {
	total: number;
	/** With the plan's limits applied: open access, dates. */
	withinLimits: number;
}

/** The state of one search in a plan, in words a person reads. */
export type RunState = 'not_run' | 'waiting' | 'running' | 'done' | 'stopped' | 'cap' | 'failed';

export function runState(run: PlanRun | null | undefined): RunState {
	if (!run) return 'not_run';
	switch (run.status) {
		case 'completed':
			return 'done';
		case 'pending':
		case 'queued':
			return 'waiting';
		case 'stopped':
			return run.stopReason === 'cap' ? 'cap' : 'stopped';
		case 'failed':
			return 'failed';
		default:
			return 'running';
	}
}

/** The file format for sharing a plan, with the project's criteria, so a review can be repeated. */
export const PROTOCOL_FORMAT = 'researchq-search-protocol';
export const PROTOCOL_VERSION = 1;
