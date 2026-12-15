<script lang="ts">
	import { slide } from 'svelte/transition';
	import { expoOut } from 'svelte/easing';
	import { toast } from 'svelte-sonner';
	import Pencil from 'lucide-svelte/icons/pencil';
	import { goto, invalidate, invalidateAll } from '$app/navigation';
	import { activity } from '$lib/activity.svelte';
	import { api, attempt } from '$lib/api';
	import { compact, fmt, plural } from '$lib/format';
	import { ms } from '$lib/motion';
	import {
		CAP_PERIOD_LABELS,
		CAP_PERIODS,
		formatUsd,
		SPENT_LABELS,
		type CapPeriod,
		type ModelSpending
	} from '$lib/spending';
	import JobRow from '$lib/components/JobRow.svelte';
	import BarList from '$lib/components/ui/BarList.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import ColumnChart from '$lib/components/ui/ColumnChart.svelte';
	import { confirm } from '$lib/components/ui/confirm.svelte';
	import Kpi from '$lib/components/ui/Kpi.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Progress from '$lib/components/ui/Progress.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import Segmented from '$lib/components/ui/Segmented.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import Status from '$lib/components/ui/Status.svelte';
	import TextField from '$lib/components/ui/TextField.svelte';

	let { data } = $props();
	const report = $derived(data.report);
	const summary = $derived(report.summary);
	const cap = $derived(summary.cap);

	// While something runs, the numbers here follow along.
	let seen: number | undefined;
	$effect(() => {
		const spent = activity.spending?.spentUsd;
		if (seen !== undefined && spent !== seen) void invalidate('app:spending');
		seen = spent;
	});

	// Amounts travel as millionths, so the count-up in the figures stays in whole numbers.
	const micros = (usd: number) => Math.round(usd * 1e6);
	const fromMicros = (n: number) => formatUsd(n / 1e6);

	const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
	const day = (iso: string, month: 'short' | 'long' = 'short') =>
		new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month, timeZone: 'UTC' });

	// ─── The cap ──────────────────────────────────────────────────────

	let amount = $derived<number | string>(cap?.usd ?? '');
	let period = $derived<CapPeriod>(cap?.period ?? 'month');
	const typed = $derived(String(amount).trim() === '' ? NaN : Number(amount));
	const valid = $derived(Number.isFinite(typed) && typed >= 0 && typed <= 1_000_000);
	const changed = $derived(typed !== cap?.usd || period !== cap?.period);
	const share = $derived(cap ? (cap.usd > 0 ? summary.spentUsd / cap.usd : 1) : 0);

	const periodLabels: Record<CapPeriod, string> = { day: 'Each day', month: 'Each month', total: 'Everything' };

	let working = $state(false);
	async function saveCap(next: { usd: number; period: CapPeriod } | null): Promise<void> {
		working = true;
		if (await attempt(() => api('PATCH', '/api/spending', { cap: next }))) {
			toast.success(next ? `Work stops at ${formatUsd(next.usd)} ${CAP_PERIOD_LABELS[next.period]}` : 'The cap is removed');
			await activity.refresh();
			await invalidateAll();
		}
		working = false;
	}
	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (valid && changed) void saveCap({ usd: typed, period });
	}
	async function removeCap() {
		const sure = await confirm({
			title: 'Remove the spending cap?',
			body: 'AI work will then run until it is finished, or until your provider’s own limit stops it.',
			action: 'Remove cap'
		});
		if (sure) await saveCap(null);
	}

	// ─── Prices ───────────────────────────────────────────────────────

	let editing = $state<string | null>(null);
	let priceIn = $state<number | string>('');
	let priceOut = $state<number | string>('');
	const keyOf = (m: ModelSpending) => `${m.provider}/${m.model}`;
	const isPrice = (value: number | string) => String(value).trim() !== '' && Number(value) >= 0;

	function edit(model: ModelSpending) {
		editing = editing === keyOf(model) ? null : keyOf(model);
		priceIn = model.price?.input ?? '';
		priceOut = model.price?.output ?? '';
	}
	async function savePrice(model: ModelSpending, value: { input: number; output: number } | null) {
		working = true;
		const { provider, model: name } = model;
		if (await attempt(() => api('PATCH', '/api/spending', { price: { provider, model: name, value } }))) {
			editing = null;
			await activity.refresh();
			await invalidateAll();
		}
		working = false;
	}

	// ─── Where it went ────────────────────────────────────────────────

	const columns = $derived(
		report.days.map(({ date, usd }) => ({
			key: date,
			label: day(date),
			value: usd,
			tip: `${day(date)} · ${formatUsd(usd)}`
		}))
	);
	const spentLately = $derived(report.days.some((d) => d.usd > 0));
	const rows = (list: { label: string; usd: number }[]) =>
		list.filter((r) => r.usd > 0).map((r) => ({ label: r.label, value: r.usd }));
	const allowance = $derived(report.openAlex.allowance);
	const notes = $derived(
		[
			report.estimatedUsd > 0 &&
				`${formatUsd(report.estimatedUsd)} of this is an upper estimate, for calls that were cut off before they reported their cost.`,
			report.openAlex.freeUsd > 0 &&
				`OpenAlex’s free allowance covered another ${formatUsd(report.openAlex.freeUsd)} of searches and PDFs, which cost you nothing.`
		].filter(Boolean)
	);
</script>

<PageHeader title="Spending" description="What AI and OpenAlex cost you in US dollars, recorded call by call." />

<div class="space-y-12">
	<div class="enter grid grid-cols-2 gap-px border-y border-line bg-line xl:grid-cols-4" style="--i: 1">
		<Kpi label="This month" value={micros(report.monthUsd)} format={fromMicros} note="Since {day(new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString())}" />
		<Kpi label="Today" value={micros(report.todayUsd)} format={fromMicros} index={1} note="Since {time(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)}, midnight UTC" />
		<Kpi label="All time" value={micros(report.totalUsd)} format={fromMicros} index={2} note="All projects together" />
		{#if allowance}
			<Kpi
				label="Free OpenAlex left today"
				value={micros(allowance.leftUsd)}
				format={fromMicros}
				index={3}
				note="Of {formatUsd(allowance.limitUsd)}, renewed at {time(allowance.resetsAt)}{allowance.prepaidUsd > 0 ? `. ${formatUsd(allowance.prepaidUsd)} credit` : ''}"
			/>
		{:else}
			<Kpi label="OpenAlex" value={0} format={fromMicros} index={3} note={report.openAlex.hasKey ? 'Free up to $1 a day' : 'Always free without a key'} />
		{/if}
	</div>

	<Section
		title="Spending cap"
		description="Before each call, ResearchQ checks that the most it could cost still fits. If it doesn’t, the work stops there. Everything found so far is saved, and you can continue later."
		i={2}
	>
		{#if cap}
			<div class="mb-6 max-w-[640px]">
				<div class="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
					<p class="text-[13.5px]"><span class="num font-medium">{formatUsd(summary.spentUsd)}</span> of <span class="num">{formatUsd(cap.usd)}</span> spent {SPENT_LABELS[cap.period]}</p>
					<p class="text-[12px] text-fg-3">
						{#if summary.resetsAt}Starts again {cap.period === 'day' ? `at ${time(summary.resetsAt)}` : `on ${day(summary.resetsAt, 'long')}`}{/if}
					</p>
				</div>
				<Progress value={share * 100} tone={summary.blocked ? 'neg' : share >= 0.8 ? 'warn' : 'accent'} label="Share of the spending cap used" />
				{#if summary.blocked}
					<p class="mt-3 flex items-start gap-2 text-[13px]" aria-live="polite">
						<Status tone="neg" label="Stopped" />
						<span class="min-w-0 text-fg-2">
							{#if summary.blocked.neededUsd === null}
								{summary.blocked.message}
							{:else if summary.spentUsd >= cap.usd}
								Nothing more is started until you raise the cap{summary.resetsAt ? ' or it starts again' : ''}.
							{:else}
								The next step could cost up to {formatUsd(summary.blocked.neededUsd)}, and {formatUsd(cap.usd - summary.spentUsd)} is left. Raise the cap to go on{summary.resetsAt ? ', or wait until it starts again' : ''}.
							{/if}
						</span>
					</p>
				{/if}
			</div>
		{/if}
		<form onsubmit={submit} class="flex flex-wrap items-end gap-3">
			<TextField label="Stop at" type="number" inputmode="decimal" min="0" max="1000000" step="any" class="w-36" inputClass="num" placeholder="5.00" bind:value={amount}>
				{#snippet end()}<span class="pr-2">USD</span>{/snippet}
			</TextField>
			<Select label="Counting" class="w-40" bind:value={period} options={CAP_PERIODS.map((value) => ({ value, label: periodLabels[value] }))} />
			<Button type="submit" variant="primary" class="h-9" disabled={!valid || !changed} loading={working}>{cap ? 'Save cap' : 'Set cap'}</Button>
			{#if cap}<Button variant="ghost" class="h-9" onclick={removeCap} disabled={working}>Remove cap</Button>{/if}
		</form>
		{#if !cap}
			<p class="mt-3 text-[12.5px] text-fg-3">There is no cap now, so work runs until it is finished.</p>
		{/if}
	</Section>

	{#if data.stopped.length > 0}
		<Section title="Stopped at the cap" description="Searches in this project that still have work left. Raise the cap to continue, or finish them without AI." i={3} flush>
			{#each data.stopped as job (job.id)}<JobRow {job} />{/each}
		</Section>
	{/if}

	<Section title="Last 30 days" i={3}>
		{#if spentLately}
			<ColumnChart {columns} height={180} format={formatUsd} labelWidth={72} label="Spending per day, last 30 days" />
		{:else}
			<p class="text-[13px] text-fg-3">Nothing spent in the last 30 days.</p>
		{/if}
	</Section>

	<Section title="Where it went" i={4}>
		{#snippet actions()}
			<Segmented
				ariaLabel="Period"
				value={data.range}
				options={[
					{ value: 'month', label: 'This month' },
					{ value: 'all', label: 'All time' }
				]}
				onchange={(range) => void goto(range === 'all' ? '/spending?range=all' : '/spending', { noScroll: true, keepFocus: true })}
			/>
		{/snippet}
		<div class="grid gap-x-10 gap-y-8 lg:grid-cols-2">
			<div>
				<h3 class="eyebrow mb-3">Used for</h3>
				<BarList items={rows(report.purposes)} format={formatUsd} valueWidth="4rem" empty="Nothing spent yet." />
			</div>
			<div>
				<h3 class="eyebrow mb-3">Project</h3>
				<BarList items={rows(report.projects)} format={formatUsd} valueWidth="4rem" empty="Nothing spent yet." />
			</div>
		</div>
		{#if notes.length > 0}
			<p class="mt-5 max-w-[80ch] text-[12.5px] text-fg-3">{notes.join(' ')}</p>
		{/if}
	</Section>

	<div id="prices" class="scroll-mt-20">
		<Section
			title="Models and prices"
			description="Providers report tokens, not dollars, so costs are worked out at these prices. Your provider’s own bill is what counts."
			i={5}
			flush={report.models.length > 0}
		>
			{#if report.models.length === 0}
				<p class="text-[13px] text-fg-3">No AI model is set up. <a href="/settings#ai" class="link">Set up AI</a></p>
			{:else}
				<div class="relative -mx-1 overflow-x-auto px-1">
					<table class="table min-w-[620px]">
						<thead>
							<tr>
								<th>Model</th>
								<th class="text-right!">Calls</th>
								<th class="text-right!">Tokens in</th>
								<th class="text-right!">Tokens out</th>
								<th class="text-right!">Price per million, in / out</th>
								<th class="text-right!">Cost</th>
							</tr>
						</thead>
						<tbody>
							{#each report.models as model (keyOf(model))}
								{@const open = editing === keyOf(model)}
								<tr>
									<td>
										<span class="font-medium text-fg">{model.model}</span>
										<span class="block text-[12px] text-fg-3">{model.providerLabel}{model.current ? ', in use now' : ''}</span>
									</td>
									<td class="num text-right">{fmt(model.calls)}</td>
									<td class="num text-right">{compact(model.inputTokens)}</td>
									<td class="num text-right">{compact(model.outputTokens)}</td>
									<td class="text-right whitespace-nowrap">
										<button
											type="button"
											aria-expanded={open}
											onclick={() => edit(model)}
											class="group inline-flex items-center gap-1.5 transition-colors hover:text-accent {model.price ? '' : 'text-warn-fg'}"
										>
											{#if model.price}
												<span class="num">{formatUsd(model.price.input)} / {formatUsd(model.price.output)}</span>
												{#if model.price.source === 'yours'}<span class="text-[12px] text-fg-3">yours</span>{/if}
											{:else}
												Enter its price
											{/if}
											<Pencil class="size-3.5 text-fg-3 group-hover:text-accent" strokeWidth={1.75} />
											<span class="sr-only">Change the price of {model.model}</span>
										</button>
									</td>
									<td class="num text-right">
										{formatUsd(model.usd)}
										{#if model.unpricedCalls > 0}<span class="block text-[12px] text-warn-fg">{plural(model.unpricedCalls, 'call')} without a price</span>{/if}
									</td>
								</tr>
								{#if open}
									<tr>
										<td colspan="6" class="pt-3! pb-4!">
											<form
												class="flex flex-wrap items-end justify-end gap-3"
												transition:slide={{ duration: ms(220), easing: expoOut }}
												onsubmit={(event) => {
													event.preventDefault();
													if (isPrice(priceIn) && isPrice(priceOut)) void savePrice(model, { input: Number(priceIn), output: Number(priceOut) });
												}}
											>
												<p class="mr-auto max-w-[44ch] text-[12px] text-fg-3">US dollars per million tokens. On a free plan, enter 0 for both. Earlier costs stay as they are.</p>
												<TextField label="In" type="number" min="0" step="any" class="w-24" inputClass="num" bind:value={priceIn} />
												<TextField label="Out" type="number" min="0" step="any" class="w-24" inputClass="num" bind:value={priceOut} />
												<Button type="submit" class="h-9" loading={working} disabled={!isPrice(priceIn) || !isPrice(priceOut)}>Save price</Button>
												{#if model.price?.source === 'yours'}
													<Button variant="ghost" class="h-9" onclick={() => savePrice(model, null)} disabled={working}>Use the published price</Button>
												{/if}
											</form>
										</td>
									</tr>
								{/if}
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</Section>
	</div>
</div>
