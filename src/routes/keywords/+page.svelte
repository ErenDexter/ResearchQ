<script lang="ts">
	import Plus from 'lucide-svelte/icons/plus';
	import X from 'lucide-svelte/icons/x';
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { api, messageOf } from '$lib/api';
	import { plural } from '$lib/format';
	import { attempt } from '$lib/api';
	import Button from '$lib/components/ui/Button.svelte';
	import Empty from '$lib/components/ui/Empty.svelte';
	import FilterInput from '$lib/components/ui/FilterInput.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import TextField from '$lib/components/ui/TextField.svelte';

	let { data } = $props();
	const projectId = $derived(page.data.currentProjectId);
	let entry = $state('');
	let error = $state('');
	let adding = $state(false);
	let filter = $state('');

	const matches = $derived(data.keywords.filter((k) => k.term.includes(filter.trim().toLowerCase())));
	const groups = $derived([
		{
			title: 'Chosen for this project',
			description: 'Set up with the project. Searches without their own terms use these.',
			items: matches.filter((k) => k.isBaseKeyword)
		},
		{
			title: 'Added along the way',
			description: 'Added by you, or found in included papers by the AI. Searches use these too.',
			items: matches.filter((k) => !k.isBaseKeyword)
		}
	]);

	/** Several keywords can be pasted at once, separated by commas or new lines. */
	async function add(event: SubmitEvent) {
		event.preventDefault();
		const terms = [...new Set(entry.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean))];
		adding = true;
		error = '';
		const failed: string[] = [];
		for (const term of terms) {
			try {
				await api('POST', '/api/keywords', { term, projectId });
			} catch (err) {
				failed.push(term);
				error = messageOf(err);
			}
		}
		entry = failed.join(', ');
		await invalidateAll();
		adding = false;
	}
	async function remove(id: string) {
		await attempt(() => api('DELETE', `/api/keywords?id=${id}&projectId=${projectId}`));
		await invalidateAll();
	}
</script>

<PageHeader title="Keywords" description="The words journal, publisher and topic searches look for when you don’t type your own." />

<div class="space-y-12">
	<Section i={1}>
		<div class="flex flex-wrap items-end justify-between gap-4 border-t border-line pt-5">
			<form onsubmit={add} class="flex w-full max-w-[520px] items-start gap-2">
				<TextField class="flex-1" label="Add keywords" placeholder="superstructure optimisation, rice straw" hint={error ? undefined : 'Separate several with commas.'} {error} bind:value={entry} />
				<Button type="submit" class="mt-[25px] h-9" loading={adding} disabled={!entry.trim()}>{#if !adding}<Plus strokeWidth={1.75} />{/if} Add</Button>
			</form>
			{#if data.keywords.length > 20}<FilterInput class="w-56" placeholder="Find a keyword" bind:value={filter} />{/if}
		</div>
	</Section>

	{#if data.keywords.length === 0}
		<Empty title="No keywords yet" body="Add a few words or phrases that describe your topic. They make journal and publisher searches possible." />
	{:else}
		{#each groups as group, i (group.title)}
			{#if group.items.length > 0}
				<Section title={group.title} description={group.description} i={i + 2}>
					{#snippet actions()}<span class="text-[12.5px] text-fg-3">{plural(group.items.length, 'keyword')}</span>{/snippet}
					<ul class="flex flex-wrap gap-1.5">
						{#each group.items as keyword (keyword.id)}
							<li class="group flex h-7 items-center rounded-md bg-surface-3 pl-2.5 text-[12.5px] text-fg-2">
								{keyword.term}
								<button type="button" onclick={() => remove(keyword.id)} aria-label="Remove “{keyword.term}”" class="flex size-7 items-center justify-center rounded-md text-fg-3 transition-colors hover:text-neg">
									<X class="size-3.5" strokeWidth={1.75} />
								</button>
							</li>
						{/each}
					</ul>
				</Section>
			{/if}
		{/each}
		{#if matches.length === 0}<Empty compact glyph="search" title="No keyword matches" />{/if}
	{/if}
</div>
