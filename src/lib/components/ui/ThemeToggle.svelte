<script lang="ts">
	import { onMount } from 'svelte';
	import Monitor from 'lucide-svelte/icons/monitor';
	import Moon from 'lucide-svelte/icons/moon';
	import Sun from 'lucide-svelte/icons/sun';
	import { ms } from '$lib/motion';

	type Theme = 'light' | 'dark' | 'system';
	let theme = $state<Theme>('system');
	let button = $state<HTMLButtonElement>();

	const dark = matchMediaSafe('(prefers-color-scheme: dark)');
	function matchMediaSafe(query: string) {
		return typeof matchMedia === 'undefined' ? null : matchMedia(query);
	}
	function apply() {
		const isDark = theme === 'dark' || (theme === 'system' && !!dark?.matches);
		document.documentElement.classList.toggle('dark', isDark);
	}

	onMount(() => {
		const saved = localStorage.getItem('theme');
		if (saved === 'light' || saved === 'dark') theme = saved;
		dark?.addEventListener('change', apply);
		return () => dark?.removeEventListener('change', apply);
	});

	const order: Theme[] = ['light', 'dark', 'system'];
	const names = { light: 'Light', dark: 'Dark', system: 'System' };

	async function next() {
		theme = order[(order.indexOf(theme) + 1) % order.length];
		if (theme === 'system') localStorage.removeItem('theme');
		else localStorage.setItem('theme', theme);

		if (!document.startViewTransition || !ms(1) || !button) return apply();
		// The new theme grows from this button.
		const box = button.getBoundingClientRect();
		const root = document.documentElement;
		root.style.setProperty('--x', `${box.left + box.width / 2}px`);
		root.style.setProperty('--y', `${box.top + box.height / 2}px`);
		root.classList.add('theme-reveal');
		await document.startViewTransition(apply).finished.catch(() => {});
		root.classList.remove('theme-reveal');
	}
</script>

<button
	bind:this={button}
	type="button"
	onclick={next}
	title="Theme: {names[theme]}"
	aria-label="Theme: {names[theme]}. Switch theme"
	class="hover-fill inline-flex size-8 items-center justify-center rounded-lg text-fg-3 transition-colors duration-150 hover:text-fg"
>
	{#if theme === 'light'}<Sun class="size-4" strokeWidth={1.75} />
	{:else if theme === 'dark'}<Moon class="size-4" strokeWidth={1.75} />
	{:else}<Monitor class="size-4" strokeWidth={1.75} />{/if}
</button>
