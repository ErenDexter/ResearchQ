import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { db } from '$lib/server/db';
import { papers } from '$lib/server/db/schema';
import { asc, count, desc, isNull, sql } from 'drizzle-orm';
import { buildPaperWhere, parsePagination, parsePaperFilters } from '$lib/server/paper-filters';
import { loadPaperFiles } from '$lib/server/paper-library';
import { loadPaperRelations } from '$lib/server/paper-relations';
import { resolveProjectId } from '$lib/server/project-context';

// Papers without a value always sort last, on SQLite and Postgres alike.
const missingLast = (
	column: typeof papers.citedByCount | typeof papers.linkCount | typeof papers.publicationYear
) => [asc(sql`CASE WHEN ${column} IS NULL THEN 1 ELSE 0 END`), desc(column)] as const;

const SORTS = {
	year: () => missingLast(papers.publicationYear),
	cited: () => missingLast(papers.citedByCount),
	links: () => missingLast(papers.linkCount),
	added: () => [desc(papers.createdAt)] as const,
	// Least certain AI decisions first, for checking them.
	uncertain: () =>
		[
			asc(sql`CASE WHEN ${isNull(papers.relevanceConfidence)} THEN 1 ELSE 0 END`),
			asc(papers.relevanceConfidence)
		] as const
};

export const GET: RequestHandler = async ({ url, cookies }) => {
	const { page, limit, offset } = parsePagination(url.searchParams);
	const projectId = await resolveProjectId(url.searchParams.get('projectId'), cookies);
	if (!projectId) {
		return json({
			papers: [],
			total: 0,
			counts: { included: 0, unscreened: 0, excluded: 0 },
			page,
			limit
		});
	}

	const filters = parsePaperFilters(projectId, url.searchParams);
	const where = buildPaperWhere(filters);
	const sort = SORTS[url.searchParams.get('sort') as keyof typeof SORTS] ?? SORTS.year;

	if (url.searchParams.has('idsOnly')) {
		const rows = await db.select({ id: papers.id }).from(papers).where(where);
		return json({ ids: rows.map((r) => r.id) });
	}

	const { screening: _, relevantOnly: __, ...otherFilters } = filters;
	const [paperList, [{ total }], byDecision] = await Promise.all([
		db
			.select()
			.from(papers)
			.where(where)
			.orderBy(...sort(), asc(papers.id))
			.limit(limit)
			.offset(offset),
		db.select({ total: count() }).from(papers).where(where),
		// How many papers each screening tab holds under the other filters.
		db
			.select({ isRelevant: papers.isRelevant, n: count() })
			.from(papers)
			.where(buildPaperWhere(otherFilters))
			.groupBy(papers.isRelevant)
	]);
	const decided = (value: boolean | null) => byDecision.find((r) => r.isRelevant === value)?.n ?? 0;

	const ids = paperList.map((p) => p.id);
	const [relations, files] = await Promise.all([
		loadPaperRelations(ids, { authors: true, keywords: true }),
		loadPaperFiles(ids)
	]);

	return json({
		papers: paperList.map(({ referencedWorks: _, ...paper }) => ({
			...paper,
			authors: (relations.authors.get(paper.id) ?? []).map(({ name, orcid, affiliation }) => ({
				name,
				orcid,
				affiliation
			})),
			keywords: relations.keywords.get(paper.id) ?? [],
			file: files.get(paper.id) ?? null
		})),
		total,
		counts: { included: decided(true), unscreened: decided(null), excluded: decided(false) },
		page,
		limit
	});
};
