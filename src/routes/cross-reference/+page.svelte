<script lang="ts">
	import ChevronDown from 'lucide-svelte/icons/chevron-down';
	import Download from 'lucide-svelte/icons/download';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { plural } from '$lib/format';
	import { authorLine, isStated, plainTitle } from '$lib/papers';
	import Button from '$lib/components/ui/Button.svelte';
	import Empty from '$lib/components/ui/Empty.svelte';
	import FilterInput from '$lib/components/ui/FilterInput.svelte';
	import Menu from '$lib/components/ui/Menu.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Pagination from '$lib/components/ui/Pagination.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import Select from '$lib/components/ui/Select.svelte';

	let { data } = $props();
	const params = $derived(page.url.searchParams);
	const exportAs = (format: string) => `/api/projects/${page.data.currentProjectId}/export?format=${format}&${data.filters}`;

	function addressWith(changes: Record<string, string | null>) {
		const next = new URLSearchParams(params);
		for (const [key, value] of Object.entries({ page: null, ...changes })) {
			if (value) next.set(key, value);
			else next.delete(key);
		}
		return `/cross-reference${next.size ? `?${next}` : ''}`;
	}
	const filter = (changes: Record<string, string | null>) => goto(addressWith(changes), { keepFocus: true, noScroll: true });

	const sort = $derived(params.get('sort') ?? 'year');
	const order = $derived(params.get('order') ?? 'desc');
	const sortBy = (column: string) => filter({ sort: column, order: sort === column && order === 'desc' ? 'asc' : 'desc' });

	// Columns nobody has filled in yet would only add empty width.
	const columns = $derived(
		[
			...data.dimensions.map((d) => ({ key: d.name, label: d.label, value: (p: (typeof data.papers)[number]) => p.tags[d.name] })),
			{ key: 'method', label: 'Method', value: (p: (typeof data.papers)[number]) => p.methodologySummary },
			{ key: 'studied', label: 'Studied', value: (p: (typeof data.papers)[number]) => p.targetPopulation },
			{ key: 'region', label: 'Region', value: (p: (typeof data.papers)[number]) => p.focusedRegion },
			{ key: 'field', label: 'Field', value: (p: (typeof data.papers)[number]) => p.platformDomain }
		].filter((c) => data.papers.some((p) => isStated(c.value(p))))
	);
	const isFiltered = $derived(['search', 'yearMin', 'yearMax', 'database', 'keyword', 'region'].some((k) => params.get(k)));
	let yearMin = $derived(params.get('yearMin') ?? '');
	let yearMax = $derived(params.get('yearMax') ?? '');
</script>

{#snippet sortHeader(column: string, label: string)}
	<button type="button" onclick={() => sortBy(column)} class="inline-flex items-center gap-1 transition-colors hover:text-fg {sort === column ? 'text-fg' : ''}">
		{label}
		<ChevronDown class="size-3 transition duration-200 {sort === column ? '' : 'opacity-0'} {order === 'asc' ? 'rotate-180' : ''}" strokeWidth={2} />
	</button>
{/snippet}

<PageHeader title="Matrix" description="Your papers side by side, one row each, to compare what they studied and how.">
	{#snippet actions()}
		<Menu
			items={[
				{ label: 'CSV, for spreadsheets', href: exportAs('csv'), target: '_blank' },
				{ label: 'BibTeX, for references', href: exportAs('bibtex'), target: '_blank' },
				{ label: 'JSON, for other tools', href: exportAs('json'), target: '_blank' }
			]}
		>
			{#snippet trigger(props)}<Button {...props}><Download strokeWidth={1.75} /> Export</Button>{/snippet}
		</Menu>
	{/snippet}
</PageHeader>

<Section i={1}>
	<div class="flex flex-wrap items-center gap-3 border-t border-line pt-4 pb-4">
		<FilterInput class="min-w-52 flex-1" placeholder="Find by title" delay={300} value={params.get('search') ?? ''} oninput={(search) => void filter({ search: search || null })} />
		<Select
			ariaLabel="Which papers"
			class="w-40"
			value={params.get('screening') ?? 'included'}
			options={[
				{ value: 'included', label: 'Included' },
				{ value: 'unscreened', label: 'To screen' },
				{ value: 'all', label: 'All papers' }
			]}
			onchange={(value) => void filter({ screening: value === 'included' ? null : value })}
		/>
		{#if data.publishers.length > 1}
			<Select
				ariaLabel="Publisher"
				class="w-52"
				value={params.get('database') ?? 'all'}
				options={[{ value: 'all', label: 'All publishers' }, ...data.publishers.map((p) => ({ value: p, label: p }))]}
				onchange={(value) => void filter({ database: value === 'all' ? null : value })}
			/>
		{/if}
		<span class="flex items-center gap-1.5 text-[12.5px] text-fg-3">
			<input type="number" placeholder="From" aria-label="From year" class="field num h-8 w-20 px-2.5 text-[13px]!" bind:value={yearMin} onchange={() => filter({ yearMin: String(yearMin ?? '') || null })} />
			to
			<input type="number" placeholder="Year" aria-label="To year" class="field num h-8 w-20 px-2.5 text-[13px]!" bind:value={yearMax} onchange={() => filter({ yearMax: String(yearMax ?? '') || null })} />
		</span>
	</div>

	{#if data.papers.length === 0}
		<div class="border-t border-line">
			{#if isFiltered}<Empty glyph="search" title="No papers match" body="Try fewer filters."><Button href="/cross-reference">Clear filters</Button></Empty>
			{:else}<Empty title="Nothing to compare yet" body="The matrix shows the papers you include. Screen some first, or show all papers."><Button href="/papers?screening=unscreened">Screen papers</Button></Empty>{/if}
		</div>
	{:else}
		<div class="relative -mx-1 overflow-x-auto px-1">
			<table class="table" style="min-width: {520 + columns.length * 170}px">
				<thead>
					<tr>
						<th class="sticky left-0 z-10 bg-surface">{@render sortHeader('title', 'Paper')}</th>
						<th>{@render sortHeader('year', 'Year')}</th>
						<th>Published in</th>
						{#each columns as column (column.key)}<th>{column.label}</th>{/each}
					</tr>
				</thead>
				<tbody>
					{#each data.papers as paper (paper.id)}
						<tr class="group">
							<td class="sticky left-0 z-10 max-w-[200px] min-w-[200px] bg-surface pr-5! sm:max-w-[320px] sm:min-w-[320px]">
								<a href="/papers/{paper.id}" class="line-clamp-3 text-[13.5px] font-medium text-fg transition-colors hover:text-accent">{plainTitle(paper.title)}</a>
								<span class="mt-0.5 line-clamp-1 text-[12px] text-fg-3">{authorLine(paper.authors.map((name) => ({ name })), 2)}</span>
							</td>
							<td class="num">{paper.publicationYear ?? '–'}</td>
							<td class="max-w-[200px]"><span class="line-clamp-2">{paper.journalName ?? '–'}</span></td>
							{#each columns as column (column.key)}
								{@const value = column.value(paper)}
								<td class="max-w-[220px] min-w-[150px]">
									{#if isStated(value)}<span class="line-clamp-4 text-[12.5px]" title={value}>{value}</span>{:else}<span class="text-fg-3">–</span>{/if}
								</td>
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		{#if columns.length === 0}
			<p class="mt-4 text-[12.5px] text-fg-3">Method, region and your project’s dimensions get their own columns once papers have details, from AI screening or your own notes.</p>
		{/if}
		<Pagination page={data.page} limit={data.limit} total={data.total} href={(n) => addressWith({ page: String(n) })} />
		{#if data.total <= data.limit}<p class="mt-4 text-[12.5px] text-fg-3">{plural(data.total, 'paper')}</p>{/if}
	{/if}
</Section>
