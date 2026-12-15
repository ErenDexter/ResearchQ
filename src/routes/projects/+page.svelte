<script lang="ts">
	import Plus from 'lucide-svelte/icons/plus';
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { api, attempt } from '$lib/api';
	import { setProjectId } from '$lib/current-project';
	import { plural, timeAgo } from '$lib/format';
	import Button from '$lib/components/ui/Button.svelte';
	import { confirm } from '$lib/components/ui/confirm.svelte';
	import Menu from '$lib/components/ui/Menu.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import Status from '$lib/components/ui/Status.svelte';

	let { data } = $props();
	type Project = (typeof data.list)[number];
	const groups = $derived(
		[
			{ title: 'Active', items: data.list.filter((p) => p.status !== 'archived') },
			{ title: 'Archived', items: data.list.filter((p) => p.status === 'archived') }
		].filter((g) => g.items.length > 0)
	);

	async function open(project: Project) {
		setProjectId(project.id);
		await goto('/', { invalidateAll: true });
	}
	async function setStatus(project: Project, status: 'active' | 'archived') {
		await attempt(() => api('PATCH', `/api/projects/${project.id}`, { status }));
		await invalidateAll();
	}
	async function remove(project: Project) {
		const sure = await confirm({
			title: `Delete “${project.name}”?`,
			body: `This deletes its ${plural(project.paperCount, 'paper')}, searches, reviews and saved PDFs. It can’t be undone. To put it aside instead, archive it.`,
			action: 'Delete project',
			danger: true
		});
		if (!sure) return;
		await attempt(() => api('DELETE', `/api/projects/${project.id}`));
		await invalidateAll();
	}
</script>

<PageHeader title="Projects" description="One project per review, each with its own papers, keywords and criteria.">
	{#snippet actions()}<Button variant="primary" href="/projects/new"><Plus strokeWidth={1.75} /> New project</Button>{/snippet}
</PageHeader>

<div class="space-y-12">
	{#each groups as group, g (group.title)}
		<Section title={group.title} i={g + 1} flush>
			{#each group.items as project (project.id)}
				<div class="row flex items-start justify-between gap-6 py-4">
					<button type="button" onclick={() => open(project)} class="min-w-0 flex-1 text-left">
						<span class="flex items-center gap-3">
							<span class="truncate text-[14px] font-medium">{project.name}</span>
							{#if project.id === page.data.currentProjectId}<Status tone="accent" label="Open now" />{/if}
						</span>
						<span class="mt-0.5 line-clamp-2 max-w-[84ch] text-[13px] text-fg-2">{project.description}</span>
						<span class="mt-1 block text-[12px] text-fg-3">
							{plural(project.paperCount, 'paper')} · {plural(project.keywordCount, 'keyword')} · created {timeAgo(project.createdAt)}
						</span>
					</button>
					<Menu
						ariaLabel="Actions for {project.name}"
						items={[
							{ label: 'Open', onselect: () => void open(project) },
							{ label: 'Set up', href: `/projects/${project.id}/settings` },
							project.status === 'archived'
								? { label: 'Bring back', onselect: () => void setStatus(project, 'active') }
								: { label: 'Archive', onselect: () => void setStatus(project, 'archived') },
							'separator',
							{ label: 'Delete…', danger: true, onselect: () => void remove(project) }
						]}
					/>
				</div>
			{/each}
		</Section>
	{/each}
</div>
