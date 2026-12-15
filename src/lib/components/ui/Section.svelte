<!-- A titled part of a page: a hairline and space, never a box. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	interface Props {
		title?: string;
		description?: string;
		/** Content starts with its own rule (a table or list). */
		flush?: boolean;
		/** Position on the page, for the staggered entrance. */
		i?: number;
		actions?: Snippet;
		children?: Snippet;
		class?: string;
	}
	let { title, description, flush = false, i = 1, actions, children, class: className = '' }: Props = $props();
	const uid = $props.id();
</script>

<section class="enter min-w-0 {className}" style="--i: {i}" aria-labelledby={title ? uid : undefined}>
	{#if title}
		<div class="relative flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-t border-line pt-4 {flush ? 'pb-3' : 'pb-5'}">
			<span class="section-rule absolute -top-px left-0 h-px w-6 bg-fg"></span>
			<div class="min-w-0">
				<h2 id={uid} class="text-[14px] font-semibold tracking-[-0.01em]">{title}</h2>
				{#if description}<p class="mt-0.5 max-w-[68ch] text-[12.5px] text-fg-3">{description}</p>{/if}
			</div>
			{#if actions}<div class="flex flex-wrap items-center gap-2">{@render actions()}</div>{/if}
		</div>
	{/if}
	{@render children?.()}
</section>
