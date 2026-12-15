<script lang="ts">
	import Download from 'lucide-svelte/icons/download';
	import FileDown from 'lucide-svelte/icons/file-down';
	import FileUp from 'lucide-svelte/icons/file-up';
	import Pause from 'lucide-svelte/icons/pause';
	import Play from 'lucide-svelte/icons/play';
	import Plus from 'lucide-svelte/icons/plus';
	import Sparkles from 'lucide-svelte/icons/sparkles';
	import { slide } from 'svelte/transition';
	import { expoOut } from 'svelte/easing';
	import { toast } from 'svelte-sonner';
	import { page } from '$app/state';
	import { activity } from '$lib/activity.svelte';
	import { api, attempt } from '$lib/api';
	import { fmt, plural, timeAgo } from '$lib/format';
	import { ms } from '$lib/motion';
	import type { ScreeningMode } from '$lib/search-jobs';
	import { runState, type PlanRun, type PlanSearchInput, type PlanView } from '$lib/search-plan';
	import { FOLLOW_LIMITS, type FollowDirection } from '$lib/settings';
	import { formatUsd } from '$lib/spending';
	import AiOff from '$lib/components/AiOff.svelte';
	import PlanSearchForm from '$lib/components/PlanSearchForm.svelte';
	import PlanSearchRow from '$lib/components/PlanSearchRow.svelte';
	import PlanSuggestions from '$lib/components/PlanSuggestions.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import Checkbox from '$lib/components/ui/Checkbox.svelte';
	import Empty from '$lib/components/ui/Empty.svelte';
	import Kpi from '$lib/components/ui/Kpi.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Progress from '$lib/components/ui/Progress.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import Segmented from '$lib/components/ui/Segmented.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import Status, { type Tone } from '$lib/components/ui/Status.svelte';
	import TextField from '$lib/components/ui/TextField.svelte';
	import Toggle from '$lib/components/ui/Toggle.svelte';

	let { data } = $props();
	const projectId = $derived(page.data.currentProjectId!);
	const capabilities = $derived(page.data.capabilities!);

	// What the server last said; answers to changes replace it until the page reloads.
	let plan = $derived(data.plan);
	const update = (next: PlanView) => (plan = next);

	// Running searches move on between reloads.
	const live = $derived(new Map(activity.jobs.map((j) => [j.id, j])));
	function now(run: PlanRun | null): PlanRun | null {
		const job = run ? live.get(run.jobId) : undefined;
		if (!run || !job) return run;
		return {
			...run,
			status: job.status,
			progressPct: job.progressPct,
			statusMessage: job.statusMessage,
			found: job.totalFound ?? run.found,
			spentMicros: job.spentMicros
		};
	}
	const searches = $derived(plan.searches.map((s) => ({ ...s, run: now(s.run) })));
	const rounds = $derived(plan.followRounds.map((r) => now(r)!));
	const settings = $derived(plan.settings);

	const isBusy = (run: PlanRun | null) => ['running', 'waiting'].includes(runState(run));
	const active = $derived(searches.findIndex((s) => isBusy(s.run)));
	const following = $derived(rounds.some(isBusy));
	const done = $derived(searches.filter((s) => runState(s.run) === 'done').length);
	const hasRun = $derived(searches.some((s) => s.run) || rounds.length > 0);
	const atCap = $derived(
		plan.status === 'paused' && [...searches.map((s) => s.run), ...rounds].some((r) => runState(r) === 'cap')
	);
	const canRun = $derived(searches.length > 0 || settings.follow.enabled);

	const headline = $derived.by((): { label: string; tone: Tone; text: string } => {
		const then = settings.follow.enabled ? ', then the reference lists of what they include are followed' : '';
		switch (plan.status) {
			case 'running':
				return {
					label: 'Running',
					tone: 'accent',
					text: following
						? `Following reference lists, round ${rounds.length} of ${settings.follow.rounds}.`
						: active >= 0
							? `Search ${active + 1} of ${searches.length}: “${searches[active].label}”. It carries on in the background, even if you close the page.`
							: 'Starting what comes next…'
				};
			case 'paused':
				return { label: atCap ? 'Spending cap' : 'Paused', tone: atCap ? 'warn' : 'neutral', text: plan.message ?? 'Paused.' };
			case 'waiting':
				return { label: 'Waiting for you', tone: 'warn', text: plan.message ?? '' };
			case 'done':
				return {
					label: 'Done',
					tone: 'pos',
					text: `Everything in the plan has run. ${plural(data.counts.included, 'paper')} ${data.counts.included === 1 ? 'is' : 'are'} included in the project.`
				};
			default:
				if (searches.length === 0) {
					return { label: 'Not started', tone: 'neutral', text: 'Add the searches your review needs, import a protocol file, or let AI suggest some.' };
				}
				return hasRun
					? { label: 'Ready to continue', tone: 'neutral', text: `Searches that are new or changed run next${then}. Finished ones aren’t run again.` }
					: { label: 'Not started', tone: 'neutral', text: `${plural(searches.length, 'search', 'searches')} will run one after another${then}.` };
		}
	});

	let acting = $state(false);
	async function act(action: 'run' | 'pause') {
		acting = true;
		await attempt(async () => {
			update(await api<PlanView>('POST', `/api/projects/${projectId}/plan`, { action }));
			await activity.refresh();
		});
		acting = false;
	}

	const saveSettings = (patch: object) =>
		attempt(async () => update(await api<PlanView>('PATCH', `/api/projects/${projectId}/plan`, { settings: patch })));

	// ─── Adding searches ──────────────────────────────────────────────
	let panel = $state<'add' | 'suggest' | null>(null);
	async function add(search: PlanSearchInput) {
		const added = await attempt(async () => {
			const result = await api<{ added: number; plan: PlanView }>('POST', `/api/projects/${projectId}/plan/searches`, {
				searches: [search]
			});
			update(result.plan);
			if (result.added === 0) toast.info('This search is already in the plan');
		});
		if (added) panel = null;
	}

	// ─── Protocol files ───────────────────────────────────────────────
	let fileInput = $state<HTMLInputElement>();
	async function importFile(event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];
		event.currentTarget.value = '';
		if (!file) return;
		let body: unknown;
		try {
			body = JSON.parse(await file.text());
		} catch {
			toast.error('That file isn’t valid JSON.');
			return;
		}
		await attempt(async () => {
			const result = await api<{ added: number; skipped: number; plan: PlanView }>(
				'POST',
				`/api/projects/${projectId}/protocol`,
				body
			);
			update(result.plan);
			toast.success(`${plural(result.added, 'search', 'searches')} added from ${file.name}`, {
				description: `${result.skipped > 0 ? `${plural(result.skipped, 'was', 'were')} already in the plan. ` : ''}The file’s settings for searching now apply; the project’s criteria stay as they are.`
			});
		});
	}

	const screeningOptions = $derived([
		...(capabilities.ai ? [{ value: 'ai' as const, label: `${capabilities.aiLabel} screens` }] : []),
		{ value: 'none' as const, label: 'I’ll screen' },
		{ value: 'include_all' as const, label: 'Include everything' }
	]);
	const screeningNote = $derived(
		{
			ai: `${capabilities.aiLabel} decides by the project’s criteria as each search finishes. You can change any decision.`,
			none: 'Papers wait for you in Papers. Before reference lists are followed, the plan waits until you have screened them.',
			include_all: 'Everything found is included without a check. You can exclude papers later.'
		}[settings.screening]
	);
	const directions: { value: FollowDirection; label: string }[] = [
		{ value: 'references', label: 'Papers they cite' },
		{ value: 'cited_by', label: 'Papers citing them' },
		{ value: 'both', label: 'Both' }
	];
	const number = (event: Event) => Number((event.currentTarget as HTMLInputElement).value);
</script>

<PageHeader
	title="Search plan"
	description="Every search your review needs, run in order and kept on record. Write them yourself, import a protocol file, or let AI suggest them."
>
	{#snippet actions()}
		<input bind:this={fileInput} type="file" accept=".json,application/json" class="hidden" onchange={importFile} />
		<Button onclick={() => fileInput?.click()}><FileUp strokeWidth={1.75} /> Import</Button>
		<Button href="/api/projects/{projectId}/protocol" target="_blank" disabled={searches.length === 0}>
			<FileDown strokeWidth={1.75} /> Export protocol
		</Button>
	{/snippet}
</PageHeader>

<div class="space-y-12">
	<div class="enter flex flex-wrap items-center justify-between gap-x-8 gap-y-4 border-t border-line pt-5" style="--i: 1">
		<div class="min-w-0 flex-1 basis-80">
			<Status label={headline.label} tone={headline.tone} live={plan.status === 'running'} />
			<p class="mt-1.5 max-w-[80ch] text-[13.5px] text-fg-2" aria-live="polite">{headline.text}</p>
			{#if plan.status === 'planning' && !hasRun && searches.length > 0}
				<p class="mt-1 max-w-[80ch] text-[12.5px] text-fg-3">
					Papers are screened by the project’s criteria. <a href="/projects/{projectId}/settings" class="link">Check them before you run it</a>.
				</p>
			{/if}
		</div>
		<div class="flex flex-wrap items-center gap-2">
			{#if plan.status === 'running'}
				<Button onclick={() => act('pause')} loading={acting}>{#if !acting}<Pause strokeWidth={1.75} />{/if} Pause</Button>
			{:else if plan.status === 'paused'}
				{#if atCap}<Button variant="ghost" href="/spending">Open Spending</Button>{/if}
				<Button variant="primary" onclick={() => act('run')} loading={acting}>{#if !acting}<Play strokeWidth={1.75} />{/if} Continue</Button>
			{:else if plan.status === 'waiting'}
				<Button href="/papers?screening=unscreened">Screen papers</Button>
				<Button variant="primary" onclick={() => act('run')} loading={acting}>Follow references now</Button>
			{:else if plan.status === 'done'}
				<Button variant="primary" href="/corpus"><Download strokeWidth={1.75} /> Get the PDFs</Button>
			{:else}
				<Button variant="primary" onclick={() => act('run')} loading={acting} disabled={!canRun}>
					{#if !acting}<Play strokeWidth={1.75} />{/if}
					{hasRun ? 'Run what’s left' : 'Run plan'}
				</Button>
			{/if}
		</div>
	</div>

	{#if hasRun}
		<div class="enter grid grid-cols-2 gap-px border-y border-line bg-line xl:grid-cols-4" style="--i: 2">
			<Kpi label="Searches run" value={done} note="of {searches.length}" />
			<Kpi label="Papers found" value={plan.totals.found} index={1} note="{fmt(plan.totals.added)} new to the project" />
			<Kpi
				label="Included"
				value={plan.totals.included}
				index={2}
				href={plan.totals.included > 0 ? '/papers?screening=included' : undefined}
				note={plan.totals.unscreened > 0 ? `${fmt(plan.totals.unscreened)} still to screen` : 'Nothing left to screen'}
			/>
			<!-- In millionths: the figure counts up in whole numbers. -->
			<Kpi label="Spent" value={plan.totals.spentMicros} format={(m) => formatUsd(m / 1e6)} index={3} note="On this plan’s searches" />
		</div>
	{/if}

	<Section
		i={3}
		title="Searches"
		description="They run in this order, one at a time. A paper two searches find counts for the first."
		flush={searches.length > 0}
	>
		{#snippet actions()}
			{#if capabilities.ai}
				<Button size="sm" variant="ghost" onclick={() => (panel = panel === 'suggest' ? null : 'suggest')}>
					<Sparkles strokeWidth={1.75} /> Suggest searches
				</Button>
			{/if}
			<Button size="sm" onclick={() => (panel = panel === 'add' ? null : 'add')}><Plus strokeWidth={1.75} /> Add a search</Button>
		{/snippet}

		{#if panel === 'suggest'}
			<div transition:slide={{ duration: ms(320), easing: expoOut }}>
				<PlanSuggestions
					{projectId}
					aiLabel={capabilities.aiLabel ?? 'AI'}
					limited={settings.openAccessOnly}
					onadded={update}
					onclose={() => (panel = null)}
				/>
			</div>
		{/if}

		{#if searches.length === 0 && panel === null}
			<div class="border-t border-line">
				<Empty compact title="No searches yet" body="Write each search your review needs, or import a protocol file someone shared.">
					{#if capabilities.ai}
						<Button size="sm" onclick={() => (panel = 'suggest')}><Sparkles strokeWidth={1.75} /> Suggest searches</Button>
					{/if}
					<Button size="sm" onclick={() => (panel = 'add')}><Plus strokeWidth={1.75} /> Add a search</Button>
				</Empty>
				{#if !capabilities.ai}<div class="text-center"><AiOff text="AI can suggest searches from the project’s description." /></div>{/if}
			</div>
		{/if}

		{#if searches.length > 0}
			<div class={panel === 'suggest' ? 'border-t border-line' : ''}>
				{#each searches as search (search.id)}
					<PlanSearchRow
						{projectId}
						{search}
						run={search.run}
						count={searches.length}
						current={plan.status === 'running' && search.position === active}
						limited={settings.openAccessOnly}
						onchange={update}
					/>
				{/each}
			</div>
		{/if}

		{#if panel === 'add'}
			<div class="border-t border-line" transition:slide={{ duration: ms(320), easing: expoOut }}>
				<PlanSearchForm
					{projectId}
					limited={settings.openAccessOnly}
					initial={{ label: `Search ${searches.length + 1}` }}
					submitLabel="Add to the plan"
					onsave={add}
					oncancel={() => (panel = null)}
				/>
			</div>
		{/if}
	</Section>

	<Section i={4} title="For every search" description="Changes apply to searches that haven’t run yet.">
		<div class="space-y-7 border-t border-line pt-6">
			<fieldset>
				<legend class="eyebrow mb-3">Limit to</legend>
				<div class="flex flex-wrap gap-x-8 gap-y-3">
					<Checkbox
						checked={settings.titleAbstractOnly}
						onchange={(titleAbstractOnly) => saveSettings({ titleAbstractOnly })}
						label="Titles and abstracts"
						hint="Otherwise a passing mention in the full text counts too"
					/>
					<Checkbox
						checked={settings.openAccessOnly}
						onchange={(openAccessOnly) => saveSettings({ openAccessOnly })}
						label="Open access only"
						hint="Skips papers behind a paywall, which can’t be downloaded"
					/>
				</div>
			</fieldset>
			<fieldset>
				<legend class="eyebrow mb-3">Screening</legend>
				<Segmented
					ariaLabel="Who screens the papers"
					value={settings.screening}
					options={screeningOptions}
					onchange={(screening: ScreeningMode) => saveSettings({ screening })}
				/>
				<p class="mt-2.5 max-w-[68ch] text-[12.5px] text-fg-3">{screeningNote}</p>
				{#if !capabilities.ai}<div class="mt-1"><AiOff text="Want help with screening?" /></div>{/if}
			</fieldset>
		</div>
	</Section>

	<Section i={5} title="Then" description="After the last search, look through the reference lists of the papers you included.">
		<div class="border-t border-line pt-6">
			<Toggle
				checked={settings.follow.enabled}
				onchange={(enabled) => saveSettings({ follow: { enabled } })}
				label="Follow reference lists"
				hint="Adds the papers that several of your included papers have in common."
			/>
			{#if settings.follow.enabled}
				<div class="pt-5" transition:slide={{ duration: ms(280), easing: expoOut }}>
					<div class="flex flex-wrap items-end gap-3">
						<Select
							label="Follow"
							class="w-48"
							value={settings.follow.direction}
							options={directions}
							onchange={(direction: FollowDirection) => saveSettings({ follow: { direction } })}
						/>
						<TextField label="Rounds" type="number" class="w-24" inputClass="num" min={FOLLOW_LIMITS.rounds.min} max={FOLLOW_LIMITS.rounds.max} value={String(settings.follow.rounds)} onchange={(e: Event) => saveSettings({ follow: { rounds: number(e) } })} />
						<TextField label="Papers per round" type="number" class="w-32" inputClass="num" step="10" min={FOLLOW_LIMITS.perRound.min} max={FOLLOW_LIMITS.perRound.max} value={String(settings.follow.perRound)} onchange={(e: Event) => saveSettings({ follow: { perRound: number(e) } })} />
						<TextField label="Linked to at least" type="number" class="w-36" inputClass="num" min={FOLLOW_LIMITS.minLinks.min} max={FOLLOW_LIMITS.minLinks.max} value={String(settings.follow.minLinks)} onchange={(e: Event) => saveSettings({ follow: { minLinks: number(e) } })}>
							{#snippet end()}<span class="pr-2">papers</span>{/snippet}
						</TextField>
					</div>
					<p class="mt-2.5 max-w-[68ch] text-[12.5px] text-fg-3">
						Adds up to {fmt(settings.follow.rounds * settings.follow.perRound)} papers, starting from the ones included when the searches are done.
						{settings.screening === 'ai' ? 'It stops early when a round finds nothing relevant.' : ''}
					</p>

					{#if rounds.length > 0}
						<div class="mt-5">
							{#each rounds as round, i (round.jobId)}
								{@const stage = runState(round)}
								<div class="row py-3">
									<div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
										<p class="text-[13.5px] font-medium">Round {i + 1}</p>
										<Status
											label={{ not_run: 'Not run yet', waiting: 'Waiting', running: 'Running', done: 'Done', stopped: 'Stopped', cap: 'Spending cap', failed: 'Needs attention' }[stage]}
											tone={stage === 'done' ? 'pos' : stage === 'running' ? 'accent' : stage === 'cap' ? 'warn' : stage === 'failed' ? 'neg' : 'neutral'}
											live={stage === 'running'}
										/>
									</div>
									{#if stage === 'running'}
										<div class="mt-2 max-w-[560px]">
											<Progress value={round.progressPct ?? 0} label="Progress of round {i + 1}" />
											<p class="mt-1.5 truncate text-[12px] text-fg-3">{round.statusMessage}</p>
										</div>
									{:else if stage === 'failed'}
										<p class="mt-1 text-[12.5px] text-neg">{round.error}</p>
									{:else if stage !== 'waiting'}
										<p class="mt-1 text-[12.5px] text-fg-2">
											{[
												`${fmt(round.found)} found`,
												`${fmt(round.added)} new`,
												round.included > 0 && `${fmt(round.included)} included`,
												round.unscreened > 0 && `${fmt(round.unscreened)} to screen`,
												round.spentMicros > 0 && formatUsd(round.spentMicros / 1e6),
												round.completedAt && timeAgo(round.completedAt)
											]
												.filter(Boolean)
												.join(' · ')}
											{#if round.added > 0}· <a href="/papers?jobId={round.jobId}" class="link">View papers</a>{/if}
										</p>
									{/if}
								</div>
							{/each}
						</div>
					{/if}
				</div>
			{/if}
		</div>
	</Section>
</div>
