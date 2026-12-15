<script lang="ts">
	import { untrack } from 'svelte';
	import { slide } from 'svelte/transition';
	import { expoOut } from 'svelte/easing';
	import Search from 'lucide-svelte/icons/search';
	import Sparkles from 'lucide-svelte/icons/sparkles';
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { activity } from '$lib/activity.svelte';
	import { api, attempt } from '$lib/api';
	import { fmt, plural } from '$lib/format';
	import { ms } from '$lib/motion';
	import { SEARCH_TYPES, type FollowStart, type ScreeningMode, type SearchType } from '$lib/search-jobs';
	import { FOLLOW_LIMITS, type FollowDirection } from '$lib/settings';
	import AiOff from '$lib/components/AiOff.svelte';
	import JobRow from '$lib/components/JobRow.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import Checkbox from '$lib/components/ui/Checkbox.svelte';
	import Empty from '$lib/components/ui/Empty.svelte';
	import Icon, { type IconName } from '$lib/components/ui/Icon.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import Segmented from '$lib/components/ui/Segmented.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import TextArea from '$lib/components/ui/TextAreaField.svelte';
	import TextField from '$lib/components/ui/TextField.svelte';
	import Toggle from '$lib/components/ui/Toggle.svelte';

	let { data } = $props();

	const capabilities = $derived(page.data.capabilities!);

	const strategies: {
		type: SearchType;
		label: string;
		icon: IconName;
		about: string;
		field?: string;
		placeholder?: string;
		hint?: string;
	}[] = [
		{
			type: 'topic',
			label: 'Topic',
			icon: 'search',
			about: 'Search all of OpenAlex by words and phrases.',
			field: 'Search terms',
			placeholder: '(biorefinery OR biomass) AND ("process simulation" OR "Aspen Plus")',
			hint: 'Separate terms with commas. AND, OR, "quotes" and (brackets) work too. Leave empty to use the project’s keywords.'
		},
		{
			type: 'journal',
			label: 'Journal',
			icon: 'venue',
			about: 'Papers in one journal or conference that match the project’s keywords.',
			field: 'Journal or conference',
			placeholder: 'Bioresource Technology'
		},
		{
			type: 'author',
			label: 'Author',
			icon: 'author',
			about: 'One person’s papers that look related to the project’s keywords.',
			field: 'Author’s name',
			placeholder: 'Ignacio Grossmann'
		},
		{
			type: 'database',
			label: 'Publisher',
			icon: 'project',
			about: 'A publisher’s papers that match the project’s keywords. Searching again continues where the last one stopped.',
			field: 'Publisher',
			placeholder: 'Elsevier, IEEE, MDPI…'
		},
		{
			type: 'citation_backward',
			label: 'References of one paper',
			icon: 'papers',
			about: 'Every paper in one paper’s reference list.',
			field: 'DOI or OpenAlex ID',
			placeholder: '10.1016/j.apenergy.2024.124283'
		},
		{
			type: 'citation_forward',
			label: 'Papers citing one paper',
			icon: 'papers',
			about: 'Newer papers that cite one you already know.',
			field: 'DOI or OpenAlex ID',
			placeholder: '10.1016/j.apenergy.2024.124283'
		},
		{
			type: 'follow_references',
			label: 'Reference lists',
			icon: 'activity',
			about:
				'Finds the papers your papers have in common: the more of them point to a paper, the sooner it is added. Repeats for as many rounds as you choose.'
		}
	];

	const isType = (value: string | null): value is SearchType => (SEARCH_TYPES as readonly unknown[]).includes(value);
	let type = $state<SearchType>(untrack(() => (isType(data.type) ? data.type : 'topic')));
	let query = $state(untrack(() => data.query));
	const strategy = $derived(strategies.find((s) => s.type === type) ?? strategies[0]);

	let titleAbstractOnly = $state(true);
	let openAccessOnly = $state(untrack(() => page.data.capabilities!.openAccessByDefault));
	let dateFrom = $state('');
	let dateTo = $state('');
	let maxResults = $state<number | string>(300);
	let start = $state<FollowStart>(untrack(() => (data.counts.included > 0 ? 'included' : 'not_excluded')));

	// New searches start from the defaults in Settings.
	let screening = $state<ScreeningMode>(
		untrack(() => (page.data.capabilities?.screenByDefault ? 'ai' : 'none'))
	);
	let follow = $state(untrack(() => ({ ...page.data.capabilities!.follow })));

	const isFollow = $derived(type === 'follow_references');
	const followOn = $derived(isFollow || follow.enabled);
	const ready = $derived(isFollow || type === 'topic' || query.trim() !== '');

	const screeningOptions = $derived([
		...(capabilities.ai ? [{ value: 'ai' as const, label: `${capabilities.aiLabel} screens` }] : []),
		{ value: 'none' as const, label: 'I’ll screen' },
		{ value: 'include_all' as const, label: 'Include everything' }
	]);
	const screeningNote = $derived(
		{
			ai: `${capabilities.aiLabel} reads each title and abstract, decides by the project’s criteria, and summarises what it includes. You can change any decision.`,
			none: 'Papers are added as “To screen”. Go through them in Papers, where single keys include or exclude.',
			include_all: 'Everything found is included without a check. You can exclude papers later.'
		}[screening]
	);

	const heldBack = $derived((activity.spending ?? page.data.spending)?.blocked?.message ?? null);

	let starting = $state(false);
	async function submit(event?: SubmitEvent) {
		event?.preventDefault();
		if (!ready || starting) return;
		starting = true;
		const started = await attempt(() =>
			api('POST', '/api/jobs', {
				type,
				query: isFollow ? start : query,
				projectId: page.data.currentProjectId,
				screening,
				openAccessOnly,
				titleAbstractOnly,
				dateFrom,
				dateTo,
				maxResults: Number(maxResults) || 300,
				follow: { ...follow, enabled: followOn }
			})
		);
		if (started) {
			query = '';
			await activity.refresh();
			await invalidateAll();
			document.getElementById('searches')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
		}
		starting = false;
	}

	async function screenWaiting() {
		starting = true;
		await attempt(() => api('POST', '/api/jobs', { type: 'ai_screening', projectId: page.data.currentProjectId }));
		await activity.refresh();
		await invalidateAll();
		starting = false;
	}

	// Live state for running searches, stored state for the rest.
	const jobs = $derived.by(() => {
		const live = new Map(activity.jobs.map((j) => [j.id, j]));
		const known = new Set(data.jobs.map((j) => j.id));
		return [...activity.jobs.filter((j) => !known.has(j.id)), ...data.jobs.map((j) => live.get(j.id) ?? j)];
	});
	const directions: { value: FollowDirection; label: string }[] = [
		{ value: 'references', label: 'Papers they cite' },
		{ value: 'cited_by', label: 'Papers citing them' },
		{ value: 'both', label: 'Both' }
	];
</script>

<PageHeader title="Search" description="Find papers on OpenAlex and add them to this project. Papers you already have are never added twice." />

<div class="space-y-12">
	<Section i={1}>
		<form onsubmit={submit} class="grid gap-x-10 gap-y-8 border-t border-line pt-6 lg:grid-cols-12">
			<div class="lg:col-span-4">
				<div class="lg:hidden">
					<Select label="How to search" bind:value={type} options={strategies.map((s) => ({ value: s.type, label: s.label }))} />
				</div>
				<div role="radiogroup" aria-label="How to search" class="hidden lg:block">
					<p class="eyebrow mb-2">How to search</p>
					{#each strategies as option (option.type)}
						{@const selected = option.type === type}
						<button
							type="button"
							role="radio"
							aria-checked={selected}
							data-selected={selected || undefined}
							onclick={() => (type = option.type)}
							class="relative -mx-3 flex h-9 w-[calc(100%+24px)] items-center gap-2.5 rounded-lg px-3 text-left text-[13.5px] transition-colors duration-150 {selected
								? 'bg-surface-2 font-medium text-fg'
								: 'text-fg-2 hover:bg-surface-2 hover:text-fg'}"
						>
							{#if selected}<span class="absolute inset-y-2.5 left-0 w-0.5 rounded-r-full bg-accent"></span>{/if}
							<Icon name={option.icon} />
							{option.label}
						</button>
					{/each}
				</div>
			</div>

			<div class="min-w-0 space-y-7 lg:col-span-8">
				<div>
					<p class="mb-4 max-w-[60ch] text-[13.5px] text-fg-2">{strategy.about}</p>
					{#if type === 'topic'}
						<TextArea
							label={strategy.field}
							hint={strategy.hint}
							placeholder={strategy.placeholder}
							rows={3}
							bind:value={query}
							onkeydown={(event) => {
								if (event.key === 'Enter' && !event.shiftKey) {
									event.preventDefault();
									void submit();
								}
							}}
						/>
					{:else if isFollow}
						<Select
							label="Start from"
							class="max-w-[360px]"
							bind:value={start}
							options={[
								{ value: 'included', label: 'Papers you included', hint: fmt(data.counts.included) },
								{
									value: 'not_excluded',
									label: 'All papers you haven’t excluded',
									hint: fmt(data.counts.included + data.counts.unscreened)
								}
							]}
						/>
					{:else}
						<TextField label={strategy.field} placeholder={strategy.placeholder} bind:value={query} autocomplete="off" />
					{/if}
				</div>

				<fieldset class="space-y-4">
					<legend class="eyebrow mb-3">Limit to</legend>
					<div class="flex flex-wrap gap-x-8 gap-y-3">
						{#if type === 'topic'}
							<Checkbox bind:checked={titleAbstractOnly} label="Titles and abstracts" hint="Otherwise a passing mention in the full text counts too" />
						{/if}
						<Checkbox bind:checked={openAccessOnly} label="Open access only" hint="Skips papers behind a paywall, which can’t be downloaded" />
					</div>
					<div class="flex flex-wrap items-end gap-3">
						<TextField label="Published from" type="date" class="w-40" bind:value={dateFrom} />
						<TextField label="Until" type="date" class="w-40" bind:value={dateTo} />
						{#if type === 'topic' || type === 'database'}
							<TextField label="At most" type="number" min="50" max="10000" step="50" class="w-32" inputClass="num" bind:value={maxResults}>
								{#snippet end()}<span class="pr-2">papers</span>{/snippet}
							</TextField>
						{/if}
					</div>
				</fieldset>

				<fieldset>
					<legend class="eyebrow mb-3">Screening</legend>
					<Segmented ariaLabel="Who screens the papers" bind:value={screening} options={screeningOptions} />
					<p class="mt-2.5 max-w-[68ch] text-[12.5px] text-fg-3">{screeningNote}</p>
					{#if !capabilities.ai}<div class="mt-1"><AiOff text="Want help with screening?" /></div>{/if}
					{#if screening === 'ai' && heldBack}
						<p class="mt-1.5 max-w-[68ch] text-[12.5px] text-warn-fg">{heldBack} <a href="/spending" class="link">Open Spending</a></p>
					{/if}
				</fieldset>

				<fieldset>
					<legend class="eyebrow mb-3">{isFollow ? 'How far to go' : 'Then'}</legend>
					{#if !isFollow}
						<Toggle
							bind:checked={follow.enabled}
							label="Follow reference lists"
							hint="When this search finishes, keep going through the papers its results have in common."
						/>
					{/if}
					{#if followOn}
						<div class={isFollow ? '' : 'pt-5'} transition:slide={{ duration: ms(isFollow ? 0 : 280), easing: expoOut }}>
							<div class="flex flex-wrap items-end gap-3">
								<Select label="Follow" class="w-48" bind:value={follow.direction} options={directions} />
								<TextField label="Rounds" type="number" class="w-24" inputClass="num" min={FOLLOW_LIMITS.rounds.min} max={FOLLOW_LIMITS.rounds.max} bind:value={follow.rounds} />
								<TextField label="Papers per round" type="number" class="w-32" inputClass="num" step="10" min={FOLLOW_LIMITS.perRound.min} max={FOLLOW_LIMITS.perRound.max} bind:value={follow.perRound} />
								<TextField label="Linked to at least" type="number" class="w-36" inputClass="num" min={FOLLOW_LIMITS.minLinks.min} max={FOLLOW_LIMITS.minLinks.max} bind:value={follow.minLinks}>
									{#snippet end()}<span class="pr-2">papers</span>{/snippet}
								</TextField>
							</div>
							<p class="mt-2.5 max-w-[68ch] text-[12.5px] text-fg-3">
								Adds up to {fmt(Number(follow.rounds) * Number(follow.perRound) || 0)} papers.
								{screening === 'ai'
									? 'Each round starts from the papers included so far, and it stops early when a round finds nothing relevant.'
									: 'Without AI screening each round also follows papers nobody has checked, so one or two rounds is usually enough.'}
							</p>
						</div>
					{/if}
				</fieldset>

				<Button type="submit" variant="primary" disabled={!ready} loading={starting}>
					{#if !starting}<Search strokeWidth={1.75} />{/if}
					{isFollow ? 'Follow references' : 'Start search'}
				</Button>
			</div>
		</form>
	</Section>

	{#if data.counts.unscreened > 0}
		<Section i={2} title="{plural(data.counts.unscreened, 'paper')} to screen" description="Decide which ones belong in your review.">
			{#snippet actions()}
				{#if capabilities.ai}
					<Button onclick={screenWaiting} disabled={starting}><Sparkles strokeWidth={1.75} /> Screen with {capabilities.aiLabel}</Button>
				{/if}
				<Button href="/papers?screening=unscreened">Screen them yourself</Button>
			{/snippet}
		</Section>
	{/if}

	<div id="searches" class="scroll-mt-20">
		<Section i={3} title="Searches" description="Every search is kept, so your review can be repeated." flush={jobs.length > 0}>
			{#snippet actions()}
				{#if jobs.length > 6}<Button size="sm" variant="ghost" href="/jobs">All {jobs.length}</Button>{/if}
			{/snippet}
			{#if jobs.length === 0}
				<Empty compact title="No searches yet" body="Your first search appears here, with its progress and what it found." />
			{:else}
				{#each jobs.slice(0, 6) as job (job.id)}<JobRow {job} />{/each}
			{/if}
		</Section>
	</div>
</div>
