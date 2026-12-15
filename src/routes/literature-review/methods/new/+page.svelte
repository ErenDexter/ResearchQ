<script lang="ts">
	import ArrowDown from 'lucide-svelte/icons/arrow-down';
	import ArrowUp from 'lucide-svelte/icons/arrow-up';
	import Plus from 'lucide-svelte/icons/plus';
	import Trash2 from 'lucide-svelte/icons/trash-2';
	import { goto } from '$app/navigation';
	import { api, attempt } from '$lib/api';
	import { AI_OUTPUTS, outputLabel, REVIEW_FIELDS, REVIEW_TYPES } from '$lib/review-types';
	import Button from '$lib/components/ui/Button.svelte';
	import Checkbox from '$lib/components/ui/Checkbox.svelte';
	import Empty from '$lib/components/ui/Empty.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import TextArea from '$lib/components/ui/TextAreaField.svelte';
	import TextField from '$lib/components/ui/TextField.svelte';

	interface Phase {
		key: number;
		name: string;
		description: string;
		expectedOutputs: string[];
	}
	let nextKey = 0;
	const phase = (name = '', description = '', expectedOutputs: string[] = []): Phase => ({
		key: nextKey++,
		name,
		description,
		expectedOutputs
	});

	let name = $state('');
	let description = $state('');
	let type = $state<string>('systematic');
	let domain = $state<string>('general');
	let phases = $state<Phase[]>([]);
	let saving = $state(false);

	const outputs = [
		'protocol_document',
		'search_strategy_log',
		'prisma_flow_diagram',
		'inclusion_exclusion_table',
		'data_extraction_matrix',
		'systematic_map_table',
		'study_characteristics_table',
		'bibliometric_analysis',
		'quality_appraisal_table',
		'risk_of_bias_table',
		'narrative_summary',
		'thematic_synthesis',
		'conceptual_framework',
		'coding_framework',
		'gap_map',
		'annotated_bibliography',
		'summary_of_findings',
		'grade_evidence_table'
	];

	const scoping = () => [
		phase('Define the question', 'State the question and what the review will cover.', ['protocol_document']),
		phase('Search', 'Find the relevant sources.', ['search_strategy_log']),
		phase('Select', 'Decide which sources belong.', ['inclusion_exclusion_table', 'prisma_flow_diagram']),
		phase('Chart the data', 'Record the same facts from every source.', ['data_extraction_matrix', 'systematic_map_table']),
		phase('Summarise', 'Describe what is known and where the gaps are.', ['narrative_summary', 'gap_map'])
	];
	const systematic = () => [
		phase('Protocol', 'Write down the question, criteria and plan before searching.', ['protocol_document']),
		phase('Search', 'Search the sources and log every query.', ['search_strategy_log']),
		phase('Screen', 'Select studies by the criteria.', ['inclusion_exclusion_table', 'prisma_flow_diagram']),
		phase('Appraise', 'Judge the quality of each study.', ['quality_appraisal_table']),
		phase('Extract', 'Collect the data from the included studies.', ['data_extraction_matrix']),
		phase('Synthesise', 'Bring the findings together.', ['narrative_summary', 'thematic_synthesis']),
		phase('Report', 'Write up the review.', ['summary_of_findings', 'annotated_bibliography'])
	];
	const useTemplate = () => (phases = type === 'scoping' || type === 'mapping' ? scoping() : systematic());

	function move(index: number, by: number) {
		const next = [...phases];
		const [item] = next.splice(index, 1);
		next.splice(index + by, 0, item);
		phases = next;
	}
	const ready = $derived(
		!!name.trim() && !!description.trim() && phases.length > 0 && phases.every((p) => p.name.trim())
	);

	async function save() {
		saving = true;
		const saved = await attempt(() =>
			api('POST', '/api/literature-review/methods', {
				name,
				description,
				type,
				domain,
				phases: phases.map((p) => ({
					name: p.name,
					description: p.description,
					expectedOutputs: p.expectedOutputs
				}))
			})
		);
		if (saved) await goto('/literature-review', { invalidateAll: true });
		saving = false;
	}
</script>

<PageHeader
	title="Your own method"
	description="Describe the phases your review goes through and what each one should produce."
	crumbs={[{ label: 'Literature review', href: '/literature-review' }]}
/>

<div class="max-w-[820px] space-y-12">
	<Section title="About it" i={1}>
		<div class="space-y-5">
			<TextField label="Name" bind:value={name} placeholder="Rapid review for process design" />
			<TextArea label="What it is for" bind:value={description} rows={3} placeholder="When to use this method, and how it differs from a standard review." />
			<div class="flex flex-wrap gap-3">
				<Select label="Type" class="w-56" bind:value={type} options={REVIEW_TYPES} />
				<Select label="Field" class="w-56" bind:value={domain} options={REVIEW_FIELDS} />
			</div>
		</div>
	</Section>

	<Section title="Phases" i={2} flush={phases.length > 0}>
		{#snippet actions()}
			{#if phases.length > 0}
				<Button size="sm" onclick={() => (phases = [...phases, phase()])}><Plus strokeWidth={1.75} /> Add phase</Button>
			{/if}
		{/snippet}
		{#if phases.length === 0}
			<Empty compact title="No phases yet" body="Start from the usual phases for this type of review and change them, or build your own.">
				<Button onclick={useTemplate}>Start from a template</Button>
				<Button variant="ghost" onclick={() => (phases = [phase()])}>Start empty</Button>
			</Empty>
		{:else}
			<ol>
				{#each phases as item, i (item.key)}
					<li class="grid grid-cols-[2rem_1fr] border-t border-line py-5">
						<span class="num pt-1.5 text-[13px] text-fg-3">{i + 1}</span>
						<div class="space-y-3">
							<div class="flex items-center gap-1">
								<input class="field h-9 px-3 font-medium" placeholder="Name of this phase" aria-label="Name of phase {i + 1}" bind:value={item.name} />
								<Button size="icon-sm" variant="ghost" aria-label="Move up" disabled={i === 0} onclick={() => move(i, -1)}><ArrowUp strokeWidth={1.75} /></Button>
								<Button size="icon-sm" variant="ghost" aria-label="Move down" disabled={i === phases.length - 1} onclick={() => move(i, 1)}><ArrowDown strokeWidth={1.75} /></Button>
								<Button size="icon-sm" variant="danger" aria-label="Remove phase" onclick={() => (phases = phases.filter((p) => p.key !== item.key))}><Trash2 strokeWidth={1.75} /></Button>
							</div>
							<input class="field h-9 px-3" placeholder="What happens in it" aria-label="Description of phase {i + 1}" bind:value={item.description} />
							<details>
								<summary class="text-[12.5px] text-fg-3 transition-colors hover:text-fg">
									Produces {item.expectedOutputs.length === 0 ? 'nothing yet' : item.expectedOutputs.map(outputLabel).join(', ')}
								</summary>
								<div class="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
									{#each outputs as output (output)}
										<Checkbox
											label={outputLabel(output)}
											hint={AI_OUTPUTS.has(output) ? 'Drafted by AI' : undefined}
											checked={item.expectedOutputs.includes(output)}
											onchange={(on) =>
												(item.expectedOutputs = on
													? [...item.expectedOutputs, output]
													: item.expectedOutputs.filter((o) => o !== output))}
										/>
									{/each}
								</div>
							</details>
						</div>
					</li>
				{/each}
			</ol>
		{/if}
	</Section>

	<Button variant="primary" onclick={save} disabled={!ready} loading={saving}>Save method</Button>
</div>
