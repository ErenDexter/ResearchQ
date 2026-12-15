import { json } from '@sveltejs/kit';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { DOWNLOAD_SCOPES, type DownloadScope } from '$lib/downloads';
import { db } from '$lib/server/db';
import { chunk } from '$lib/server/db/helpers';
import { papers } from '$lib/server/db/schema';
import { downloadQueue, getDownloadOverview, listMissing } from '$lib/server/download-queue';
import type { RequestHandler } from './$types';

const scopeOf = (url: URL): DownloadScope => {
	const scope = url.searchParams.get('scope') as DownloadScope;
	return DOWNLOAD_SCOPES.includes(scope) ? scope : 'included';
};

/** Progress, and what a batch with the given scope would still have to download. */
export const GET: RequestHandler = async ({ params, url }) =>
	json(await getDownloadOverview(params.id, scopeOf(url)));

const bodySchema = z.union([
	z.object({ paperIds: z.array(z.string()).min(1) }),
	z.object({ scope: z.enum(DOWNLOAD_SCOPES) })
]);

/** Queues the papers given, or every paper in the scope that has no PDF yet. */
export const POST: RequestHandler = async ({ params, url, request }) => {
	const body = bodySchema.safeParse(await request.json().catch(() => null));
	if (!body.success) {
		return json(
			{ error: `Send paperIds, or a scope: ${DOWNLOAD_SCOPES.join(', ')}` },
			{ status: 400 }
		);
	}

	let paperIds: string[] = [];
	if ('scope' in body.data) {
		paperIds = await listMissing(params.id, body.data.scope);
	} else {
		for (const ids of chunk(body.data.paperIds)) {
			const rows = await db
				.select({ id: papers.id })
				.from(papers)
				.where(and(eq(papers.projectId, params.id), inArray(papers.id, ids)));
			paperIds.push(...rows.map((r) => r.id));
		}
	}
	const queued = await downloadQueue.request(paperIds);
	return json({ queued, ...(await getDownloadOverview(params.id, scopeOf(url))) }, { status: 202 });
};

/** Cancels downloads that have not started. */
export const DELETE: RequestHandler = async ({ params, url }) => {
	const cancelled = await downloadQueue.cancel(params.id);
	return json({ cancelled, ...(await getDownloadOverview(params.id, scopeOf(url))) });
};
