<!-- Ctrl/⌘ K: jump to a page, switch project, or search the papers. -->
<script lang="ts">
	import { Command, Dialog } from 'bits-ui';
	import Search from 'lucide-svelte/icons/search';
	import { goto } from '$app/navigation';
	import Icon, { type IconName } from './ui/Icon.svelte';

	interface Props {
		open: boolean;
		pages: { href: string; label: string; icon: IconName }[];
		projects: { id: string; name: string }[];
		onproject: (id: string) => void;
	}
	let { open = $bindable(), pages, projects, onproject }: Props = $props();
	let query = $state('');

	function run(action: () => unknown) {
		open = false;
		query = '';
		void action();
	}
	const itemClass =
		'flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-fg-2 outline-none data-selected:bg-surface-2 data-selected:text-fg';
</script>

<svelte:window
	onkeydown={(event) => {
		if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
			event.preventDefault();
			open = !open;
		}
	}}
/>

<Dialog.Root bind:open>
	<Dialog.Portal>
		<Dialog.Overlay class="overlay fixed inset-0 z-50 bg-(--scrim) backdrop-blur-[2px]" />
		<div class="pointer-events-none fixed inset-x-0 top-[14%] z-50 flex justify-center px-4">
			<Dialog.Content class="palette pointer-events-auto w-full max-w-[600px] overflow-hidden rounded-2xl bg-surface shadow-lg outline-none">
				<Dialog.Title class="sr-only">Go to</Dialog.Title>
				<Dialog.Description class="sr-only">Type to find a page, a project or a paper.</Dialog.Description>
				<Command.Root loop>
					<div class="flex items-center gap-3 border-b border-line px-4">
						<Search class="size-4 shrink-0 text-fg-3" strokeWidth={1.75} />
						<Command.Input
							bind:value={query}
							placeholder="Go to a page, or search your papers"
							class="h-14 w-full bg-transparent text-[15.5px] outline-none placeholder:text-fg-3"
						/>
					</div>
					<Command.List class="max-h-[420px] overflow-y-auto p-2">
						<Command.Viewport>
							{#if query.trim()}
								<Command.Group forceMount>
									<Command.GroupItems>
										<Command.Item
											forceMount
											value="search-papers {query}"
											class={itemClass}
											onSelect={() => run(() => goto(`/papers?search=${encodeURIComponent(query.trim())}`))}
										>
											<Icon name="papers" />
											<span class="truncate">Papers with “{query.trim()}” in the title</span>
										</Command.Item>
									</Command.GroupItems>
								</Command.Group>
							{/if}
							<Command.Group>
								<Command.GroupHeading class="eyebrow px-2.5 pt-2 pb-1.5">Pages</Command.GroupHeading>
								<Command.GroupItems>
									{#each pages as page (page.href)}
										<Command.Item value={page.label} class={itemClass} onSelect={() => run(() => goto(page.href))}>
											<Icon name={page.icon} />
											{page.label}
										</Command.Item>
									{/each}
								</Command.GroupItems>
							</Command.Group>
							{#if projects.length > 1}
								<Command.Group>
									<Command.GroupHeading class="eyebrow px-2.5 pt-3 pb-1.5">Switch project</Command.GroupHeading>
									<Command.GroupItems>
										{#each projects as project (project.id)}
											<Command.Item value="{project.name} {project.id}" class={itemClass} onSelect={() => run(() => onproject(project.id))}>
												<Icon name="project" />
												<span class="truncate">{project.name}</span>
											</Command.Item>
										{/each}
									</Command.GroupItems>
								</Command.Group>
							{/if}
						</Command.Viewport>
					</Command.List>
				</Command.Root>
			</Dialog.Content>
		</div>
	</Dialog.Portal>
</Dialog.Root>
