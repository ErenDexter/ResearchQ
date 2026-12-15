<script lang="ts">
	interface Props {
		value: number;
		label: string;
		tone?: 'accent' | 'pos' | 'warn' | 'neg';
	}
	let { value, label, tone = 'accent' }: Props = $props();
	const fills = { accent: 'bg-accent', pos: 'bg-pos', warn: 'bg-warn', neg: 'bg-neg' };
	const percent = $derived(Math.min(100, Math.max(0, value)));
</script>

<div
	role="progressbar"
	aria-label={label}
	aria-valuenow={Math.round(percent)}
	aria-valuemin="0"
	aria-valuemax="100"
	class="h-1.5 overflow-hidden rounded-full bg-[color-mix(in_oklch,var(--fg)_7%,transparent)]"
>
	<div
		class="h-full rounded-full transition-[width] duration-700 ease-expo {fills[tone]}"
		style="width: {percent}%"
	></div>
</div>
