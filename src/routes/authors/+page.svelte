<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { plural } from '$lib/format';
	import Empty from '$lib/components/ui/Empty.svelte';
	import FilterInput from '$lib/components/ui/FilterInput.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Pagination from '$lib/components/ui/Pagination.svelte';
	import Section from '$lib/components/ui/Section.svelte';

	let { data } = $props();
	let search = $derived(page.url.searchParams.get('search') ?? '');
	const address = (n: number, query = search) => {
		const params = new URLSearchParams({ ...(query ? { search: query } : {}), ...(n > 1 ? { page: String(n) } : {}) });
		return `/authors${params.size ? `?${params}` : ''}`;
	};
</script>

<PageHeader title="Authors" description="Who wrote the papers in this project, most papers first." />

<Section i={1}>
	<div class="flex items-center gap-3 border-t border-line pt-4 pb-4">
		<FilterInput class="w-full max-w-80" placeholder="Find an author" delay={300} value={search} oninput={(query) => void goto(address(1, query), { keepFocus: true, noScroll: true })} />
		<span class="text-[12.5px] text-fg-3">{plural(data.total, 'author')}</span>
	</div>
	{#if data.authors.length === 0}
		<div class="border-t border-line">
			{#if search}<Empty glyph="search" title="No author by that name" body="Try part of the surname." />
			{:else}<Empty title="No authors yet" body="They are listed as soon as a search adds papers." />{/if}
		</div>
	{:else}
		<table class="table">
			<thead><tr><th>Name</th><th class="hidden sm:table-cell">Affiliation</th><th class="text-right!">Papers</th></tr></thead>
			<tbody>
				{#each data.authors as author (author.id)}
					<tr>
						<td>
							<a href="/search?type=author&q={encodeURIComponent(author.name)}" title="Search this author’s papers" class="text-[13.5px] font-medium text-fg transition-colors hover:text-accent">{author.name}</a>
							{#if author.orcid}<a href={author.orcid} target="_blank" rel="noopener" class="link ml-2 text-[12px]">ORCID</a>{/if}
						</td>
						<td class="hidden sm:table-cell">{author.affiliation ?? '–'}</td>
						<td class="num text-right">{author.paperCount}</td>
					</tr>
				{/each}
			</tbody>
		</table>
		<Pagination page={data.page} limit={data.limit} total={data.total} href={(n) => address(n)} />
	{/if}
</Section>
