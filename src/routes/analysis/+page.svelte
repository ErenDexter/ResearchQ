<script lang="ts">
	import { page } from '$app/state';
	import { plural, sentence } from '$lib/format';
	import { isStated } from '$lib/papers';
	import AiOff from '$lib/components/AiOff.svelte';
	import BarList from '$lib/components/ui/BarList.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import Empty from '$lib/components/ui/Empty.svelte';
	import PageHeader from '$lib/components/ui/PageHeader.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import YearChart from '$lib/components/ui/YearChart.svelte';

	let { data } = $props();
	const analysis = $derived(data.analysis);

	/** Dimension values can list several things ("ethanol; lactic acid"): count each one. */
	const dimensions = $derived.by(() => {
		const byName = new Map<string, Map<string, number>>();
		for (const tag of analysis.tagDistribution) {
			const values = byName.get(tag.dimension) ?? new Map<string, number>();
			for (const value of tag.value.split(';').map((v) => v.trim())) {
				if (isStated(value)) values.set(value, (values.get(value) ?? 0) + tag.count);
			}
			byName.set(tag.dimension, values);
		}
		const described = new Map(analysis.dimensions.map((d) => [d.name, d]));
		const names = [...new Set([...described.keys(), ...byName.keys()])];
		return names
			.map((name) => ({
				name,
				label: described.get(name)?.label ?? sentence(name),
				items: [...(byName.get(name) ?? [])].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value)
			}))
			.filter((d) => d.items.length > 0);
	});
	const regions = $derived(analysis.byRegion.filter((r) => isStated(r.region)).map((r) => ({ label: r.region, value: r.count })));
	const fields = $derived(analysis.byPlatform.filter((p) => isStated(p.platform)).map((p) => ({ label: p.platform, value: p.count })));
	const hasDetails = $derived(regions.length + fields.length + dimensions.length > 0);
</script>

<PageHeader title="Analysis" description="What the papers you included have in common: {plural(analysis.relevantPapers, 'paper')} of {analysis.totalPapers.toLocaleString('en')} found." />

{#if analysis.relevantPapers === 0}
	<div class="border-t border-line">
		<Empty glyph="calm" title="Nothing included yet" body="Analysis covers the papers you include. Screen some first, and this page fills in.">
			<Button href="/papers?screening=unscreened">Screen papers</Button>
		</Empty>
	</div>
{:else}
	<div class="space-y-12">
		<Section title="By year" description="When they were published." i={1}><YearChart data={analysis.byYear} /></Section>

		{#if !hasDetails}
			<Section title="By content" description="Regions, fields and your project’s own dimensions." i={2}>
				<p class="mb-1 max-w-[68ch] text-[13px] text-fg-2">
					These come from the details the AI notes when it screens a paper. None have been noted for your included papers yet.
				</p>
				{#if !page.data.capabilities?.ai}<AiOff text="AI is off." />{/if}
			</Section>
		{:else}
			<div class="grid gap-x-10 gap-y-12 md:grid-cols-2">
				{#each dimensions as dimension, i (dimension.name)}
					<Section title={dimension.label} i={i + 2}><BarList items={dimension.items} /></Section>
				{/each}
				{#if regions.length > 0}<Section title="Region" i={dimensions.length + 2}><BarList items={regions} /></Section>{/if}
				{#if fields.length > 0}<Section title="Field" i={dimensions.length + 3}><BarList items={fields} /></Section>{/if}
			</div>
		{/if}
	</div>
{/if}
