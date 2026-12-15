<!-- Says why there is nothing here and what happens next. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	interface Props {
		glyph?: 'calm' | 'clear' | 'search' | 'quiet';
		title: string;
		body?: string;
		compact?: boolean;
		children?: Snippet;
	}
	let { glyph = 'quiet', title, body, compact = false, children }: Props = $props();
</script>

<div class="flex flex-col items-center text-center {compact ? 'py-8' : 'py-16'}">
	<svg width="64" height="40" viewBox="0 0 64 40" fill="none" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="mb-4 text-fg-3">
		{#if glyph === 'calm'}
			<path class="draw" pathLength="100" stroke="currentColor" d="M4 24c7 0 7-8 14-8s7 8 14 8 7-8 14-8 7 8 14 8" />
			<circle cx="46" cy="16" r="2.500" fill="var(--accent)" />
		{:else if glyph === 'clear'}
			<path class="draw" pathLength="100" stroke="currentColor" d="M14 22h9l3 5h12l3-5h9v10a3 3 0 0 1-3 3H17a3 3 0 0 1-3-3V22l6-13h24l6 13" />
			<path class="draw" style="--d: 500ms" pathLength="100" stroke="var(--accent)" stroke-width="1.750" d="m27 15 4 4 7-8" />
		{:else if glyph === 'search'}
			<path class="draw" pathLength="100" stroke="currentColor" d="M6 10h22M6 18h15M6 26h19" />
			<circle class="draw" style="--d: 250ms" pathLength="100" stroke="var(--accent)" stroke-width="1.750" cx="43" cy="17" r="9" />
			<path class="draw" style="--d: 600ms" pathLength="100" stroke="var(--accent)" stroke-width="1.750" d="m50 24 7 8" />
		{:else}
			<path class="draw" pathLength="100" stroke="currentColor" d="M12 12h40" />
			<path class="draw" style="--d: 120ms" pathLength="100" stroke="currentColor" opacity=".6" d="M12 20h30" />
			<path class="draw" style="--d: 240ms" pathLength="100" stroke="currentColor" opacity=".3" d="M12 28h20" />
			<circle cx="52" cy="28" r="2.500" fill="var(--accent)" />
		{/if}
	</svg>
	<p class="text-[14px] font-medium">{title}</p>
	{#if body}<p class="mt-1 max-w-[44ch] text-[13px] text-fg-3">{body}</p>{/if}
	{#if children}<div class="mt-4 flex flex-wrap justify-center gap-2">{@render children()}</div>{/if}
</div>
