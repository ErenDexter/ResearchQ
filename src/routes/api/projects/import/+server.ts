import { json } from '@sveltejs/kit';
import { PlanError } from '$lib/server/search-plan';
import { importProtocol } from '$lib/server/protocol';
import type { RequestHandler } from './$types';

/** Makes a new project from a protocol file: its criteria, dimensions, keywords and search plan. */
export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	if (!body) return json({ error: 'The file isn’t valid JSON.' }, { status: 400 });
	try {
		const { projectId, name, searches } = await importProtocol(body);
		return json({ project: { id: projectId, name }, searches }, { status: 201 });
	} catch (err) {
		if (err instanceof PlanError) return json({ error: err.message }, { status: err.status });
		throw err;
	}
};
