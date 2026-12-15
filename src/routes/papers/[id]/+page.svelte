<script lang="ts">
	import Pencil from 'lucide-svelte/icons/pencil';
	import Trash2 from 'lucide-svelte/icons/trash-2';
	import { goto, invalidateAll } from '$app/navigation';
	import { api, attempt } from '$lib/api';
	import { doiUrl, fmt, plural, sentence } from '$lib/format';
	import { isStated, plainTitle } from '$lib/papers';
	import { screeningSourceLabel } from '$lib/screening';
	import Decision from '$lib/components/Decision.svelte';
	import PdfControl from '$lib/components/PdfControl.svelte';
	import Badge from '$lib/components/ui/Badge.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import { confirm } from '$lib/components/ui/confirm.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import TextArea from '$lib/components/ui/TextAreaField.svelte';
	import TextField from '$lib/components/ui/TextField.svelte';

	let { data } = $props();
	const paper = $derived(data.paper);
	const title = $derived(plainTitle(paper.title));
	const workId = $derived(paper.openalexId?.match(/W\d+$/)?.[0]);
	let decision = $derived(paper.isRelevant);

	const fields = [
		{ key: 'summary', label: 'Summary', long: true },
		{ key: 'methodologySummary', label: 'Method', long: true },
		{ key: 'targetPopulation', label: 'Studied', long: false },
		{ key: 'focusedRegion', label: 'Region', long: false },
		{ key: 'platformDomain', label: 'Field', long: false }
	] as const;
	const known = $derived(fields.filter((f) => isStated(paper[f.key])));

	let editing = $state(false);
	let form = $state<Record<string, string>>({});
	let saving = $state(false);
	function edit() {
		form = Object.fromEntries(fields.map((f) => [f.key, paper[f.key] ?? '']));
		editing = true;
	}
	async function save(event: SubmitEvent) {
		event.preventDefault();
		saving = true;
		if (await attempt(() => api('PATCH', `/api/papers/${paper.id}`, form))) {
			await invalidateAll();
			editing = false;
		}
		saving = false;
	}

	async function remove() {
		const sure = await confirm({
			title: 'Delete this paper?',
			body: 'It is removed from the project together with its PDF, and later searches may find it again. To keep it out for good, exclude it instead.',
			action: 'Delete paper',
			danger: true
		});
		if (sure && (await attempt(() => api('DELETE', `/api/papers/${paper.id}`)))) {
			await goto('/papers', { invalidateAll: true });
		}
	}
</script>

<PageHeader {title} tab={title.length > 60 ? `${title.slice(0, 60)}…` : title} small crumbs={[{ label: 'Papers', href: '/papers' }]}>
	{#snippet meta()}
		{#if paper.publicationYear}<span class="num">{paper.publicationYear}</span>{/if}
		{#if paper.journalName}<span>{paper.journalName}</span>{/if}
		{#if paper.citedByCount}<span>Cited {plural(paper.citedByCount, 'time')}</span>{/if}
		{#if paper.doi}<a href={doiUrl(paper.doi)} target="_blank" rel="noopener" class="link break-all">{paper.doi}</a>{/if}
	{/snippet}
	{#snippet actions()}
		<Decision paperId={paper.id} bind:value={decision} labels onchange={() => void setTimeout(() => void invalidateAll(), 400)} />
	{/snippet}
</PageHeader>

<div class="grid gap-x-10 gap-y-12 lg:grid-cols-12">
	<div class="space-y-12 lg:col-span-8">
		<Section title="Abstract" i={1}>
			<p class="max-w-[72ch] text-[15px] leading-[1.6] text-fg-2">
				{paper.abstract || 'OpenAlex has no abstract for this paper.'}
			</p>
		</Section>

		<Section title="Details" description="Read from the title and abstract by the AI, or written by you." i={2}>
			{#snippet actions()}
				{#if !editing}<Button size="sm" variant="ghost" onclick={edit}><Pencil strokeWidth={1.75} /> Edit</Button>{/if}
			{/snippet}
			{#if editing}
				<form onsubmit={save} class="max-w-[680px] space-y-4">
					{#each fields as field (field.key)}
						{#if field.long}
							<TextArea label={field.label} rows={2} bind:value={form[field.key]} />
						{:else}
							<TextField label={field.label} bind:value={form[field.key]} />
						{/if}
					{/each}
					<div class="flex gap-2">
						<Button type="submit" variant="primary" loading={saving}>Save</Button>
						<Button variant="ghost" onclick={() => (editing = false)}>Cancel</Button>
					</div>
				</form>
			{:else if known.length === 0}
				<p class="text-[13px] text-fg-3">Nothing noted yet. Details are filled in when AI screening includes a paper, or you can write them yourself.</p>
			{:else}
				<dl class="space-y-4">
					{#each known as field (field.key)}
						<div class="grid gap-x-6 gap-y-0.5 sm:grid-cols-[8rem_1fr]">
							<dt class="text-[12.5px] text-fg-3">{field.label}</dt>
							<dd class="max-w-[68ch] text-[13.5px]">{paper[field.key]}</dd>
						</div>
					{/each}
				</dl>
			{/if}
		</Section>

		{#if paper.analysisTags.length > 0}
			<Section title="Analysis" description="How this paper fits the project’s dimensions." i={3}>
				<dl class="space-y-4">
					{#each paper.analysisTags as tag (tag.dimension)}
						<div class="grid gap-x-6 gap-y-0.5 sm:grid-cols-[8rem_1fr]">
							<dt class="text-[12.5px] text-fg-3">{sentence(tag.dimension)}</dt>
							<dd class="max-w-[68ch] text-[13.5px]">{tag.value}</dd>
						</div>
					{/each}
				</dl>
			</Section>
		{/if}

		{#if paper.authors.length > 0}
			<Section title={plural(paper.authors.length, 'author')} i={4} flush>
				<ul>
					{#each paper.authors as author, i (i)}
						<li class="row flex items-baseline justify-between gap-6 py-2.5">
							<span class="min-w-0">
								<a href="/search?type=author&q={encodeURIComponent(author.name)}" class="text-[13.5px] font-medium transition-colors hover:text-accent" title="Search this author’s papers">{author.name}</a>
								{#if author.affiliation}<span class="block text-[12px] text-fg-3">{author.affiliation}</span>{/if}
							</span>
							{#if author.orcid}<a href={author.orcid} target="_blank" rel="noopener" class="link shrink-0 text-[12px]">ORCID</a>{/if}
						</li>
					{/each}
				</ul>
			</Section>
		{/if}
	</div>

	<aside class="space-y-12 lg:col-span-4">
		<Section title="Full text" i={1}>
			<PdfControl {paper} detailed />
		</Section>

		<Section title="Screening" i={2}>
			<p class="text-[13px] text-fg-2">
				{#if paper.isRelevant === null}
					Waiting for a decision.
				{:else}
					{paper.isRelevant ? 'Included' : 'Excluded'}. {screeningSourceLabel(paper.relevanceSource)}{paper.relevanceConfidence !== null
						? `, ${Math.round(paper.relevanceConfidence * 100)}% sure`
						: ''}.
				{/if}
			</p>
			{#if paper.linkCount}
				<p class="mt-2 text-[13px] text-fg-3">Found through reference lists: {plural(paper.linkCount, 'paper')} here {paper.linkCount === 1 ? 'points' : 'point'} to it.</p>
			{/if}
		</Section>

		{#if workId}
			<Section title="Search from here" i={3}>
				<ul class="space-y-2 text-[13.5px]">
					<li>
						<a class="link" href="/search?type=citation_backward&q={workId}">The papers it cites</a>
						{#if paper.referenceCount}<span class="num text-fg-3"> {fmt(paper.referenceCount)}</span>{/if}
					</li>
					<li>
						<a class="link" href="/search?type=citation_forward&q={workId}">Papers that cite it</a>
						{#if paper.citedByCount}<span class="num text-fg-3"> {fmt(paper.citedByCount)}</span>{/if}
					</li>
					<li><a class="link" href={paper.openalexId} target="_blank" rel="noopener">Its page on OpenAlex</a></li>
				</ul>
			</Section>
		{/if}

		{#if paper.keywords.length > 0}
			<Section title="Keywords" i={4}>
				<div class="flex flex-wrap gap-1.5">
					{#each paper.keywords as keyword (keyword.term)}
						<a href="/papers?keyword={encodeURIComponent(keyword.term)}" class="transition-opacity hover:opacity-70"><Badge>{keyword.term}</Badge></a>
					{/each}
				</div>
			</Section>
		{/if}

		<Button variant="danger" size="sm" onclick={remove}><Trash2 strokeWidth={1.75} /> Delete paper</Button>
	</aside>
</div>
