<!-- What has been spent, and how close that is to the cap. Stays in view on every page. -->
<script lang="ts">
	import { page } from '$app/state';
	import { activity } from '$lib/activity.svelte';
	import { formatUsd, SPENT_LABELS } from '$lib/spending';
	import Progress from './ui/Progress.svelte';

	// Live while something runs, from the page load otherwise.
	const spending = $derived(activity.spending ?? page.data.spending);
	const cap = $derived(spending?.cap ?? null);
	const share = $derived(cap && spending ? (cap.usd > 0 ? spending.spentUsd / cap.usd : 1) : 0);
	const tone = $derived(spending?.blocked ? 'neg' : share >= 0.8 ? 'warn' : 'accent');
	// People who only search and screen by hand never spend anything, so don't bring it up.
	const shown = $derived(!!spending && (!!cap || spending.spentUsd > 0 || !!page.data.capabilities?.ai));
</script>

{#if shown && spending}
	<a href="/spending" class="hover-fill mx-3 mb-3 block rounded-lg px-3 py-2.5 transition-colors duration-150" title={spending.blocked?.message}>
		<div class="flex items-baseline justify-between gap-2 text-[12px]">
			<span class="text-fg-3">{spending.blocked ? 'Cap reached' : `Spent ${SPENT_LABELS[spending.period]}`}</span>
			<span class="num whitespace-nowrap {tone === 'neg' ? 'font-medium text-neg' : tone === 'warn' ? 'font-medium text-warn-fg' : 'text-fg-2'}">
				{formatUsd(spending.spentUsd)}{cap ? ` of ${formatUsd(cap.usd)}` : ''}
			</span>
		</div>
		{#if cap}
			<div class="mt-2"><Progress value={share * 100} {tone} label="Share of the spending cap used" /></div>
		{/if}
	</a>
{/if}
