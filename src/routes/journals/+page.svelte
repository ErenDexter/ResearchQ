<script lang="ts">
	import { fmt, plural, sentence } from '$lib/format';
	import Button from '$lib/components/ui/Button.svelte';
	import Empty from '$lib/components/ui/Empty.svelte';
	import FilterInput from '$lib/components/ui/FilterInput.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import Status from '$lib/components/ui/Status.svelte';

	let { data } = $props();
	let search = $state('');
	let publisher = $state('all');
	let shown = $state(100);

	const publishers = $derived.by(() => {
		const counts = new Map<string, number>();
		for (const v of data.venues) if (v.publisher) counts.set(v.publisher, (counts.get(v.publisher) ?? 0) + 1);
		return [...counts].sort((a, b) => b[1] - a[1]);
	});
	const filtered = $derived(
		data.venues.filter(
			(v) => (publisher === 'all' || v.publisher === publisher) && v.name.toLowerCase().includes(search.trim().toLowerCase())
		)
	);
	const ranks: Record<string, { label: string; tone: 'pos' | 'accent' }> = {
		core: { label: 'Core', tone: 'pos' },
		relevant: { label: 'Relevant', tone: 'accent' }
	};
</script>

<PageHeader title="Venues" description="Journals and conferences your papers came from. “Core” venues have many papers here, or a high share that you included." />

<Section i={1}>
	<div class="flex flex-wrap items-center gap-3 border-t border-line pt-4 pb-4">
		<FilterInput class="w-full max-w-72" placeholder="Find a venue" bind:value={search} />
		{#if publishers.length > 1}
			<Select
				ariaLabel="Publisher"
				class="w-64"
				bind:value={publisher}
				options={[{ value: 'all', label: 'All publishers' }, ...publishers.map(([name, n]) => ({ value: name, label: name, hint: fmt(n) }))]}
			/>
		{/if}
		<span class="text-[12.5px] text-fg-3">{plural(filtered.length, 'venue')}</span>
	</div>
	{#if filtered.length === 0}
		<div class="border-t border-line">
			{#if data.venues.length === 0}<Empty title="No venues yet" body="They are listed as soon as a search adds papers." />
			{:else}<Empty glyph="search" title="No venue matches" />{/if}
		</div>
	{:else}
		<table class="table">
			<thead>
				<tr>
					<th>Venue</th>
					<th class="hidden md:table-cell">Publisher</th>
					<th class="hidden sm:table-cell">Standing</th>
					<th class="text-right!">Papers</th>
					<th class="hidden text-right! sm:table-cell">Included</th>
					<th><span class="sr-only">Search</span></th>
				</tr>
			</thead>
			<tbody>
				{#each filtered.slice(0, shown) as venue (venue.id)}
					{@const rank = ranks[venue.relevanceRank ?? '']}
					<tr>
						<td>
							<span class="text-[13.5px] font-medium text-fg">{venue.name}</span>
							{#if venue.type && venue.type !== 'journal'}<span class="ml-1.5 text-[12px] text-fg-3">{sentence(venue.type)}</span>{/if}
						</td>
						<td class="hidden md:table-cell">{venue.publisher ?? '–'}</td>
						<td class="hidden sm:table-cell">{#if rank}<Status {...rank} />{:else}<span class="text-fg-3">–</span>{/if}</td>
						<td class="num text-right">{venue.paperCount}</td>
						<td class="num hidden text-right sm:table-cell">{venue.relevantPaperCount ?? 0}</td>
						<td class="py-1.5! text-right"><Button size="sm" variant="ghost" href="/search?type=journal&q={encodeURIComponent(venue.name)}">Search</Button></td>
					</tr>
				{/each}
			</tbody>
		</table>
		{#if filtered.length > shown}
			<div class="pt-4"><Button size="sm" variant="ghost" onclick={() => (shown += 200)}>Show more</Button></div>
		{/if}
	{/if}
</Section>
