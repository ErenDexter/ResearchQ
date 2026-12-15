<!-- An API key: typed once, then only its last characters are ever shown. -->
<script lang="ts">
	import type { SecretStatus } from '$lib/settings';
	import Button from './ui/Button.svelte';
	import { confirm } from './ui/confirm.svelte';
	import Status from './ui/Status.svelte';
	import TextField from './ui/TextField.svelte';

	interface Props {
		label: string;
		status: SecretStatus;
		placeholder: string;
		keyUrl: string;
		/** Resolves to whether it was saved. */
		onsave: (value: string | null) => Promise<boolean>;
	}
	let { label, status, placeholder, keyUrl, onsave }: Props = $props();
	let value = $state('');
	let replacing = $state(false);
	let saving = $state(false);
	const entering = $derived(!status.set || replacing);

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (!value.trim()) return;
		saving = true;
		if (await onsave(value)) {
			value = '';
			replacing = false;
		}
		saving = false;
	}
	async function remove() {
		const sure = await confirm({
			title: `Remove the ${label}?`,
			body: 'ResearchQ stops using it at once. The key itself stays valid until you delete it with the provider.',
			action: 'Remove key',
			danger: true
		});
		if (sure) await onsave(null);
	}
</script>

{#if entering}
	<form onsubmit={save} class="flex flex-wrap items-end gap-2">
		<TextField {label} type="password" class="min-w-60 flex-1" {placeholder} bind:value autocomplete="off" spellcheck="false" />
		<Button type="submit" variant="primary" class="h-9" loading={saving} disabled={!value.trim()}>Save key</Button>
		{#if replacing}<Button variant="ghost" class="h-9" onclick={() => (replacing = false)}>Cancel</Button>{/if}
		<p class="w-full text-[12px] text-fg-3"><a href={keyUrl} target="_blank" rel="noopener" class="link">Get a key</a></p>
	</form>
{:else}
	<div>
		<p class="mb-1.5 text-[12.5px] font-medium text-fg-2">{label}</p>
		<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
			<Status tone="pos" label={status.hint ? `Saved, ends in ${status.hint}` : 'Saved'} />
			<span class="flex gap-1">
				<Button size="sm" variant="ghost" onclick={() => (replacing = true)}>Replace</Button>
				{#if status.source === 'settings'}<Button size="sm" variant="danger" onclick={remove}>Remove</Button>{/if}
			</span>
		</div>
		{#if status.source === 'environment'}
			<p class="mt-1 text-[12px] text-fg-3">Set by the server’s environment. A key you save here is used instead.</p>
		{/if}
	</div>
{/if}
