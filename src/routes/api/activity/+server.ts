import { json } from '@sveltejs/kit';
import { and, asc, count, eq, notInArray } from 'drizzle-orm';
import { FINISHED_JOB_STATUSES } from '$lib/search-jobs';
import { db } from '$lib/server/db';
import { paperFiles, searchJobs } from '$lib/server/db/schema';
import { resolveProjectId } from '$lib/server/project-context';
import { getSpendingSummary } from '$lib/server/spending';
import type { RequestHandler } from './$types';

/** What is happening right now in a project: the running search, the downloads, and the spending. */
export const GET: RequestHandler = async ({ url, cookies }) => {
	const projectId = await resolveProjectId(url.searchParams.get('projectId'), cookies);
	const downloads = { queued: 0, downloading: 0, downloaded: 0, failed: 0 };
	const spending = await getSpendingSummary();
	if (!projectId) return json({ jobs: [], downloads, spending });

	const [jobs, files] = await Promise.all([
		db
			.select()
			.from(searchJobs)
			.where(
				and(
					eq(searchJobs.projectId, projectId),
					notInArray(searchJobs.status, [...FINISHED_JOB_STATUSES])
				)
			)
			.orderBy(asc(searchJobs.createdAt)),
		db
			.select({ status: paperFiles.status, n: count() })
			.from(paperFiles)
			.where(eq(paperFiles.projectId, projectId))
			.groupBy(paperFiles.status)
	]);
	for (const row of files) downloads[row.status as keyof typeof downloads] = row.n;
	// The running job first, then the waiting ones in order.
	jobs.sort((a, b) => Number(a.status === 'pending') - Number(b.status === 'pending'));
	return json({ jobs, downloads, spending });
};
