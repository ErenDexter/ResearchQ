import { json } from '@sveltejs/kit';
import { getPlanView, PlanError } from '$lib/server/search-plan';
import { exportProtocol, importIntoPlan } from '$lib/server/protocol';
import type { RequestHandler } from './$types';

const slug = (name: string) =>
	name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '')
		.slice(0, 60) || 'project';

/** The project's protocol file: criteria, dimensions, keywords and search plan, with what each search found. */
export const GET: RequestHandler = async ({ params }) => {
	try {
		const protocol = await exportProtocol(params.id);
		return new Response(JSON.stringify(protocol, null, 2) + '\n', {
			headers: {
				'Content-Type': 'application/json; charset=utf-8',
				'Content-Disposition': `attachment; filename="${slug(protocol.project.name)}-protocol.json"`
			}
		});
	} catch (err) {
		if (err instanceof PlanError) return json({ error: err.message }, { status: err.status });
		if (err instanceof Error && err.message.startsWith('Project not found')) {
			return json({ error: 'Project not found' }, { status: 404 });
		}
		throw err;
	}
};

/** Adds a protocol file's searches and settings to this project's plan. Its criteria stay as they are. */
export const POST: RequestHandler = async ({ params, request }) => {
	const body = await request.json().catch(() => null);
	if (!body) return json({ error: 'The file isn’t valid JSON.' }, { status: 400 });
	try {
		const result = await importIntoPlan(params.id, body);
		return json({ ...result, plan: await getPlanView(params.id) });
	} catch (err) {
		if (err instanceof PlanError) return json({ error: err.message }, { status: err.status });
		throw err;
	}
};
