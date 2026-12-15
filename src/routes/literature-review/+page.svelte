<script lang="ts">
	import Plus from 'lucide-svelte/icons/plus';
	import { page } from '$app/state';
	import { plural, timeAgo } from '$lib/format';
	import { REVIEW_FIELDS, REVIEW_STATUS, REVIEW_TYPES, reviewFieldLabel, reviewTypeLabel } from '$lib/review-types';
	import { startReview } from '$lib/start-review';
	import Button from '$lib/components/ui/Button.svelte';
	import Empty from '$lib/components/ui/Empty.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import Status from '$lib/components/ui/Status.svelte';

	let { data } = $props();
	let type = $state('all');
	let field = $state('all');
	let starting = $state('');
	const methods = $derived(
		data.methods.filter((m) => (type === 'all' || m.type === type) && (field === 'all' || m.domain === field))
	);
	const typesInUse = $derived(REVIEW_TYPES.filter((t) => data.methods.some((m) => m.type === t.value)));
	const fieldsInUse = $derived(REVIEW_FIELDS.filter((f) => data.methods.some((m) => m.domain === f.value)));

	async function start(id: string) {
		starting = id;
		await startReview(page.data.currentProjectId, id);
		starting = '';
	}
</script>

<PageHeader title="Literature review" description="Follow an established review method step by step, and produce the tables and text each step calls for.">
	{#snippet actions()}<Button href="/literature-review/methods/new"><Plus strokeWidth={1.75} /> Your own method</Button>{/snippet}
</PageHeader>

<div class="space-y-12">
	{#if data.reviews.length > 0}
		<Section title="Your reviews" i={1} flush>
			{#each data.reviews as review (review.id)}
				<a href="/literature-review/active?reviewId={review.id}" class="row flex items-center justify-between gap-6 py-3">
					<span class="min-w-0">
						<span class="block truncate text-[14px] font-medium">{review.methodologyName}</span>
						<span class="block text-[12px] text-fg-3">{reviewTypeLabel(review.methodologyType)} · started {timeAgo(review.createdAt)}</span>
					</span>
					<Status {...REVIEW_STATUS[review.status] ?? REVIEW_STATUS.setup} />
				</a>
			{/each}
		</Section>
	{/if}

	<Section title="Methods" description="Pick the one that fits your question, or the one your field or journal expects." i={2} flush>
		{#snippet actions()}
			<Select ariaLabel="Type of review" class="w-48" bind:value={type} options={[{ value: 'all', label: 'All types' }, ...typesInUse]} />
			<Select ariaLabel="Field" class="w-48" bind:value={field} options={[{ value: 'all', label: 'All fields' }, ...fieldsInUse]} />
		{/snippet}
		{#each methods as method (method.id)}
			<div class="row flex flex-wrap items-start justify-between gap-x-8 gap-y-3 py-4">
				<div class="min-w-0 flex-1 basis-80">
					<h3 class="text-[14px] font-medium"><a href="/literature-review/methods/{method.id}" class="transition-colors hover:text-accent">{method.name}</a></h3>
					<p class="mt-0.5 line-clamp-2 max-w-[80ch] text-[13px] text-fg-2">{method.description}</p>
					<p class="mt-1 text-[12px] text-fg-3">
						{reviewTypeLabel(method.type)} · {reviewFieldLabel(method.domain)} · {plural(method.phaseCount, 'phase')}{method.isBuiltIn ? '' : ' · yours'}
					</p>
				</div>
				<div class="flex gap-1.5">
					<Button size="sm" variant="ghost" href="/literature-review/methods/{method.id}">Read more</Button>
					<Button size="sm" onclick={() => start(method.id)} loading={starting === method.id}>Use this</Button>
				</div>
			</div>
		{:else}
			<Empty glyph="search" title="No method matches" body="Try another type or field." />
		{/each}
	</Section>
</div>
