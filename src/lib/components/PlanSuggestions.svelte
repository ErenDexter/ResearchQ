<!-- Asks the AI for searches, shows what OpenAlex has for each, and adds the ones chosen. -->
<script lang="ts">
	import Sparkles from 'lucide-svelte/icons/sparkles';
	import { toast } from 'svelte-sonner';
	import { api, attempt, messageOf } from '$lib/api';
	import { fmt, plural } from '$lib/format';
	import type { PlanView, SearchSuggestion } from '$lib/search-plan';
	import Button from './ui/Button.svelte';
	import Checkbox from './ui/Checkbox.svelte';
	import TextField from './ui/TextField.svelte';

	interface Props {
		projectId: string;
		aiLabel: string;
		limited: boolean;
		onadded: (plan: PlanView) => void;
		onclose: () => void;
	}
	let { projectId, aiLabel, limited, onadded, onclose }: Props = $props();

	/** Below this, a search finds too little to be worth running; above, mostly noise. */
	const FEW = 20;
	const MANY = 5000;

	let request = $state('');
	let asking = $state(false);
	let error = $state('');
	let suggestions = $state<SearchSuggestion[] | null>(null);
	let chosen = $state<boolean[]>([]);

	async function ask(event?: SubmitEvent) {
		event?.preventDefault();
		if (asking) return;
		asking = true;
		error = '';
		try {
			const next = await api<SearchSuggestion[]>('POST', `/api/projects/${projectId}/plan`, { action: 'suggest', request });
			suggestions = next;
			// Searches that can't run, or find nothing, aren't ticked.
			chosen = next.map((s) => !s.problem && (s.counts?.withinLimits ?? 1) > 0);
		} catch (err) {
			error = messageOf(err);
		}
		asking = false;
	}

	const picked = $derived(suggestions?.filter((_, i) => chosen[i]) ?? []);
	let adding = $state(false);
	async function add() {
		adding = true;
		await attempt(async () => {
			const { added, skipped, plan } = await api<{ added: number; skipped: number; plan: PlanView }>(
				'POST',
				`/api/projects/${projectId}/plan/searches`,
				{ searches: picked.map(({ label, query, note }) => ({ label, query, note })) }
			);
			onadded(plan);
			toast.success(`${plural(added, 'search', 'searches')} added`, {
				description: skipped > 0 ? `${plural(skipped, 'was', 'were')} already in the plan.` : undefined
			});
			onclose();
		});
		adding = false;
	}

	function verdict(s: SearchSuggestion): { text: string; tone: string } {
		if (s.problem) return { text: s.problem, tone: 'text-neg' };
		if (!s.counts) return { text: '', tone: '' };
		const { total, withinLimits } = s.counts;
		const match = `${plural(total, 'paper')} match${total === 1 ? 'es' : ''}`;
		const found = limited ? `${match}, ${fmt(withinLimits)} within the plan’s limits` : match;
		if (withinLimits === 0) return { text: `${found}. Nothing to add.`, tone: 'text-warn-fg' };
		if (withinLimits < FEW) return { text: `${found}. Very few.`, tone: 'text-warn-fg' };
		if (withinLimits > MANY) return { text: `${found}. Broad: only the best matches are kept.`, tone: 'text-warn-fg' };
		return { text: found, tone: 'text-fg-2' };
	}
</script>

<div class="border-t border-line py-5">
	<form onsubmit={ask} class="flex flex-wrap items-end gap-3">
		<TextField
			label="What should the searches cover? (optional)"
			class="min-w-64 flex-1"
			bind:value={request}
			placeholder="Complete processes first, then kinetics and feedstock data"
			maxlength={1000}
			autocomplete="off"
		/>
		<Button type="submit" variant="primary" class="h-9" loading={asking}>
			{#if !asking}<Sparkles strokeWidth={1.75} />{/if}
			{asking ? 'Thinking and checking…' : suggestions ? 'Suggest again' : 'Suggest searches'}
		</Button>
		<Button variant="ghost" class="h-9" onclick={onclose}>Close</Button>
	</form>
	<p class="mt-2.5 max-w-[72ch] text-[12.5px] text-fg-3">
		{aiLabel} reads the project’s description and criteria and writes searches; ResearchQ checks each one on OpenAlex and sends back
		any that find too little or too much to be revised once. Nothing is added until you choose.
	</p>
	{#if error}<p class="mt-2 max-w-[72ch] text-[12.5px] text-neg" role="alert">{error}</p>{/if}

	{#if suggestions}
		{#if suggestions.length === 0}
			<p class="mt-5 text-[13px] text-fg-2">Every search suggested is already in the plan.</p>
		{:else}
			<ul class="mt-5">
				{#each suggestions as suggestion, i (suggestion.query)}
					{@const about = verdict(suggestion)}
					<li class="row flex gap-3 py-3.5">
						<div class="pt-0.5"><Checkbox bind:checked={chosen[i]} ariaLabel="Add {suggestion.label}" /></div>
						<div class="min-w-0 flex-1">
							<p class="text-[14px] font-medium">{suggestion.label}</p>
							<p class="mt-1 max-w-[90ch] text-[12.5px] break-words text-fg-2">{suggestion.query}</p>
							{#if suggestion.note}<p class="mt-1 max-w-[90ch] text-[12px] text-fg-3">{suggestion.note}</p>{/if}
							{#if about.text}<p class="mt-1 text-[12px] {about.tone}">{about.text}</p>{/if}
						</div>
					</li>
				{/each}
			</ul>
			<div class="mt-3 flex items-center gap-2">
				<Button variant="primary" onclick={add} loading={adding} disabled={picked.length === 0}>
					Add {plural(picked.length, 'search', 'searches')}
				</Button>
			</div>
		{/if}
	{/if}
</div>
