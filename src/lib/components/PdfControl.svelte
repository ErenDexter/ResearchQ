<!-- Everything about one paper's PDF: get it, open it, add your own, remove it. -->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { toast } from 'svelte-sonner';
	import Download from 'lucide-svelte/icons/download';
	import ExternalLink from 'lucide-svelte/icons/external-link';
	import FileText from 'lucide-svelte/icons/file-text';
	import LoaderCircle from 'lucide-svelte/icons/loader-circle';
	import RefreshCw from 'lucide-svelte/icons/refresh-cw';
	import Trash2 from 'lucide-svelte/icons/trash-2';
	import Upload from 'lucide-svelte/icons/upload';
	import { activity } from '$lib/activity.svelte';
	import { api, attempt } from '$lib/api';
	import { FILE_SOURCE_LABELS, formatBytes, type PaperFile } from '$lib/downloads';
	import { doiUrl } from '$lib/format';
	import Button from './ui/Button.svelte';
	import { confirm } from './ui/confirm.svelte';
	import Menu, { type MenuItem } from './ui/Menu.svelte';
	import Tip from './ui/Tip.svelte';

	interface Props {
		paper: {
			id: string;
			title: string;
			doi: string | null;
			paperUrl: string | null;
			oaStatus: string | null;
			file: PaperFile | null;
		};
		/** Shows the explanation and every action, for the paper's own page. */
		detailed?: boolean;
	}
	let { paper, detailed = false }: Props = $props();

	// Follows the page's data, but can run ahead of it after an action here.
	let file = $derived(paper.file);
	/** Behind a paywall as far as OpenAlex knows, so a download would most likely find nothing. */
	const closed = $derived(paper.oaStatus === 'closed' && !file);
	const pending = $derived(file?.status === 'queued' || file?.status === 'downloading');
	const source = $derived(paper.paperUrl || (paper.doi ? doiUrl(paper.doi) : null));
	const address = $derived(`/api/papers/${paper.id}/file`);

	let timer: ReturnType<typeof setTimeout> | undefined;
	onDestroy(() => clearTimeout(timer));

	/** Watches this one paper until its download finishes. */
	async function follow() {
		clearTimeout(timer);
		const { file: next } = await api<{ file: PaperFile | null }>('GET', `${address}?status`).catch(() => ({ file }));
		file = next;
		if (next?.status === 'queued' || next?.status === 'downloading') timer = setTimeout(follow, 1200);
		else if (next?.status === 'failed' && !detailed) toast.error('No PDF for this paper', { description: next.error ?? undefined });
	}

	export async function get() {
		if (pending || file?.status === 'downloaded') return;
		await attempt(async () => {
			({ file } = await api<{ file: PaperFile | null }>('POST', address));
			timer = setTimeout(follow, 600);
			void activity.refresh();
		});
	}

	let picker = $state<HTMLInputElement>();
	let uploading = $state(false);
	async function upload(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const chosen = input.files?.[0];
		input.value = '';
		if (!chosen) return;
		uploading = true;
		await attempt(async () => {
			const res = await fetch(address, { method: 'PUT', body: chosen, headers: { 'Content-Type': 'application/pdf' } });
			const data = await res.json().catch(() => ({}));
			if (!res.ok) {
				throw new Error(
					data.error ??
						(res.status === 413
							? 'The server only accepts smaller uploads. Its owner can raise BODY_SIZE_LIMIT.'
							: `The PDF couldn’t be added (${res.status}).`)
				);
			}
			file = data.file;
			toast.success('PDF added');
		});
		uploading = false;
	}

	async function remove() {
		const sure = await confirm({
			title: 'Remove this PDF?',
			body: 'The file is deleted from your library. The paper stays in the project, and you can get the PDF again.',
			action: 'Remove PDF',
			danger: true
		});
		if (sure) {
			await attempt(async () => {
				({ file } = await api<{ file: null }>('DELETE', address));
				void activity.refresh();
			});
		}
	}

	const menu = $derived<MenuItem[]>([
		...(file?.status === 'downloaded'
			? [{ label: 'Save a copy', icon: Download, href: `${address}?download`, target: '_blank' }]
			: []),
		...(file?.status === 'failed' ? [{ label: 'Try again', icon: RefreshCw, onselect: () => void get() }] : []),
		...(closed ? [{ label: 'Look for a PDF anyway', icon: Download, onselect: () => void get() }] : []),
		...(source ? [{ label: 'Open the paper’s page', icon: ExternalLink, href: source, target: '_blank' }] : []),
		{ label: file?.status === 'downloaded' ? 'Replace with your own PDF…' : 'Add a PDF you have…', icon: Upload, onselect: () => picker?.click() },
		...(file?.status === 'downloaded'
			? ['separator' as const, { label: 'Remove PDF', icon: Trash2, danger: true, onselect: () => void remove() }]
			: [])
	]);
</script>

<input bind:this={picker} type="file" accept="application/pdf,.pdf" class="hidden" onchange={upload} tabindex="-1" aria-hidden="true" />

{#if detailed}
	<div>
		{#if uploading}
			<p class="flex items-center gap-2 text-[13px] text-fg-2"><LoaderCircle class="size-4 animate-spin" strokeWidth={1.75} /> Adding the PDF…</p>
		{:else if file?.status === 'downloaded'}
			<div class="flex flex-wrap items-center gap-2">
				<Button variant="primary" href={address} target="_blank"><FileText strokeWidth={1.75} /> Open PDF</Button>
				<Menu items={menu} ariaLabel="PDF actions" />
			</div>
			<p class="mt-3 text-[12px] break-words text-fg-3">
				{formatBytes(file.sizeBytes ?? 0)} · {file.source ? FILE_SOURCE_LABELS[file.source] : ''}{file.license ? ` · ${file.license}` : ''}
			</p>
		{:else if pending}
			<p class="flex items-center gap-2 text-[13px] text-fg-2" aria-live="polite">
				<LoaderCircle class="size-4 animate-spin" strokeWidth={1.75} />
				{file?.status === 'queued' ? 'Waiting for its turn…' : 'Downloading…'}
			</p>
		{:else}
			{#if file?.status === 'failed'}
				<p class="mb-3 text-[13px] text-fg-2">{file.error}</p>
			{:else if closed}
				<p class="mb-3 text-[13px] text-fg-2">This paper is closed access: OpenAlex knows no free copy. If you have access to it, add the PDF here.</p>
			{/if}
			<div class="flex flex-wrap items-center gap-2">
				<Button variant={file || closed ? 'secondary' : 'primary'} onclick={get}>
					<Download strokeWidth={1.75} />
					{file ? 'Try again' : closed ? 'Look anyway' : 'Get PDF'}
				</Button>
				<Button onclick={() => picker?.click()}><Upload strokeWidth={1.75} /> Add a PDF</Button>
			</div>
		{/if}
	</div>
{:else if uploading || pending}
	<span class="inline-flex h-7 items-center gap-1.5 px-2 text-[12.5px] text-fg-3">
		<LoaderCircle class="size-3.5 animate-spin" strokeWidth={1.75} />
		{uploading ? 'Adding…' : file?.status === 'queued' ? 'Waiting' : 'Saving…'}
	</span>
{:else if file?.status === 'downloaded'}
	<span class="inline-flex items-center">
		<Button size="sm" variant="ghost" href={address} target="_blank" class="text-accent hover:text-accent-hover">
			<FileText strokeWidth={1.75} /> PDF
		</Button>
		<Menu items={menu} ariaLabel="PDF actions" />
	</span>
{:else if file?.status === 'failed'}
	<span class="inline-flex items-center">
		<Tip text={file.error ?? 'The download didn’t work.'}>
			{#snippet trigger(props)}
				<span {...props} class="inline-flex h-7 cursor-default items-center rounded-md px-2 text-[12.5px] text-warn-fg">No PDF</span>
			{/snippet}
		</Tip>
		<Menu items={menu} ariaLabel="PDF actions" />
	</span>
{:else if closed}
	<span class="inline-flex items-center">
		<Tip text="Behind a paywall: OpenAlex knows no free copy. If you have access, you can add the PDF yourself.">
			{#snippet trigger(props)}
				<span {...props} class="inline-flex h-7 cursor-default items-center rounded-md px-2 text-[12.5px] text-fg-3">Closed</span>
			{/snippet}
		</Tip>
		<Menu items={menu} ariaLabel="PDF actions" />
	</span>
{:else}
	<Button size="sm" variant="ghost" onclick={get}><Download strokeWidth={1.75} /> Get PDF</Button>
{/if}
