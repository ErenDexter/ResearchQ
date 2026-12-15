<script lang="ts">
	import { Switch } from 'bits-ui';

	interface Props {
		checked?: boolean;
		label: string;
		hint?: string;
		disabled?: boolean;
		onchange?: (checked: boolean) => void;
	}
	let { checked = $bindable(false), label, hint, disabled = false, onchange }: Props = $props();
	const uid = $props.id();
</script>

<div class="flex items-start justify-between gap-6 {disabled ? 'opacity-50' : ''}">
	<label for={uid} class={disabled ? '' : 'cursor-pointer'}>
		<span class="block text-[13.5px] font-medium">{label}</span>
		{#if hint}<span class="mt-0.5 block max-w-[60ch] text-[12.5px] text-fg-3">{hint}</span>{/if}
	</label>
	<Switch.Root
		id={uid}
		{checked}
		{disabled}
		onCheckedChange={(next) => {
			checked = next;
			onchange?.(next);
		}}
		class="mt-0.5 flex h-5.5 w-9.5 shrink-0 items-center rounded-full bg-[color-mix(in_oklch,var(--fg)_14%,transparent)] p-[3px] transition-colors duration-200 data-[state=checked]:bg-accent"
	>
		<Switch.Thumb
			class="size-4 rounded-full bg-white shadow-[0_1px_2px_oklch(0.2_0.03_275/0.3)] transition-transform duration-300 ease-spring data-[state=checked]:translate-x-4"
		/>
	</Switch.Root>
</div>
