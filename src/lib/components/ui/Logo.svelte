<script lang="ts">
	let { size = 28 }: { size?: number } = $props();
	const id = $props.id();
</script>

<svg
	width={size}
	height={size}
	viewBox="0 0 32 32"
	aria-hidden="true"
	class="shrink-0"
	style="filter: drop-shadow(0 1px 2px oklch(0.34 0.17 275 / 0.35))"
>
	<defs>
		<linearGradient id="{id}-g" x1="0" y1="0" x2="1" y2="1">
			<stop offset="0" stop-color="oklch(0.56 0.21 278)" />
			<stop offset="1" stop-color="oklch(0.34 0.17 275)" />
		</linearGradient>
		<linearGradient id="{id}-h" x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#fff" stop-opacity=".32" />
			<stop offset=".45" stop-color="#fff" stop-opacity="0" />
		</linearGradient>
	</defs>
	<rect width="32" height="32" rx="7" fill="url(#{id}-g)" />
	<rect x=".5" y=".5" width="31" height="31" rx="6.500" fill="none" stroke="url(#{id}-h)" />
	<circle cx="15" cy="14.600" r="6.600" fill="none" stroke="#fff" stroke-width="2.700" />
	<path d="m19.200 19 4.900 5" stroke="#fff" stroke-width="3" stroke-linecap="round" />
	<circle cx="15" cy="14.600" r="1.900" fill="#fff" />
</svg>
