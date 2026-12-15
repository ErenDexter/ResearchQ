/**
 * Suggests searches for a project's plan. The model proposes them, OpenAlex
 * counts what each would find, and searches that find too little, too much or
 * nothing it can read go back to the model once to be revised.
 */
import { z } from 'zod';
import type { SearchSuggestion } from '$lib/search-plan';
import { generateStructured, MalformedLlmOutputError } from './llm';
import { OpenAlexError } from './openalex';
import { loadPromptContext } from './project-context';
import { buildSearchPlanPrompt, buildSearchRevisionPrompt } from './prompts';
import { addSearches, countSearch, getPlanView, PlanError } from './search-plan';

const suggestionsSchema = z.object({
	searches: z.array(
		z.object({
			label: z.string(),
			query: z.string(),
			note: z.string().nullish()
		})
	)
});
type Proposed = z.infer<typeof suggestionsSchema>['searches'][number];

/** What a search should find, within the plan's limits. */
export const GOOD_RANGE = { min: 20, max: 5000 } as const;

const tidy = (s: Proposed) => ({
	label: s.label.trim().slice(0, 80) || 'Suggested search',
	// Commas and semicolons would split it into several searches.
	query: s.query.replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim(),
	note: (s.note ?? '').trim()
});

/** A suggestion, and whether revising could help where it went wrong. */
type Checked = SearchSuggestion & { revisable: boolean };

async function counted(projectId: string, s: Proposed): Promise<Checked> {
	const search = tidy(s);
	try {
		const counts = await countSearch(projectId, search);
		const revisable = counts.withinLimits < GOOD_RANGE.min || counts.withinLimits > GOOD_RANGE.max;
		return { ...search, counts, problem: null, usable: counts.withinLimits > 0, revisable };
	} catch (err) {
		if (err instanceof PlanError)
			return { ...search, counts: null, problem: err.message, usable: false, revisable: true };
		if (err instanceof OpenAlexError && err.status === 400) {
			return {
				...search,
				counts: null,
				problem: `OpenAlex couldn’t read it: ${err.message.replace(/^OpenAlex \d+: /, '')}`,
				usable: false,
				revisable: true
			};
		}
		// OpenAlex is unreachable or the allowance is used up: the search itself may be fine.
		const reason = err instanceof Error ? err.message : String(err);
		return {
			...search,
			counts: null,
			problem: `Couldn’t be counted: ${reason}`,
			usable: true,
			revisable: false
		};
	}
}

/** How far a count is from the good range, on a log scale: 0 inside it. */
function distance(s: SearchSuggestion): number {
	if (!s.counts) return Infinity;
	const n = Math.max(1, s.counts.withinLimits);
	if (n < GOOD_RANGE.min) return Math.log(GOOD_RANGE.min / n);
	if (n > GOOD_RANGE.max) return Math.log(n / GOOD_RANGE.max);
	return 0;
}

export async function suggestSearches(
	projectId: string,
	request?: string | null
): Promise<SearchSuggestion[]> {
	const ctx = await loadPromptContext(projectId);
	const plan = await getPlanView(projectId);
	const options = {
		titleAbstractOnly: plan.settings.titleAbstractOnly,
		openAccessOnly: plan.settings.openAccessOnly,
		existing: plan.searches.map((s) => s.query),
		request: request?.trim().slice(0, 1000) || undefined
	};

	let proposed: Proposed[];
	try {
		({ searches: proposed } = await generateStructured(
			'planning',
			suggestionsSchema,
			buildSearchPlanPrompt(ctx, options)
		));
	} catch (err) {
		if (err instanceof MalformedLlmOutputError) {
			throw new Error('The AI’s answer couldn’t be read. Please try again.');
		}
		throw err;
	}
	proposed = proposed.filter((s) => tidy(s).query).slice(0, 10);
	if (proposed.length === 0) throw new Error('The AI suggested no searches. Please try again.');

	const suggestions: Checked[] = [];
	for (const s of proposed) suggestions.push(await counted(projectId, s));

	// One round of revision for the searches that miss.
	const off = suggestions.flatMap((s, i) => (s.revisable ? [i] : []));
	if (off.length > 0) {
		try {
			const { searches: revised } = await generateStructured(
				'planning',
				suggestionsSchema,
				buildSearchRevisionPrompt(
					ctx,
					options,
					off.map((i) => ({
						label: suggestions[i].label,
						query: suggestions[i].query,
						note: suggestions[i].note,
						matches: suggestions[i].counts?.withinLimits ?? null,
						problem: suggestions[i].problem
					}))
				)
			);
			for (const [k, i] of off.entries()) {
				if (!revised[k] || !tidy(revised[k]).query) continue;
				const next = await counted(projectId, revised[k]);
				if (distance(next) < distance(suggestions[i])) suggestions[i] = next;
			}
		} catch (err) {
			// The first suggestions are paid for and still stand, with counts that show what's off.
			console.warn(
				'[plan] Revising suggested searches failed:',
				err instanceof Error ? err.message : err
			);
		}
	}

	const known = new Set(options.existing.map((q) => q.toLowerCase().replace(/\s+/g, ' ')));
	return suggestions
		.filter((s) => !known.has(s.query.toLowerCase()))
		.map(({ revisable: _, ...s }) => s);
}

/**
 * Suggests searches and adds the usable ones to the plan, with their counts,
 * for a person to check before anything runs. Searches OpenAlex can't read, or
 * that find nothing, are left out.
 */
export async function draftSearches(
	projectId: string,
	request?: string | null
): Promise<{ added: number; skipped: number; leftOut: number }> {
	const suggestions = await suggestSearches(projectId, request);
	const usable = suggestions.filter((s) => s.usable);
	const { added, skipped } = await addSearches(
		projectId,
		usable.map(({ label, query, note, counts }) => ({ label, query, note, counts }))
	);
	return { added, skipped, leftOut: suggestions.length - usable.length };
}
