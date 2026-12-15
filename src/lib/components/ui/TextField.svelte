<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLInputAttributes } from 'svelte/elements';
	import { cn } from '$lib/utils';

	type Props = {
		label?: string;
		hint?: string;
		error?: string;
		value?: string | number;
		/** Inside the right edge: a button or a unit. */
		end?: Snippet;
		class?: string;
		inputClass?: string;
	} & Omit<HTMLInputAttributes, 'class' | 'value'>;

	let {
		label,
		hint,
		error,
		value = $bindable(''),
		end,
		id,
		class: className,
		inputClass,
		...rest
	}: Props = $props();
	const uid = $props.id();
	const inputId = $derived(id ?? uid);
</script>

<div class={className}>
	{#if label}
		<label for={inputId} class="mb-1.5 block text-[12.5px] font-medium text-fg-2">{label}</label>
	{/if}
	<div class="relative">
		<input
			id={inputId}
			bind:value
			class={cn('field h-9 px-3', end && 'pr-10', inputClass)}
			aria-invalid={error ? 'true' : undefined}
			aria-describedby={hint || error ? `${uid}-note` : undefined}
			{...rest}
		/>
		{#if end}
			<div class="absolute inset-y-0 right-1 flex items-center text-[12px] text-fg-3">{@render end()}</div>
		{/if}
	</div>
	{#if hint || error}
		<p id="{uid}-note" class="mt-1.5 text-[12px] {error ? 'text-neg' : 'text-fg-3'}">{error || hint}</p>
	{/if}
</div>
