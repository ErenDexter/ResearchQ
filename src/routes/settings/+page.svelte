<script lang="ts">
	import { untrack } from 'svelte';
	import { slide } from 'svelte/transition';
	import { expoOut } from 'svelte/easing';
	import { invalidateAll } from '$app/navigation';
	import { api, attempt } from '$lib/api';
	import { ms } from '$lib/motion';
	import {
		AI_PROVIDER_INFO,
		AI_PROVIDERS,
		FOLLOW_LIMITS,
		type AiProvider,
		type FollowDirection,
		type SettingsUpdate
	} from '$lib/settings';
	import SecretField from '$lib/components/SecretField.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import Segmented from '$lib/components/ui/Segmented.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import Status from '$lib/components/ui/Status.svelte';
	import TextField from '$lib/components/ui/TextField.svelte';
	import Toggle from '$lib/components/ui/Toggle.svelte';

	let { data } = $props();
	const settings = $derived(data.settings);

	async function save(update: SettingsUpdate): Promise<boolean> {
		const saved = await attempt(() => api('PATCH', '/api/settings', update));
		await invalidateAll();
		return saved;
	}

	// ─── AI ───────────────────────────────────────────────────────────

	let provider = $derived(settings.ai.provider);
	const info = $derived(provider === 'none' ? null : AI_PROVIDER_INFO[provider]);
	let model = $derived(provider === 'none' ? '' : settings.ai.models[provider]);
	const hasKey = $derived(provider !== 'none' && settings.ai.keys[provider].set);

	let models = $state<string[]>([]);
	$effect(() => {
		const chosen = provider;
		const ready = hasKey;
		untrack(() => (models = []));
		if (chosen === 'none' || !ready) return;
		api<{ models: string[] }>('GET', `/api/settings/models?provider=${chosen}`)
			.then((result) => {
				if (chosen === provider) models = result.models;
			})
			.catch(() => {});
	});

	type Result = { ok: boolean; message: string };
	let aiResult = $state<Result | null>(null);
	let openAlexResult = $state<Result | null>(null);
	let testing = $state<'ai' | 'openalex' | null>(null);

	async function test(service: 'ai' | 'openalex') {
		testing = service;
		const result = await api<Result>('POST', '/api/settings/test', { service, provider }).catch((err) => ({
			ok: false,
			message: (err as Error).message
		}));
		if (service === 'ai') aiResult = result;
		else openAlexResult = result;
		testing = null;
	}
	async function chooseProvider(next: AiProvider | 'none') {
		aiResult = null;
		await save({ ai: { provider: next } });
	}
	async function saveModel() {
		if (provider === 'none' || model.trim() === settings.ai.models[provider]) return;
		aiResult = null;
		await save({ ai: { models: { [provider]: model.trim() } } });
	}

	// ─── OpenAlex, following, downloads ───────────────────────────────

	let email = $derived(settings.openAlex.email);
	let follow = $derived({ ...settings.follow });
	async function saveFollowNumber(field: 'rounds' | 'perRound' | 'minLinks') {
		const { min, max } = FOLLOW_LIMITS[field];
		const value = Math.min(max, Math.max(min, Math.round(Number(follow[field])) || min));
		await save({ follow: { [field]: value } });
	}
	const directions: { value: FollowDirection; label: string }[] = [
		{ value: 'references', label: 'Papers they cite' },
		{ value: 'cited_by', label: 'Papers citing them' },
		{ value: 'both', label: 'Both' }
	];
</script>

{#snippet outcome(result: Result | null)}
	<div aria-live="polite">
		{#if result}
			<p class="mt-3 flex max-w-[72ch] items-start gap-2 text-[12.5px]" transition:slide={{ duration: ms(200), easing: expoOut }}>
				<Status tone={result.ok ? 'pos' : 'neg'} label={result.ok ? 'Works' : 'Doesn’t work'} />
				<span class="min-w-0 break-words text-fg-2">{result.message}</span>
			</p>
		{/if}
	</div>
{/snippet}

<PageHeader title="Settings" description="For this installation of ResearchQ, whichever project you are in. Changes are saved as you make them." />

<div class="max-w-[820px] space-y-12">
	<div id="openalex" class="scroll-mt-20">
		<Section title="OpenAlex" description="Where papers come from. Searching works without a key, up to a small daily amount; a free key gives ten times more and lets you download the PDFs OpenAlex holds." i={1}>
			<div class="space-y-6">
				<div>
					<SecretField
						label="OpenAlex API key"
						status={settings.openAlex.key}
						placeholder="Paste your key"
						keyUrl="https://openalex.org/settings/api"
						onsave={async (key) => {
							openAlexResult = null;
							const saved = await save({ openAlex: { key } });
							if (saved && key) void test('openalex');
							return saved;
						}}
					/>
					{#if settings.openAlex.key.set}
						<Button size="sm" class="mt-3" onclick={() => test('openalex')} loading={testing === 'openalex'}>Test key</Button>
					{/if}
					{@render outcome(openAlexResult)}
				</div>
				<TextField
					label="Contact email (optional)"
					type="email"
					class="max-w-[360px]"
					placeholder="you@university.edu"
					hint="Sent to OpenAlex and Unpaywall with each request. Unpaywall, a second source of free PDFs, only answers with one."
					bind:value={email}
					onchange={() => save({ openAlex: { email: String(email).trim() } })}
				/>
				<Toggle
					label="Only find open-access papers"
					hint="New searches skip papers behind a paywall, which can’t be downloaded. You can still choose for each search."
					checked={settings.search.openAccessOnly}
					onchange={(openAccessOnly) => save({ search: { openAccessOnly } })}
				/>
			</div>
		</Section>
	</div>

	<div id="ai" class="scroll-mt-20">
		<Section title="AI" description="Optional. It screens papers, notes their details and drafts review sections. Everything else works without it." i={2}>
			<Segmented
				ariaLabel="AI provider"
				value={provider}
				options={[{ value: 'none', label: 'Off' }, ...AI_PROVIDERS.map((p) => ({ value: p, label: AI_PROVIDER_INFO[p].label }))]}
				onchange={chooseProvider}
			/>
			{#if info && provider !== 'none'}
				{#key provider}
					<div class="enter mt-6 space-y-6">
						<SecretField
							label="{info.company} API key"
							status={settings.ai.keys[provider]}
							placeholder={info.keyPlaceholder}
							keyUrl={info.keyUrl}
							onsave={async (key) => {
								aiResult = null;
								const saved = await save({ ai: { keys: { [provider]: key } } });
								if (saved && key) void test('ai');
								return saved;
							}}
						/>
						<div>
							<div class="flex flex-wrap items-end gap-2">
								<TextField
									label="Model"
									class="w-72"
									list="models"
									bind:value={model}
									onchange={saveModel}
									placeholder={info.defaultModel}
									autocomplete="off"
									spellcheck="false"
								/>
								<datalist id="models">{#each models as id (id)}<option value={id}></option>{/each}</datalist>
								<Button class="h-9" onclick={() => test('ai')} loading={testing === 'ai'} disabled={!hasKey}>Test</Button>
							</div>
							<p class="mt-1.5 max-w-[60ch] text-[12px] text-fg-3">
								{models.length > 0 ? `${models.length} models available to your key.` : ''}
								The default, {info.defaultModel}, is inexpensive and good enough for screening.
								See what it costs, and set a limit, on the <a href="/spending" class="link">Spending</a> page.
							</p>
							{@render outcome(aiResult)}
						</div>
						<Toggle
							label="Screen new searches with AI"
							hint="You can still choose for each search. When this is off, new papers wait for you."
							checked={settings.ai.screenByDefault}
							onchange={(screenByDefault) => save({ ai: { screenByDefault } })}
						/>
					</div>
				{/key}
			{:else}
				<p class="mt-4 text-[13px] text-fg-3">AI is off. New papers wait for you to screen them, and nothing is sent to an AI provider.</p>
			{/if}
		</Section>
	</div>

	<Section title="Following reference lists" description="A search can continue through the papers its results have in common. These are the starting values; each search can change them." i={3}>
		<Toggle
			label="Follow reference lists in new searches"
			checked={settings.follow.enabled}
			onchange={(enabled) => save({ follow: { enabled } })}
		/>
		<div class="mt-6 flex flex-wrap items-end gap-3">
			<Select label="Follow" class="w-48" value={follow.direction} options={directions} onchange={(direction) => save({ follow: { direction } })} />
			<TextField label="Rounds" type="number" class="w-24" inputClass="num" {...FOLLOW_LIMITS.rounds} bind:value={follow.rounds} onchange={() => saveFollowNumber('rounds')} />
			<TextField label="Papers per round" type="number" class="w-32" inputClass="num" step="10" {...FOLLOW_LIMITS.perRound} bind:value={follow.perRound} onchange={() => saveFollowNumber('perRound')} />
			<TextField label="Linked to at least" type="number" class="w-36" inputClass="num" {...FOLLOW_LIMITS.minLinks} bind:value={follow.minLinks} onchange={() => saveFollowNumber('minLinks')}>
				{#snippet end()}<span class="pr-2">papers</span>{/snippet}
			</TextField>
		</div>
	</Section>

	<Section title="PDF downloads" description="Sources are tried in this order until one works." i={4}>
		<div class="space-y-5">
			<Toggle
				label="OpenAlex’s own copies"
				hint="The most reliable source. $0.01 per PDF, with $1 a day free. Needs an OpenAlex key."
				checked={settings.downloads.openAlex}
				onchange={(openAlex) => save({ downloads: { openAlex } })}
			/>
			<Toggle
				label="Open-access links"
				hint="Straight from journals and university repositories. Free, but some sites block automatic downloads."
				checked={settings.downloads.openAccess}
				onchange={(openAccess) => save({ downloads: { openAccess } })}
			/>
			<Toggle
				label="Unpaywall"
				hint={settings.openAlex.email ? 'Finds further free copies by DOI.' : 'Finds further free copies by DOI. Add a contact email above to use it.'}
				checked={settings.downloads.unpaywall}
				onchange={(unpaywall) => save({ downloads: { unpaywall } })}
			/>
			<p class="text-[12.5px] text-fg-3">
				PDFs are kept on the server in <span class="break-all text-fg-2">{settings.downloads.folder}</span>, one folder per project.
			</p>
		</div>
	</Section>
</div>
