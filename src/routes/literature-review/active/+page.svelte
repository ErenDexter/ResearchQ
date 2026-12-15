<script lang="ts">
	import { untrack } from 'svelte';
	import { expoOut } from 'svelte/easing';
	import { slide } from 'svelte/transition';
	import Check from 'lucide-svelte/icons/check';
	import ChevronDown from 'lucide-svelte/icons/chevron-down';
	import Download from 'lucide-svelte/icons/download';
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { api, attempt } from '$lib/api';
	import { plural, timeAgo } from '$lib/format';
	import { ms } from '$lib/motion';
	import { outputBodyToMarkdown } from '$lib/review-output';
	import {
		AI_OUTPUTS,
		outputLabel,
		REVIEW_STATUS,
		reviewTypeLabel,
		UNAVAILABLE_OUTPUTS
	} from '$lib/review-types';
	import AiOff from '$lib/components/AiOff.svelte';
	import OutputView from '$lib/components/OutputView.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import Menu from '$lib/components/ui/Menu.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Progress from '$lib/components/ui/Progress.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import Status, { type Tone } from '$lib/components/ui/Status.svelte';
	import TextArea from '$lib/components/ui/TextAreaField.svelte';
	import type { Output, Phase } from './+page';

	let { data } = $props();
	const ai = $derived(!!page.data.capabilities?.ai);
	const base = $derived(`/api/projects/${page.data.currentProjectId}/reviews/${data.review.id}`);

	const isSettled = (p: Phase) =>
		p.progress.status === 'completed' || p.progress.status === 'skipped';
	const done = $derived(data.phases.filter(isSettled).length);
	const allDone = $derived(done === data.phases.length);

	// Open where the work is.
	let open = $state<string | null>(
		untrack(
			() =>
				(
					data.phases.find((p) => p.progress.status === 'in_progress') ??
					data.phases.find((p) => !isSettled(p))
				)?.id ?? null
		)
	);
	let shown = $state<string | null>(null);
	let generating = $state<string | null>(null);

	const phaseStatus: Record<string, { label: string; tone: Tone }> = {
		pending: { label: 'To do', tone: 'neutral' },
		in_progress: { label: 'In progress', tone: 'accent' },
		completed: { label: 'Done', tone: 'pos' },
		skipped: { label: 'Skipped', tone: 'neutral' }
	};

	const change = (path: string, body: unknown) =>
		attempt(async () => {
			await api('PATCH', path, body);
			await invalidateAll();
		});
	const setReview = (status: string) => change(base, { status });
	async function setPhase(phase: Phase, status: string) {
		if (!(await change(`${base}/phases/${phase.id}`, { status }))) return;
		// Move on to the next phase that still needs work.
		if (status === 'completed' || status === 'skipped') {
			open = data.phases.find((p) => !isSettled(p))?.id ?? null;
		}
	}
	function saveNotes(phase: Phase, notes: string) {
		if (notes !== (phase.progress.notes ?? '')) void change(`${base}/phases/${phase.id}`, { notes });
	}

	/** The output made in this phase, or else the same output made in another one. */
	const outputFor = (type: string, phaseId: string) =>
		data.outputs.find((o) => o.outputType === type && o.phaseId === phaseId) ??
		data.outputs.find((o) => o.outputType === type);

	function describe(type: string, output: Output | undefined): string {
		if (output) return timeAgo(output.generatedAt);
		if (UNAVAILABLE_OUTPUTS.has(type)) return 'Needs effect sizes, which ResearchQ doesn’t extract yet';
		if (!AI_OUTPUTS.has(type)) return 'From your project’s data';
		return ai ? 'Drafted by AI' : 'Needs AI';
	}

	async function generate(outputType: string, phaseId: string) {
		const key = `${phaseId}:${outputType}`;
		generating = key;
		const made = await attempt(() =>
			api('POST', `${base}/outputs/generate`, { outputType, phaseId })
		);
		if (made) {
			await invalidateAll();
			shown = key;
		}
		generating = null;
	}

	function saveMarkdown(output: Output) {
		const text =
			output.contentMarkdown || `# ${output.title}\n\n${outputBodyToMarkdown(output, 2)}`;
		const link = document.createElement('a');
		link.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
		link.download = `${output.title.replace(/\s+/g, '-').toLowerCase()}.md`;
		link.click();
		URL.revokeObjectURL(link.href);
	}
</script>

<PageHeader title={data.method?.name ?? 'Review'} crumbs={[{ label: 'Literature review', href: '/literature-review' }]}>
	{#snippet meta()}
		<Status {...REVIEW_STATUS[data.review.status] ?? REVIEW_STATUS.setup} />
		{#if data.method}<span>{reviewTypeLabel(data.method.type)}</span>{/if}
		<span>{done} of {plural(data.phases.length, 'phase')} done</span>
	{/snippet}
	{#snippet actions()}
		<Menu
			items={[
				{ label: 'Word document', href: `${base}/export?format=docx`, target: '_blank' },
				{ label: 'Markdown', href: `${base}/export?format=markdown`, target: '_blank' },
				{ label: 'JSON', href: `${base}/export?format=json`, target: '_blank' }
			]}
		>
			{#snippet trigger(props)}<Button {...props}><Download strokeWidth={1.75} /> Export review</Button>{/snippet}
		</Menu>
		{#if data.review.status === 'setup'}
			<Button variant="primary" onclick={() => setReview('in_progress')}>Start review</Button>
		{:else if data.review.status === 'in_progress'}
			<Button variant={allDone ? 'primary' : 'secondary'} onclick={() => setReview('completed')}>Mark as complete</Button>
		{:else}
			<Button onclick={() => setReview('in_progress')}>Reopen</Button>
		{/if}
	{/snippet}
</PageHeader>

<div class="enter mb-8 max-w-[480px]" style="--i: 1">
	<Progress value={(done / Math.max(1, data.phases.length)) * 100} label="Phases done" tone={allDone ? 'pos' : 'accent'} />
</div>

<Section i={2}>
	<ol class="border-t border-line pt-1">
		{#each data.phases as phase, i (phase.id)}
			{@const isOpen = open === phase.id}
			<li class="border-b border-line">
				<button
					type="button"
					class="-mx-3 flex w-[calc(100%+24px)] items-center gap-4 rounded-lg px-3 py-3.5 text-left transition-colors hover:bg-surface-2"
					aria-expanded={isOpen}
					onclick={() => (open = isOpen ? null : phase.id)}
				>
					<span class="num w-5 shrink-0 text-[13px] text-fg-3">
						{#if phase.progress.status === 'completed'}
							<Check class="size-4 text-pos" strokeWidth={2.25} />
						{:else}
							{i + 1}
						{/if}
					</span>
					<span class="min-w-0 flex-1 truncate text-[14px] font-medium">{phase.name}</span>
					<Status {...phaseStatus[phase.progress.status] ?? phaseStatus.pending} />
					<ChevronDown class="size-4 shrink-0 text-fg-3 transition-transform duration-300 ease-expo {isOpen ? 'rotate-180' : ''}" strokeWidth={1.75} />
				</button>

				{#if isOpen}
					<div class="pb-6 sm:pl-9" transition:slide={{ duration: ms(320), easing: expoOut }}>
						{#if phase.description}<p class="max-w-[72ch] text-[13.5px] text-fg-2">{phase.description}</p>{/if}
						<div class="mt-4 flex flex-wrap gap-2">
							{#if phase.progress.status === 'pending'}
								<Button size="sm" onclick={() => setPhase(phase, 'in_progress')}>Start phase</Button>
								<Button size="sm" variant="ghost" onclick={() => setPhase(phase, 'skipped')}>Skip</Button>
							{:else if phase.progress.status === 'in_progress'}
								<Button size="sm" variant="primary" onclick={() => setPhase(phase, 'completed')}>Mark as done</Button>
							{:else}
								<Button size="sm" variant="ghost" onclick={() => setPhase(phase, 'in_progress')}>Reopen</Button>
							{/if}
						</div>

						{#if phase.expectedOutputs.length > 0}
							<p class="eyebrow mt-7 mb-1">To produce</p>
							{#each phase.expectedOutputs as type (type)}
								{@const key = `${phase.id}:${type}`}
								{@const output = outputFor(type, phase.id)}
								{@const needsAi = AI_OUTPUTS.has(type) && !ai}
								<div class="border-t border-line py-2.5 first-of-type:border-0">
									<div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
										<div class="min-w-0">
											<span class="text-[13.5px] {output ? 'font-medium' : 'text-fg-2'}">{outputLabel(type)}</span>
											<span class="ml-2 text-[12px] text-fg-3">{describe(type, output)}</span>
										</div>
										<div class="flex items-center gap-1">
											{#if output}
												<Button size="sm" variant="ghost" onclick={() => (shown = shown === key ? null : key)} aria-expanded={shown === key}>
													{shown === key ? 'Hide' : 'Show'}
												</Button>
												<Menu
													ariaLabel="{outputLabel(type)} actions"
													items={[
														{ label: 'Save as Word document', href: `${base}/outputs/${output.id}/docx`, target: '_blank' },
														{ label: 'Save as Markdown', onselect: () => saveMarkdown(output) },
														'separator',
														{
															label: 'Make it again',
															disabled: needsAi || generating !== null,
															onselect: () => void generate(type, phase.id)
														}
													]}
												/>
											{:else if !UNAVAILABLE_OUTPUTS.has(type)}
												<Button
													size="sm"
													onclick={() => generate(type, phase.id)}
													loading={generating === key}
													disabled={needsAi || generating !== null}
												>
													{generating === key ? 'Making…' : 'Make'}
												</Button>
											{/if}
										</div>
									</div>
									{#if output && shown === key}
										<div class="pt-4 pb-2" transition:slide={{ duration: ms(320), easing: expoOut }}>
											<OutputView {output} />
										</div>
									{/if}
								</div>
							{/each}
							{#if !ai && phase.expectedOutputs.some((t) => AI_OUTPUTS.has(t))}
								<div class="mt-2"><AiOff text="Some of these are drafted by AI, which is off." /></div>
							{/if}
						{/if}

						<TextArea
							label="Notes"
							class="mt-6 max-w-[640px]"
							rows={2}
							placeholder="Decisions, changes to the plan, things to come back to"
							value={phase.progress.notes ?? ''}
							onblur={(event) => saveNotes(phase, event.currentTarget.value)}
						/>
					</div>
				{/if}
			</li>
		{/each}
	</ol>
</Section>
