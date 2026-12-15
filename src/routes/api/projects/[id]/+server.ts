import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { db } from '$lib/server/db';
import {
	keywords,
	projectDimensions,
	projectKeywords,
	projects,
	searchCursors,
	searchPlans
} from '$lib/server/db/schema';
import { eq } from 'drizzle-orm';
import { deleteProjectFolder } from '$lib/server/paper-library';

export const GET: RequestHandler = async ({ params }) => {
	const [project] = await db.select().from(projects).where(eq(projects.id, params.id)).limit(1);

	if (!project) {
		return json({ error: 'Project not found' }, { status: 404 });
	}

	const dims = await db
		.select()
		.from(projectDimensions)
		.where(eq(projectDimensions.projectId, params.id))
		.orderBy(projectDimensions.position);

	const kws = await db
		.select({
			id: projectKeywords.id,
			keywordId: projectKeywords.keywordId,
			term: keywords.term,
			isBaseKeyword: projectKeywords.isBaseKeyword,
			relevanceScore: projectKeywords.relevanceScore,
			usageCount: projectKeywords.usageCount
		})
		.from(projectKeywords)
		.innerJoin(keywords, eq(projectKeywords.keywordId, keywords.id))
		.where(eq(projectKeywords.projectId, params.id));

	return json({
		project,
		dimensions: dims,
		keywords: kws
	});
};

export const PATCH: RequestHandler = async ({ params, request }) => {
	const body = await request.json();
	const updates: Record<string, unknown> = {};

	for (const field of ['name', 'description'] as const) {
		if (body[field] === undefined) continue;
		if (typeof body[field] !== 'string' || !body[field].trim()) {
			return json({ error: `${field} must be a non-empty string` }, { status: 400 });
		}
		updates[field] = body[field].trim();
	}
	if (body.status !== undefined) {
		if (body.status !== 'active' && body.status !== 'archived') {
			return json({ error: 'status must be "active" or "archived"' }, { status: 400 });
		}
		updates.status = body.status;
	}
	if (body.relevanceDefinition !== undefined)
		updates.relevanceDefinition = body.relevanceDefinition;
	if (body.relevanceCriteria !== undefined)
		updates.relevanceCriteria =
			typeof body.relevanceCriteria === 'string'
				? body.relevanceCriteria
				: JSON.stringify(body.relevanceCriteria);
	if (body.customPromptContext !== undefined)
		updates.customPromptContext = body.customPromptContext;

	updates.updatedAt = new Date().toISOString();

	await db.update(projects).set(updates).where(eq(projects.id, params.id));

	const [updated] = await db.select().from(projects).where(eq(projects.id, params.id)).limit(1);
	return json({ project: updated });
};

export const DELETE: RequestHandler = async ({ params }) => {
	// Postgres may remove a project's searches before what points at them, which databases
	// set up before those links cleared themselves refuse. So those links go first.
	await db.delete(searchPlans).where(eq(searchPlans.projectId, params.id));
	await db
		.update(searchCursors)
		.set({ lastJobId: null })
		.where(eq(searchCursors.projectId, params.id));
	await db.delete(projects).where(eq(projects.id, params.id));
	await deleteProjectFolder(params.id);
	return json({ success: true });
};
