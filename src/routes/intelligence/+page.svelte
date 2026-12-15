<script lang="ts">
	import Sparkles from 'lucide-svelte/icons/sparkles';
	import { page } from '$app/state';
	import { api, messageOf } from '$lib/api';
	import { plural } from '$lib/format';
	import { plainTitle } from '$lib/papers';
	import AiOff from '$lib/components/AiOff.svelte';
	import Badge from '$lib/components/ui/Badge.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import Empty from '$lib/components/ui/Empty.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import Sparkline from '$lib/components/ui/Sparkline.svelte';
	import Status from '$lib/components/ui/Status.svelte';

	let { data } = $props();
	const capabilities = $derived(page.data.capabilities!);

	let gaps = $state<{ gaps: string[]; suggestions: string[] } | null>(null);
	let gapError = $state('');
	let loading = $state(false);
	async function findGaps() {
		loading = true;
		gapError = '';
		try {
			gaps = await api('GET', `/api/projects/${page.data.currentProjectId}/intelligence?section=gaps`);
		} catch (err) {
			gapError = messageOf(err);
		}
		loading = false;
	}

	/** Every keyword on the same span of years, with zeros where it doesn't appear. */
	const trends = $derived.by(() => {
		const rows = data.trends.keywordTrends.slice(0, 12);
		const years = rows.flatMap((r) => r.years.map((y) => y.year)).filter(Boolean);
		if (years.length === 0) return null;
		const last = Math.max(...years);
		const first = Math.max(Math.min(...years), last - 24);
		return {
			first,
			last,
			rows: rows.map((r) => {
				const counts = new Map(r.years.map((y) => [y.year, y.count]));
				const values = Array.from({ length: last - first + 1 }, (_, i) => counts.get(first + i) ?? 0);
				return { keyword: r.keyword, values, total: r.years.reduce((n, y) => n + y.count, 0) };
			})
		};
	});
	// One shared paper is not a pattern.
	const pairs = $derived(data.authorNetwork.coAuthorPairs.filter((p) => p.sharedPapers > 1).slice(0, 12));
	const authors = $derived.by(() => {
		const repeat = data.authorNetwork.authors.filter((a) => a.paperCount > 1);
		return (repeat.length > 0 ? repeat : data.authorNetwork.authors).slice(0, 12);
	});
	const empty = $derived(data.authorNetwork.authors.length === 0 && !trends && data.duplicates.length === 0);
</script>

<PageHeader title="Intelligence" description="Who leads this field, where it is heading, and what your review may be missing." />

{#if empty}
	<div class="border-t border-line">
		<Empty glyph="calm" title="Nothing to read into yet" body="This page looks for patterns in the papers you include. Come back when there are some.">
			<Button href="/papers?screening=unscreened">Screen papers</Button>
		</Empty>
	</div>
{:else}
	<div class="space-y-12">
		<Section title="Gaps" description="Where the AI sees thin coverage in your included papers, and what to search for next." i={1}>
			{#snippet actions()}
				{#if capabilities.ai}
					<Button size="sm" onclick={findGaps} {loading}>{#if !loading}<Sparkles strokeWidth={1.75} />{/if} {gaps ? 'Look again' : 'Look for gaps'}</Button>
				{/if}
			{/snippet}
			{#if !capabilities.ai}
				<AiOff text="This needs AI, which is off." />
			{:else if gapError}
				<p class="max-w-[72ch] text-[13px] text-neg">{gapError}</p>
			{:else if !gaps}
				<p class="text-[13px] text-fg-3">{loading ? `${capabilities.aiLabel} is looking at your coverage…` : 'Takes a few seconds. Treat the answer as ideas to check, not as findings.'}</p>
			{:else if gaps.gaps.length + gaps.suggestions.length === 0}
				<p class="text-[13px] text-fg-3">Include some papers first, so there is coverage to look at.</p>
			{:else}
				<div class="grid gap-x-10 gap-y-6 md:grid-cols-2">
					{#each [{ title: 'Thin coverage', items: gaps.gaps }, { title: 'Try next', items: gaps.suggestions }] as column (column.title)}
						<div>
							<p class="eyebrow mb-2">{column.title}</p>
							<ul class="space-y-2.5 text-[13.5px] text-fg-2">{#each column.items as item (item)}<li class="max-w-[60ch]">{item}</li>{/each}</ul>
						</div>
					{/each}
				</div>
			{/if}
		</Section>

		{#if trends}
			<Section title="Keywords over time" description="Papers per year for the most common keywords, {trends.first}–{trends.last}." i={2}>
				<div class="grid gap-x-10 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
					{#each trends.rows as row (row.keyword)}
						<a href="/papers?keyword={encodeURIComponent(row.keyword)}" class="group block">
							<span class="mb-1.5 flex items-baseline justify-between gap-3 text-[13px]">
								<span class="truncate text-fg-2 transition-colors group-hover:text-accent">{row.keyword}</span>
								<span class="num text-[12px] text-fg-3">{row.total}</span>
							</span>
							<Sparkline values={row.values} label="{row.keyword}: {plural(row.total, 'paper')} from {trends.first} to {trends.last}" />
						</a>
					{/each}
				</div>
			</Section>
		{/if}

		<div class="grid gap-x-10 gap-y-12 lg:grid-cols-12">
			<Section class="lg:col-span-7" title="Most active authors" i={3} flush>
				{#each authors as author, i (i)}
					<div class="row flex items-start justify-between gap-6 py-3">
						<div class="min-w-0">
							<a href="/search?type=author&q={encodeURIComponent(author.name)}" class="text-[14px] font-medium transition-colors hover:text-accent">{author.name}</a>
							{#if author.affiliation}<p class="text-[12px] text-fg-3">{author.affiliation}</p>{/if}
							{#if author.topKeywords?.length > 0}
								<p class="mt-1.5 flex flex-wrap gap-1">{#each author.topKeywords.slice(0, 3) as keyword (keyword)}<Badge>{keyword}</Badge>{/each}</p>
							{/if}
						</div>
						<span class="num shrink-0 text-[13px] text-fg-2">{plural(author.paperCount, 'paper')}</span>
					</div>
				{/each}
			</Section>
			<Section class="lg:col-span-5" title="Who writes together" i={4} flush>
				{#each pairs as pair (pair.author1 + pair.author2)}
					<div class="row flex justify-between gap-6 py-2.5 text-[13px]">
						<span class="min-w-0 text-fg-2">{pair.author1} and {pair.author2}</span>
						<span class="num shrink-0 text-fg-3">{pair.sharedPapers}</span>
					</div>
				{:else}
					<Empty compact title="No repeat pairs" body="No two authors share more than one included paper." />
				{/each}
			</Section>
		</div>

		<Section title="Possible duplicates" description="Papers with nearly the same title, often a preprint and its published version. Exclude one to count the study once." i={5} flush={data.duplicates.length > 0}>
			{#each data.duplicates as pair (pair.paper1.id + pair.paper2.id)}
				<div class="row flex items-start justify-between gap-6 py-3 text-[13.5px]">
					<div class="min-w-0 space-y-1">
						<a href="/papers/{pair.paper1.id}" class="block transition-colors hover:text-accent">{plainTitle(pair.paper1.title)}</a>
						<a href="/papers/{pair.paper2.id}" class="block text-fg-2 transition-colors hover:text-accent">{plainTitle(pair.paper2.title)}</a>
					</div>
					<Status tone="warn" label="{Math.round(pair.similarity * 100)}% alike" />
				</div>
			{:else}
				<p class="text-[13px] text-fg-3">No two papers look like the same study.</p>
			{/each}
		</Section>
	</div>
{/if}
