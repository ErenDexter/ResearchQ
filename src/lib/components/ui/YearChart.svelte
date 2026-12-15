<!-- Papers per publication year. -->
<script lang="ts">
	import { fmt, plural } from '$lib/format';
	import ColumnChart from './ColumnChart.svelte';

	interface Props {
		data: { year: number | null; count: number }[];
		height?: number;
	}
	let { data, height = 200 }: Props = $props();

	const counts = $derived(new Map(data.flatMap((d) => (d.year ? [[d.year, d.count] as const] : []))));
	const undated = $derived(data.find((d) => !d.year)?.count ?? 0);
	// Every year in the range, so a year without papers shows as a gap rather than vanishing.
	const years = $derived.by(() => {
		const known = [...counts.keys()];
		if (known.length === 0) return [];
		const last = Math.max(...known);
		// A few very old papers shouldn't squeeze the rest into slivers.
		const first = Math.max(Math.min(...known), last - 59);
		return Array.from({ length: last - first + 1 }, (_, i) => first + i);
	});
	const older = $derived([...counts].reduce((n, [year, count]) => (year < years[0] ? n + count : n), 0));
	const columns = $derived(
		years.map((year) => {
			const value = counts.get(year) ?? 0;
			return { key: year, label: String(year), value, tip: `${year} · ${plural(value, 'paper')}` };
		})
	);
</script>

<ColumnChart {columns} {height} label="Papers per year" whole />
{#if older > 0 || undated > 0}
	<p class="mt-2 text-[12px] text-fg-3">
		{[older > 0 && `${plural(older, 'paper')} from before ${years[0]}`, undated > 0 && `${fmt(undated)} without a year`]
			.filter(Boolean)
			.join(' and ')} not shown.
	</p>
{/if}
