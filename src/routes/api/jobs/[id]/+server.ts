import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { isFinished } from '$lib/search-jobs';
import { db } from '$lib/server/db';
import { searchJobs } from '$lib/server/db/schema';
import { continueJob, jobQueue } from '$lib/server/job-queue';
import { isAiAvailable } from '$lib/server/settings';
import { asSpendingCapError, assertRoomForAi } from '$lib/server/spending';
import type { RequestHandler } from './$types';

async function findJob(id: string) {
	const [job] = await db.select().from(searchJobs).where(eq(searchJobs.id, id)).limit(1);
	return job ?? null;
}

const notFound = () => json({ error: 'Job not found' }, { status: 404 });

export const GET: RequestHandler = async ({ params }) => {
	const job = await findJob(params.id);
	return job ? json(job) : notFound();
};

/**
 * Retries or resumes a job from its last completed phase.
 * Body (optional): { "withoutAi": true } finishes it without AI screening.
 */
export const POST: RequestHandler = async ({ params, request }) => {
	const job = await findJob(params.id);
	if (!job) return notFound();
	if (job.status === 'completed') {
		return json({ error: 'Completed jobs cannot be retried' }, { status: 400 });
	}
	if (jobQueue.has(job.id)) {
		return json({ error: 'Job is already queued or running' }, { status: 409 });
	}
	const { withoutAi } = await request.json().catch(() => ({}));
	if (job.screeningMode === 'ai' && !withoutAi && (await isAiAvailable())) {
		try {
			await assertRoomForAi();
		} catch (err) {
			const cap = asSpendingCapError(err);
			if (cap) return json({ error: cap.message }, { status: 409 });
			throw err;
		}
	}

	const updated = await continueJob(job.id, { withoutAi: !!withoutAi });
	return json(updated);
};

/** Stops a waiting or running job. What it stored so far is kept, and it can be resumed. */
export const DELETE: RequestHandler = async ({ params }) => {
	const job = await findJob(params.id);
	if (!job) return notFound();
	if (isFinished(job.status)) {
		return json({ error: 'This job has already finished' }, { status: 409 });
	}
	if (!(await jobQueue.stop(job.id))) {
		return json({ error: 'This job is not running' }, { status: 409 });
	}
	return json(await findJob(params.id));
};
