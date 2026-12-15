/**
 * Recursive search: finds new papers through the reference lists of papers the
 * project already has.
 *
 * Every candidate is ranked by how many of the project's papers it is linked
 * to, so shared, central work comes first and the search doesn't drift into
 * everything that one paper happens to cite.
 */
import { and, eq, isNotNull, isNull, or } from 'drizzle-orm';
import type { FollowDirection } from '$lib/settings';
import type { FollowStart } from '$lib/search-jobs';
import { db } from './db';
import { papers } from './db/schema';
import { getWorksByIds, getWorksCiting, type OpenAlexWork } from './openalex';

export interface FollowOptions {
	projectId: string;
	start: FollowStart;
	direction: FollowDirection;
	/** Most papers to return. */
	limit: number;
	/** A candidate must be linked to at least this many starting papers. */
	minLinks: number;
	openAccessOnly: boolean;
	dateFrom: string | null;
	dateTo: string | null;
}

export interface LinkedWork extends OpenAlexWork {
	/** Number of starting papers that cite, or are cited by, this work. */
	link_count: number;
}

export interface FollowResult {
	works: LinkedWork[];
	startingPapers: number;
	/** Linked papers outside the project, before the minimum and the limit. */
	candidates: number;
}

async function loadStartingPapers(projectId: string, start: FollowStart) {
	const rows = await db
		.select({
			id: papers.id,
			openalexId: papers.openalexId,
			referencedWorks: papers.referencedWorks
		})
		.from(papers)
		.where(
			and(
				eq(papers.projectId, projectId),
				isNotNull(papers.openalexId),
				start === 'included'
					? eq(papers.isRelevant, true)
					: or(eq(papers.isRelevant, true), isNull(papers.isRelevant))
			)
		);

	// Papers stored by versions that didn't keep reference lists: fetch those once.
	const missing = rows.filter((r) => r.referencedWorks === null);
	if (missing.length > 0) {
		const works = await getWorksByIds(missing.map((r) => r.openalexId!));
		const references = new Map(works.map((w) => [w.id, JSON.stringify(w.referenced_works ?? [])]));
		for (const row of missing) {
			// '[]' for works OpenAlex no longer has, so they aren't looked up every time.
			row.referencedWorks = references.get(row.openalexId!) ?? '[]';
			await db
				.update(papers)
				.set({ referencedWorks: row.referencedWorks })
				.where(eq(papers.id, row.id));
		}
	}

	return rows.map((r) => ({
		openalexId: r.openalexId!,
		references: new Set(JSON.parse(r.referencedWorks!) as string[])
	}));
}

export async function findLinkedWorks(options: FollowOptions): Promise<FollowResult> {
	const starting = await loadStartingPapers(options.projectId, options.start);
	const startingIds = new Set(starting.map((p) => p.openalexId));

	const links = new Map<string, number>();
	const addLinks = (id: string, n: number) => links.set(id, (links.get(id) ?? 0) + n);
	const fetched = new Map<string, OpenAlexWork>();

	if (options.direction !== 'cited_by') {
		for (const paper of starting) for (const id of paper.references) addLinks(id, 1);
	}
	if (options.direction !== 'references') {
		for (const work of await getWorksCiting([...startingIds], 400)) {
			const cites = (work.referenced_works ?? []).filter((id) => startingIds.has(id)).length;
			fetched.set(work.id, work);
			addLinks(work.id, Math.max(1, cites));
		}
	}

	// Includes excluded papers: a paper someone rejected should not come back.
	const known = await db
		.select({ openalexId: papers.openalexId })
		.from(papers)
		.where(eq(papers.projectId, options.projectId));
	for (const { openalexId } of known) if (openalexId) links.delete(openalexId);

	const minLinks = Math.min(options.minLinks, starting.length);
	const ranked = [...links].filter(([, n]) => n >= minLinks).sort((a, b) => b[1] - a[1]);

	const yearFrom = options.dateFrom ? Number(options.dateFrom.slice(0, 4)) : -Infinity;
	const yearTo = options.dateTo ? Number(options.dateTo.slice(0, 4)) : Infinity;
	const wanted = (work: OpenAlexWork) =>
		!!work.title?.trim() &&
		(!options.openAccessOnly || work.open_access?.is_oa === true) &&
		(!options.dateFrom || work.publication_year >= yearFrom) &&
		(!options.dateTo || work.publication_year <= yearTo);

	// Walk down the ranking until enough papers pass the filters, but not forever.
	const works: LinkedWork[] = [];
	const maxExamined = Math.max(options.limit * 5, 200);
	for (
		let i = 0;
		i < Math.min(ranked.length, maxExamined) && works.length < options.limit;
		i += 50
	) {
		const batch = ranked.slice(i, i + 50);
		const missing = batch.map(([id]) => id).filter((id) => !fetched.has(id));
		if (missing.length > 0)
			for (const work of await getWorksByIds(missing)) fetched.set(work.id, work);
		for (const [id, link_count] of batch) {
			const work = fetched.get(id);
			if (work && wanted(work) && works.length < options.limit) works.push({ ...work, link_count });
		}
	}

	return { works, startingPapers: starting.length, candidates: links.size };
}
