import type { SettingsView } from '$lib/settings';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch }) => {
	const res = await fetch('/api/settings');
	if (!res.ok) throw new Error('Settings couldn’t be loaded.');
	return { settings: (await res.json()) as SettingsView };
};
