<!-- Shown where AI would help. AI is optional, so this is a hint, never an error. -->
<script lang="ts">
	let { text }: { text: string } = $props();
</script>

<p class="text-[12.5px] text-fg-3">
	{text}
	<a href="/settings#ai" class="link">Set up AI</a>
</p>
