<script lang="ts">
	import { toast } from 'svelte-sonner';
	import FileUp from 'lucide-svelte/icons/file-up';
	import Sparkles from 'lucide-svelte/icons/sparkles';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api, messageOf } from '$lib/api';
	import { setProjectId } from '$lib/current-project';
	import { plural } from '$lib/format';
	import AiOff from '$lib/components/AiOff.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import TextArea from '$lib/components/ui/TextAreaField.svelte';
	import TextField from '$lib/components/ui/TextField.svelte';

	const ai = $derived(!!page.data.capabilities?.ai);
	const aiLabel = $derived(page.data.capabilities?.aiLabel ?? 'AI');
	const isFirst = $derived(page.data.projectCount === 0);

	let name = $state('');
	let description = $state('');
	let keywords = $state('');
	let working = $state<'ai' | 'plain' | null>(null);
	/** What the AI is doing right now, while it sets the project up. */
	let step = $state<'criteria' | 'searches'>('criteria');
	let error = $state('');
	/** Set once the project exists, so trying again continues with it instead of making another. */
	let createdId = $state<string | null>(null);

	const ready = $derived(!!name.trim() && !!description.trim());

	async function create(withAi: boolean) {
		if (!ready || working) return;
		working = withAi ? 'ai' : 'plain';
		error = '';
		try {
			const body = {
				name,
				description,
				keywords: keywords.split(/[,;\n]/).map((k) => k.trim()).filter(Boolean)
			};
			if (createdId) {
				await api('PATCH', `/api/projects/${createdId}`, { name, description });
			} else {
				const { project } = await api<{ project: { id: string } }>('POST', '/api/projects', body);
				createdId = project.id;
			}
			if (withAi) {
				step = 'criteria';
				await api('POST', `/api/projects/${createdId}/setup`);
				setProjectId(createdId);
				// The criteria are saved: a failure from here on only leaves the plan empty.
				step = 'searches';
				try {
					const { added } = await api<{ added: number }>('POST', `/api/projects/${createdId}/plan`, { action: 'draft' });
					toast.success('Project drafted', {
						description:
							added > 0
								? `Check its criteria and the ${plural(added, 'search', 'searches')} drafted for it, then run the plan.`
								: 'Check its criteria. No usable searches came back: write some, or ask again with Suggest searches.'
					});
				} catch (err) {
					toast.warning('The criteria are ready, but no searches were drafted', {
						description: `${messageOf(err)} You can ask again with Suggest searches.`,
						duration: 12_000
					});
				}
				await goto('/plan', { invalidateAll: true });
			} else {
				setProjectId(createdId);
				await goto('/search', { invalidateAll: true });
			}
		} catch (err) {
			error = messageOf(err);
		}
		working = null;
	}

	// ─── From a protocol file ─────────────────────────────────────────
	let fileInput = $state<HTMLInputElement>();
	let importing = $state(false);
	let importError = $state('');
	async function importFile(event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];
		event.currentTarget.value = '';
		if (!file || importing) return;
		importing = true;
		importError = '';
		try {
			let body: unknown;
			try {
				body = JSON.parse(await file.text());
			} catch {
				throw new Error('That file isn’t valid JSON.');
			}
			const { project, searches } = await api<{ project: { id: string; name: string }; searches: number }>(
				'POST',
				'/api/projects/import',
				body
			);
			setProjectId(project.id);
			toast.success(`“${project.name}” is ready`, {
				description: `With its criteria, dimensions and ${searches === 1 ? '1 search' : `${searches} searches`}. Check them, then run the plan.`
			});
			await goto('/plan', { invalidateAll: true });
		} catch (err) {
			importError = messageOf(err);
		}
		importing = false;
	}
</script>

<PageHeader
	title={isFirst ? 'Welcome to ResearchQ' : 'New project'}
	tab="New project"
	description={isFirst
		? 'Start by describing your first review. You can change all of this later.'
		: 'One project holds one review: its papers, keywords and criteria.'}
	crumbs={isFirst ? [] : [{ label: 'Projects', href: '/projects' }]}
/>

<form
	class="max-w-[680px]"
	onsubmit={(event) => {
		event.preventDefault();
		void create(ai);
	}}
>
	<Section i={1}>
		<div class="space-y-6 border-t border-line pt-6">
			<TextField label="Name" bind:value={name} placeholder="Biorefinery process pathways" autocomplete="off" />
			<TextArea
				label="What is it about?"
				bind:value={description}
				rows={6}
				placeholder="Conversion of lignocellulosic biomass into fuels and chemicals. Studies with a described process belong: simulations, techno-economic assessments, experiments with yields. Farming, logistics and policy papers don’t."
				hint="A few sentences: the topic, what belongs, and what doesn’t. The more specific, the better screening works."
			/>
			{#if !ai}
				<TextArea
					label="Keywords (optional)"
					bind:value={keywords}
					rows={2}
					placeholder="biorefinery, process simulation, superstructure optimisation"
					hint="Separate them with commas. Journal and publisher searches look for these."
				/>
			{/if}

			{#if error}<p class="max-w-[68ch] text-[13px] text-neg" role="alert">{error}</p>{/if}

			<div class="flex flex-wrap items-center gap-2">
				{#if ai}
					<Button type="submit" variant="primary" disabled={!ready || working !== null} loading={working === 'ai'}>
						{#if working !== 'ai'}<Sparkles strokeWidth={1.75} />{/if}
						{working === 'ai'
							? step === 'searches'
								? `${aiLabel} is drafting searches…`
								: `${aiLabel} is writing the criteria…`
							: error
								? 'Try again'
								: `Set up with ${aiLabel}`}
					</Button>
					<Button variant="ghost" onclick={() => create(false)} disabled={!ready || working !== null} loading={working === 'plain'}>
						{error ? 'Continue without AI' : 'Create without AI'}
					</Button>
				{:else}
					<Button type="submit" variant="primary" disabled={!ready} loading={working !== null}>Create project</Button>
				{/if}
			</div>
			{#if ai}
				<p class="max-w-[60ch] text-[12.5px] text-fg-3">
					{aiLabel} drafts criteria for what belongs, dimensions to compare papers by, keywords, and a plan of searches, each counted on OpenAlex. It takes a minute or two. Nothing runs until you have checked it and pressed Run plan.
				</p>
			{:else}
				<AiOff text="AI can suggest keywords and criteria from your description." />
			{/if}
		</div>
	</Section>
</form>

<div class="mt-12 max-w-[680px]">
	<Section i={2} title="Or start from a protocol file" description="A file exported from a ResearchQ search plan: it brings the criteria, dimensions, keywords and searches with it.">
		<input bind:this={fileInput} type="file" accept=".json,application/json" class="hidden" onchange={importFile} />
		<div class="border-t border-line pt-6">
			<Button onclick={() => fileInput?.click()} loading={importing}>
				{#if !importing}<FileUp strokeWidth={1.75} />{/if}
				Choose a file
			</Button>
			{#if importError}<p class="mt-3 max-w-[68ch] text-[13px] text-neg" role="alert">{importError}</p>{/if}
		</div>
	</Section>
</div>
