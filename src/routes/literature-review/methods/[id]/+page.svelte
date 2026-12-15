<script lang="ts">
	import Trash2 from 'lucide-svelte/icons/trash-2';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api, attempt } from '$lib/api';
	import { plural } from '$lib/format';
	import { outputLabel, reviewFieldLabel, reviewTypeLabel } from '$lib/review-types';
	import { startReview } from '$lib/start-review';
	import Badge from '$lib/components/ui/Badge.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import { confirm } from '$lib/components/ui/confirm.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Section from '$lib/components/ui/Section.svelte';

	let { data } = $props();
	let starting = $state(false);

	async function use() {
		starting = true;
		await startReview(page.data.currentProjectId, data.method.id);
		starting = false;
	}
	async function remove() {
		const sure = await confirm({
			title: 'Delete this method?',
			body: 'A method that a review is using can’t be deleted.',
			action: 'Delete method',
			danger: true
		});
		if (sure && (await attempt(() => api('DELETE', `/api/literature-review/methods/${data.method.id}`)))) {
			await goto('/literature-review', { invalidateAll: true });
		}
	}
</script>

<PageHeader title={data.method.name} description={data.method.description} crumbs={[{ label: 'Literature review', href: '/literature-review' }]}>
	{#snippet meta()}
		<span>{reviewTypeLabel(data.method.type)} · {reviewFieldLabel(data.method.domain)} · {plural(data.phases.length, 'phase')}</span>
	{/snippet}
	{#snippet actions()}
		{#if !data.method.isBuiltIn}<Button variant="danger" onclick={remove}><Trash2 strokeWidth={1.75} /> Delete</Button>{/if}
		<Button variant="primary" loading={starting} onclick={use}>Use in this project</Button>
	{/snippet}
</PageHeader>

<Section title="Phases" i={1} flush>
	<ol>
		{#each data.phases as phase, i (phase.id)}
			<li class="row grid grid-cols-[2rem_1fr] py-4">
				<span class="num text-[13px] text-fg-3">{i + 1}</span>
				<div>
					<h3 class="text-[14px] font-medium">{phase.name}</h3>
					{#if phase.description}<p class="mt-0.5 max-w-[72ch] text-[13px] text-fg-2">{phase.description}</p>{/if}
					{#if phase.expectedOutputs?.length > 0}
						<p class="mt-2 flex flex-wrap gap-1.5">{#each phase.expectedOutputs as output (output)}<Badge>{outputLabel(output)}</Badge>{/each}</p>
					{/if}
				</div>
			</li>
		{/each}
	</ol>
</Section>
