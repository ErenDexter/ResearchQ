<!-- One cell of a stat strip. The figure counts up; screen readers get the real value at once. -->
<script lang="ts">
	import { Tween } from 'svelte/motion';
	import { expoOut } from 'svelte/easing';
	import { untrack } from 'svelte';
	import ArrowRight from 'lucide-svelte/icons/arrow-right';
	import { ms } from '$lib/motion';
	import { compact } from '$lib/format';
	import Tip from './Tip.svelte';

	interface Props {
		label: string;
		value: number;
		format?: (n: number) => string;
		note?: string;
		info?: string;
		href?: string;
		index?: number;
	}
	let { label, value, format = compact, note, info, href, index = 0 }: Props = $props();
	const tween = new Tween(0, { easing: expoOut });
	$effect(() => {
		const target = value;
		untrack(() => void tween.set(target, { duration: ms(1100), delay: ms(index * 60) }));
	});
</script>

<svelte:element
	this={href ? 'a' : 'div'}
	{href}
	class="group relative flex flex-col bg-surface px-5 pt-4 pb-4 transition-colors duration-150 {href ? 'hover:bg-surface-2' : ''}"
>
	<span class="flex items-center gap-1.5 text-[12.5px] font-medium text-fg-2">
		{label}
		{#if info}<Tip text={info} info />{/if}
		{#if href}
			<ArrowRight class="ml-auto size-3.5 -translate-x-1 text-fg-3 opacity-0 transition duration-200 group-hover:translate-x-0 group-hover:opacity-100" strokeWidth={1.75} />
		{/if}
	</span>
	<span class="display mt-3 text-[36px] leading-none">
		<span class="sr-only">{format(value)}</span>
		<span aria-hidden="true">{format(Math.round(tween.current))}</span>
	</span>
	<span class="mt-auto min-h-[18px] pt-2 text-[12px] text-fg-3">{note ?? ''}</span>
</svelte:element>
