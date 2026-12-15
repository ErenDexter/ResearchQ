<!-- A search box that filters as you type. -->
<script lang="ts">
	import Search from 'lucide-svelte/icons/search';
	interface Props {
		value?: string;
		placeholder: string;
		oninput?: (value: string) => void;
		/** Wait this long after the last key before reporting. */
		delay?: number;
		class?: string;
	}
	let { value = $bindable(''), placeholder, oninput, delay = 0, class: className = '' }: Props = $props();
	let timer: ReturnType<typeof setTimeout>;
</script>

<div class="relative {className}">
	<Search class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" strokeWidth={1.75} />
	<input
		type="search"
		bind:value
		{placeholder}
		aria-label={placeholder}
		class="field h-8 pr-3 pl-9 text-[13px]!"
		oninput={() => {
			clearTimeout(timer);
			timer = setTimeout(() => oninput?.(value.trim()), delay);
		}}
	/>
</div>
