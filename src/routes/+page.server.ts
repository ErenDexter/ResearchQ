import { and, count, countDistinct, desc, eq, isNotNull, isNull, or } from 'drizzle-orm';
import { db } from '$lib/server/db';
import {
	paperAuthors,
	paperFiles,
	paperJournals,
	papers,
	projectKeywords,
	searchJobs
} from '$lib/server/db/schema';
import { getDownloadOverview } from '$lib/server/download-queue';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ parent }) => {
	const { currentProjectId } = await parent();
	const projectId = currentProjectId ?? '';

	// Everything on the dashboard is scoped to the project selected in the sidebar.
	const inProject = eq(papers.projectId, projectId);
	const included = and(inProject, eq(papers.isRelevant, true));

	const [byDecision, [{ venues }], [{ authors }], [{ keywords }], byFile, recentJobs, recentPapers, downloads] =
		await Promise.all([
			db
				.select({ isRelevant: papers.isRelevant, n: count() })
				.from(papers)
				.where(inProject)
				.groupBy(papers.isRelevant),
			db
				.select({ venues: countDistinct(paperJournals.journalId) })
				.from(paperJournals)
				.innerJoin(papers, eq(papers.id, paperJournals.paperId))
				.where(inProject),
			db
				.select({ authors: countDistinct(paperAuthors.authorId) })
				.from(paperAuthors)
				.innerJoin(papers, eq(papers.id, paperAuthors.paperId))
				.where(inProject),
			db
				.select({ keywords: count() })
				.from(projectKeywords)
				.where(eq(projectKeywords.projectId, projectId)),
			db
				.select({ status: paperFiles.status, isRelevant: papers.isRelevant, n: count() })
				.from(paperFiles)
				.innerJoin(papers, eq(papers.id, paperFiles.paperId))
				.where(eq(paperFiles.projectId, projectId))
				.groupBy(paperFiles.status, papers.isRelevant),
			db
				.select()
				.from(searchJobs)
				.where(eq(searchJobs.projectId, projectId))
				.orderBy(desc(searchJobs.createdAt), desc(searchJobs.round))
				.limit(4),
			db
				.select({
					id: papers.id,
					title: papers.title,
					publicationYear: papers.publicationYear,
					journalName: papers.journalName
				})
				.from(papers)
				.where(included)
				.orderBy(desc(papers.createdAt), papers.id)
				.limit(6),
			getDownloadOverview(projectId, 'included')
		]);

	const decided = (value: boolean | null) =>
		byDecision.find((r) => r.isRelevant === value)?.n ?? 0;
	const stats = {
		included: decided(true),
		unscreened: decided(null),
		excluded: decided(false),
		pdfs: byFile.filter((f) => f.status === 'downloaded').reduce((sum, f) => sum + f.n, 0),
		includedWithPdf: byFile.find((f) => f.status === 'downloaded' && f.isRelevant)?.n ?? 0,
		pdfsToGet: downloads.missing,
		venues,
		authors,
		keywords
	};

	// Until something is included, show the years of everything not excluded.
	const chartScope =
		stats.included > 0
			? included
			: and(inProject, or(isNull(papers.isRelevant), eq(papers.isRelevant, true)));
	const byYear = await db
		.select({ year: papers.publicationYear, count: count() })
		.from(papers)
		.where(and(chartScope, isNotNull(papers.publicationYear)))
		.groupBy(papers.publicationYear)
		.orderBy(papers.publicationYear);

	return { stats, recentJobs, recentPapers, byYear };
};
