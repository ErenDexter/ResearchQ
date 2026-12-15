<script lang="ts">
	import { toast } from 'svelte-sonner';
	import Download from 'lucide-svelte/icons/download';
	import FolderArchive from 'lucide-svelte/icons/folder-archive';
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { activity } from '$lib/activity.svelte';
	import { api, attempt } from '$lib/api';
	import {
		FILE_SOURCE_LABELS,
		formatBytes,
		OPENALEX_FREE_USD_PER_DAY,
		OPENALEX_USD_PER_PDF,
		type DownloadScope
	} from '$lib/downloads';
	import { fmt, plural } from '$lib/format';
	import { plainTitle } from '$lib/papers';
	import PdfControl from '$lib/components/PdfControl.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import { confirm } from '$lib/components/ui/confirm.svelte';
	import Empty from '$lib/components/ui/Empty.svelte';
	import Kpi from '$lib/components/ui/Kpi.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Pagination from '$lib/components/ui/Pagination.svelte';
	import Progress from '$lib/components/ui/Progress.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import Segmented from '$lib/components/ui/Segmented.svelte';
	import Select from '$lib/components/ui/Select.svelte';

	let { data } = $props();
	const projectId = $derived(page.data.currentProjectId);
	const capabilities = $derived(page.data.capabilities!);

	// Live numbers while downloads run, loaded ones otherwise.
	const counts = $derived(activity.downloading > 0 ? activity.downloads : data.scopes.included.counts);
	const running = $derived(counts.queued + counts.downloading);

	let scope = $state<Exclude<DownloadScope, 'failed'>>('included');
	const missing = $derived(data.scopes[scope].missing);
	const closed = $derived(data.scopes[scope].closed);
	const onOpenAlex = $derived(data.scopes[scope].missingOnOpenAlex);
	const withoutPdf = $derived(data.scopes.included.missing + data.scopes.included.closed);
	const cost = $derived(onOpenAlex * OPENALEX_USD_PER_PDF);
	const freePerDay = Math.round(OPENALEX_FREE_USD_PER_DAY / OPENALEX_USD_PER_PDF);

	let working = $state(false);
	async function start(chosen: DownloadScope) {
		const n = data.scopes[chosen].missing;
		if (n > 50 && chosen !== 'failed') {
			const sure = await confirm({
				title: `Get ${fmt(n)} PDFs?`,
				body:
					capabilities.openAlexKey && onOpenAlex > 0
						? `OpenAlex has about ${fmt(onOpenAlex)} of them and charges $${cost.toFixed(2)} in total. Your account’s free $1 a day covers ${freePerDay}; after that it uses credit you have added, or stops until the next day.`
						: 'They are downloaded in the background from open-access links. You can keep working or cancel at any time.',
				action: 'Get PDFs'
			});
			if (!sure) return;
		}
		working = true;
		await attempt(async () => {
			const { queued } = await api<{ queued: number }>('POST', `/api/projects/${projectId}/downloads`, { scope: chosen });
			if (queued === 0) toast.info('There is nothing left to download');
			await activity.refresh();
			await invalidateAll();
		});
		working = false;
	}
	async function cancel() {
		working = true;
		await attempt(async () => {
			await api('DELETE', `/api/projects/${projectId}/downloads`);
			await activity.refresh();
			await invalidateAll();
		});
		working = false;
	}
	const address = (show: string, n = 1) => {
		const params = new URLSearchParams({ ...(show === 'failed' ? { show } : {}), ...(n > 1 ? { page: String(n) } : {}) });
		return `/corpus${params.size ? `?${params}` : ''}`;
	};
</script>

<PageHeader title="Corpus" description="The PDFs saved for this project, ready to read or to hand to other tools.">
	{#snippet actions()}
		{#if counts.downloaded > 0}
			<Button href="/api/projects/{projectId}/downloads/zip" target="_blank"><FolderArchive strokeWidth={1.75} /> Save all as ZIP</Button>
		{/if}
	{/snippet}
</PageHeader>

<div class="space-y-12">
	<div class="enter grid grid-cols-2 gap-px border-y border-line bg-line xl:grid-cols-4" style="--i: 1">
		<Kpi label="PDFs saved" value={counts.downloaded} note={counts.downloaded > 0 ? formatBytes(data.scopes.included.totalBytes) : 'None yet'} />
		<Kpi label="Included, without a PDF" value={withoutPdf} index={1} note={withoutPdf === 0 ? 'Nothing missing' : data.scopes.included.closed > 0 ? `${fmt(data.scopes.included.closed)} behind a paywall` : `${fmt(data.scopes.included.missingOnOpenAlex)} held by OpenAlex`} />
		<Kpi label="On their way" value={running} index={2} note={running > 0 ? 'Three at a time' : 'Nothing is downloading'} />
		<Kpi label="Couldn’t be downloaded" value={counts.failed} index={3} href={counts.failed > 0 ? address('failed') : undefined} note={counts.failed > 0 ? 'See why, or add them yourself' : 'None'} />
	</div>

	<Section title="Get PDFs" description="Tries OpenAlex’s own copy first, then open-access links, then Unpaywall. Only freely available papers are downloaded." i={2}>
		{#if running > 0}
			{@const done = counts.downloaded + counts.failed}
			<div class="max-w-[640px]">
				<Progress value={(done / (done + running)) * 100} label="Download progress" />
				<div class="mt-3 flex items-center justify-between gap-4">
					<p class="text-[13px] text-fg-2" aria-live="polite">{plural(running, 'paper')} to go. This continues in the background, even if you close the page.</p>
					<Button size="sm" onclick={cancel} loading={working}>Cancel the rest</Button>
				</div>
			</div>
		{:else}
			<div class="flex flex-wrap items-end gap-3">
				<Select
					label="For"
					class="w-72"
					bind:value={scope}
					options={[
						{ value: 'included', label: 'Papers you included', hint: fmt(data.scopes.included.missing) },
						{ value: 'not_excluded', label: 'All papers not excluded', hint: fmt(data.scopes.not_excluded.missing) }
					]}
				/>
				<Button variant="primary" class="h-9" onclick={() => start(scope)} disabled={missing === 0} loading={working}>
					{#if !working}<Download strokeWidth={1.75} />{/if}
					{missing > 0 ? `Get ${plural(missing, 'PDF')}` : 'Nothing to get'}
				</Button>
			</div>
			<p class="mt-3 max-w-[72ch] text-[12.5px] text-fg-3">
				{#if missing === 0 && counts.downloaded === 0 && data.scopes.not_excluded.missing > 0}
					You haven’t included any papers yet. Include some in Papers, or choose all papers.
				{:else if missing > 0 && !capabilities.openAlexKey}
					OpenAlex has {fmt(onOpenAlex)} of these, but needs a free API key to hand them over. Without it, only open-access links are tried, and many publishers block those.
					<a href="/settings#openalex" class="link">Add a key</a>
				{:else if missing > 0 && onOpenAlex > 0}
					OpenAlex has {fmt(onOpenAlex)} of these at $0.01 each. Every account gets $1 a day free, which covers {freePerDay}.
				{/if}
			</p>
			{#if closed > 0}
				<p class="mt-1.5 max-w-[72ch] text-[12.5px] text-fg-3">
					{plural(closed, 'closed-access paper')} {closed === 1 ? 'is' : 'are'} left out, because no free copy is known.
					<a href="/papers?access=closed&pdf=missing{scope === 'included' ? '&screening=included' : ''}" class="link">See {closed === 1 ? 'it' : 'them'}</a>
				</p>
			{/if}
		{/if}
	</Section>

	<Section i={3} title="Files" flush>
		{#snippet actions()}
			{#if data.show === 'failed' && counts.failed > 0 && running === 0}
				<Button size="sm" onclick={() => start('failed')} loading={working}>Try all again</Button>
			{/if}
			<Segmented
				ariaLabel="Which papers to show"
				value={data.show}
				options={[
					{ value: 'saved', label: 'Saved', count: counts.downloaded },
					{ value: 'failed', label: 'Couldn’t get', count: counts.failed }
				]}
				onchange={(show) => void goto(address(show), { noScroll: true, keepFocus: true })}
			/>
		{/snippet}
		{#if data.list.papers.length === 0}
			<div class="border-t border-line">
				{#if data.show === 'failed'}
					<Empty glyph="clear" title="Nothing failed" body="Papers whose PDF couldn’t be fetched are listed here with the reason." />
				{:else}
					<Empty title="No PDFs yet" body="Get them all above, or one at a time from any paper." />
				{/if}
			</div>
		{:else}
			<div class="relative -mx-1 overflow-x-auto px-1">
				<table class="table {data.show === 'failed' ? 'min-w-[560px]' : ''}">
					<thead>
						<tr>
							<th>Paper</th>
							{#if data.show === 'saved'}
								<th class="hidden sm:table-cell">From</th>
								<th class="hidden sm:table-cell">Licence</th>
								<th class="text-right!">Size</th>
							{:else}
								<th class="w-[42%]">Why</th>
							{/if}
							<th class="w-32"><span class="sr-only">Actions</span></th>
						</tr>
					</thead>
					<tbody>
						{#each data.list.papers as paper (paper.id)}
							<tr>
								<td class="max-w-[420px]">
									<a href="/papers/{paper.id}" class="line-clamp-2 text-[13.5px] font-medium text-fg transition-colors hover:text-accent">{plainTitle(paper.title)}</a>
									<span class="text-[12px] text-fg-3">{[paper.publicationYear, paper.journalName].filter(Boolean).join(' · ')}</span>
								</td>
								{#if data.show === 'saved'}
									<td class="hidden whitespace-nowrap sm:table-cell">{paper.file?.source ? FILE_SOURCE_LABELS[paper.file.source] : '–'}</td>
									<td class="hidden whitespace-nowrap sm:table-cell">{paper.file?.license ?? 'Not stated'}</td>
									<td class="num text-right whitespace-nowrap">{formatBytes(paper.file?.sizeBytes ?? 0)}</td>
								{:else}
									<td class="text-[12.5px]">{paper.file?.error}</td>
								{/if}
								<td class="text-right whitespace-nowrap"><PdfControl {paper} /></td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<Pagination page={data.list.page} limit={data.list.limit} total={data.list.total} href={(n) => address(data.show, n)} />
		{/if}
	</Section>
</div>
