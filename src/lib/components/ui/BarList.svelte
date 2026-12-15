<!-- Label | bar on a shared scale | value -->
<script lang="ts">
	import { fmt } from '$lib/format';
	interface Props {
		items: { label: string; value: number; href?: string }[];
		limit?: number;
		format?: (value: number) => string;
		/** Tailwind width of the value column, e.g. '4.5rem'. */
		valueWidth?: string;
		empty?: string;
	}
	let { items, limit = 8, format = fmt, valueWidth = '2.5rem', empty = 'Nothing to show yet.' }: Props = $props();
	let expanded = $state(false);
	const max = $derived(Math.max(0, ...items.map((i) => i.value)) || 1);
	const shown = $derived(expanded ? items : items.slice(0, limit));
</script>

{#if items.length === 0}
	<p class="text-[13px] text-fg-3">{empty}</p>
{:else}
	<ul class="space-y-1">
		{#each shown as item, i (item.label)}
			<li class="grid items-center gap-3 py-1" style="grid-template-columns: minmax(0, 2fr) minmax(0, 3fr) {valueWidth}">
				{#if item.href}
					<a href={item.href} class="truncate text-[13px] text-fg-2 transition-colors hover:text-accent" title={item.label}>{item.label}</a>
				{:else}
					<span class="truncate text-[13px] text-fg-2" title={item.label}>{item.label}</span>
				{/if}
				<span class="h-1.5 rounded-full bg-[color-mix(in_oklch,var(--fg)_5%,transparent)]">
					<span class="grow-x block h-full rounded-full bg-accent/60" style="--i: {i}; width: {(item.value / max) * 100}%"></span>
				</span>
				<span class="num text-right text-[12px] text-fg-2">{format(item.value)}</span>
			</li>
		{/each}
	</ul>
	{#if items.length > limit}
		<button type="button" class="mt-2 text-[12.5px] text-fg-3 transition-colors hover:text-fg" onclick={() => (expanded = !expanded)}>
			{expanded ? 'Show fewer' : `Show all ${items.length}`}
		</button>
	{/if}
{/if}
