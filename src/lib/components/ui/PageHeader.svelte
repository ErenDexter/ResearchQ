<script lang="ts">
	import type { Snippet } from 'svelte';
	interface Props {
		title: string;
		/** Browser tab title, when it should differ from the heading. */
		tab?: string;
		description?: string;
		crumbs?: { label: string; href: string }[];
		meta?: Snippet;
		actions?: Snippet;
		/** For long titles, such as a paper's. */
		small?: boolean;
	}
	let { title, tab, description, crumbs = [], meta, actions, small = false }: Props = $props();
</script>

<svelte:head><title>{tab ?? title} · ResearchQ</title></svelte:head>

<header class="enter mb-9 flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
	<div class="min-w-0 {small ? 'max-w-[860px]' : ''}">
		{#if crumbs.length > 0}
			<nav aria-label="Breadcrumb" class="mb-3 flex flex-wrap items-center gap-1.5 text-[12.5px] text-fg-3">
				{#each crumbs as crumb, i (crumb.href)}
					{#if i > 0}<span class="text-fg-3/60">/</span>{/if}
					<a href={crumb.href} class="transition-colors hover:text-fg">{crumb.label}</a>
				{/each}
			</nav>
		{/if}
		<h1 class="display-title text-balance {small ? 'text-[26px] leading-[1.18]' : 'text-[32px] leading-[1.08] sm:text-[36px]'}">{title}</h1>
		{#if description}<p class="mt-2.5 max-w-[68ch] text-[13.5px] text-fg-2">{description}</p>{/if}
		{#if meta}<div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px] text-fg-3">{@render meta()}</div>{/if}
	</div>
	{#if actions}<div class="flex flex-wrap items-center gap-2 print:hidden">{@render actions()}</div>{/if}
</header>
