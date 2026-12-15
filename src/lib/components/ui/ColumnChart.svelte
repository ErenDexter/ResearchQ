<!-- One measure over time, as columns. Hover or the arrow keys show each column's value. -->
<script lang="ts" module>
	export interface Column {
		key: string | number;
		/** Under the column, when there is room. */
		label: string;
		value: number;
		/** Shown on hover and read to screen readers. */
		tip: string;
	}
</script>

<script lang="ts">
	import { scaleBand, scaleLinear } from 'd3-scale';
	import { fmt } from '$lib/format';

	interface Props {
		columns: Column[];
		label: string;
		height?: number;
		format?: (value: number) => string;
		/** Counts have no ticks at fractions. */
		whole?: boolean;
		/** The least room a label needs, in pixels. */
		labelWidth?: number;
	}
	let { columns, label, height = 200, format = fmt, whole = false, labelWidth = 64 }: Props = $props();

	let width = $state(0);
	let active = $state<number | null>(null);
	const margin = { top: 14, bottom: 22 };

	const x = $derived(
		scaleBand<number>()
			.domain(columns.map((_, i) => i))
			.range([0, width])
			.padding(columns.length > 30 ? 0.2 : 0.3)
	);
	const highest = $derived(Math.max(0, ...columns.map((c) => c.value)));
	const y = $derived(
		scaleLinear()
			.domain([0, whole ? Math.max(1, highest) : highest || 1])
			.nice(3)
			.range([height - margin.bottom, margin.top])
	);
	const ticks = $derived(y.ticks(3).filter((t) => t > 0 && (!whole || Number.isInteger(t))));
	const labelEvery = $derived(Math.max(1, Math.ceil((labelWidth * columns.length) / Math.max(1, width))));
	const current = $derived(active === null ? null : columns[active]);

	function onkeydown(event: KeyboardEvent) {
		const last = columns.length - 1;
		const at = active ?? last;
		const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: last }[event.key];
		if (next === undefined) return;
		event.preventDefault();
		active = Math.min(last, Math.max(0, next));
	}
	function onpointermove(event: PointerEvent) {
		const left = (event.currentTarget as SVGElement).getBoundingClientRect().left;
		active = Math.min(columns.length - 1, Math.max(0, Math.floor((event.clientX - left) / x.step())));
	}
</script>

<div class="relative" bind:clientWidth={width}>
	{#if width > 0 && columns.length > 0}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<svg
			{width}
			{height}
			role="slider"
			tabindex="0"
			aria-label={label}
			aria-valuemin={0}
			aria-valuemax={columns.length - 1}
			aria-valuenow={active ?? columns.length - 1}
			aria-valuetext={current?.tip ?? 'Use the arrow keys to step through the columns'}
			class="block overflow-visible rounded-md outline-offset-4"
			{onkeydown}
			{onpointermove}
			onpointerleave={() => (active = null)}
			onblur={() => (active = null)}
		>
			{#each ticks as tick (tick)}
				<line x1="0" x2={width} y1={y(tick)} y2={y(tick)} stroke="var(--line)" />
			{/each}
			<line x1="0" x2={width} y1={y(0)} y2={y(0)} stroke="var(--line-strong)" />
			{#each columns as column, i (column.key)}
				{#if column.value > 0}
					{@const top = Math.min(y(column.value), y(0) - 2)}
					<rect
						class="grow-y transition-[fill-opacity] duration-150"
						style="--i: {i}"
						x={x(i)}
						y={top}
						width={x.bandwidth()}
						height={y(0) - top}
						rx={Math.min(3, x.bandwidth() / 2)}
						fill="var(--accent)"
						fill-opacity={active === null ? 0.62 : active === i ? 1 : 0.28}
					/>
				{/if}
				{#if (columns.length - 1 - i) % labelEvery === 0 || active === i}
					<text
						x={(x(i) ?? 0) + x.bandwidth() / 2}
						y={height - 5}
						text-anchor="middle"
						class="num text-[11px] transition-[fill]"
						fill={active === i ? 'var(--fg)' : 'var(--fg-3)'}
						opacity={active !== null && active !== i && Math.abs(active - i) * x.step() < labelWidth / 2 ? 0 : 1}>{column.label}</text
					>
				{/if}
			{/each}
			{#each ticks as tick (tick)}
				<text x="0" y={y(tick) + 3.5} class="num text-[11px]" fill="var(--fg-3)" style="paint-order: stroke; stroke: var(--surface); stroke-width: 4px">{format(tick)}</text>
			{/each}
		</svg>
		{#if current && active !== null}
			<div
				class="num pointer-events-none absolute -top-2 z-10 -translate-x-1/2 rounded-md bg-fg px-2.5 py-1.5 text-[12px] font-medium whitespace-nowrap text-surface"
				style="left: {Math.min(width - 60, Math.max(60, (x(active) ?? 0) + x.bandwidth() / 2))}px"
			>
				{current.tip}
			</div>
		{/if}
	{:else}
		<div style="height: {height}px"></div>
	{/if}
</div>
