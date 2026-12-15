<script lang="ts">
	import { scaleLinear } from 'd3-scale';
	import { area, curveMonotoneX, line } from 'd3-shape';
	interface Props {
		values: number[];
		label: string;
		height?: number;
	}
	let { values, label, height = 30 }: Props = $props();
	const id = $props.id();
	const x = $derived(scaleLinear([0, Math.max(1, values.length - 1)], [0, 100]));
	const y = $derived(scaleLinear([0, Math.max(1, ...values)], [height - 2, 3]));
	const path = $derived(line<number>().x((_, i) => x(i)).y((v) => y(v)).curve(curveMonotoneX)(values) ?? '');
	const fill = $derived(area<number>().x((_, i) => x(i)).y0(height).y1((v) => y(v)).curve(curveMonotoneX)(values) ?? '');
	const last = $derived(values.at(-1) ?? 0);
</script>

<div class="relative" role="img" aria-label={label}>
	<svg viewBox="0 0 100 {height}" {height} preserveAspectRatio="none" class="block w-full" aria-hidden="true">
		<defs>
			<linearGradient id="{id}-f" x1="0" x2="0" y1="0" y2="1">
				<stop offset="0" stop-color="var(--accent)" stop-opacity=".16" />
				<stop offset="1" stop-color="var(--accent)" stop-opacity="0" />
			</linearGradient>
		</defs>
		<path d={fill} fill="url(#{id}-f)" />
		<path d={path} fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
	</svg>
	<!-- In HTML so it stays round while the line stretches. -->
	<span class="absolute right-0 size-[5px] translate-x-1/2 -translate-y-1/2 rounded-full bg-accent ring-2 ring-surface" style="top: {y(last)}px"></span>
</div>
