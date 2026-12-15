<script lang="ts">
	import { toast } from 'svelte-sonner';
	import Plus from 'lucide-svelte/icons/plus';
	import Sparkles from 'lucide-svelte/icons/sparkles';
	import Trash2 from 'lucide-svelte/icons/trash-2';
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { api, attempt } from '$lib/api';
	import { plural } from '$lib/format';
	import AiOff from '$lib/components/AiOff.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import { confirm } from '$lib/components/ui/confirm.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import TextArea from '$lib/components/ui/TextAreaField.svelte';
	import TextField from '$lib/components/ui/TextField.svelte';

	let { data } = $props();
	const address = $derived(`/api/projects/${data.project.id}`);
	const ai = $derived(!!page.data.capabilities?.ai);

	const lines = (text: string) => text.split('\n').map((l) => l.replace(/^[-•*]\s*/, '').trim()).filter(Boolean);
	let form = $derived({
		name: data.project.name,
		description: data.project.description,
		definition: data.project.relevanceDefinition ?? '',
		relevant: data.criteria.relevant.join('\n'),
		notRelevant: data.criteria.notRelevant.join('\n')
	});
	let saving = $state(false);
	async function save(event: SubmitEvent) {
		event.preventDefault();
		saving = true;
		const saved = await attempt(() =>
			api('PATCH', address, {
				name: form.name,
				description: form.description,
				relevanceDefinition: form.definition,
				relevanceCriteria: { relevant: lines(form.relevant), notRelevant: lines(form.notRelevant) }
			})
		);
		if (saved) {
			await invalidateAll();
			toast.success('Saved');
		}
		saving = false;
	}

	let suggesting = $state(false);
	async function suggest() {
		const sure = await confirm({
			title: 'Let the AI suggest a setup?',
			body: 'It works from the saved description. The criteria and dimensions below are replaced, and new keywords are added. Papers and decisions stay as they are.',
			action: 'Suggest'
		});
		if (!sure) return;
		suggesting = true;
		if (await attempt(() => api('POST', `${address}/setup`))) {
			await invalidateAll();
			toast.success('New suggestions are in place');
		}
		suggesting = false;
	}

	let dimension = $state({ label: '', description: '' });
	const key = $derived(dimension.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''));
	const keyError = $derived(
		dimension.label.trim() && !key
			? 'Use some letters or digits.'
			: data.dimensions.some((d) => d.name === key)
				? 'There is already a dimension with this name.'
				: ''
	);
	async function addDimension(event: SubmitEvent) {
		event.preventDefault();
		const added = await attempt(() =>
			api('POST', `${address}/dimensions`, { name: key, ...dimension, position: data.dimensions.length })
		);
		if (added) {
			dimension = { label: '', description: '' };
			await invalidateAll();
		}
	}
	async function removeDimension(id: string) {
		await attempt(() => api('DELETE', `${address}/dimensions?dimensionId=${id}`));
		await invalidateAll();
	}
</script>

<PageHeader title="Project setup" description="What this review is about, and how papers are judged and compared." crumbs={[{ label: 'Projects', href: '/projects' }]}>
	{#snippet actions()}
		{#if ai}<Button onclick={suggest} loading={suggesting}>{#if !suggesting}<Sparkles strokeWidth={1.75} />{/if} Suggest with AI</Button>{/if}
		<Button href="/search">Go to search</Button>
	{/snippet}
</PageHeader>

<div class="max-w-[820px] space-y-12">
	<form onsubmit={save} class="space-y-12">
		<Section title="About" i={1}>
			<div class="space-y-5">
				<TextField label="Name" bind:value={form.name} />
				<TextArea label="Description" bind:value={form.description} rows={4} />
			</div>
		</Section>
		<Section title="What belongs" description="The rules AI screening follows, and a reminder for your own." i={2}>
			<div class="space-y-5">
				<TextArea label="In one or two sentences" bind:value={form.definition} rows={3} placeholder="A paper belongs if…" />
				<div class="grid gap-5 md:grid-cols-2">
					<TextArea label="Include a paper if it" bind:value={form.relevant} rows={7} hint="One rule per line" placeholder="Reports a conversion step with yields" />
					<TextArea label="Leave a paper out if it" bind:value={form.notRelevant} rows={7} hint="One rule per line" placeholder="Covers only farming or logistics" />
				</div>
				<Button type="submit" variant="primary" loading={saving} disabled={!form.name.trim() || !form.description.trim()}>Save changes</Button>
			</div>
		</Section>
	</form>

	<Section title="Dimensions" description="What you compare papers by. Each becomes a column in the matrix and a chart in Analysis, filled in by AI screening." i={3} flush>
		{#each data.dimensions as item (item.id)}
			<div class="row flex items-start justify-between gap-6 py-3">
				<div class="min-w-0">
					<p class="text-[14px] font-medium">{item.label}</p>
					{#if item.description}<p class="max-w-[76ch] text-[12.5px] text-fg-3">{item.description}</p>{/if}
				</div>
				<Button size="icon-sm" variant="danger" aria-label="Remove {item.label}" onclick={() => removeDimension(item.id)}><Trash2 strokeWidth={1.75} /></Button>
			</div>
		{/each}
		<form onsubmit={addDimension} class="mt-2 flex flex-wrap items-start gap-2 border-t border-line pt-5">
			<TextField class="w-52" label="New dimension" placeholder="Feedstock" bind:value={dimension.label} error={keyError} />
			<TextField class="min-w-60 flex-1" label="What it records" placeholder="Main biomass used, e.g. rice straw; bagasse" bind:value={dimension.description} />
			<Button type="submit" class="mt-[25px] h-9" disabled={!key || !!keyError}><Plus strokeWidth={1.75} /> Add</Button>
		</form>
	</Section>

	<Section title="Keywords" i={4}>
		{#snippet actions()}<Button size="sm" href="/keywords">Edit keywords</Button>{/snippet}
		<p class="text-[13px] text-fg-2">
			{data.keywordCount === 0 ? 'None yet. Journal and publisher searches need some.' : `${plural(data.keywordCount, 'keyword')} used by searches without their own terms.`}
		</p>
	</Section>
	{#if !ai}<AiOff text="AI can suggest criteria, dimensions and keywords from the description." />{/if}
</div>
