<!-- One search: what it looked for, how far it is, and what can be done about it. -->
<script lang="ts">
	import Play from 'lucide-svelte/icons/play';
	import Square from 'lucide-svelte/icons/square';
	import { invalidateAll } from '$app/navigation';
	import { activity, type Job } from '$lib/activity.svelte';
	import { api, attempt } from '$lib/api';
	import { fmt, plural, timeAgo } from '$lib/format';
	import { isFinished, JOB_TYPE_LABELS, jobTitle, type JobType } from '$lib/search-jobs';
	import { formatUsd } from '$lib/spending';
	import Button from './ui/Button.svelte';
	import Progress from './ui/Progress.svelte';
	import Status, { type Tone } from './ui/Status.svelte';

	let { job }: { job: Job } = $props();

	const running = $derived(!isFinished(job.status));
	const waiting = $derived(job.status === 'pending' || job.status === 'queued');
	const usesAi = $derived(job.screeningMode === 'ai' || job.type === 'ai_screening');
	const atCap = $derived(job.status === 'stopped' && job.stopReason === 'cap');
	const status = $derived<{ label: string; tone: Tone }>(
		waiting
			? { label: 'Waiting', tone: 'neutral' }
			: running
				? { label: 'Running', tone: 'accent' }
				: job.status === 'completed'
					? { label: 'Done', tone: 'pos' }
					: job.status === 'stopped'
						? atCap
							? { label: 'Spending cap', tone: 'warn' }
							: { label: 'Stopped', tone: 'neutral' }
						: { label: 'Needs attention', tone: 'neg' }
	);
	const scope = $derived(
		[
			JOB_TYPE_LABELS[job.type as JobType] ?? job.type,
			job.titleAbstractOnly && 'titles and abstracts',
			job.openAccessOnly && 'open access',
			(job.dateFrom || job.dateTo) && `${job.dateFrom?.slice(0, 4) ?? '…'}–${job.dateTo?.slice(0, 4) ?? '…'}`,
			job.spentMicros > 0 && formatUsd(job.spentMicros / 1e6),
			running && job.followRounds > 0 && `then follows references (${plural(job.followRounds, 'round')})`
		].filter(Boolean)
	);

	let busy = $state(false);
	async function act(action: () => Promise<unknown>) {
		busy = true;
		await attempt(action);
		await activity.refresh();
		await invalidateAll();
		busy = false;
	}
	const resume = (withoutAi = false) => act(() => api('POST', `/api/jobs/${job.id}`, { withoutAi }));
	const stop = () => act(() => api('DELETE', `/api/jobs/${job.id}`));
</script>

<div class="row py-3.5">
	<div class="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
		<div class="min-w-0 flex-1 basis-72">
			<p class="line-clamp-2 text-[14px] font-medium break-words">{jobTitle(job)}</p>
			<p class="mt-0.5 text-[12px] text-fg-3">
				{scope.join(' · ')} · {timeAgo(job.createdAt)}
			</p>
		</div>
		<div class="flex items-center gap-3">
			<Status {...status} live={running && !waiting} />
			{#if running}
				<Button size="sm" onclick={stop} loading={busy}>{#if !busy}<Square strokeWidth={1.75} />{/if} Stop</Button>
			{:else if job.status === 'completed'}
				{#if (job.totalFound ?? 0) > 0 && job.type !== 'ai_screening'}
					<Button size="sm" variant="ghost" href="/papers?jobId={job.id}">View papers</Button>
				{/if}
			{:else}
				{#if usesAi && (job.status === 'failed' || atCap)}
					<Button size="sm" variant="ghost" onclick={() => resume(true)} disabled={busy}>Finish without AI</Button>
				{/if}
				<Button size="sm" onclick={() => resume()} loading={busy}>{#if !busy}<Play strokeWidth={1.75} />{/if} Continue</Button>
			{/if}
		</div>
	</div>

	{#if running && !waiting}
		<div class="mt-3 max-w-[560px]">
			<Progress value={job.progressPct ?? 0} label="Search progress" />
			<p class="mt-1.5 truncate text-[12px] text-fg-3" aria-live="polite">{job.statusMessage}</p>
		</div>
	{:else if job.status === 'failed'}
		<p class="mt-2 max-w-[80ch] text-[12.5px] text-neg">{job.error}</p>
	{:else if !waiting}
		<p class="mt-1.5 text-[12.5px] text-fg-2">
			{[job.type !== 'ai_screening' && job.totalFound ? `${fmt(job.totalFound)} found` : '', job.statusMessage]
				.filter(Boolean)
				.join(' · ')}
		</p>
		{#if job.notice}<p class="mt-0.5 text-[12.5px] text-fg-3">{job.notice}</p>{/if}
	{/if}
</div>
