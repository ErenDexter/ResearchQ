<script lang="ts">
	import type { HTMLTextareaAttributes } from 'svelte/elements';
	import { cn } from '$lib/utils';

	type Props = {
		label?: string;
		hint?: string;
		error?: string;
		value?: string;
		class?: string;
	} & Omit<HTMLTextareaAttributes, 'class' | 'value'>;

	let { label, hint, error, value = $bindable(''), id, class: className, ...rest }: Props = $props();
	const uid = $props.id();
	const inputId = $derived(id ?? uid);
</script>

<div class={className}>
	{#if label}
		<label for={inputId} class="mb-1.5 block text-[12.5px] font-medium text-fg-2">{label}</label>
	{/if}
	<textarea
		id={inputId}
		bind:value
		class={cn('field block min-h-[72px] resize-y px-3 py-2 leading-normal')}
		aria-invalid={error ? 'true' : undefined}
		aria-describedby={hint || error ? `${uid}-note` : undefined}
		{...rest}
	></textarea>
	{#if hint || error}
		<p id="{uid}-note" class="mt-1.5 text-[12px] {error ? 'text-neg' : 'text-fg-3'}">{error || hint}</p>
	{/if}
</div>
