<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { fly, slide } from 'svelte/transition';
	import { expoOut } from 'svelte/easing';
	import { toast } from 'svelte-sonner';
	import Download from 'lucide-svelte/icons/download';
	import Search from 'lucide-svelte/icons/search';
	import Sparkles from 'lucide-svelte/icons/sparkles';
	import X from 'lucide-svelte/icons/x';
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { activity } from '$lib/activity.svelte';
	import { api, attempt } from '$lib/api';
	import { fmt, plural } from '$lib/format';
	import { ms } from '$lib/motion';
	import { authorLine, decisionStatus, isStated, PAPER_ACCESS, PAPER_ACCESS_LABELS, plainTitle } from '$lib/papers';
	import Decision from '$lib/components/Decision.svelte';
	import PdfControl from '$lib/components/PdfControl.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import Checkbox from '$lib/components/ui/Checkbox.svelte';
	import { confirm } from '$lib/components/ui/confirm.svelte';
	import Empty from '$lib/components/ui/Empty.svelte';
	import Kbd from '$lib/components/ui/Kbd.svelte';
	import Menu from '$lib/components/ui/Menu.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Pagination from '$lib/components/ui/Pagination.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import Segmented from '$lib/components/ui/Segmented.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import Status from '$lib/components/ui/Status.svelte';

	let { data } = $props();
	const projectId = $derived(page.data.currentProjectId);
	const capabilities = $derived(page.data.capabilities!);
	const params = $derived(page.url.searchParams);
	const counts = $derived(data.list.counts);
	const all = $derived(counts.included + counts.unscreened + counts.excluded);

	// Local copies, so a decision shows at once and the list doesn't jump while you work through it.
	let papers = $derived(data.list.papers.map((p) => ({ ...p })));

	const screening = $derived(params.get('screening') ?? (params.get('relevant') === 'true' ? 'included' : 'all'));
	const access = $derived(PAPER_ACCESS.find((a) => a === params.get('access')));
	const isNarrowed = $derived(['search', 'year', 'pdf', 'jobId', 'keyword'].some((k) => params.get(k)));
	const isFiltered = $derived(isNarrowed || !!access);
	// AI screening covers the whole project or its open-access papers, so it is only offered on those lists.
	const canScreenWithAi = $derived(capabilities.ai && counts.unscreened > 0 && !isNarrowed && (!access || access === 'open'));

	// ─── Filters ──────────────────────────────────────────────────────

	function addressWith(changes: Record<string, string | null>): string {
		const next = new URLSearchParams(params);
		next.delete('relevant');
		if (!('screening' in changes) && screening !== 'all') next.set('screening', screening);
		for (const [key, value] of Object.entries({ page: null, ...changes })) {
			if (value) next.set(key, value);
			else next.delete(key);
		}
		const search = next.toString();
		return `/papers${search ? `?${search}` : ''}`;
	}
	const filter = (changes: Record<string, string | null>) =>
		goto(addressWith(changes), { keepFocus: true, noScroll: true });

	let search = $derived(params.get('search') ?? '');
	let typing: ReturnType<typeof setTimeout>;
	function onsearch() {
		clearTimeout(typing);
		const value = search.trim();
		typing = setTimeout(() => void filter({ search: value || null }), 350);
	}

	// ─── Selection ────────────────────────────────────────────────────

	let selected = $state<Set<string>>(new Set());
	$effect(() => {
		// Another filter or project means other papers.
		void data.filters;
		untrack(() => (selected = new Set()));
	});
	const onPage = $derived(papers.filter((p) => selected.has(p.id)).length);
	function toggle(id: string, on = !selected.has(id)) {
		const next = new Set(selected);
		if (on) next.add(id);
		else next.delete(id);
		selected = next;
	}
	async function selectMatching() {
		await attempt(async () => {
			const { ids } = await api<{ ids: string[] }>('GET', `/api/papers?${data.filters}&idsOnly`);
			selected = new Set(ids);
		});
	}

	let working = $state(false);
	async function apply(action: 'include' | 'exclude' | 'delete') {
		const ids = [...selected];
		if (action === 'delete') {
			const sure = await confirm({
				title: `Delete ${plural(ids.length, 'paper')}?`,
				body: 'They are removed from the project together with their saved PDFs, and later searches may find them again. To keep a paper out for good, exclude it instead.',
				action: 'Delete',
				danger: true
			});
			if (!sure) return;
		}
		working = true;
		const done = await attempt(() => api('POST', `/api/projects/${projectId}/papers`, { action, paperIds: ids }));
		if (done) {
			const verb = { include: 'included', exclude: 'excluded', delete: 'deleted' }[action];
			toast.success(`${plural(ids.length, 'paper')} ${verb}`);
			selected = new Set();
			await invalidateAll();
		}
		working = false;
	}
	async function getPdfs() {
		working = true;
		await attempt(async () => {
			const { queued } = await api<{ queued: number }>('POST', `/api/projects/${projectId}/downloads`, {
				paperIds: [...selected]
			});
			toast.success(queued > 0 ? `Getting ${plural(queued, 'PDF')}` : 'Those PDFs are already saved or on their way', {
				description: queued > 0 ? 'You can keep working. Progress is in Corpus.' : undefined
			});
			selected = new Set();
			await activity.refresh();
			await invalidateAll();
		});
		working = false;
	}

	// ─── Keyboard ─────────────────────────────────────────────────────

	let current = $state<number | null>(null);
	$effect(() => {
		void data.filters;
		void data.list.page;
		untrack(() => (current = screening === 'unscreened' && data.list.papers.length > 0 ? 0 : null));
	});
	let decisions = $state<(Decision | undefined)[]>([]);
	let pdfs = $state<(PdfControl | undefined)[]>([]);

	async function move(to: number) {
		current = Math.min(papers.length - 1, Math.max(0, to));
		await tick();
		// Keep the paper being read in the same place, with room for its abstract below.
		document.querySelector('[data-current="true"]')?.scrollIntoView({ block: 'start', behavior: ms(1) ? 'smooth' : 'auto' });
	}
	function onkeydown(event: KeyboardEvent) {
		const target = event.target as HTMLElement;
		if (event.ctrlKey || event.metaKey || event.altKey || papers.length === 0) return;
		if (target.closest('input, textarea, select, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [contenteditable]')) return;
		const at = current ?? -1;
		const key = event.key.toLowerCase();
		const paper = papers[at];
		if (key === 'j') void move(at + 1);
		else if (key === 'k') void move(at - 1);
		else if (!paper) return;
		else if (key === 'i' || key === 'e') {
			void decisions[at]?.decide(key === 'i');
			if (at < papers.length - 1) void move(at + 1);
		} else if (key === 'x') toggle(paper.id);
		else if (key === 'd') void pdfs[at]?.get();
		else if (key === 'o') void goto(`/papers/${paper.id}`);
		else return;
		event.preventDefault();
	}

	async function screenWithAi() {
		await attempt(async () => {
			await api('POST', '/api/jobs', { type: 'ai_screening', projectId, openAccessOnly: access === 'open' });
			await activity.refresh();
			toast.success(`${capabilities.aiLabel} is screening your papers`, { description: 'Decisions appear here as they are made.' });
		});
	}

	const exportAs = (format: string) => `/api/projects/${projectId}/export?format=${format}&${data.filters}`;
	const tabs = $derived([
		{ value: 'all', label: 'All', count: all },
		{ value: 'unscreened', label: 'To screen', count: counts.unscreened },
		{ value: 'included', label: 'Included', count: counts.included },
		{ value: 'excluded', label: 'Excluded', count: counts.excluded }
	]);
</script>

<svelte:window {onkeydown} />

<PageHeader title="Papers" description="Everything your searches found. Include what belongs in your review, and get the PDFs.">
	{#snippet actions()}
		{#if canScreenWithAi}
			<Button onclick={screenWithAi}><Sparkles strokeWidth={1.75} /> Screen {fmt(counts.unscreened)} with {capabilities.aiLabel}</Button>
		{/if}
		<Menu
			items={[
				{ label: 'CSV, for spreadsheets', href: exportAs('csv'), target: '_blank' },
				{ label: 'BibTeX, for references', href: exportAs('bibtex'), target: '_blank' },
				{ label: 'JSON, for other tools', href: exportAs('json'), target: '_blank' }
			]}
		>
			{#snippet trigger(props)}<Button {...props}><Download strokeWidth={1.75} /> Export this list</Button>{/snippet}
		</Menu>
	{/snippet}
</PageHeader>

<Section i={1}>
	<div class="flex flex-wrap items-center gap-3 border-t border-line pt-4 pb-4">
		<Segmented
			ariaLabel="Screening decision"
			value={screening}
			options={tabs}
			onchange={(value) => void filter({ screening: value === 'all' ? null : value })}
		/>
		<div class="relative min-w-44 flex-1">
			<Search class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" strokeWidth={1.75} />
			<input type="search" bind:value={search} oninput={onsearch} placeholder="Find by title" aria-label="Find by title" class="field h-8 pr-3 pl-9 text-[13px]!" />
		</div>
		<Select
			ariaLabel="Access"
			class="w-40"
			value={access ?? 'any'}
			options={[
				{ value: 'any', label: 'Any access' },
				...PAPER_ACCESS.map((value) => ({ value, label: PAPER_ACCESS_LABELS[value] }))
			]}
			onchange={(value) => void filter({ access: value === 'any' ? null : value })}
		/>
		<Select
			ariaLabel="PDF"
			class="w-36"
			value={params.get('pdf') ?? 'any'}
			options={[
				{ value: 'any', label: 'Any PDF state' },
				{ value: 'saved', label: 'PDF saved' },
				{ value: 'missing', label: 'No PDF yet' },
				{ value: 'failed', label: 'Couldn’t get PDF' }
			]}
			onchange={(value) => void filter({ pdf: value === 'any' ? null : value })}
		/>
		<Select
			ariaLabel="Sort by"
			class="w-40"
			value={params.get('sort') ?? 'year'}
			options={[
				{ value: 'year', label: 'Newest first' },
				{ value: 'cited', label: 'Most cited' },
				{ value: 'links', label: 'Most linked to yours' },
				{ value: 'added', label: 'Last added' },
				{ value: 'uncertain', label: 'AI least sure' }
			]}
			onchange={(value) => void filter({ sort: value === 'year' ? null : value })}
		/>
	</div>

	{#if isFiltered}
		<p class="flex flex-wrap items-center gap-2 pb-3 text-[12.5px] text-fg-3">
			{plural(data.list.total, 'paper')}
			{params.get('jobId') ? 'from one search' : ''}
			{params.get('year') ? `from ${params.get('year')}` : ''}
			{params.get('keyword') ? `about “${params.get('keyword')}”` : ''}
			{params.get('search') ? `with “${params.get('search')}” in the title` : ''}
			<a href="/papers{screening === 'all' ? '' : `?screening=${screening}`}" class="link">Clear filters</a>
		</p>
	{/if}

	{#if papers.length === 0}
		<div class="border-t border-line">
			{#if all === 0 && !isFiltered}
				<Empty title="No papers yet" body="Papers appear here as soon as a search finds them.">
					<Button variant="primary" href="/search">Start a search</Button>
				</Empty>
			{:else if screening === 'unscreened' && !isFiltered}
				<Empty glyph="clear" title="Everything is screened" body="New papers wait here until you or the AI decide on them." />
			{:else}
				<Empty glyph="search" title="No papers match" body="Try fewer filters or another word." />
			{/if}
		</div>
	{:else}
		<div class="flex items-center justify-between gap-4 border-y border-line py-2 text-[11.5px] text-fg-3">
			<Checkbox
				ariaLabel="Select all papers on this page"
				checked={onPage === papers.length}
				indeterminate={onPage > 0 && onPage < papers.length}
				onchange={(on) => {
					const next = new Set(selected);
					for (const p of papers) if (on) next.add(p.id); else next.delete(p.id);
					selected = next;
				}}
			/>
			<span class="hidden items-center gap-3 lg:flex">
				<span><Kbd>J</Kbd> <Kbd>K</Kbd> move</span>
				<span><Kbd>I</Kbd> include</span>
				<span><Kbd>E</Kbd> exclude</span>
				<span><Kbd>X</Kbd> select</span>
				<span><Kbd>D</Kbd> get PDF</span>
				<span><Kbd>O</Kbd> open</span>
			</span>
		</div>

		<div class="pt-1">
			{#each papers as paper, i (paper.id)}
				{@const status = decisionStatus(paper)}
				<article class="row flex scroll-mt-20 gap-3 py-3.5" data-current={current === i}>
					<Checkbox ariaLabel="Select “{plainTitle(paper.title)}”" checked={selected.has(paper.id)} onchange={(on) => toggle(paper.id, on)} />
					<div class="min-w-0 flex-1">
						<div class="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
							<div class="min-w-0 flex-1 basis-80">
								<h3 class="text-[14px] leading-snug font-medium">
									<a href="/papers/{paper.id}" class="line-clamp-2 transition-colors hover:text-accent">{plainTitle(paper.title)}</a>
								</h3>
								<p class="mt-1 text-[12px] text-fg-3">
									{[paper.publicationYear, authorLine(paper.authors), paper.journalName].filter(Boolean).join(' · ')}
								</p>
								{#if isStated(paper.summary)}
									<p class="mt-1.5 line-clamp-2 max-w-[90ch] text-[13px] text-fg-2">{paper.summary}</p>
								{/if}
								<p class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-fg-3">
									<Status {...status} />
									{#if paper.citedByCount}<span>{plural(paper.citedByCount, 'citation')}</span>{/if}
									{#if paper.linkCount}<span>Linked to {plural(paper.linkCount, 'paper')} here</span>{/if}
									{#if paper.relevanceConfidence !== null}<span class="num">AI {Math.round(paper.relevanceConfidence * 100)}% sure</span>{/if}
								</p>
							</div>
							<div class="flex items-center gap-1">
								<PdfControl {paper} bind:this={pdfs[i]} />
								<Decision
									bind:this={decisions[i]}
									paperId={paper.id}
									value={paper.isRelevant}
									onchange={(value) => {
										papers[i] = { ...papers[i], isRelevant: value, relevanceSource: value === null ? null : 'manual', relevanceConfidence: null };
										papers = [...papers];
									}}
								/>
							</div>
						</div>
						{#if current === i}
							<div transition:slide={{ duration: ms(260), easing: expoOut }}>
								<p class="max-w-[82ch] pt-3 text-[13.5px] leading-[1.6] text-fg-2">{paper.abstract || 'OpenAlex has no abstract for this paper. Judge it by the title, or open the paper.'}</p>
							</div>
						{/if}
					</div>
				</article>
			{/each}
		</div>
		<Pagination page={data.list.page} limit={data.list.limit} total={data.list.total} href={(n) => addressWith({ page: String(n) })} />
	{/if}
</Section>

{#if selected.size > 0}
	<div
		class="fixed inset-x-0 bottom-5 z-40 flex justify-center px-4 lg:pl-[264px]"
		in:fly={{ y: 16, duration: ms(400), easing: expoOut }}
		out:fly={{ y: 16, duration: ms(180) }}
	>
		<div class="flex flex-wrap items-center justify-center gap-1.5 rounded-xl bg-surface p-2 shadow-lg" role="toolbar" aria-label="Selected papers">
			<span class="px-2 text-[13px] font-medium"><span class="num">{fmt(selected.size)}</span> selected</span>
			{#if onPage === papers.length && selected.size < data.list.total}
				<Button size="sm" variant="ghost" onclick={selectMatching} class="text-accent">Select all {fmt(data.list.total)}</Button>
			{/if}
			<Button size="sm" onclick={() => apply('include')} disabled={working}>Include</Button>
			<Button size="sm" onclick={() => apply('exclude')} disabled={working}>Exclude</Button>
			<Button size="sm" onclick={getPdfs} disabled={working}><Download strokeWidth={1.75} /> Get PDFs</Button>
			<Button size="sm" variant="danger" onclick={() => apply('delete')} disabled={working}>Delete</Button>
			<Button size="icon-sm" variant="ghost" aria-label="Clear selection" onclick={() => (selected = new Set())}><X strokeWidth={1.75} /></Button>
		</div>
	</div>
{/if}
