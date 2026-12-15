<script lang="ts">
	import { AlertDialog } from 'bits-ui';
	import Button from './Button.svelte';
	import { answer, confirmState } from './confirm.svelte';
</script>

<AlertDialog.Root open={confirmState.open} onOpenChange={(open) => !open && answer(false)}>
	<AlertDialog.Portal>
		<AlertDialog.Overlay class="overlay fixed inset-0 z-50 bg-(--scrim) backdrop-blur-[2px]" />
		<div class="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
			<AlertDialog.Content class="palette pointer-events-auto w-full max-w-[420px] rounded-2xl bg-surface p-6 shadow-lg outline-none">
				{#if confirmState.options}
					<AlertDialog.Title class="text-[16px] font-semibold tracking-[-0.01em]">{confirmState.options.title}</AlertDialog.Title>
					<AlertDialog.Description class="mt-2 text-[13.5px] leading-relaxed text-fg-3">{confirmState.options.body}</AlertDialog.Description>
					<div class="mt-6 flex justify-end gap-2">
						<Button variant="ghost" onclick={() => answer(false)}>Cancel</Button>
						<Button variant={confirmState.options.danger ? 'danger-solid' : 'primary'} onclick={() => answer(true)}>
							{confirmState.options.action}
						</Button>
					</div>
				{/if}
			</AlertDialog.Content>
		</div>
	</AlertDialog.Portal>
</AlertDialog.Root>
