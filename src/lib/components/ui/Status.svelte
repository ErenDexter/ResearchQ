<!-- A dot and a word: the preferred way to show a state in lists. -->
<script lang="ts" module>
	export type Tone = 'neutral' | 'accent' | 'pos' | 'neg' | 'warn';
</script>

<script lang="ts">
	interface Props {
		tone?: Tone;
		label: string;
		/** Something is happening right now. */
		live?: boolean;
		title?: string;
	}
	let { tone = 'neutral', label, live = false, title }: Props = $props();
	const dots = { neutral: 'bg-fg-3', accent: 'bg-accent', pos: 'bg-pos', neg: 'bg-neg', warn: 'bg-warn' };
	const texts = { neutral: 'text-fg-3', accent: 'text-accent', pos: 'text-pos', neg: 'text-neg', warn: 'text-warn-fg' };
</script>

<span {title} class="inline-flex items-center gap-1.5 text-[12px] font-medium whitespace-nowrap {texts[tone]}">
	<span class="relative size-1.5 rounded-full {dots[tone]} {live ? 'pulse' : ''}"></span>
	{label}
</span>
