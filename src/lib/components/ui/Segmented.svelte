<!-- One choice of a few. The white pill slides to the selected option. -->
<script lang="ts" generics="T extends string">
	import { tick } from 'svelte';

	interface Props {
		value: T;
		options: readonly { value: T; label: string; count?: number }[];
		ariaLabel: string;
		onchange?: (value: T) => void;
		class?: string;
	}
	let { value = $bindable(), options, ariaLabel, onchange, class: className = '' }: Props = $props();

	let track = $state<HTMLDivElement>();
	let pill = $state<{ left: number; width: number } | null>(null);
	let animated = $state(false);

	function measure() {
		const selected = track?.querySelector<HTMLElement>('[aria-checked="true"]');
		pill = selected ? { left: selected.offsetLeft, width: selected.offsetWidth } : null;
	}
	$effect(() => {
		void value;
		void options;
		tick().then(() => {
			measure();
			// One frame after the first measurement, so the pill doesn't fly in on load.
			if (!animated) requestAnimationFrame(() => (animated = true));
		});
	});
	$effect(() => {
		if (!track) return;
		const observer = new ResizeObserver(measure);
		observer.observe(track);
		return () => observer.disconnect();
	});

	function choose(next: T) {
		if (next === value) return;
		value = next;
		onchange?.(next);
	}
	function onkeydown(event: KeyboardEvent) {
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
		if (!step) return;
		event.preventDefault();
		const index = options.findIndex((o) => o.value === value);
		choose(options[(index + step + options.length) % options.length].value);
		tick().then(() => track?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
	}
</script>

<div
	bind:this={track}
	role="radiogroup"
	tabindex="-1"
	aria-label={ariaLabel}
	{onkeydown}
	class="relative inline-flex h-8 max-w-full overflow-x-auto rounded-lg bg-[color-mix(in_oklch,var(--fg)_5.5%,transparent)] p-[3px] {className}"
>
	{#if pill}
		<span
			class="absolute inset-y-[3px] rounded-[6px] bg-surface dark:bg-surface-3 shadow-[0_0_0_1px_var(--line),var(--elev-sm)] {animated
				? 'transition-[left,width] duration-450 ease-expo'
				: ''}"
			style="left: {pill.left}px; width: {pill.width}px"
		></span>
	{/if}
	{#each options as option (option.value)}
		{@const selected = option.value === value}
		<button
			type="button"
			role="radio"
			aria-checked={selected}
			tabindex={selected ? 0 : -1}
			onclick={() => choose(option.value)}
			class="relative flex items-center gap-1.5 rounded-[6px] px-2.5 text-[12.5px] font-medium whitespace-nowrap transition-colors duration-150 {selected
				? `text-fg ${pill ? '' : 'bg-surface dark:bg-surface-3'}`
				: 'text-fg-3 hover:text-fg-2'}"
		>
			{option.label}
			{#if option.count !== undefined}<span class="num text-[11.5px] text-fg-3">{option.count}</span>{/if}
		</button>
	{/each}
</div>
