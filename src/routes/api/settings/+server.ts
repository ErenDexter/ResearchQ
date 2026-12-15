import { json } from '@sveltejs/kit';
import { getSettingsView, InvalidSettingsError, saveSettings } from '$lib/server/settings';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => json(await getSettingsView());

/** Saves the fields in the body and returns the new settings. Keys are never sent back. */
export const PATCH: RequestHandler = async ({ request }) => {
	try {
		await saveSettings(await request.json().catch(() => null));
	} catch (err) {
		if (err instanceof InvalidSettingsError) return json({ error: err.message }, { status: 400 });
		throw err;
	}
	return json(await getSettingsView());
};
