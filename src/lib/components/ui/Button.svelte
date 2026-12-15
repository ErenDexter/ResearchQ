<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';
	import LoaderCircle from 'lucide-svelte/icons/loader-circle';
	import { cn } from '$lib/utils';

	type Props = {
		variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-solid';
		size?: 'sm' | 'md' | 'icon' | 'icon-sm';
		/** Renders a link with the same look. */
		href?: string;
		loading?: boolean;
		class?: string;
		children?: Snippet;
	} & Omit<HTMLButtonAttributes, 'class' | 'children'> &
		Pick<HTMLAnchorAttributes, 'target' | 'rel' | 'download'>;

	let {
		variant = 'secondary',
		size = 'md',
		href,
		loading = false,
		disabled,
		class: className,
		children,
		...rest
	}: Props = $props();

	const variants = {
		primary:
			'bg-accent-solid text-accent-fg shadow-[inset_0_1px_0_oklch(1_0_0/0.16),0_1px_2px_oklch(0.3_0.15_275/0.3),0_0_0_1px_color-mix(in_oklch,var(--accent-solid),black_12%)] hover:bg-accent-solid-hover',
		secondary:
			'bg-surface text-fg shadow-[inset_0_0_0_1px_var(--line),var(--elev-xs)] hover:bg-surface-2 hover:shadow-[inset_0_0_0_1px_var(--line-strong),var(--elev-xs)]',
		ghost: 'text-fg-2 hover-fill hover:text-fg',
		danger: 'text-neg hover:bg-neg-soft',
		'danger-solid': 'bg-neg text-white hover:brightness-95'
	};
	const sizes = {
		sm: 'h-7 gap-1.5 rounded-md px-2.5 text-[12.5px] [&_svg]:size-3.5',
		md: 'h-8 gap-2 rounded-lg px-3 text-[13px] [&_svg]:size-4',
		icon: 'size-8 rounded-lg [&_svg]:size-4',
		'icon-sm': 'size-7 rounded-md [&_svg]:size-4'
	};
	const classes = $derived(
		cn(
			'inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap transition-[background-color,color,transform,box-shadow,filter] duration-150 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50',
			variants[variant],
			sizes[size],
			className
		)
	);
</script>

{#if href}
	<a {href} class={classes} {...rest as HTMLAnchorAttributes}>{@render children?.()}</a>
{:else}
	<button type="button" class={classes} disabled={disabled || loading} {...rest}>
		{#if loading}
			<LoaderCircle class="animate-spin" strokeWidth={1.75} />
		{/if}
		{@render children?.()}
	</button>
{/if}
