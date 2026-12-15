<script lang="ts" generics="T extends string">
	import { Select } from 'bits-ui';
	import Check from 'lucide-svelte/icons/check';
	import ChevronsUpDown from 'lucide-svelte/icons/chevrons-up-down';
	import { cn } from '$lib/utils';

	interface Props {
		value?: T;
		options: readonly { value: T; label: string; hint?: string }[];
		label?: string;
		/** Read to screen readers when there is no visible label. */
		ariaLabel?: string;
		placeholder?: string;
		disabled?: boolean;
		class?: string;
		onchange?: (value: T) => void;
	}
	let {
		value = $bindable(),
		options,
		label,
		ariaLabel,
		placeholder = 'Choose…',
		disabled = false,
		class: className,
		onchange
	}: Props = $props();
	const uid = $props.id();
	const current = $derived(options.find((o) => o.value === value));
</script>

<div class={className}>
	{#if label}
		<span id="{uid}-label" class="mb-1.5 block text-[12.5px] font-medium text-fg-2">{label}</span>
	{/if}
	<Select.Root
		type="single"
		value={value ?? ''}
		onValueChange={(next) => {
			value = next as T;
			onchange?.(next as T);
		}}
		{disabled}
		items={options.map(({ value, label }) => ({ value, label }))}
	>
		<Select.Trigger
			aria-label={label ? undefined : ariaLabel}
			aria-labelledby={label ? `${uid}-label` : undefined}
			class={cn('field flex items-center justify-between gap-2 px-3 text-left text-[13px]!', label ? 'h-9' : 'h-8')}
		>
			<span class="truncate {current ? '' : 'text-fg-3'}">{current?.label ?? placeholder}</span>
			<ChevronsUpDown class="size-3.5 shrink-0 text-fg-3" strokeWidth={1.75} />
		</Select.Trigger>
		<Select.Portal>
			<Select.Content
				sideOffset={6}
				class="pop z-50 max-h-[min(340px,var(--bits-select-content-available-height))] min-w-(--bits-select-anchor-width) origin-(--bits-select-content-transform-origin) overflow-y-auto rounded-xl bg-surface p-1 shadow-lg outline-none"
			>
				{#each options as option (option.value)}
					<Select.Item
						value={option.value}
						label={option.label}
						class="flex h-8.5 items-center gap-2 rounded-lg px-2.5 text-[13px] text-fg-2 outline-none data-highlighted:bg-surface-2 data-highlighted:text-fg"
					>
						{#snippet children({ selected })}
							<span class="flex-1 truncate">{option.label}</span>
							{#if option.hint}<span class="num text-[12px] text-fg-3">{option.hint}</span>{/if}
							<Check
								strokeWidth={2.25}
								class="size-3.5 text-accent transition duration-200 {selected ? '' : 'scale-50 opacity-0'}"
							/>
						{/snippet}
					</Select.Item>
				{/each}
			</Select.Content>
		</Select.Portal>
	</Select.Root>
</div>
