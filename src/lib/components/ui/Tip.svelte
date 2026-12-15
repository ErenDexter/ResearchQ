<!-- Tooltip around any control. Pass `info` for a small "i" that explains a label. -->
<script lang="ts">
	import { Tooltip } from 'bits-ui';
	import Info from 'lucide-svelte/icons/info';
	import type { Snippet } from 'svelte';
	interface Props {
		text: string;
		side?: 'top' | 'right' | 'bottom' | 'left';
		info?: boolean;
		/** The control to explain; spread the given props on it. */
		trigger?: Snippet<[Record<string, unknown>]>;
	}
	let { text, side = 'top', info = false, trigger }: Props = $props();
</script>

<Tooltip.Root delayDuration={250}>
	{#if info}
		<Tooltip.Trigger type="button" aria-label={text} class="inline-flex rounded-full align-[-2px] text-fg-3 hover:text-fg-2">
			<Info class="size-3.5" strokeWidth={1.75} />
		</Tooltip.Trigger>
	{:else}
		<Tooltip.Trigger>
			{#snippet child({ props })}
				{@render trigger?.(props)}
			{/snippet}
		</Tooltip.Trigger>
	{/if}
	<Tooltip.Portal>
		<Tooltip.Content
			{side}
			sideOffset={6}
			class="pop z-50 max-w-72 origin-(--bits-tooltip-content-transform-origin) rounded-md bg-fg px-2.5 py-1.5 text-[12px] leading-snug font-medium text-surface"
		>
			{text}
		</Tooltip.Content>
	</Tooltip.Portal>
</Tooltip.Root>
