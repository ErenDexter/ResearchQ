<script lang="ts">
	import './layout.css';
	import { onMount, untrack } from 'svelte';
	import { Dialog, Tooltip } from 'bits-ui';
	import { Toaster } from 'svelte-sonner';
	import ChevronsUpDown from 'lucide-svelte/icons/chevrons-up-down';
	import MenuIcon from 'lucide-svelte/icons/menu';
	import Plus from 'lucide-svelte/icons/plus';
	import Search from 'lucide-svelte/icons/search';
	import Settings2 from 'lucide-svelte/icons/settings-2';
	import { goto, invalidateAll, onNavigate } from '$app/navigation';
	import { navigating, page } from '$app/state';
	import { activity } from '$lib/activity.svelte';
	import { setProjectId, takeLegacyProjectId } from '$lib/current-project';
	import { fmt, plural } from '$lib/format';
	import { ms } from '$lib/motion';
	import CommandPalette from '$lib/components/CommandPalette.svelte';
	import ConfirmDialog from '$lib/components/ui/ConfirmDialog.svelte';
	import Icon, { type IconName } from '$lib/components/ui/Icon.svelte';
	import Kbd from '$lib/components/ui/Kbd.svelte';
	import Logo from '$lib/components/ui/Logo.svelte';
	import SpendingMeter from '$lib/components/SpendingMeter.svelte';
	import Menu from '$lib/components/ui/Menu.svelte';
	import ThemeToggle from '$lib/components/ui/ThemeToggle.svelte';

	let { children, data } = $props();

	const projects = $derived(data.projects ?? []);
	const current = $derived(projects.find((p) => p.id === data.currentProjectId));

	type NavItem = { href: string; label: string; icon: IconName };
	const groups: { label?: string; items: NavItem[] }[] = [
		{ items: [{ href: '/', label: 'Dashboard', icon: 'home' }] },
		{
			label: 'Collect',
			items: [
				{ href: '/plan', label: 'Search plan', icon: 'plan' },
				{ href: '/search', label: 'Search', icon: 'search' },
				{ href: '/papers', label: 'Papers', icon: 'papers' },
				{ href: '/corpus', label: 'Corpus', icon: 'library' },
				{ href: '/jobs', label: 'Search history', icon: 'activity' }
			]
		},
		{
			label: 'Understand',
			items: [
				{ href: '/cross-reference', label: 'Matrix', icon: 'matrix' },
				{ href: '/analysis', label: 'Analysis', icon: 'analysis' },
				{ href: '/intelligence', label: 'Intelligence', icon: 'insight' },
				{ href: '/journals', label: 'Venues', icon: 'venue' },
				{ href: '/authors', label: 'Authors', icon: 'author' },
				{ href: '/keywords', label: 'Keywords', icon: 'keyword' }
			]
		},
		{ label: 'Review', items: [{ href: '/literature-review', label: 'Literature review', icon: 'review' }] },
		{
			label: 'Workspace',
			items: [
				{ href: '/projects', label: 'Projects', icon: 'project' },
				{ href: '/spending', label: 'Spending', icon: 'spending' },
				{ href: '/settings', label: 'Settings', icon: 'settings' }
			]
		}
	];
	const allPages = groups.flatMap((g) => g.items);

	// The highlight moves on click, not after the page has loaded.
	const path = $derived(navigating.to?.url.pathname ?? page.url.pathname);
	const isCurrent = (href: string) => (href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`));
	const currentHref = $derived(allPages.find((p) => isCurrent(p.href))?.href);

	let drawerOpen = $state(false);
	let paletteOpen = $state(false);

	// ─── Project ──────────────────────────────────────────────────────

	async function selectProject(id: string) {
		setProjectId(id);
		// A paper or review belongs to the old project, so leave pages about one thing.
		if (page.route.id?.includes('[') || page.url.pathname === '/literature-review/active') await goto('/');
		await invalidateAll();
	}

	onMount(() => {
		// Carry over a selection saved by older versions (localStorage only).
		const legacy = takeLegacyProjectId();
		if (legacy && legacy !== data.currentProjectId && projects.some((p) => p.id === legacy)) {
			void selectProject(legacy);
		}
	});

	// Derived, so reloading the page's data doesn't restart the watcher.
	const projectId = $derived(data.currentProjectId);
	$effect(() => (projectId ? activity.watch(projectId) : undefined));

	// Something finished in the background: reload what this page shows.
	let seen = 0;
	$effect(() => {
		const version = activity.version;
		if (version !== seen) {
			seen = version;
			untrack(() => void invalidateAll());
		}
	});

	// ─── Motion ───────────────────────────────────────────────────────

	let nav = $state<HTMLElement>();
	let highlight = $state<{ top: number; height: number } | null>(null);
	let highlightAnimated = $state(false);
	function measureHighlight() {
		const link = nav?.querySelector<HTMLElement>('[aria-current="page"]');
		highlight = link ? { top: link.offsetTop, height: link.offsetHeight } : null;
		if (!highlightAnimated) requestAnimationFrame(() => (highlightAnimated = true));
	}
	$effect(() => {
		void currentHref;
		if (nav) measureHighlight();
	});

	let slow = $state(false);
	$effect(() => {
		if (!navigating.to) {
			slow = false;
			return;
		}
		const timer = setTimeout(() => (slow = true), 150);
		return () => clearTimeout(timer);
	});

	onNavigate((navigation) => {
		drawerOpen = false;
		const samePage = navigation.from?.url.pathname === navigation.to?.url.pathname;
		if (samePage || !document.startViewTransition || !ms(1)) return;
		return new Promise((resolve) => {
			document.startViewTransition(async () => {
				resolve();
				await navigation.complete;
			});
		});
	});
</script>

<svelte:head><title>ResearchQ</title></svelte:head>

{#snippet sidebar(desktop: boolean)}
	<div class="flex items-center justify-between px-4 pt-5 pb-4">
		<a href="/" class="flex items-center gap-2.5">
			<Logo />
			<span>
				<span class="block text-[14px] leading-tight font-bold">ResearchQ</span>
				<span class="block text-[10.5px] leading-tight text-fg-3">Literature reviews</span>
			</span>
		</a>
		<ThemeToggle />
	</div>

	{#if projects.length > 0}
		<div class="px-3">
			<Menu
				align="start"
				class="w-56"
				items={[
					...projects.map((p) => ({
						label: p.name,
						hint: fmt(p.paperCount),
						checked: p.id === data.currentProjectId,
						onselect: () => selectProject(p.id)
					})),
					'separator' as const,
					{ label: 'New project', icon: Plus, href: '/projects/new' },
					...(current ? [{ label: 'Project setup', icon: Settings2, href: `/projects/${current.id}/settings` }] : [])
				]}
			>
				{#snippet trigger(props)}
					<button
						{...props}
						type="button"
						class="flex w-full items-center gap-2 rounded-lg bg-surface px-3 py-2 text-left shadow-[inset_0_0_0_1px_var(--line)] transition-shadow duration-150 hover:shadow-[inset_0_0_0_1px_var(--line-strong)]"
					>
						<span class="min-w-0 flex-1">
							<span class="block truncate text-[13px] font-medium">{current?.name ?? 'Choose a project'}</span>
							<span class="block text-[11.5px] text-fg-3">{plural(current?.paperCount ?? 0, 'paper')}</span>
						</span>
						<ChevronsUpDown class="size-3.5 shrink-0 text-fg-3" strokeWidth={1.75} />
					</button>
				{/snippet}
			</Menu>
		</div>
	{/if}

	<div class="px-3 pt-2">
		<button
			type="button"
			onclick={() => {
				drawerOpen = false;
				paletteOpen = true;
			}}
			class="hover-fill flex h-8 w-full items-center gap-2.5 rounded-lg px-3 text-[13.5px] text-fg-3 transition-colors duration-150 hover:text-fg-2"
		>
			<Search class="size-4" strokeWidth={1.75} />
			<span class="flex-1 text-left">Go to…</span>
			<span class="hidden gap-1 lg:flex"><Kbd>Ctrl</Kbd><Kbd>K</Kbd></span>
		</button>
	</div>

	{#snippet links()}
		{#each groups as group (group.label ?? '')}
			{#if group.label}<p class="eyebrow mt-4 mb-1.5 px-3">{group.label}</p>{/if}
			{#each group.items as item (item.href)}
				{@const active = item.href === currentHref}
				<a
					href={item.href}
					aria-current={active ? 'page' : undefined}
					class="relative mb-px flex h-8 items-center gap-2.5 rounded-lg px-3 text-[13.5px] transition-colors duration-150 {active
						? `font-medium text-fg ${desktop && highlight ? '' : 'bg-surface shadow-[0_0_0_1px_var(--line)]'}`
						: 'text-fg-2 hover:bg-[color-mix(in_oklch,var(--fg)_4.5%,transparent)] hover:text-fg'}"
				>
					<Icon name={item.icon} />
					<span class="flex-1">{item.label}</span>
					{#if item.href === '/jobs' && activity.jobs.length > 0}
						<span class="pulse relative size-1.5 rounded-full bg-accent" title="A search is running"></span>
					{:else if item.href === '/corpus' && activity.downloading > 0}
						<span class="num text-[11.5px] font-medium text-accent" title="Downloads left">{fmt(activity.downloading)}</span>
					{/if}
				</a>
			{/each}
		{/each}
	{/snippet}

	{#if desktop}
		<nav bind:this={nav} aria-label="Main" class="relative flex-1 overflow-y-auto px-3 pt-2 pb-6">
			{#if highlight}
				<span
					class="absolute inset-x-3 rounded-lg bg-surface shadow-[0_0_0_1px_var(--line),var(--elev-xs)] {highlightAnimated
						? 'transition-[top] duration-450 ease-expo'
						: ''}"
					style="top: {highlight.top}px; height: {highlight.height}px"
				>
					<span class="absolute top-1/2 left-0 h-3.5 w-0.5 -translate-y-1/2 rounded-r-full bg-accent"></span>
				</span>
			{/if}
			{@render links()}
		</nav>
	{:else}
		<nav aria-label="Main" class="flex-1 overflow-y-auto px-3 pt-2 pb-6">{@render links()}</nav>
	{/if}
	<SpendingMeter />
{/snippet}

<Tooltip.Provider>
	<a
		href="#content"
		class="fixed top-3 left-3 z-60 -translate-y-20 rounded-lg bg-fg px-3 py-2 text-[13px] font-medium text-surface focus:translate-y-0"
		>Skip to content</a
	>

	{#if slow}
		<div class="fixed inset-x-0 top-0 z-60 h-0.5" aria-hidden="true">
			<div class="nav-progress h-full bg-accent shadow-[0_0_8px_var(--accent)]"></div>
		</div>
	{/if}

	<aside class="fixed inset-y-0 left-0 z-30 hidden w-[248px] flex-col bg-bg lg:flex print:hidden">
		{@render sidebar(true)}
	</aside>

	<header class="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-surface/85 px-4 backdrop-blur-md backdrop-saturate-150 lg:hidden print:hidden">
		<Dialog.Root bind:open={drawerOpen}>
			<Dialog.Trigger aria-label="Open menu" class="hover-fill -ml-1.5 inline-flex size-9 items-center justify-center rounded-lg text-fg-2">
				<MenuIcon class="size-5" strokeWidth={1.75} />
			</Dialog.Trigger>
			<Dialog.Portal>
				<Dialog.Overlay class="overlay fixed inset-0 z-40 bg-(--scrim) backdrop-blur-[2px]" />
				<Dialog.Content class="drawer fixed inset-y-0 left-0 z-50 flex w-[280px] flex-col bg-bg shadow-lg outline-none">
					<Dialog.Title class="sr-only">Menu</Dialog.Title>
					{@render sidebar(false)}
				</Dialog.Content>
			</Dialog.Portal>
		</Dialog.Root>
		<span class="min-w-0 truncate text-[14px] font-medium">{current?.name ?? 'ResearchQ'}</span>
	</header>

	<div class="lg:py-2 lg:pr-2 lg:pl-[248px] print:p-0">
		<main
			id="content"
			class="bg-surface lg:min-h-[calc(100vh-16px)] lg:rounded-2xl lg:shadow-sheet print:rounded-none print:shadow-none"
		>
			<div class="mx-auto max-w-[1280px] px-4 pt-7 pb-20 sm:px-6 lg:px-10 lg:pt-10 xl:px-12 print:p-0">
				{@render children()}
			</div>
		</main>
	</div>

	<CommandPalette bind:open={paletteOpen} pages={allPages} {projects} onproject={selectProject} />
	<ConfirmDialog />
	<Toaster
		position="bottom-right"
		toastOptions={{
			unstyled: true,
			classes: {
				toast: 'flex w-[356px] max-w-full items-start gap-2.5 rounded-xl bg-surface p-4 text-[13px] text-fg shadow-lg',
				title: 'font-medium',
				description: 'mt-0.5 text-[12.5px] text-fg-3',
				success: '[&_[data-icon]]:text-pos',
				error: '[&_[data-icon]]:text-neg',
				warning: '[&_[data-icon]]:text-warn-fg'
			}
		}}
	/>
</Tooltip.Provider>

<style>
	.nav-progress {
		transform-origin: left;
		animation: nav-progress 6s cubic-bezier(0.08, 0.8, 0.2, 1) forwards;
	}
	@keyframes nav-progress {
		from {
			transform: scaleX(0.04);
		}
		to {
			transform: scaleX(0.88);
		}
	}
</style>
