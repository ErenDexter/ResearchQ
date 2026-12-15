<script lang="ts">
	import type { Snippet } from 'svelte';
	let { children }: { children: Snippet } = $props();
</script>

<kbd class="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] bg-surface px-1 font-sans text-[10.5px] font-medium text-fg-3 shadow-[inset_0_0_0_1px_var(--line),0_1px_0_var(--line)]">{@render children()}</kbd>
