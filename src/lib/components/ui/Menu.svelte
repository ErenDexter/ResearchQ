<script lang="ts" module>
	import type LucideIcon from 'lucide-svelte/icons/check';
	export type MenuItem =
		| 'separator'
		| {
				label: string;
				hint?: string;
				icon?: typeof LucideIcon;
				href?: string;
				/** Opens in a new tab, or saves a file. */
				target?: string;
				onselect?: () => void;
				danger?: boolean;
				checked?: boolean;
				disabled?: boolean;
		  };
</script>

<script lang="ts">
	import { DropdownMenu } from 'bits-ui';
	import Check from 'lucide-svelte/icons/check';
	import Ellipsis from 'lucide-svelte/icons/ellipsis';
	import type { Snippet } from 'svelte';

	interface Props {
		items: MenuItem[];
		/** For the default "…" trigger. */
		ariaLabel?: string;
		align?: 'start' | 'end';
		trigger?: Snippet<[Record<string, unknown>]>;
		class?: string;
	}
	let { items, ariaLabel = 'More actions', align = 'end', trigger, class: className = '' }: Props = $props();
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger aria-label={trigger ? undefined : ariaLabel}>
		{#snippet child({ props })}
			{#if trigger}
				{@render trigger(props)}
			{:else}
				<button
					{...props}
					type="button"
					class="hover-fill inline-flex size-7 items-center justify-center rounded-md text-fg-3 transition-colors duration-150 hover:text-fg data-[state=open]:bg-surface-3 data-[state=open]:text-fg"
				>
					<Ellipsis class="size-4" strokeWidth={1.75} />
				</button>
			{/if}
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Portal>
		<DropdownMenu.Content
			{align}
			sideOffset={6}
			class="pop z-50 max-h-[min(420px,var(--bits-dropdown-menu-content-available-height))] min-w-52 origin-(--bits-dropdown-menu-content-transform-origin) overflow-y-auto rounded-xl bg-surface p-1 shadow-lg outline-none {className}"
		>
			{#each items as item, i (i)}
				{#if item === 'separator'}
					<DropdownMenu.Separator class="-mx-1 my-1 h-px bg-line" />
				{:else}
					{@const classes = `flex min-h-8.5 w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] outline-none data-disabled:opacity-50 ${item.danger ? 'text-neg data-highlighted:bg-neg-soft' : 'text-fg-2 data-highlighted:bg-surface-2 data-highlighted:text-fg'}`}
					<DropdownMenu.Item disabled={item.disabled} onSelect={() => item.onselect?.()} class={classes}>
						{#snippet child({ props })}
							<svelte:element
								this={item.href ? 'a' : 'div'}
								{...props}
								href={item.href}
								target={item.target}
								rel={item.target ? 'noopener' : undefined}
							>
								{#if item.icon}
									<item.icon class="size-4 shrink-0 {item.danger ? '' : 'text-fg-3'}" strokeWidth={1.75} />
								{/if}
								<span class="flex-1 truncate">{item.label}</span>
								{#if item.hint}<span class="num text-[12px] text-fg-3">{item.hint}</span>{/if}
								{#if item.checked}<Check class="size-3.5 text-accent" strokeWidth={2.25} />{/if}
							</svelte:element>
						{/snippet}
					</DropdownMenu.Item>
				{/if}
			{/each}
		</DropdownMenu.Content>
	</DropdownMenu.Portal>
</DropdownMenu.Root>
