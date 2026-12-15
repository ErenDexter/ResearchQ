import { json } from '@sveltejs/kit';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '$lib/server/db';
import { chunk } from '$lib/server/db/helpers';
import { papers } from '$lib/server/db/schema';
import { deletePaperFiles } from '$lib/server/paper-library';
import type { RequestHandler } from './$types';

const bodySchema = z.object({
	action: z.enum(['include', 'exclude', 'unscreen', 'delete']),
	paperIds: z.array(z.string()).min(1).max(20_000)
});

/** Applies one decision to several of the project's papers. */
export const POST: RequestHandler = async ({ params, request }) => {
	const body = bodySchema.safeParse(await request.json().catch(() => null));
	if (!body.success)
		return json({ error: 'Send an action and the paperIds it applies to' }, { status: 400 });
	const { action, paperIds } = body.data;

	let changed = 0;
	for (const ids of chunk(paperIds)) {
		const selected = and(eq(papers.projectId, params.id), inArray(papers.id, ids));
		if (action === 'delete') {
			const rows = await db.select({ id: papers.id }).from(papers).where(selected);
			await deletePaperFiles(rows.map((r) => r.id));
			await db.delete(papers).where(selected);
			changed += rows.length;
		} else {
			const isRelevant = action === 'unscreen' ? null : action === 'include';
			const rows = await db
				.update(papers)
				.set({
					isRelevant,
					relevanceSource: isRelevant === null ? null : 'manual',
					relevanceConfidence: null
				})
				.where(selected)
				.returning({ id: papers.id });
			changed += rows.length;
		}
	}
	return json({ changed });
};
