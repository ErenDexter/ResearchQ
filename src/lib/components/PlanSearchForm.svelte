<!-- Writes or changes one search of a plan, and checks on OpenAlex how much it would find. -->
<script lang="ts">
	import { untrack } from 'svelte';
	import { api, messageOf } from '$lib/api';
	import { fmt, plural } from '$lib/format';
	import { PLAN_MAX_RESULTS, type PlanSearchInput, type SearchCounts } from '$lib/search-plan';
	import Button from './ui/Button.svelte';
	import TextArea from './ui/TextAreaField.svelte';
	import TextField from './ui/TextField.svelte';

	interface Props {
		projectId: string;
		initial?: Partial<PlanSearchInput>;
		/** The plan's limits, to say what the count covers. */
		limited: boolean;
		submitLabel: string;
		/** Saves, and closes the form if that worked. Failures are shown by the caller. */
		onsave: (search: PlanSearchInput) => Promise<unknown>;
		oncancel: () => void;
	}
	let { projectId, initial = {}, limited, submitLabel, onsave, oncancel }: Props = $props();

	const start = untrack(() => initial);
	let label = $state(start.label ?? '');
	let query = $state(start.query ?? '');
	let maxResults = $state<number | string>(start.maxResults ?? PLAN_MAX_RESULTS.default);
	let dateFrom = $state(start.dateFrom ?? '');
	let dateTo = $state(start.dateTo ?? '');
	let note = $state(start.note ?? '');

	let saving = $state(false);
	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!query.trim() || saving) return;
		saving = true;
		await onsave({
			label,
			query,
			maxResults: Number(maxResults) || PLAN_MAX_RESULTS.default,
			dateFrom: dateFrom || null,
			dateTo: dateTo || null,
			note,
			// Kept with the search, if it was checked as it now stands.
			...(result?.counts ? { counts: result.counts } : {})
		});
		saving = false;
	}

	// The count belongs to the exact search that was checked.
	let checked = $state<{ for: string; counts: SearchCounts | null; problem: string | null } | null>(null);
	let checking = $state(false);
	const key = $derived(JSON.stringify([query.trim(), dateFrom, dateTo]));
	const result = $derived(checked?.for === key ? checked : null);
	async function check() {
		if (!query.trim() || checking) return;
		checking = true;
		const asked = key;
		try {
			const counts = await api<SearchCounts>('POST', `/api/projects/${projectId}/plan`, {
				action: 'count',
				query,
				dateFrom: dateFrom || null,
				dateTo: dateTo || null
			});
			checked = { for: asked, counts, problem: null };
		} catch (err) {
			checked = { for: asked, counts: null, problem: messageOf(err) };
		}
		checking = false;
	}
	const kept = $derived(Math.min(Number(maxResults) || PLAN_MAX_RESULTS.default, result?.counts?.withinLimits ?? 0));
</script>

<form onsubmit={submit} class="space-y-5 py-5">
	<div class="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
		<TextField label="Name" bind:value={label} placeholder="Process simulation" maxlength={80} autocomplete="off" />
		<TextField label="Why it’s in the plan (optional)" bind:value={note} placeholder="Complete processes modelled in Aspen Plus" maxlength={600} autocomplete="off" />
	</div>
	<TextArea
		label="Search terms"
		rows={3}
		bind:value={query}
		placeholder={'(biorefinery OR biomass) AND ("process simulation" OR "Aspen Plus")'}
		hint="AND, OR, NOT, “quotes” and (brackets) work. Commas split it into separate searches."
	/>
	<div class="flex flex-wrap items-end gap-3">
		<TextField label="At most" type="number" min={PLAN_MAX_RESULTS.min} max={PLAN_MAX_RESULTS.max} step="50" class="w-32" inputClass="num" bind:value={maxResults}>
			{#snippet end()}<span class="pr-2">papers</span>{/snippet}
		</TextField>
		<TextField label="Published from" type="date" class="w-40" bind:value={dateFrom} />
		<TextField label="Until" type="date" class="w-40" bind:value={dateTo} />
		<Button variant="ghost" class="h-9" onclick={check} loading={checking} disabled={!query.trim()}>Check on OpenAlex</Button>
	</div>
	{#if result}
		<p class="max-w-[72ch] text-[12.5px] {result.problem ? 'text-neg' : 'text-fg-2'}" aria-live="polite">
			{#if result.problem}
				{result.problem}
			{:else if result.counts}
				{plural(result.counts.total, 'paper')} match{result.counts.total === 1 ? 'es' : ''}{limited ? `, ${fmt(result.counts.withinLimits)} within the plan’s limits` : ''}.
				{#if result.counts.withinLimits === 0}
					Nothing to add: try fewer required terms or synonyms joined with OR.
				{:else if result.counts.withinLimits > kept}
					The best {fmt(kept)} are kept; a narrower search keeps the right ones.
				{:else}
					All of them are kept.
				{/if}
			{/if}
		</p>
	{/if}
	<div class="flex items-center gap-2">
		<Button type="submit" variant="primary" loading={saving} disabled={!query.trim()}>{submitLabel}</Button>
		<Button variant="ghost" onclick={oncancel}>Cancel</Button>
	</div>
</form>
