<script lang="ts">
	import ArrowRight from 'lucide-svelte/icons/arrow-right';
	import Search from 'lucide-svelte/icons/search';
	import { page } from '$app/state';
	import { activity } from '$lib/activity.svelte';
	import { fmt, plural } from '$lib/format';
	import { plainTitle } from '$lib/papers';
	import JobRow from '$lib/components/JobRow.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import Empty from '$lib/components/ui/Empty.svelte';
	import Icon, { type IconName } from '$lib/components/ui/Icon.svelte';
	import Kpi from '$lib/components/ui/Kpi.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import YearChart from '$lib/components/ui/YearChart.svelte';

	let { data } = $props();
	const stats = $derived(data.stats);
	const total = $derived(stats.included + stats.unscreened + stats.excluded);
	const project = $derived(page.data.projects?.find((p: { id: string }) => p.id === page.data.currentProjectId));

	const next = $derived<{ icon: IconName; title: string; body: string; href: string }[]>(
		[
			total === 0 && {
				icon: 'plan' as const,
				title: 'Plan your searches',
				body: 'Write down every search the review needs, or let AI suggest them, and run them in order.',
				href: '/plan'
			},
			total === 0 && {
				icon: 'search' as const,
				title: 'Or try one search',
				body: 'Search OpenAlex by topic, journal, author or reference list.',
				href: '/search'
			},
			stats.unscreened > 0 && {
				icon: 'papers' as const,
				title: `Screen ${plural(stats.unscreened, 'paper')}`,
				body: 'Read the abstracts and decide what belongs, with single keys.',
				href: '/papers?screening=unscreened'
			},
			stats.pdfsToGet > 0 && {
				icon: 'library' as const,
				title: `Get ${plural(stats.pdfsToGet, 'PDF')}`,
				body: 'Included papers that have no full text saved yet.',
				href: '/corpus'
			},
			stats.included > 0 && {
				icon: 'activity' as const,
				title: 'Follow reference lists',
				body: 'Find the papers your included papers have in common.',
				href: '/search?type=follow_references'
			}
		].filter((n) => n !== false)
	);
	const jobs = $derived.by(() => {
		const live = new Map(activity.jobs.map((j) => [j.id, j]));
		return data.recentJobs.map((j) => live.get(j.id) ?? j);
	});
</script>

<PageHeader title={project?.name ?? 'Dashboard'} tab="Dashboard" description="Where this review stands.">
	{#snippet actions()}<Button variant="primary" href="/search"><Search strokeWidth={1.75} /> New search</Button>{/snippet}
</PageHeader>

<div class="space-y-12">
	<div class="enter grid grid-cols-2 gap-px border-y border-line bg-line xl:grid-cols-4" style="--i: 1">
		<Kpi label="Papers found" value={total} href="/papers" note={stats.venues > 0 ? `In ${plural(stats.venues, 'venue')}, by ${plural(stats.authors, 'author')}` : 'None yet'} />
		<Kpi label="Included" value={stats.included} index={1} href="/papers?screening=included" note={stats.excluded > 0 ? `${fmt(stats.excluded)} excluded` : undefined} />
		<Kpi label="To screen" value={stats.unscreened} index={2} href="/papers?screening=unscreened" note={total > 0 && stats.unscreened === 0 ? 'All screened' : undefined} />
		<Kpi label="PDFs saved" value={stats.pdfs} index={3} href="/corpus" note={stats.included > 0 ? `${fmt(stats.includedWithPdf)} of ${fmt(stats.included)} included` : undefined} />
	</div>

	<div class="grid gap-x-10 gap-y-12 lg:grid-cols-12">
		<Section class="lg:col-span-8" title="Papers by year" description={stats.included > 0 ? 'Papers you included, by publication year.' : 'Papers found so far, by publication year.'} i={2}>
			{#if data.byYear.length === 0}
				<Empty compact glyph="calm" title="Nothing to plot yet" body="The chart fills in with your first search." />
			{:else}
				<YearChart data={data.byYear} />
			{/if}
		</Section>

		<Section class="lg:col-span-4" title="What’s next" i={3} flush>
			{#each next as step (step.href)}
				<a href={step.href} class="row group flex gap-3 py-3">
					<Icon name={step.icon} size={18} class="mt-0.5" />
					<span class="min-w-0 flex-1">
						<span class="block text-[14px] font-medium">{step.title}</span>
						<span class="block text-[12.5px] text-fg-3">{step.body}</span>
					</span>
					<ArrowRight class="mt-1 size-3.5 shrink-0 text-fg-3 transition-transform duration-200 group-hover:translate-x-0.5" strokeWidth={1.75} />
				</a>
			{/each}
		</Section>
	</div>

	<div class="grid gap-x-10 gap-y-12 lg:grid-cols-2">
		<Section title="Recent searches" i={4} flush>
			{#snippet actions()}{#if jobs.length > 0}<Button size="sm" variant="ghost" href="/jobs">All</Button>{/if}{/snippet}
			{#each jobs as job (job.id)}<JobRow {job} />{:else}
				<Empty compact title="No searches yet" body="Each search is listed here with what it found." />
			{/each}
		</Section>
		<Section title="Last included" i={5} flush>
			{#snippet actions()}{#if data.recentPapers.length > 0}<Button size="sm" variant="ghost" href="/papers?screening=included&sort=added">All</Button>{/if}{/snippet}
			{#each data.recentPapers as paper (paper.id)}
				<a href="/papers/{paper.id}" class="row block py-3">
					<span class="line-clamp-2 text-[14px] leading-snug font-medium">{plainTitle(paper.title)}</span>
					<span class="mt-0.5 block truncate text-[12px] text-fg-3">{[paper.publicationYear, paper.journalName].filter(Boolean).join(' · ')}</span>
				</a>
			{:else}
				<Empty compact title="Nothing included yet" body="Papers you or the AI include show up here." />
			{/each}
		</Section>
	</div>
</div>
