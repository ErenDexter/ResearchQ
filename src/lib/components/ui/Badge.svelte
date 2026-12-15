<script lang="ts">
	import type { Snippet } from 'svelte';
	interface Props {
		tone?: 'neutral' | 'accent' | 'pos' | 'neg' | 'warn' | 'outline';
		title?: string;
		children: Snippet;
	}
	let { tone = 'neutral', title, children }: Props = $props();
	const tones = {
		neutral: 'bg-surface-3 text-fg-2',
		accent: 'bg-accent-soft text-accent',
		pos: 'bg-pos-soft text-pos',
		neg: 'bg-neg-soft text-neg',
		warn: 'bg-warn-soft text-warn-fg',
		outline: 'text-fg-2 shadow-[inset_0_0_0_1px_var(--line)]'
	};
</script>

<span {title} class="inline-flex min-h-5 max-w-full items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11px] leading-tight font-medium {tones[tone]}">
	{@render children()}
</span>
