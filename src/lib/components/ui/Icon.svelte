<!-- Meaning icons: filled shapes in the semantic colours, grey at rest beside text (.quiet-icon). -->
<script lang="ts" module>
	export type IconName =
		| 'home'
		| 'search'
		| 'plan'
		| 'papers'
		| 'library'
		| 'activity'
		| 'matrix'
		| 'analysis'
		| 'insight'
		| 'venue'
		| 'author'
		| 'keyword'
		| 'review'
		| 'project'
		| 'spending'
		| 'settings';
</script>

<script lang="ts">
	interface Props {
		name: IconName;
		size?: number;
		quiet?: boolean;
		class?: string;
	}
	let { name, size = 16, quiet = true, class: className = '' }: Props = $props();
	const id = $props.id();
	const tints = [
		['a', 'var(--accent)', 'oklch(0.66 0.17 285)'],
		['p', 'var(--pos)', 'oklch(0.74 0.14 165)'],
		['w', 'oklch(0.68 0.17 45)', 'var(--warn)']
	];
	const fill = (tint: string) => `url(#${id}-${tint})`;
</script>

<svg
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="none"
	aria-hidden="true"
	class="shrink-0 {quiet ? 'quiet-icon' : ''} {className}"
>
	<defs>
		{#each tints as [tint, from, to] (tint)}
			<linearGradient id="{id}-{tint}" x1="4" y1="3" x2="20" y2="21" gradientUnits="userSpaceOnUse">
				<stop offset="0" style:stop-color={to} />
				<stop offset="1" style:stop-color={from} />
			</linearGradient>
		{/each}
	</defs>
	{#if name === 'home'}
		<path d="M3.8 11.3 12 4l8.200 7.300V18.500A2 2 0 0 1 18.200 20.500H5.800A2 2 0 0 1 3.800 18.500z" fill="currentColor" opacity=".32" />
		<path d="M9.300 20.500v-5.700a1.300 1.300 0 0 1 1.300-1.300h2.800a1.300 1.300 0 0 1 1.300 1.300v5.700z" fill={fill('a')} />
		<path d="m3.200 11.800 8.800-7.900 8.800 7.900" stroke={fill('a')} stroke-width="2.300" stroke-linecap="round" stroke-linejoin="round" />
	{:else if name === 'search'}
		<circle cx="10.500" cy="10.500" r="6.500" fill="currentColor" fill-opacity=".2" stroke={fill('a')} stroke-width="2.600" />
		<path d="m15.600 15.600 4.900 4.900" stroke={fill('a')} stroke-width="3" stroke-linecap="round" />
	{:else if name === 'plan'}
		<rect x="4.500" y="4" width="15" height="17" rx="2.200" fill={fill('a')} />
		<rect x="8.500" y="2.500" width="7" height="3.400" rx="1.200" fill="currentColor" opacity=".5" />
		<path d="m7.600 10.800 1.300 1.300 2.400-2.500M13.400 11h3M7.600 16.300l1.300 1.300 2.400-2.500M13.400 16.500h3" stroke="#fff" stroke-width="1.500" stroke-linecap="round" stroke-linejoin="round" />
	{:else if name === 'papers'}
		<rect x="8" y="3" width="12" height="15.500" rx="2.200" fill="currentColor" opacity=".32" />
		<rect x="4" y="5.500" width="12" height="15.500" rx="2.200" fill={fill('a')} />
		<path d="M7.200 10.300h5.600M7.200 13.300h5.600M7.200 16.300h3.200" stroke="#fff" stroke-width="1.500" stroke-linecap="round" />
	{:else if name === 'library'}
		<path d="M3.500 13.500h4.300l1.400 2.500h5.600l1.400-2.500h4.300v4.500a2.500 2.500 0 0 1-2.500 2.500H6a2.500 2.500 0 0 1-2.500-2.500z" fill="currentColor" opacity=".32" />
		<path d="M12 3.500v8.700M8.400 8.900l3.600 3.500 3.600-3.500" stroke={fill('p')} stroke-width="2.500" stroke-linecap="round" stroke-linejoin="round" />
	{:else if name === 'activity'}
		<circle cx="12" cy="12" r="8.700" fill="currentColor" opacity=".28" />
		<path d="M12 6.800V12l3.500 2.200" stroke={fill('a')} stroke-width="2.500" stroke-linecap="round" stroke-linejoin="round" />
	{:else if name === 'matrix'}
		<rect x="3.500" y="4" width="17" height="4.600" rx="1.600" fill={fill('a')} />
		<path d="M3.500 11.700a1.100 1.100 0 0 1 1.100-1.100h3.800v9.400H5.100a1.600 1.600 0 0 1-1.600-1.600zM10.400 10.600h10.100v3.700H10.400zM10.400 16.300h10.100v2.100a1.600 1.600 0 0 1-1.600 1.600h-8.500z" fill="currentColor" opacity=".32" />
	{:else if name === 'analysis'}
		<rect x="3.700" y="12" width="4.400" height="8.500" rx="1.400" fill={fill('w')} />
		<rect x="9.800" y="7.800" width="4.400" height="12.700" rx="1.400" fill={fill('p')} />
		<rect x="15.900" y="3.500" width="4.400" height="17" rx="1.400" fill={fill('a')} />
	{:else if name === 'insight'}
		<path d="M11 3.200c.9 4.700 2.900 6.700 7.600 7.600-4.700.9-6.700 2.900-7.600 7.600-.9-4.700-2.900-6.700-7.600-7.600C8.100 9.900 10.100 7.900 11 3.200z" fill={fill('w')} />
		<path d="M18.300 14.800c.4 2 1.200 2.800 3.200 3.200-2 .4-2.800 1.200-3.200 3.200-.4-2-1.200-2.800-3.200-3.200 2-.4 2.800-1.200 3.200-3.200z" fill="currentColor" opacity=".4" />
	{:else if name === 'venue'}
		<path d="M12 6.300c-2-1.500-4.700-2.100-8.500-2v13.400c3.800-.1 6.500.6 8.500 2.300z" fill={fill('a')} />
		<path d="M12 6.300c2-1.500 4.700-2.100 8.500-2v13.400c-3.800-.1-6.500.6-8.500 2.300z" fill="currentColor" opacity=".32" />
	{:else if name === 'author'}
		<path d="M4 20.500c.4-4.300 3.600-6.700 8-6.700s7.600 2.400 8 6.700z" fill="currentColor" opacity=".32" />
		<circle cx="12" cy="8" r="4.300" fill={fill('a')} />
	{:else if name === 'keyword'}
		<path d="M3.500 5.700a2.200 2.200 0 0 1 2.200-2.200h5.600c.6 0 1.200.2 1.600.6l7 7a2.300 2.300 0 0 1 0 3.200l-5.600 5.600a2.300 2.300 0 0 1-3.200 0l-7-7a2.200 2.200 0 0 1-.6-1.600z" fill={fill('p')} />
		<circle cx="8.300" cy="8.300" r="1.700" fill="#fff" />
	{:else if name === 'review'}
		<rect x="4" y="4" width="16" height="17" rx="2.500" fill="currentColor" opacity=".3" />
		<rect x="8.500" y="2.500" width="7" height="4" rx="1.500" fill={fill('a')} />
		<path d="m7.700 11.300 1.300 1.300 2.200-2.400M7.700 16.300l1.300 1.300 2.200-2.400" stroke={fill('p')} stroke-width="1.900" stroke-linecap="round" stroke-linejoin="round" />
		<path d="M13.800 11.700h2.700M13.800 16.700h2.700" stroke="currentColor" stroke-width="1.700" stroke-linecap="round" opacity=".6" />
	{:else if name === 'project'}
		<path d="M3.500 6.500a2 2 0 0 1 2-2h3.700l2.300 2.500h7a2 2 0 0 1 2 2V17h-17z" fill="currentColor" opacity=".32" />
		<rect x="3.500" y="9.500" width="17" height="10.500" rx="2.200" fill={fill('a')} />
	{:else if name === 'spending'}
		<circle cx="15.300" cy="14.800" r="5.900" fill="currentColor" opacity=".32" />
		<circle cx="9.600" cy="9.600" r="6.300" fill={fill('w')} />
		<path d="M9.600 5.800v7.600M11.600 7.900c-.3-.6-1-1-2-1-1.200 0-2 .5-2 1.400 0 1.900 4.100.8 4.100 2.700 0 .9-.9 1.400-2.100 1.400-1 0-1.800-.4-2.100-1" stroke="#fff" stroke-width="1.200" stroke-linecap="round" stroke-linejoin="round" />
	{:else if name === 'settings'}
		<path d="M4 8h16M4 16h16" stroke="currentColor" stroke-width="2.400" stroke-linecap="round" opacity=".34" />
		<circle cx="15" cy="8" r="3.100" fill={fill('a')} />
		<circle cx="9" cy="16" r="3.100" fill={fill('p')} />
	{/if}
</svg>
