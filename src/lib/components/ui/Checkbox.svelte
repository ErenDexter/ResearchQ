<script lang="ts">
	import { Checkbox } from 'bits-ui';
	import Check from 'lucide-svelte/icons/check';
	import Minus from 'lucide-svelte/icons/minus';

	interface Props {
		checked?: boolean;
		indeterminate?: boolean;
		label?: string;
		hint?: string;
		ariaLabel?: string;
		disabled?: boolean;
		onchange?: (checked: boolean) => void;
	}
	let {
		checked = $bindable(false),
		indeterminate = false,
		label,
		hint,
		ariaLabel,
		disabled = false,
		onchange
	}: Props = $props();
	const uid = $props.id();
</script>

<label
	for={uid}
	class="group inline-flex items-start gap-2.5 {disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}"
>
	<Checkbox.Root
		id={uid}
		{checked}
		{indeterminate}
		{disabled}
		aria-label={label ? undefined : ariaLabel}
		onCheckedChange={(next) => {
			checked = next;
			onchange?.(next);
		}}
		class="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-[5px] text-accent-fg shadow-[inset_0_0_0_1px_var(--line-strong)] transition duration-150 group-hover:shadow-[inset_0_0_0_1px_var(--fg-3)] data-[state=checked]:bg-accent-solid data-[state=checked]:shadow-none data-[state=indeterminate]:bg-accent-solid data-[state=indeterminate]:shadow-none"
	>
		{#if indeterminate}
			<Minus class="size-3" strokeWidth={3} />
		{:else}
			<Check class="size-3 transition duration-200 {checked ? '' : 'scale-50 opacity-0'}" strokeWidth={3} />
		{/if}
	</Checkbox.Root>
	{#if label}
		<span>
			<span class="block text-[13.5px]">{label}</span>
			{#if hint}<span class="mt-0.5 block text-[12px] text-fg-3">{hint}</span>{/if}
		</span>
	{/if}
</label>
