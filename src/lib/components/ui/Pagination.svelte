<script lang="ts">
	import ChevronLeft from 'lucide-svelte/icons/chevron-left';
	import ChevronRight from 'lucide-svelte/icons/chevron-right';
	import { fmt } from '$lib/format';
	import Button from './Button.svelte';
	interface Props {
		page: number;
		limit: number;
		total: number;
		/** Address of another page of this list. */
		href: (page: number) => string;
	}
	let { page, limit, total, href }: Props = $props();
	const pages = $derived(Math.max(1, Math.ceil(total / limit)));
</script>

{#if total > limit}
	<nav aria-label="Pages" class="mt-5 flex items-center justify-between border-t border-line pt-4 text-[12.5px] text-fg-3">
		<span class="num">{fmt((page - 1) * limit + 1)}–{fmt(Math.min(page * limit, total))} of {fmt(total)}</span>
		<span class="flex items-center gap-1.5">
			<span class="num mr-1.5">Page {page} of {pages}</span>
			{#if page > 1}
				<Button size="icon-sm" href={href(page - 1)} aria-label="Previous page"><ChevronLeft strokeWidth={1.75} /></Button>
			{:else}
				<Button size="icon-sm" disabled aria-label="Previous page"><ChevronLeft strokeWidth={1.75} /></Button>
			{/if}
			{#if page < pages}
				<Button size="icon-sm" href={href(page + 1)} aria-label="Next page"><ChevronRight strokeWidth={1.75} /></Button>
			{:else}
				<Button size="icon-sm" disabled aria-label="Next page"><ChevronRight strokeWidth={1.75} /></Button>
			{/if}
		</span>
	</nav>
{/if}
