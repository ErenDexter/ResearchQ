<!-- One search of a plan: what it looks for, and what it found when it ran. -->
<script lang="ts">
	import ArrowDown from 'lucide-svelte/icons/arrow-down';
	import ArrowUp from 'lucide-svelte/icons/arrow-up';
	import Pencil from 'lucide-svelte/icons/pencil';
	import Trash2 from 'lucide-svelte/icons/trash-2';
	import { slide } from 'svelte/transition';
	import { expoOut } from 'svelte/easing';
	import { api, attempt } from '$lib/api';
	import { fmt, plural, timeAgo } from '$lib/format';
	import { ms } from '$lib/motion';
	import { runState, type PlanRun, type PlanSearch, type PlanSearchInput, type PlanView } from '$lib/search-plan';
	import { formatUsd } from '$lib/spending';
	import PlanSearchForm from './PlanSearchForm.svelte';
	import { confirm } from './ui/confirm.svelte';
	import Menu from './ui/Menu.svelte';
	import Progress from './ui/Progress.svelte';
	import Status, { type Tone } from './ui/Status.svelte';

	interface Props {
		projectId: string;
		search: PlanSearch;
		/** The run as it is right now, while it runs. */
		run: PlanRun | null;
		count: number;
		/** The search the plan is on. */
		current: boolean;
		limited: boolean;
		onchange: (plan: PlanView) => void;
	}
	let { projectId, search, run, count, current, limited, onchange }: Props = $props();

	const stage = $derived(runState(run));
	const status = $derived<{ label: string; tone: Tone }>(
		{
			not_run: { label: 'Not run yet', tone: 'neutral' as Tone },
			waiting: { label: 'Waiting', tone: 'neutral' as Tone },
			running: { label: 'Running', tone: 'accent' as Tone },
			done: { label: 'Done', tone: 'pos' as Tone },
			stopped: { label: 'Stopped', tone: 'neutral' as Tone },
			cap: { label: 'Spending cap', tone: 'warn' as Tone },
			failed: { label: 'Needs attention', tone: 'neg' as Tone }
		}[stage]
	);
	const busy = $derived(stage === 'running' || stage === 'waiting');
	const limits = $derived(
		[
			`up to ${fmt(search.maxResults)} papers`,
			search.dateFrom && !search.dateTo && `from ${search.dateFrom.slice(0, 4)}`,
			!search.dateFrom && search.dateTo && `until ${search.dateTo.slice(0, 4)}`,
			search.dateFrom && search.dateTo && `${search.dateFrom.slice(0, 4)}–${search.dateTo.slice(0, 4)}`
		].filter(Boolean)
	);
	const results = $derived(
		run
			? [
					`${fmt(run.found)} found`,
					`${fmt(run.added)} new`,
					run.included > 0 && `${fmt(run.included)} included`,
					run.unscreened > 0 && `${fmt(run.unscreened)} to screen`,
					run.spentMicros > 0 && formatUsd(run.spentMicros / 1e6),
					run.completedAt && timeAgo(run.completedAt)
				].filter(Boolean)
			: []
	);

	let editing = $state(false);
	const send = (method: string, body: object) =>
		attempt(async () => onchange(await api<PlanView>(method, `/api/projects/${projectId}/plan/searches`, { searchId: search.id, ...body })));

	async function save(values: PlanSearchInput) {
		const changesResults =
			run &&
			(values.query.trim() !== search.query ||
				values.maxResults !== search.maxResults ||
				(values.dateFrom ?? null) !== search.dateFrom ||
				(values.dateTo ?? null) !== search.dateTo);
		if (changesResults) {
			const sure = await confirm({
				title: 'Run this search again?',
				body: 'It looks for something different now, so it runs again when the plan next runs. The papers it found before stay in the project.',
				action: 'Save'
			});
			if (!sure) return;
		}
		if (await send('PATCH', values)) editing = false;
	}

	async function remove() {
		if (run) {
			const sure = await confirm({
				title: `Remove “${search.label}” from the plan?`,
				body: `The ${plural(run.added, 'paper')} it added stay in the project.`,
				action: 'Remove',
				danger: true
			});
			if (!sure) return;
		}
		await send('DELETE', {});
	}
</script>

<div class="row py-4" data-current={current || undefined}>
	<div class="flex items-start gap-4">
		<span class="num w-6 shrink-0 pt-px text-[12.5px] text-fg-3">{String(search.position + 1).padStart(2, '0')}</span>
		<div class="min-w-0 flex-1">
			<div class="flex flex-wrap items-start justify-between gap-x-6 gap-y-1">
				<p class="min-w-0 flex-1 basis-56 text-[14px] font-medium break-words">{search.label}</p>
				<div class="flex items-center gap-2">
					<Status {...status} live={stage === 'running'} />
					<Menu
						ariaLabel="Actions for {search.label}"
						items={[
							{ label: 'Edit', icon: Pencil, onselect: () => (editing = true), disabled: busy },
							{ label: 'Move up', icon: ArrowUp, onselect: () => send('PATCH', { move: 'up' }), disabled: search.position === 0 },
							{ label: 'Move down', icon: ArrowDown, onselect: () => send('PATCH', { move: 'down' }), disabled: search.position === count - 1 },
							'separator',
							{ label: 'Remove', icon: Trash2, onselect: remove, danger: true, disabled: busy }
						]}
					/>
				</div>
			</div>
			{#if !editing}
				<p class="mt-1 max-w-[90ch] text-[12.5px] break-words text-fg-2">{search.query}</p>
				<p class="mt-1 text-[12px] text-fg-3">{[...limits, search.note].filter(Boolean).join(' · ')}</p>
				{#if !run && search.counts}
					{@const { total, withinLimits } = search.counts}
					<p class="mt-1 text-[12px] {withinLimits === 0 ? 'text-warn-fg' : 'text-fg-2'}">
						On OpenAlex: {plural(total, 'paper')}{withinLimits !== total ? `, ${fmt(withinLimits)} within the plan’s limits` : ''}{withinLimits > search.maxResults
							? `; the best ${fmt(search.maxResults)} are kept`
							: ''}{search.countedAt ? ` · checked ${timeAgo(search.countedAt)}` : ''}
					</p>
				{/if}

				{#if run && stage === 'running'}
					<div class="mt-3 max-w-[560px]">
						<Progress value={run.progressPct ?? 0} label="Progress of {search.label}" />
						<p class="mt-1.5 truncate text-[12px] text-fg-3" aria-live="polite">{run.statusMessage}</p>
					</div>
				{:else if run && stage === 'failed'}
					<p class="mt-2 max-w-[80ch] text-[12.5px] text-neg">{run.error}</p>
				{:else if run && (stage === 'cap' || stage === 'stopped')}
					<p class="mt-2 max-w-[80ch] text-[12.5px] {stage === 'cap' ? 'text-warn-fg' : 'text-fg-2'}">
						{run.found > 0 ? `${results.slice(0, 2).join(' · ')}. ` : ''}{stage === 'cap'
							? 'Stopped at the spending cap; what it found is kept.'
							: 'Stopped; what it found is kept.'}
					</p>
				{:else if run && stage === 'done'}
					<p class="mt-2 text-[12.5px] text-fg-2">
						{results.join(' · ')}
						{#if run.added > 0}· <a href="/papers?jobId={run.jobId}" class="link">View papers</a>{/if}
					</p>
				{/if}
			{/if}
		</div>
	</div>
	{#if editing}
		<div class="pl-10" transition:slide={{ duration: ms(280), easing: expoOut }}>
			<PlanSearchForm
				{projectId}
				{limited}
				initial={search}
				submitLabel="Save"
				onsave={save}
				oncancel={() => (editing = false)}
			/>
		</div>
	{/if}
</div>
