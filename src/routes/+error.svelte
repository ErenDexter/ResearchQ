<script lang="ts">
	import { page } from '$app/state';
	import Button from '$lib/components/ui/Button.svelte';
	import Empty from '$lib/components/ui/Empty.svelte';
</script>

<svelte:head><title>{page.status} · ResearchQ</title></svelte:head>

<Empty
	glyph="search"
	title={page.status === 404 ? 'There’s nothing here' : 'Something went wrong'}
	body={page.error?.message === 'Not Found' ? 'This page doesn’t exist. It may have moved.' : page.error?.message}
>
	{#if page.status !== 404}<Button variant="primary" onclick={() => location.reload()}>Try again</Button>{/if}
	<Button href="/">Go to the dashboard</Button>
</Empty>
