<script lang="ts">
	import Search from 'lucide-svelte/icons/search';
	import { activity } from '$lib/activity.svelte';
	import JobRow from '$lib/components/JobRow.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import Empty from '$lib/components/ui/Empty.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Section from '$lib/components/ui/Section.svelte';

	let { data } = $props();
	const jobs = $derived.by(() => {
		const live = new Map(activity.jobs.map((j) => [j.id, j]));
		return data.jobs.map((j) => live.get(j.id) ?? j);
	});
</script>

<PageHeader title="Search history" description="Every search in this project, newest first. Searches run one at a time, and continue by themselves if the server restarts.">
	{#snippet actions()}<Button variant="primary" href="/search"><Search strokeWidth={1.75} /> New search</Button>{/snippet}
</PageHeader>

<Section i={1}>
	<div class="border-t border-line pt-1">
		{#if jobs.length === 0}
			<Empty title="No searches yet" body="Start one, and it stays listed here with what it looked for and what it found.">
				<Button href="/search">Start a search</Button>
			</Empty>
		{:else}
			{#each jobs as job (job.id)}<JobRow {job} />{/each}
		{/if}
	</div>
</Section>
