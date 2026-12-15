<!-- Include / exclude. Pressing the chosen one again clears the decision. -->
<script lang="ts">
	import Check from 'lucide-svelte/icons/check';
	import X from 'lucide-svelte/icons/x';
	import { api, attempt } from '$lib/api';

	interface Props {
		paperId: string;
		value: boolean | null;
		labels?: boolean;
		onchange?: (value: boolean | null) => void;
	}
	let { paperId, value = $bindable(), labels = false, onchange }: Props = $props();

	export async function decide(next: boolean) {
		const previous = value;
		const decision = previous === next ? null : next;
		value = decision;
		onchange?.(decision);
		const saved = await attempt(() => api('PATCH', `/api/papers/${paperId}`, { isRelevant: decision }));
		if (!saved) {
			value = previous;
			onchange?.(previous);
		}
	}
	const base =
		'inline-flex h-7 items-center justify-center gap-1.5 rounded-md text-[12.5px] font-medium transition duration-150 active:scale-[0.97]';
	const size = $derived(labels ? 'px-2.5' : 'w-7');
</script>

<div class="inline-flex gap-1" role="group" aria-label="Screening decision">
	<button
		type="button"
		aria-pressed={value === true}
		aria-label="Include"
		title="Include"
		onclick={() => decide(true)}
		class="{base} {size} {value === true ? 'bg-pos-soft text-pos' : 'text-fg-3 hover:bg-pos-soft hover:text-pos'}"
	>
		<Check class="size-4" strokeWidth={2} />
		{#if labels}{value === true ? 'Included' : 'Include'}{/if}
	</button>
	<button
		type="button"
		aria-pressed={value === false}
		aria-label="Exclude"
		title="Exclude"
		onclick={() => decide(false)}
		class="{base} {size} {value === false ? 'bg-neg-soft text-neg' : 'text-fg-3 hover:bg-neg-soft hover:text-neg'}"
	>
		<X class="size-4" strokeWidth={2} />
		{#if labels}{value === false ? 'Excluded' : 'Exclude'}{/if}
	</button>
</div>
