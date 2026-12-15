/**
 * Background Job Runner — Resilient Step-wise Pipeline
 *
 * Each phase is independently resumable:
 * 1. Search OpenAlex → cache results in jobWorksCache
 * 2. Store papers → reads from cache, marks each as stored
 * 3. Filter relevance → processes papers where isRelevant IS NULL
 * 4. Extract metadata → processes papers where summary IS NULL
 * 5. Smart keyword filtering → idempotent (upsert)
 *
 * On failure, completedPhases tracks which phases finished.
 * On retry, completed phases are skipped entirely and unfinished phases only
 * process the papers they have not handled yet.
 *
 * AI is optional. Phases 3–5 run only when the search asks for AI screening and
 * a provider is configured; otherwise the job finishes after phase 2 and its
 * papers wait for a person to screen them.
 *
 * Reaching the spending cap stops a job at the call that would have gone over it.
 * Every result is saved as soon as it has been paid for, so nothing is lost and
 * nothing is paid for twice when the job continues.
 *
 * A search can also follow reference lists: each further round is its own job
 * (type "follow_references"), created when the previous one finishes, so every
 * round is logged, resumable and can be stopped like any other search.
 */

import { db } from './db';
import {
	searchJobs,
	papers,
	authors,
	paperAuthors,
	keywords,
	paperKeywords,
	projectKeywords,
	journals,
	paperJournals,
	analysisTags,
	searchCursors,
	jobWorksCache
} from './db/schema';
import { eq, and, or, isNull, isNotNull, count, type SQL } from 'drizzle-orm';
import {
	searchByJournal,
	searchByAuthorOnly,
	searchByTopic,
	searchCitationsForward,
	searchCitationsBackward,
	searchRelatedWorks,
	searchByDatabase,
	searchKeepingPartial,
	withLimits,
	resolvePublisher,
	reconstructAbstract,
	getPaperUrl,
	type OpenAlexWork
} from './openalex';
import { accessCondition } from './paper-filters';
import {
	filterRelevance,
	extractMetadata,
	classifyAnalysisFramework,
	evaluateKeywordRelevance,
	type PaperInput
} from './gemini';
import { loadPromptContext } from './project-context';
import { findLinkedWorks } from './follow-references';
import { describeAiError } from './llm';
import { isAiAvailable } from './settings';
import { asSpendingCapError, assertRoomForAi, spendingFor, type SpendingCapError } from './spending';
import type { FollowDirection } from '$lib/settings';
import {
	SEARCH_TYPES,
	type FollowStart,
	type ScreeningMode,
	type SearchType
} from '$lib/search-jobs';

/** Pauses between LLM calls to stay under provider rate limits (tests set these to 0). */
export const pipelineDelays = {
	betweenFilterBatchesMs: 1000,
	betweenExtractionsMs: 500
};

const EXTRACTION_WORKERS = 4;
const MAX_FAILURES_IN_A_ROW = 5;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Search types whose query may be left empty (topic falls back to the project keywords). */
export const OPTIONAL_QUERY_TYPES: readonly SearchType[] = ['topic', 'follow_references'];

/** Whether a search needs the project's keywords to run. */
export function usesProjectKeywords(type: string, query: string): boolean {
	return (
		type === 'journal' ||
		type === 'database' ||
		(type === 'topic' && parseTopicTerms(query).length === 0)
	);
}

// ─── Stopping ──────────────────────────────────────────────────────

const stopRequests = new Set<string>();

class JobStoppedError extends Error {}

/** Asks a running job to stop at its next safe point. Everything stored so far is kept. */
export function requestStop(jobId: string): void {
	stopRequests.add(jobId);
}

/** Takes back a stop that hasn't happened yet, e.g. when someone pauses and continues at once. */
export function withdrawStop(jobId: string): void {
	stopRequests.delete(jobId);
}

function throwIfStopped(jobId: string): void {
	if (stopRequests.has(jobId)) throw new JobStoppedError();
}

/**
 * Splits a free-text topic query into search terms. Commas, semicolons and
 * new lines separate terms; a query without separators is one term.
 */
export function parseTopicTerms(query: string): string[] {
	return query
		.split(/[,;\n]/)
		.map((t) => t.trim())
		.filter(Boolean);
}

// ─── Prefixed logger ──────────────────────────────────────────────

function log(jobId: string, ...args: unknown[]) {
	console.log(`[job:${jobId.slice(0, 8)}]`, ...args);
}

function logWarn(jobId: string, ...args: unknown[]) {
	console.warn(`[job:${jobId.slice(0, 8)}]`, ...args);
}

function logError(jobId: string, ...args: unknown[]) {
	console.error(`[job:${jobId.slice(0, 8)}]`, ...args);
}

function errorMessage(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

// ─── Checkpoint helpers ───────────────────────────────────────────

function getCompletedPhases(raw: string | null): Set<string> {
	if (!raw) return new Set();
	try {
		return new Set(JSON.parse(raw));
	} catch {
		return new Set();
	}
}

async function markPhaseComplete(jobId: string, phase: string, current: Set<string>) {
	current.add(phase);
	await db
		.update(searchJobs)
		.set({
			completedPhases: JSON.stringify([...current])
		})
		.where(eq(searchJobs.id, jobId));
}

async function countPapers(where: SQL | undefined): Promise<number> {
	const [row] = await db.select({ n: count() }).from(papers).where(where);
	return row?.n ?? 0;
}

// ─── Load project keywords from DB ───────────────────────────────

async function getProjectKeywords(projectId: string): Promise<string[]> {
	const rows = await db
		.select({ term: keywords.term })
		.from(projectKeywords)
		.innerJoin(keywords, eq(projectKeywords.keywordId, keywords.id))
		.where(eq(projectKeywords.projectId, projectId));
	return rows.map((r) => r.term);
}

// ─── Update job status ─────────────────────────────────────────────

async function updateJob(
	jobId: string,
	updates: Partial<{
		status: string;
		totalFound: number;
		relevantCount: number;
		progressPct: number;
		error: string | null;
		notice: string | null;
		completedAt: string;
		lastPhase: string;
		statusMessage: string;
		stopReason: string | null;
	}>
) {
	await db.update(searchJobs).set(updates).where(eq(searchJobs.id, jobId));
}

// ─── Upsert an author ──────────────────────────────────────────────

async function upsertAuthor(
	name: string,
	openalexId: string,
	orcid: string | null,
	affiliation: string | null
): Promise<string> {
	const existing = await db
		.select({ id: authors.id })
		.from(authors)
		.where(eq(authors.openalexId, openalexId))
		.limit(1);

	if (existing.length > 0) return existing[0].id;

	const id = crypto.randomUUID();
	await db.insert(authors).values({ id, name, openalexId, orcid, affiliation });
	return id;
}

// ─── Upsert a keyword ──────────────────────────────────────────────

async function upsertKeyword(term: string, isBase: boolean = false): Promise<string> {
	const normalized = term.toLowerCase().trim();
	await db
		.insert(keywords)
		.values({ term: normalized, isBaseKeyword: isBase })
		.onConflictDoNothing({ target: keywords.term });

	const [row] = await db
		.select({ id: keywords.id })
		.from(keywords)
		.where(eq(keywords.term, normalized))
		.limit(1);
	return row.id;
}

// ─── Store a paper and its relations ────────────────────────────────

async function findPaperInProject(projectId: string, openalexId: string) {
	const [existing] = await db
		.select({ id: papers.id })
		.from(papers)
		.where(and(eq(papers.projectId, projectId), eq(papers.openalexId, openalexId)))
		.limit(1);
	return existing ?? null;
}

async function storePaper(
	work: OpenAlexWork,
	jobId: string,
	projectId: string,
	sourceType: string,
	journalId: string | null
) {
	const openalexId = work.id;

	// Skip papers with no title
	if (!work.title || work.title.trim() === '') {
		log(jobId, `  skip: no title (${openalexId})`);
		return null;
	}

	// Papers are unique per project — the same work may live in several projects.
	const existing = await findPaperInProject(projectId, openalexId);
	if (existing) return existing.id;

	const paperId = crypto.randomUUID();
	const abstract = reconstructAbstract(work.abstract_inverted_index);
	const doi = work.doi?.replace('https://doi.org/', '') || null;
	const source = work.primary_location?.source;
	const journalName = source?.display_name || null;

	await db.insert(papers).values({
		id: paperId,
		projectId,
		title: work.title,
		doi,
		openalexId,
		abstract,
		publicationYear: work.publication_year,
		paperUrl: getPaperUrl(work),
		sourceType,
		searchJobId: jobId,
		journalName,
		citedByCount: work.cited_by_count || 0,
		linkCount: (work as { link_count?: number }).link_count ?? null,
		workType: work.type ?? null,
		oaStatus: work.open_access?.oa_status ?? null,
		license: work.best_oa_location?.license ?? null,
		pdfUrl: work.best_oa_location?.pdf_url ?? null,
		hasOpenalexPdf: work.has_content?.pdf ?? false,
		referencedWorks: JSON.stringify(work.referenced_works ?? [])
	});

	// Auto-create journal record from source if not already provided
	if (!journalId && source?.id && source?.display_name) {
		const existingJ = await db
			.select({ id: journals.id })
			.from(journals)
			.where(eq(journals.openalexId, source.id))
			.limit(1);

		if (existingJ.length > 0) {
			journalId = existingJ[0].id;
		} else {
			journalId = crypto.randomUUID();
			await db.insert(journals).values({
				id: journalId,
				name: source.display_name,
				issn: source.issn_l || null,
				openalexId: source.id,
				type: source.type || 'journal',
				publisher: source.host_organization_name || null
			});
		}
	}

	// Store author relationships (position = byline order)
	for (const [position, authorship] of work.authorships.entries()) {
		const authorId = await upsertAuthor(
			authorship.author.display_name,
			authorship.author.id,
			authorship.author.orcid,
			authorship.institutions?.[0]?.display_name || null
		);
		await db.insert(paperAuthors).values({ paperId, authorId, position }).onConflictDoNothing();
	}

	// Store paper-keyword relationships from OpenAlex keywords
	for (const kw of work.keywords || []) {
		if (!kw.display_name) continue;
		const keywordId = await upsertKeyword(kw.display_name);
		await db.insert(paperKeywords).values({ paperId, keywordId }).onConflictDoNothing();
	}

	// Store journal relationship
	if (journalId) {
		await db.insert(paperJournals).values({ paperId, journalId }).onConflictDoNothing();
	}

	return paperId;
}

/** Keeps the works a search found until they are stored, so they survive a restart. */
async function cacheWorks(jobId: string, works: OpenAlexWork[]): Promise<void> {
	const cached = await db
		.select({ openalexId: jobWorksCache.openalexId })
		.from(jobWorksCache)
		.where(eq(jobWorksCache.jobId, jobId));
	const known = new Set(cached.map((c) => c.openalexId));
	for (const work of works) {
		if (known.has(work.id)) continue;
		known.add(work.id);
		await db
			.insert(jobWorksCache)
			.values({ jobId, openalexId: work.id, workData: JSON.stringify(work) });
	}
}

/** Adds the cached works that aren't stored yet to the project. */
async function storeCachedWorks(
	jobId: string,
	projectId: string,
	sourceType: string,
	journalId: string | null
): Promise<void> {
	// Get unstored works from cache
	const unstoredWorks = await db
		.select({
			id: jobWorksCache.id,
			openalexId: jobWorksCache.openalexId,
			workData: jobWorksCache.workData
		})
		.from(jobWorksCache)
		.where(and(eq(jobWorksCache.jobId, jobId), eq(jobWorksCache.stored, false)));

	const [{ n: totalCached }] = await db
		.select({ n: count() })
		.from(jobWorksCache)
		.where(eq(jobWorksCache.jobId, jobId));
	const alreadyStored = totalCached - unstoredWorks.length;

	log(
		jobId,
		`── Phase 2: Storing papers (${unstoredWorks.length} remaining, ${alreadyStored} already stored) ──`
	);

	let newCount = 0;
	let dupCount = 0;

	for (let wi = 0; wi < unstoredWorks.length; wi++) {
		throwIfStopped(jobId);
		const cached = unstoredWorks[wi];
		const work: OpenAlexWork = JSON.parse(cached.workData);

		if (await findPaperInProject(projectId, work.id)) {
			dupCount++;
		} else {
			const paperId = await storePaper(work, jobId, projectId, sourceType, journalId);
			if (paperId) newCount++;
		}

		// Mark as stored in cache (survives crash)
		await db.update(jobWorksCache).set({ stored: true }).where(eq(jobWorksCache.id, cached.id));

		if (wi % 5 === 0 || wi === unstoredWorks.length - 1) {
			const storeProgress = 20 + ((alreadyStored + wi + 1) / totalCached) * 20;
			await updateJob(jobId, {
				progressPct: Math.min(storeProgress, 40),
				statusMessage: `Storing: "${work.title?.slice(0, 60) || '(untitled)'}..." (${alreadyStored + wi + 1}/${totalCached}) — ${newCount} new, ${dupCount} already in project`
			});
		}
	}

	log(jobId, `  ✓ Phase 2 complete: ${newCount} new, ${dupCount} already in project`);
}

// ─── Main job pipeline (resilient, step-wise) ─────────────────────

/** Runs a job to its end. Returns the follow-up job to queue next, if it created one. */
export async function runSearchJob(jobId: string): Promise<string | null> {
	const [job] = await db
		.select({ projectId: searchJobs.projectId })
		.from(searchJobs)
		.where(eq(searchJobs.id, jobId))
		.limit(1);
	return spendingFor({ jobId, projectId: job?.projectId }, () => runJob(jobId));
}

async function runJob(jobId: string): Promise<string | null> {
	const startTime = Date.now();
	let usingAi = false;
	let nextJobId: string | null = null;

	try {
		const job = await db.select().from(searchJobs).where(eq(searchJobs.id, jobId)).limit(1);
		if (!job.length) throw new Error(`Job ${jobId} not found`);

		const {
			type,
			query,
			projectId,
			dateFrom,
			dateTo,
			maxResults: topicCap,
			openAccessOnly,
			titleAbstractOnly
		} = job[0];
		if (!projectId) throw new Error('Job has no project associated');
		if (type !== 'ai_screening' && !(SEARCH_TYPES as readonly string[]).includes(type)) {
			throw new Error(`Unsupported search type "${type}"`);
		}

		// Decided at the start of every run, so a retry picks up changed settings.
		const wantedScreening = (job[0].screeningMode ??
			(job[0].skipRelevanceFilter ? 'include_all' : 'ai')) as ScreeningMode;
		const aiAvailable = await isAiAvailable();
		const screening: ScreeningMode =
			wantedScreening === 'ai' && !aiAvailable ? 'none' : wantedScreening;
		const notices: string[] = [];
		const limits = { openAccessOnly, dateFrom, dateTo };
		let noResultsMessage =
			openAccessOnly || dateFrom || dateTo
				? 'No papers found within this search’s limits.'
				: 'No papers found.';

		// A screening run covers the project's papers; a search covers the papers it found.
		const inScope =
			type === 'ai_screening'
				? and(eq(papers.projectId, projectId), openAccessOnly ? accessCondition('open') : undefined)
				: eq(papers.searchJobId, jobId);

		// A retry starts clean: what went wrong last time no longer applies.
		await updateJob(jobId, { error: null, notice: null, stopReason: null });

		const completed = getCompletedPhases(job[0].completedPhases);
		const isResume = completed.size > 0;

		// Don't start what the spending cap would stop straight away.
		if (screening === 'ai' && !completed.has('extract')) await assertRoomForAi();

		log(
			jobId,
			`▶ ${isResume ? 'Resuming' : 'Starting'} job: type=${type}, query="${query}"${isResume ? ` (completed: ${[...completed].join(', ')})` : ''}`
		);

		// Load project context
		const promptCtx = await loadPromptContext(projectId);
		const keywordTerms = await getProjectKeywords(projectId);
		log(
			jobId,
			`  project="${promptCtx.projectName}", ${keywordTerms.length} keywords, ${promptCtx.dimensions.length} dimensions`
		);

		const topicTerms = type === 'topic' ? parseTopicTerms(query) : [];
		if (usesProjectKeywords(type, query) && keywordTerms.length === 0) {
			throw new Error(
				'This search uses the project’s keywords, and there are none yet. Add some on the Keywords page, then retry.'
			);
		}

		const dateRangeLabel = dateFrom || dateTo ? ` [${dateFrom || '...'} → ${dateTo || '...'}]` : '';
		let journalId: string | null = null;

		// ════════════════════════════════════════════════════════════
		// PHASE 1: Search OpenAlex → cache in jobWorksCache
		// ════════════════════════════════════════════════════════════
		if (type === 'ai_screening') {
			const waiting = await countPapers(and(inScope, isNull(papers.isRelevant)));
			await updateJob(jobId, { status: 'filtering', totalFound: waiting, error: null });
		} else if (!completed.has('search')) {
			log(jobId, `── Phase 1: Searching OpenAlex (strategy: ${type}) ──`);
			await updateJob(jobId, {
				status: 'searching',
				progressPct: 5,
				lastPhase: 'searching',
				error: null,
				statusMessage: `Searching OpenAlex${dateRangeLabel}…`
			});

			let works: OpenAlexWork[] = [];
			// Database cursors are only persisted once the works they produced are cached,
			// so a crash in between re-fetches the page instead of skipping it.
			let saveCursors: (() => Promise<void>) | null = null;

			// Searches whose pages are the results. The other kinds pick from what they fetch,
			// so a part of it would not be an answer.
			const keepPartial = async <T>(search: () => Promise<T>): Promise<T> => {
				const outcome = await searchKeepingPartial(search);
				if (outcome.error === null) return (outcome as { result: T }).result;
				const { partial, error } = outcome as { partial: OpenAlexWork[]; error: unknown };
				if (partial.length > 0) {
					log(jobId, `  search broke off; keeping the ${partial.length} papers it had found`);
					await cacheWorks(jobId, partial);
					await storeCachedWorks(jobId, projectId, `${type}_search`, journalId);
					await updateJob(jobId, { totalFound: partial.length });
				}
				throw error;
			};

			if (type === 'journal') {
				log(jobId, `  resolving journal: "${query}"`);
				const result = await keepPartial(() => searchByJournal(query, keywordTerms, limits));
				works = result.works;
				if (result.source) {
					log(jobId, `  resolved to: "${result.source.display_name}" (${result.source.id})`);
					const existingJournal = await db
						.select({ id: journals.id })
						.from(journals)
						.where(eq(journals.openalexId, result.source.id))
						.limit(1);
					if (existingJournal.length > 0) {
						journalId = existingJournal[0].id;
					} else {
						journalId = crypto.randomUUID();
						await db.insert(journals).values({
							id: journalId,
							name: result.source.display_name,
							issn: result.source.issn_l,
							openalexId: result.source.id,
							type: result.source.type || 'journal',
							publisher: result.source.host_organization_name || null
						});
					}
				} else {
					logWarn(jobId, `  journal not found: "${query}"`);
					noResultsMessage = `OpenAlex has no journal called “${query}”. Check the spelling.`;
				}
			} else if (type === 'author') {
				log(jobId, `  resolving author: "${query}"`);
				const result = await searchByAuthorOnly(query, keywordTerms, limits);
				works = result.works;
				if (result.author) {
					log(jobId, `  resolved to: "${result.author.display_name}", ${works.length} candidates`);
					await upsertAuthor(
						result.author.display_name,
						result.author.id,
						result.author.orcid,
						result.author.last_known_institutions?.[0]?.display_name || null
					);
				} else {
					logWarn(jobId, `  author not found: "${query}"`);
					noResultsMessage = `OpenAlex has no author called “${query}”. Check the spelling.`;
				}
			} else if (type === 'topic') {
				const terms = topicTerms.length > 0 ? topicTerms : keywordTerms;
				log(
					jobId,
					`  topic search with ${terms.length} ${topicTerms.length > 0 ? 'query terms' : 'project keywords'}`
				);
				works = await keepPartial(() =>
					searchByTopic(terms, {
						...limits,
						maxResultsPerQuery: topicCap ?? undefined,
						titleAbstractOnly
					})
				);
			} else if (type === 'citation_forward') {
				works = await keepPartial(() => searchCitationsForward(query, limits));
			} else if (type === 'citation_backward') {
				works = await keepPartial(() => searchCitationsBackward(query, limits));
			} else if (type === 'related') {
				works = await searchRelatedWorks(query, limits);
			} else if (type === 'follow_references') {
				const minLinks = job[0].followMinLinks ?? 2;
				const found = await findLinkedWorks({
					projectId,
					start: query as FollowStart,
					direction: job[0].followDirection as FollowDirection,
					limit: job[0].followPerRound ?? 100,
					minLinks,
					...limits
				});
				works = found.works;
				log(
					jobId,
					`  ${found.startingPapers} starting papers link to ${found.candidates} papers outside the project; taking ${works.length}`
				);
				noResultsMessage =
					found.startingPapers === 0
						? 'There are no papers to start from yet. Include some papers first.'
						: `None of the ${found.candidates} linked papers is new, linked to at least ${minLinks} of yours and within this search’s filters.`;
			} else if (type === 'database') {
				const maxResults = job[0].maxResults || 200;
				log(jobId, `  resolving publisher: "${query}" (max ${maxResults})`);
				const publisher = await resolvePublisher(query);
				if (publisher) {
					const publisherId = publisher.id.replace('https://openalex.org/', '');
					log(jobId, `  resolved to: "${publisher.display_name}" (${publisherId})`);
					// A position only makes sense in the results it came from, so searches with
					// different limits each keep their own.
					const cursorOwner = withLimits(publisherId, limits);
					// Load saved cursors — only use them if at least one batch has more results.
					// If ALL are exhausted, clear them and start fresh (keywords may have changed).
					let savedCursorRows = await db
						.select()
						.from(searchCursors)
						.where(
							and(
								eq(searchCursors.projectId, projectId),
								eq(searchCursors.publisherId, cursorOwner)
							)
						);

					let batchCursors: { searchQuery: string; nextCursor: string | null }[] | undefined;

					if (savedCursorRows.length > 0) {
						const hasResumable = savedCursorRows.some((r) => r.nextCursor !== null);
						if (hasResumable) {
							batchCursors = savedCursorRows.map((r) => ({
								searchQuery: r.searchQuery,
								nextCursor: r.nextCursor
							}));
							const resumable = savedCursorRows.filter((r) => r.nextCursor !== null).length;
							const prevTotal = savedCursorRows.reduce((sum, r) => sum + (r.totalFetched || 0), 0);
							log(
								jobId,
								`  resuming: ${resumable}/${savedCursorRows.length} batches have more results (${prevTotal} previously fetched)`
							);
						} else {
							log(
								jobId,
								`  all ${savedCursorRows.length} previous cursors exhausted — clearing stale cursors, starting fresh`
							);
							await db
								.delete(searchCursors)
								.where(
									and(
										eq(searchCursors.projectId, projectId),
										eq(searchCursors.publisherId, cursorOwner)
									)
								);
							savedCursorRows = [];
						}
					}
					const result = await keepPartial(() =>
						searchByDatabase(publisherId, keywordTerms, maxResults, batchCursors, limits)
					);
					works = result.works;
					saveCursors = async () => {
						for (const bc of result.batchCursors) {
							const existing = savedCursorRows.find((r) => r.searchQuery === bc.searchQuery);
							if (existing) {
								await db
									.update(searchCursors)
									.set({
										nextCursor: bc.nextCursor,
										totalFetched: (existing.totalFetched || 0) + bc.fetched,
										lastJobId: jobId,
										updatedAt: new Date().toISOString()
									})
									.where(eq(searchCursors.id, existing.id));
							} else {
								await db.insert(searchCursors).values({
									projectId,
									publisherId: cursorOwner,
									publisherName: publisher.display_name,
									searchQuery: bc.searchQuery,
									nextCursor: bc.nextCursor,
									totalFetched: bc.fetched,
									lastJobId: jobId
								});
							}
						}
					};
				} else {
					logWarn(jobId, `  publisher not found: "${query}"`);
					noResultsMessage = `OpenAlex has no publisher called “${query}”. Check the spelling.`;
				}
			}

			log(jobId, `  OpenAlex returned ${works.length} works`);
			await updateJob(jobId, { totalFound: works.length, progressPct: 15 });

			if (works.length === 0) {
				await saveCursors?.();
				await updateJob(jobId, {
					status: 'completed',
					progressPct: 100,
					relevantCount: 0,
					completedAt: new Date().toISOString(),
					lastPhase: 'completed',
					statusMessage: noResultsMessage
				});
				return null;
			}

			// Cache works in DB so they survive crashes
			log(jobId, `  caching ${works.length} works in DB...`);
			await cacheWorks(jobId, works);

			await saveCursors?.();
			await markPhaseComplete(jobId, 'search', completed);
			log(jobId, `  ✓ Phase 1 complete: ${works.length} works cached`);
		} else {
			log(jobId, `  ⏭ Phase 1 (Search): already completed, skipping`);
		}

		// ════════════════════════════════════════════════════════════
		// PHASE 2: Store papers from cache → papers table
		// ════════════════════════════════════════════════════════════
		if (type === 'ai_screening') {
			// nothing to store
		} else if (!completed.has('store')) {
			await updateJob(jobId, {
				status: 'searching',
				progressPct: 20,
				lastPhase: 'storing',
				statusMessage: 'Storing papers from cache...'
			});

			await storeCachedWorks(jobId, projectId, `${type}_search`, journalId);
			await markPhaseComplete(jobId, 'store', completed);
		} else {
			log(jobId, `  ⏭ Phase 2 (Store): already completed, skipping`);
		}

		await updateJob(jobId, {
			status: 'filtering',
			progressPct: 40,
			lastPhase: 'filtering',
			statusMessage: 'Screening papers…'
		});

		// ════════════════════════════════════════════════════════════
		// PHASE 3: Filter relevance (only unfiltered papers)
		// ════════════════════════════════════════════════════════════
		if (completed.has('filter')) {
			log(jobId, `  ⏭ Phase 3 (Filter): already completed, skipping`);
		} else if (screening === 'none') {
			log(jobId, `── Phase 3: no AI screening — papers wait for a person ──`);
			const waiting = await countPapers(and(inScope, isNull(papers.isRelevant)));
			if (wantedScreening === 'ai' && waiting > 0) {
				notices.push('AI is off, so these papers are waiting for you to screen them.');
			}
			await updateJob(jobId, {
				relevantCount: await countPapers(and(inScope, eq(papers.isRelevant, true)))
			});
			await markPhaseComplete(jobId, 'filter', completed);
		} else if (screening === 'include_all') {
			log(jobId, `── Phase 3: including everything, as asked ──`);
			await db
				.update(papers)
				.set({ isRelevant: true, relevanceSource: 'auto_include' })
				.where(and(inScope, isNull(papers.isRelevant)));
			const total = await countPapers(inScope);
			await updateJob(jobId, {
				progressPct: 60,
				relevantCount: total,
				statusMessage: `${total} papers included without screening`
			});
			await markPhaseComplete(jobId, 'filter', completed);
		} else {
			usingAi = true;
			const unfilteredPapers = await db
				.select({
					id: papers.id,
					title: papers.title,
					abstract: papers.abstract,
					publicationYear: papers.publicationYear
				})
				.from(papers)
				.where(and(inScope, isNull(papers.isRelevant)));

			const alreadyFiltered = await countPapers(and(inScope, isNotNull(papers.isRelevant)));

			log(
				jobId,
				`── Phase 3: Filtering relevance (${unfilteredPapers.length} remaining, ${alreadyFiltered} already filtered) ──`
			);

			const paperInputs: PaperInput[] = unfilteredPapers.map((p) => ({
				id: p.id,
				title: p.title,
				abstract: p.abstract || '',
				keywords: [],
				publicationYear: p.publicationYear ?? undefined
			}));

			const BATCH_SIZE = 15;
			let relevantCount = await countPapers(and(inScope, eq(papers.isRelevant, true)));
			let fallbackCount = 0;
			const totalBatches = Math.ceil(paperInputs.length / BATCH_SIZE);

			for (let i = 0; i < paperInputs.length; i += BATCH_SIZE) {
				throwIfStopped(jobId);
				const batchNum = Math.floor(i / BATCH_SIZE) + 1;
				const batch = paperInputs.slice(i, i + BATCH_SIZE);

				log(jobId, `  filtering batch ${batchNum}/${totalBatches} (${batch.length} papers)`);

				// API errors propagate: the job fails and a retry resumes with the unscreened papers.
				const results = await filterRelevance(batch, promptCtx);
				for (const result of results) {
					await db
						.update(papers)
						.set({
							isRelevant: result.isRelevant,
							relevanceSource: result.source,
							relevanceConfidence: result.source === 'ai' ? result.confidence : null
						})
						// Never overrule a decision a person made while this batch was being screened.
						.where(and(eq(papers.id, result.id), isNull(papers.isRelevant)));
					if (result.isRelevant) relevantCount++;
					if (result.source === 'ai_fallback') fallbackCount++;
				}

				const batchRelevant = results.filter((r) => r.isRelevant).length;
				const batchFallback = results.filter((r) => r.source === 'ai_fallback').length;
				log(
					jobId,
					`    → ${batchRelevant}/${batch.length} relevant (total: ${relevantCount})${batchFallback ? `, ${batchFallback} kept by default (AI output unusable)` : ''}`
				);

				const progress = 40 + ((i + BATCH_SIZE) / paperInputs.length) * 20;
				await updateJob(jobId, {
					progressPct: Math.min(progress, 60),
					relevantCount,
					statusMessage: `Screened ${Math.min(i + BATCH_SIZE, paperInputs.length)} of ${paperInputs.length} papers — ${relevantCount} included`
				});

				await sleep(pipelineDelays.betweenFilterBatchesMs);
			}

			if (fallbackCount > 0)
				logWarn(
					jobId,
					`  ${fallbackCount} papers were kept by default because the AI output was unusable`
				);
			log(jobId, `  ✓ Phase 3 complete: ${relevantCount} relevant`);
			relevantCount = await countPapers(and(inScope, eq(papers.isRelevant, true)));
			await updateJob(jobId, { relevantCount });
			await markPhaseComplete(jobId, 'filter', completed);
		}

		await updateJob(jobId, {
			status: 'extracting',
			progressPct: 60,
			lastPhase: 'extracting',
			statusMessage: 'Reading details from the included papers…'
		});

		// ════════════════════════════════════════════════════════════
		// PHASE 4: Extract metadata (only unextracted relevant papers)
		// ════════════════════════════════════════════════════════════
		if (!aiAvailable || screening === 'none') {
			log(jobId, `  ⏭ Phase 4 (Extract): needs AI, skipping`);
		} else if (!completed.has('extract')) {
			usingAi = true;
			const unextracted = await db
				.select({
					id: papers.id,
					title: papers.title,
					abstract: papers.abstract,
					publicationYear: papers.publicationYear,
					summary: papers.summary,
					methodologySummary: papers.methodologySummary
				})
				.from(papers)
				.where(
					and(
						inScope,
						eq(papers.isRelevant, true),
						or(isNull(papers.summary), eq(papers.needsDimensions, true))
					)
				);

			const alreadyExtracted = await countPapers(
				and(
					inScope,
					eq(papers.isRelevant, true),
					isNotNull(papers.summary),
					eq(papers.needsDimensions, false)
				)
			);
			const totalToExtract = unextracted.length + alreadyExtracted;

			log(
				jobId,
				`── Phase 4: Extracting metadata (${unextracted.length} remaining, ${alreadyExtracted} already done) ──`
			);

			const allExtractedKeywords: string[] = [];
			let extractedOk = alreadyExtracted;
			let extractedFail = 0;
			let lastError = '';
			let capReached: SpendingCapError | null = null;

			// A few papers at a time. Repeated failures in a row mean the provider is
			// down or refusing us, so stop instead of failing every remaining paper.
			let failuresInARow = 0;
			let nextIndex = 0;
			const extractNext = async () => {
				while (
					nextIndex < unextracted.length &&
					failuresInARow < MAX_FAILURES_IN_A_ROW &&
					!capReached &&
					!stopRequests.has(jobId)
				) {
					const i = nextIndex++;
					const p = unextracted[i];
					const paperInput: PaperInput = {
						id: p.id,
						title: p.title,
						abstract: p.abstract || '',
						keywords: [],
						publicationYear: p.publicationYear ?? undefined
					};
					const position = alreadyExtracted + i + 1;

					log(jobId, `  [${position}] extracting: "${p.title.slice(0, 50)}..."`);

					try {
						// Two calls per paper. The first one's answer is saved before the second is
						// made, so stopping in between never throws away something paid for.
						let known = { summary: p.summary, methodologySummary: p.methodologySummary };
						if (known.summary === null) {
							const metadata = await extractMetadata(paperInput, promptCtx);
							log(
								jobId,
								`    → region="${metadata.focusedRegion}", platform="${metadata.platformDomain}"`
							);
							for (const kw of metadata.extractedKeywords) {
								const kwId = await upsertKeyword(kw, false);
								await db
									.insert(paperKeywords)
									.values({ paperId: p.id, keywordId: kwId })
									.onConflictDoNothing();
							}
							await db
								.update(papers)
								.set({
									summary: metadata.summary,
									methodologySummary: metadata.methodologySummary,
									targetPopulation: metadata.targetPopulation,
									focusedRegion: metadata.focusedRegion,
									platformDomain: metadata.platformDomain,
									needsDimensions: promptCtx.dimensions.length > 0
								})
								.where(eq(papers.id, p.id));
							allExtractedKeywords.push(...metadata.extractedKeywords);
							known = metadata;
						}

						const tags = await classifyAnalysisFramework(
							{
								...paperInput,
								summary: known.summary ?? undefined,
								methodologySummary: known.methodologySummary ?? undefined
							},
							promptCtx
						);
						// Replace (not append) tags so a retried paper never ends up with duplicates.
						await db.delete(analysisTags).where(eq(analysisTags.paperId, p.id));
						for (const [dimension, value] of Object.entries(tags)) {
							if (value) {
								await db.insert(analysisTags).values({ paperId: p.id, dimension, value });
							}
						}
						await db.update(papers).set({ needsDimensions: false }).where(eq(papers.id, p.id));
						extractedOk++;
						failuresInARow = 0;
					} catch (err) {
						capReached ??= asSpendingCapError(err);
						if (capReached) return;
						extractedFail++;
						failuresInARow++;
						lastError = await describeAiError(err);
						logError(jobId, `    ✗ failed: ${lastError}`);
					}

					const progress = 60 + (position / totalToExtract) * 33;
					await updateJob(jobId, {
						progressPct: Math.min(progress, 93),
						statusMessage: `Reading details: ${extractedOk} of ${totalToExtract} papers`
					});

					await sleep(pipelineDelays.betweenExtractionsMs);
				}
			};
			await Promise.all(Array.from({ length: EXTRACTION_WORKERS }, extractNext));
			throwIfStopped(jobId);
			if (capReached) throw capReached;

			log(jobId, `  ✓ Phase 4 complete: ${extractedOk} ok, ${extractedFail} failed`);

			// Phase 4.5: keyword evaluation (inline, part of extract phase)
			if (allExtractedKeywords.length > 0) {
				const uniqueKw = [...new Set(allExtractedKeywords.map((k) => k.toLowerCase().trim()))];
				log(jobId, `  evaluating ${uniqueKw.length} extracted keywords...`);
				await updateJob(jobId, {
					progressPct: 95,
					statusMessage: `Checking ${uniqueKw.length} new keywords…`
				});

				try {
					const kwResults = await evaluateKeywordRelevance(uniqueKw, promptCtx);
					const accepted = kwResults.filter((r) => r.isRelevant && r.score >= 0.6);
					log(
						jobId,
						`  keywords: ${accepted.length} accepted, ${uniqueKw.length - accepted.length} rejected`
					);

					for (const result of accepted) {
						const kwId = await upsertKeyword(result.keyword, false);
						await db
							.insert(projectKeywords)
							.values({
								projectId,
								keywordId: kwId,
								isBaseKeyword: false,
								relevanceScore: result.score
							})
							.onConflictDoUpdate({
								target: [projectKeywords.projectId, projectKeywords.keywordId],
								set: { relevanceScore: result.score }
							});
					}
				} catch (err) {
					logError(jobId, '  keyword evaluation failed:', errorMessage(err));
					if (asSpendingCapError(err)) {
						notices.push(
							'New keywords weren’t checked, because your spending cap was reached at the very end.'
						);
					}
				}
			}

			if (extractedFail > 0) {
				// Leave the phase open so a retry processes only the papers that failed.
				throw new Error(
					`Couldn’t read details for ${extractedFail} of ${unextracted.length} papers. ${lastError} Retry to continue with the remaining papers.`
				);
			}

			await markPhaseComplete(jobId, 'extract', completed);
		} else {
			log(jobId, `  ⏭ Phase 4 (Extract): already completed, skipping`);
		}

		// ════════════════════════════════════════════════════════════
		// PHASE 5: Complete — clean up cache
		// ════════════════════════════════════════════════════════════
		const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
		const totalPapers = await countPapers(inScope);
		const relevantCount = await countPapers(and(inScope, eq(papers.isRelevant, true)));

		// The next round exists before this one counts as finished, so nothing
		// waiting for the reference following can mistake a crash here for its end.
		if (job[0].followRounds > 0) {
			if (type === 'follow_references' && screening === 'ai' && relevantCount === 0) {
				notices.push('Stopped following references here: this round added nothing relevant.');
			} else {
				nextJobId = await createFollowRound(job[0], screening);
			}
		}

		// Clean up the works cache
		await db.delete(jobWorksCache).where(eq(jobWorksCache.jobId, jobId));

		await updateJob(jobId, {
			status: 'completed',
			progressPct: 100,
			relevantCount,
			completedAt: new Date().toISOString(),
			lastPhase: 'completed',
			notice: notices.length > 0 ? notices.join(' ') : null,
			statusMessage:
				type === 'ai_screening'
					? `${relevantCount} of the project’s ${totalPapers} papers are included`
					: screening === 'ai'
						? `${totalPapers} new papers, ${relevantCount} included`
						: `${totalPapers} new papers`
		});

		log(jobId, `✓ Job complete in ${elapsed}s — ${totalPapers} papers, ${relevantCount} relevant`);
		return nextJobId;
	} catch (err) {
		const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
		const completedAt = new Date().toISOString();
		if (err instanceof JobStoppedError) {
			log(jobId, `■ Stopped after ${elapsed}s`);
			await updateJob(jobId, {
				status: 'stopped',
				statusMessage: 'Stopped. Papers stored so far are kept, and you can resume from here.',
				completedAt
			});
			return null;
		}

		const cap = asSpendingCapError(err);
		if (cap) {
			log(jobId, `■ Stopped at the spending cap after ${elapsed}s`);
			await updateJob(jobId, {
				status: 'stopped',
				stopReason: 'cap',
				statusMessage: `${cap.summary} Everything found so far is saved, and you can continue from here.`,
				completedAt
			});
			return null;
		}

		const message = usingAi ? await describeAiError(err) : errorMessage(err);
		logError(jobId, `✗ Job failed after ${elapsed}s:`, message);
		if (err instanceof Error && err.stack) logError(jobId, err.stack);
		await updateJob(jobId, { status: 'failed', error: message, completedAt });
		return null;
	} finally {
		stopRequests.delete(jobId);
	}
}

/** Creates (once) the job for the next round of reference following. */
async function createFollowRound(
	job: typeof searchJobs.$inferSelect,
	screening: ScreeningMode
): Promise<string> {
	const [existing] = await db
		.select({ id: searchJobs.id })
		.from(searchJobs)
		.where(eq(searchJobs.parentJobId, job.id))
		.limit(1);
	if (existing) return existing.id;

	const id = crypto.randomUUID();
	const start: FollowStart = screening === 'none' ? 'not_excluded' : 'included';
	await db.insert(searchJobs).values({
		id,
		projectId: job.projectId,
		type: 'follow_references',
		query: job.type === 'follow_references' ? job.query : start,
		parentJobId: job.id,
		round: job.round + 1,
		followRounds: job.followRounds - 1,
		followDirection: job.followDirection,
		followPerRound: job.followPerRound,
		followMinLinks: job.followMinLinks,
		screeningMode: job.screeningMode,
		skipRelevanceFilter: job.skipRelevanceFilter,
		openAccessOnly: job.openAccessOnly,
		dateFrom: job.dateFrom,
		dateTo: job.dateTo
	});
	return id;
}
