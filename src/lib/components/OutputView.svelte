<!-- A generated review output, on screen. -->
<script lang="ts">
	import { formatCell, jsonOutputToBlocks, type RenderBlock } from '$lib/review-output';

	interface Props {
		output: { contentJson: string | null; contentMarkdown: string | null };
	}
	let { output }: Props = $props();
	const MAX_ROWS = 30;

	const blocks = $derived.by((): RenderBlock[] => {
		if (output.contentMarkdown || !output.contentJson) return [];
		try {
			return jsonOutputToBlocks(JSON.parse(output.contentJson));
		} catch {
			return [{ kind: 'code', text: output.contentJson }];
		}
	});
</script>

{#if output.contentMarkdown}
	<div class="max-h-[560px] max-w-[78ch] overflow-y-auto text-[14px] leading-[1.6] whitespace-pre-wrap text-fg-2">{output.contentMarkdown}</div>
{:else}
	<div class="space-y-5">
		{#each blocks as block, i (i)}
			{#if block.kind === 'note'}
				<p class="max-w-[78ch] text-[12.5px] text-fg-3">{block.text}</p>
			{:else if block.kind === 'code'}
				<pre class="overflow-x-auto rounded-lg bg-surface-2 p-3 text-[12px]">{block.text}</pre>
			{:else}
				<div>
					{#if block.title}<p class="eyebrow mb-2">{block.title}</p>{/if}
					{#if block.kind === 'table'}
						<div class="relative -mx-1 overflow-x-auto px-1">
							<table class="table">
								<thead>
									<tr>{#each block.columns as column (column.key)}<th>{column.label}</th>{/each}</tr>
								</thead>
								<tbody>
									{#each block.rows.slice(0, MAX_ROWS) as row, r (r)}
										<tr>
											{#each block.columns as column (column.key)}
												{@const text = formatCell(row[column.key])}
												<td class="max-w-[320px] text-[12.5px]"><span class="line-clamp-3" title={text}>{text}</span></td>
											{/each}
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
						{#if block.rows.length > MAX_ROWS}
							<p class="mt-2 text-[12px] text-fg-3">
								The first {MAX_ROWS} of {block.rows.length} rows. Save the document to see them all.
							</p>
						{/if}
					{:else}
						<dl class="max-w-[560px]">
							{#each block.entries as [label, value] (label)}
								<div class="flex justify-between gap-6 border-b border-line py-2 text-[13px]">
									<dt class="text-fg-2">{label}</dt>
									<dd class="num">{value}</dd>
								</div>
							{/each}
						</dl>
					{/if}
				</div>
			{/if}
		{/each}
	</div>
{/if}
