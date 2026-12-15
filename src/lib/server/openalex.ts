/**
 * OpenAlex API Service
 * Docs: https://docs.openalex.org
 *
 * Used to discover academic papers via multiple search strategies:
 * journal, author, topic, citation chains, and related works.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { getOpenAlexConfig } from './settings';
import { beginOpenAlexCall } from './spending';

const BASE_URL = 'https://api.openalex.org';
const WORKS_SELECT =
	'id,title,doi,type,publication_year,abstract_inverted_index,authorships,primary_location,keywords,best_oa_location,primary_topic,open_access,has_content,cited_by_count,referenced_works,related_works';

/** List prices. Looking up one work is free; a list costs less than a word search. */
function listPrice(url: string): number {
	const { pathname, searchParams } = new URL(url);
	if (pathname.split('/').length > 2) return 0;
	const searches = searchParams.has('search') || /\.search:/.test(searchParams.get('filter') ?? '');
	return searches ? 0.001 : 0.0001;
}

/** Page size for list requests: the largest OpenAlex supports. */
const PER_PAGE = 100;

async function buildParams(extra: Record<string, string> = {}): Promise<URLSearchParams> {
	const { apiKey, email } = await getOpenAlexConfig();
	const params = new URLSearchParams(extra);
	if (apiKey) params.set('api_key', apiKey);
	if (email) params.set('mailto', email);
	params.set('per_page', String(PER_PAGE));
	return params;
}

/** Retry behaviour for throttled or failing requests (tests set the delay to 0). */
export const openAlexRetry = {
	maxAttempts: 5,
	baseDelayMs: 1000,
	maxWaitMs: 60_000,
	requestTimeoutMs: 60_000
};

/**
 * GETs JSON from OpenAlex. Dropped connections, throttling (429) and server
 * errors are retried, honouring the wait OpenAlex asks for. A wait longer than `maxWaitMs` means
 * the daily budget is spent, so the request fails instead of blocking the job.
 */
async function fetchJson<T>(url: string): Promise<T> {
	const { apiKey } = await getOpenAlexConfig();
	for (let attempt = 1; ; attempt++) {
		const call = await beginOpenAlexCall(apiKey, listPrice(url), 'search');
		let res: Response;
		let body: string;
		try {
			res = await fetch(url, { signal: AbortSignal.timeout(openAlexRetry.requestTimeoutMs) });
			body = await res.text();
		} catch (err) {
			// No usable response: connection dropped, DNS failure or timeout.
			await call.failed(true);
			if (attempt >= openAlexRetry.maxAttempts) {
				const reason = err instanceof Error ? err.message : String(err);
				throw new Error(`Could not reach OpenAlex after ${attempt} attempts: ${reason}`);
			}
			console.warn(`[openalex] no response, retrying (attempt ${attempt})`);
			await sleep(openAlexRetry.baseDelayMs * 2 ** (attempt - 1));
			continue;
		}
		// OpenAlex doesn't charge for requests it refuses.
		await (res.ok ? call.done(res.headers) : call.failed(false));
		if (res.ok) return JSON.parse(body) as T;

		const retryable = res.status === 429 || res.status >= 500;
		const waitMs = retryDelayMs(res, body, attempt);
		if (!retryable || attempt >= openAlexRetry.maxAttempts || waitMs > openAlexRetry.maxWaitMs) {
			throw new OpenAlexError(res.status, await describeFailure(res.status, body), waitMs);
		}
		console.warn(`[openalex] ${res.status}, retrying in ${waitMs} ms (attempt ${attempt})`);
		await sleep(waitMs);
	}
}

/** A request OpenAlex refused, with a message fit to show to the person. */
export class OpenAlexError extends Error {
	constructor(
		readonly status: number,
		message: string,
		/** How long OpenAlex asks us to wait, for 429 responses. */
		readonly retryAfterMs: number
	) {
		super(message);
		this.name = 'OpenAlexError';
	}
}

async function describeFailure(status: number, body: string): Promise<string> {
	let detail = body.slice(0, 300);
	try {
		detail = JSON.parse(body).message || detail;
	} catch {
		// not JSON: use the raw text
	}
	const { apiKey } = await getOpenAlexConfig();
	if (status === 401 || status === 403) {
		return apiKey
			? 'OpenAlex didn’t accept the API key. Check it in Settings, or remove it to search without one.'
			: `OpenAlex needs an API key for this. Add a free one in Settings. (${detail})`;
	}
	if (status === 404) return 'OpenAlex has no paper with this ID.';
	if (status === 429) {
		return apiKey
			? 'Today’s OpenAlex allowance is used up. It resets at midnight UTC; retry then to continue from here.'
			: 'OpenAlex’s daily allowance without a key is used up. Add a free key in Settings for ten times more, then retry.';
	}
	return `OpenAlex ${status}: ${detail}`;
}

function retryDelayMs(res: Response, body: string, attempt: number): number {
	let seconds = Number(res.headers.get('retry-after'));
	if (!seconds) {
		try {
			seconds = Number(JSON.parse(body).retryAfter);
		} catch {
			// no usable hint in the body
		}
	}
	return seconds > 0 ? seconds * 1000 : openAlexRetry.baseDelayMs * 2 ** (attempt - 1);
}

// ─── Types ──────────────────────────────────────────────────────────

export interface OpenAlexWork {
	id: string;
	title: string;
	doi: string | null;
	type?: string;
	publication_year: number;
	abstract_inverted_index: Record<string, number[]> | null;
	authorships: {
		author: { id: string; display_name: string; orcid: string | null };
		institutions: { display_name: string }[];
		author_position: string;
	}[];
	primary_location: {
		source: {
			id: string;
			display_name: string;
			issn_l: string | null;
			type?: string;
			host_organization_name?: string | null;
		} | null;
	} | null;
	keywords: { id: string; display_name: string; score: number }[];
	best_oa_location: {
		pdf_url: string | null;
		landing_page_url: string | null;
		license?: string | null;
	} | null;
	primary_topic: { display_name: string } | null;
	open_access: { is_oa?: boolean; oa_url: string | null; oa_status?: string } | null;
	/** Whether OpenAlex itself holds a copy of the full text. */
	has_content?: { pdf?: boolean } | null;
	cited_by_count?: number;
	referenced_works?: string[];
	related_works?: string[];
}

export interface OpenAlexResponse {
	meta: { count: number; per_page: number; page: number | null; next_cursor?: string | null };
	results: OpenAlexWork[];
}

export interface OpenAlexSource {
	id: string;
	display_name: string;
	issn_l: string | null;
	type?: string; // 'journal', 'conference', 'repository', etc.
	host_organization_name?: string | null; // publisher: 'ACM', 'IEEE', 'Elsevier', etc.
}

export interface OpenAlexAuthor {
	id: string;
	display_name: string;
	orcid: string | null;
	last_known_institutions: { display_name: string }[];
}

export interface OpenAlexPublisher {
	id: string;
	display_name: string;
	alternate_titles: string[];
	country_codes: string[];
	hierarchy_level: number;
	lineage: string[];
	works_count: number;
}

// ─── Reconstruct abstract from inverted index ──────────────────────

export function reconstructAbstract(invertedIndex: Record<string, number[]> | null): string {
	if (!invertedIndex) return '';
	const words: [number, string][] = [];
	for (const [word, positions] of Object.entries(invertedIndex)) {
		for (const pos of positions) {
			words.push([pos, word]);
		}
	}
	words.sort((a, b) => a[0] - b[0]);
	return words.map((w) => w[1]).join(' ');
}

// ─── Resolve journal (source) by name ──────────────────────────────

export async function resolveSource(journalName: string): Promise<OpenAlexSource | null> {
	const params = await buildParams({ search: journalName });
	const url = `${BASE_URL}/sources?${params.toString()}`;
	const data = await fetchJson<{ results: OpenAlexSource[] }>(url);
	if (data.results.length === 0) return null;
	return data.results[0];
}

// ─── Resolve author by name ────────────────────────────────────────

export async function resolveAuthor(authorName: string): Promise<OpenAlexAuthor | null> {
	const params = await buildParams({ search: authorName });
	const url = `${BASE_URL}/authors?${params.toString()}`;
	const data = await fetchJson<{ results: OpenAlexAuthor[] }>(url);
	if (data.results.length === 0) return null;
	return data.results[0];
}

// ─── Resolve publisher by name ────────────────────────────────────

export async function resolvePublisher(publisherName: string): Promise<OpenAlexPublisher | null> {
	const params = await buildParams({ search: publisherName });
	const url = `${BASE_URL}/publishers?${params.toString()}`;
	const data = await fetchJson<{ results: OpenAlexPublisher[] }>(url);
	if (data.results.length === 0) return null;

	// Pick the publisher with the most works — the top-level parent org
	// aggregates all sub-orgs so it always has the highest works_count.
	// E.g. "IEEE" → "Institute of Electrical and Electronics Engineers"
	// (1.4M works) rather than "IEEE Computer Society" (82K works).
	return data.results.reduce((best, p) => (p.works_count > best.works_count ? p : best));
}

// ─── Batch keywords into small groups ───────────────────────────────

function batchKeywords(terms: string[], size: number = 4): string[] {
	return Array.from({ length: Math.ceil(terms.length / size) }, (_, i) =>
		terms.slice(i * size, i * size + size).join(' OR ')
	);
}

/** Limits that every kind of search understands. */
export interface SearchLimits {
	/** Only works with an open-access copy. */
	openAccessOnly?: boolean;
	dateFrom?: string | null;
	dateTo?: string | null;
}

/** Adds the limits to a filter, in OpenAlex's filter syntax. */
export function withLimits(filter: string, limits: SearchLimits): string {
	return [
		filter,
		limits.openAccessOnly && 'open_access.is_oa:true',
		limits.dateFrom && `from_publication_date:${limits.dateFrom}`,
		limits.dateTo && `to_publication_date:${limits.dateTo}`
	]
		.filter(Boolean)
		.join(',');
}

// ─── Keeping what was found ────────────────────────────────────────

const collected = new AsyncLocalStorage<OpenAlexWork[]>();

/**
 * Runs a search and, if it fails partway, hands over the works it had already
 * fetched, so pages that arrived (and were paid for) aren't lost with the rest.
 */
export async function searchKeepingPartial<T>(
	search: () => Promise<T>
): Promise<{ result: T; error: null } | { partial: OpenAlexWork[]; error: unknown }> {
	const works: OpenAlexWork[] = [];
	try {
		return { result: await collected.run(works, search), error: null };
	} catch (error) {
		return { partial: [...new Map(works.map((w) => [w.id, w])).values()], error };
	}
}

// ─── One page of works ─────────────────────────────────────────────

/** OpenAlex refuses page numbers beyond this many results. */
const MAX_PAGED_RESULTS = 10_000;

/**
 * Fetches one page of works. `position` is '*' for the start, or whatever the
 * previous page returned as `next` (null means there are no more results).
 *
 * Cursors reach any depth but need an API key, so without one this falls back
 * to page numbers ("page:2"), which reach the first 10,000 results.
 */
async function fetchWorksPage(
	query: Record<string, string>,
	position: string
): Promise<{ works: OpenAlexWork[]; total: number; next: string | null }> {
	const params = await buildParams({ ...query, select: WORKS_SELECT });
	const paged = position.startsWith('page:') || (position === '*' && !params.has('api_key'));
	const page = position.startsWith('page:') ? Number(position.slice(5)) : 1;
	if (paged) params.set('page', String(page));
	else params.set('cursor', position);

	const data = await fetchJson<OpenAlexResponse>(`${BASE_URL}/works?${params}`);
	const works = data.results;
	collected.getStore()?.push(...works);
	const reached = page * PER_PAGE;
	const next = paged
		? works.length > 0 && reached < Math.min(data.meta.count, MAX_PAGED_RESULTS)
			? `page:${page + 1}`
			: null
		: works.length > 0
			? (data.meta.next_cursor ?? null)
			: null;
	return { works, total: data.meta.count, next };
}

// ─── Paginated search helper ───────────────────────────────────────

async function paginatedSearch(
	filter: string,
	searchQuery: string | null,
	maxPages: number,
	seenIds: Set<string>,
	allWorks: OpenAlexWork[]
): Promise<void> {
	let position: string | null = '*';

	for (let page = 0; page < maxPages && position; page++) {
		const { works, next } = await fetchWorksPage(
			{ ...(filter ? { filter } : {}), ...(searchQuery ? { search: searchQuery } : {}) },
			position
		);
		for (const work of works) {
			if (!seenIds.has(work.id)) {
				seenIds.add(work.id);
				allWorks.push(work);
			}
		}
		position = next;
		if (position) await sleep(150);
	}
}

// ─── Paginated search with cursor resumption + result cap ─────────

async function paginatedSearchWithCursor(
	filter: string,
	searchQuery: string | null,
	maxResults: number,
	seenIds: Set<string>,
	allWorks: OpenAlexWork[],
	startCursor: string = '*'
): Promise<string | null> {
	let position: string | null = startCursor;

	while (position && allWorks.length < maxResults) {
		const { works, total, next } = await fetchWorksPage(
			{ ...(filter ? { filter } : {}), ...(searchQuery ? { search: searchQuery } : {}) },
			position
		);
		console.log(`[openalex] ${allWorks.length + works.length} of ${total} results`);

		for (const work of works) {
			if (allWorks.length >= maxResults) break;
			if (!seenIds.has(work.id)) {
				seenIds.add(work.id);
				allWorks.push(work);
			}
		}
		position = next;
		if (position) await sleep(150);
	}

	return position; // where to resume, or null when everything was fetched
}

// ─── Search papers by publisher/database ──────────────────────────
// Uses batched keywords (groups of 4) to avoid OpenAlex's search
// parameter choking on very long OR strings.
// Supports per-batch cursor resumption so repeated runs fetch NEW papers.

export interface DatabaseBatchCursor {
	searchQuery: string;
	nextCursor: string | null; // null = exhausted
}

export interface DatabaseBatchResult extends DatabaseBatchCursor {
	fetched: number; // works fetched by this batch in this run
}

export async function searchByDatabase(
	publisherId: string,
	keywordTerms: string[],
	maxResults: number = 200,
	batchCursors?: DatabaseBatchCursor[],
	limits: SearchLimits = {}
): Promise<{ works: OpenAlexWork[]; batchCursors: DatabaseBatchResult[] }> {
	const batches = batchKeywords(keywordTerms); // groups of 4
	const seenIds = new Set<string>();
	const allWorks: OpenAlexWork[] = [];
	const filter = withLimits(
		`primary_location.source.host_organization_lineage:${publisherId}`,
		limits
	);
	const maxPagesPerBatch = Math.max(2, Math.ceil(maxResults / (PER_PAGE * batches.length)) + 1);

	// Build a lookup of saved cursors by search query
	const cursorMap = new Map<string, string | null>();
	if (batchCursors) {
		for (const bc of batchCursors) cursorMap.set(bc.searchQuery, bc.nextCursor);
	}

	const updatedCursors: DatabaseBatchResult[] = [];

	for (let bi = 0; bi < batches.length; bi++) {
		const searchQuery = batches[bi];
		const savedCursor = cursorMap.get(searchQuery);

		// If this batch was previously exhausted, skip it
		if (savedCursor === null && cursorMap.has(searchQuery)) {
			console.log(`[openalex] batch ${bi + 1}/${batches.length}: skipped (cursor exhausted)`);
			updatedCursors.push({ searchQuery, nextCursor: null, fetched: 0 });
			continue;
		}

		const startCursor = savedCursor || '*';
		const batchWorks: OpenAlexWork[] = [];
		const batchSeen = new Set<string>();
		const batchMaxResults = Math.min(maxResults - allWorks.length, maxPagesPerBatch * PER_PAGE);

		console.log(
			`[openalex] batch ${bi + 1}/${batches.length}: query="${searchQuery.slice(0, 80)}", filter="${filter.slice(0, 100)}", maxResults=${batchMaxResults}, cursor=${startCursor === '*' ? 'start' : 'resumed'}`
		);

		const nextCursor = await paginatedSearchWithCursor(
			filter,
			searchQuery,
			batchMaxResults,
			batchSeen,
			batchWorks,
			startCursor
		);

		console.log(
			`[openalex] batch ${bi + 1}/${batches.length}: got ${batchWorks.length} works, nextCursor=${nextCursor ? 'available' : 'exhausted'}`
		);

		// Merge into main results (dedup across batches)
		for (const work of batchWorks) {
			if (!seenIds.has(work.id)) {
				seenIds.add(work.id);
				allWorks.push(work);
			}
		}

		updatedCursors.push({ searchQuery, nextCursor, fetched: batchWorks.length });

		if (allWorks.length >= maxResults) break;
		await sleep(150);
	}

	// Trim to maxResults cap
	if (allWorks.length > maxResults) allWorks.length = maxResults;

	return { works: allWorks, batchCursors: updatedCursors };
}

// ─── Search papers by journal + keywords ───────────────────────────

export async function searchByJournal(
	journalName: string,
	keywordTerms: string[],
	limits: SearchLimits = {},
	maxPages: number = 6
): Promise<{ source: OpenAlexSource | null; works: OpenAlexWork[] }> {
	const source = await resolveSource(journalName);
	if (!source) return { source: null, works: [] };

	const sourceId = source.id.replace('https://openalex.org/', '');
	const filter = withLimits(`primary_location.source.id:${sourceId}`, limits);
	const batches = batchKeywords(keywordTerms);
	const seenIds = new Set<string>();
	const allWorks: OpenAlexWork[] = [];

	for (const searchQuery of batches) {
		await paginatedSearch(filter, searchQuery, maxPages, seenIds, allWorks);
		await sleep(150);
	}

	return { source, works: allWorks };
}

// ─── Search papers by author + keywords (legacy) ──────────────────

export async function searchByAuthor(
	authorName: string,
	keywordTerms: string[],
	maxPages: number = 6
): Promise<{ author: OpenAlexAuthor | null; works: OpenAlexWork[] }> {
	const author = await resolveAuthor(authorName);
	if (!author) return { author: null, works: [] };

	const authorId = author.id.replace('https://openalex.org/', '');
	const batches = batchKeywords(keywordTerms);
	const seenIds = new Set<string>();
	const allWorks: OpenAlexWork[] = [];

	for (const searchQuery of batches) {
		await paginatedSearch(
			`authorships.author.id:${authorId}`,
			searchQuery,
			maxPages,
			seenIds,
			allWorks
		);
		await sleep(150);
	}

	return { author, works: allWorks };
}

// ─── Smart author search (hybrid: keyword-filtered + capped unfiltered) ──
//
// Problem: keyword-filtered search can return 0 if the author uses different
// terminology. But fetching ALL papers for a prolific author (500+) wastes
// Gemini quota.
//
// Solution — two phases:
//   A) Keyword-filtered search (catches obvious matches)
//   B) Unfiltered search capped at ~200 papers, then a cheap LOCAL pre-filter
//      on title/abstract/topic to discard obviously irrelevant papers before
//      they ever reach Gemini.

export async function searchByAuthorOnly(
	authorName: string,
	keywordTerms?: string[],
	limits: SearchLimits = {},
	maxUnfilteredPages: number = 2
): Promise<{ author: OpenAlexAuthor | null; works: OpenAlexWork[] }> {
	const author = await resolveAuthor(authorName);
	if (!author) return { author: null, works: [] };

	const authorId = author.id.replace('https://openalex.org/', '');
	const filter = withLimits(`authorships.author.id:${authorId}`, limits);
	const seenIds = new Set<string>();
	const allWorks: OpenAlexWork[] = [];

	// Phase A: keyword-filtered search (if keywords provided)
	if (keywordTerms && keywordTerms.length > 0) {
		const batches = batchKeywords(keywordTerms);
		for (const searchQuery of batches) {
			await paginatedSearch(
				filter,
				searchQuery,
				4, // fewer pages per batch since we also do Phase B
				seenIds,
				allWorks
			);
			await sleep(150);
		}
	}

	// Phase B: unfiltered search (capped) to catch papers with different terminology
	const unfilteredWorks: OpenAlexWork[] = [];
	const unfilteredSeen = new Set<string>(seenIds); // start from what we already have

	await paginatedSearch(
		filter,
		null,
		maxUnfilteredPages, // 2 pages = up to 200 papers
		unfilteredSeen,
		unfilteredWorks
	);

	// Local pre-filter: only keep unfiltered papers whose title, abstract, or
	// topic have at least a loose textual overlap with the project keywords.
	// This is a cheap string check — NOT an LLM call.
	if (keywordTerms && keywordTerms.length > 0 && unfilteredWorks.length > 0) {
		const lowerKeywords = keywordTerms.map((k) => k.toLowerCase());

		for (const work of unfilteredWorks) {
			if (seenIds.has(work.id)) continue; // already captured in Phase A

			const haystack = [
				work.title || '',
				reconstructAbstract(work.abstract_inverted_index),
				work.primary_topic?.display_name || '',
				...(work.keywords || []).map((kw) => kw.display_name || '')
			]
				.join(' ')
				.toLowerCase();

			// Keep the paper if ANY keyword fragment appears in the haystack.
			// We split multi-word keywords into individual words and require
			// at least one full keyword OR two individual keyword-words to match.
			const hasFullMatch = lowerKeywords.some((kw) => haystack.includes(kw));
			const wordHits = lowerKeywords
				.flatMap((kw) => kw.split(/\s+/))
				.filter((w) => w.length > 3 && haystack.includes(w));
			const hasWordMatch = wordHits.length >= 2;

			if (hasFullMatch || hasWordMatch) {
				seenIds.add(work.id);
				allWorks.push(work);
			}
		}
	} else {
		// No keywords to pre-filter against — just add them all (capped by maxUnfilteredPages)
		for (const work of unfilteredWorks) {
			if (!seenIds.has(work.id)) {
				seenIds.add(work.id);
				allWorks.push(work);
			}
		}
	}

	return { author, works: allWorks };
}

// ─── Search by topic/keywords only (no journal/author constraint) ──

export interface TopicSearchOptions extends SearchLimits {
	/** Most works to fetch per search query (a query is up to four OR-ed terms). */
	maxResultsPerQuery?: number;
	/**
	 * Match titles and abstracts only. The default also matches full text,
	 * which returns many papers that merely mention the terms.
	 */
	titleAbstractOnly?: boolean;
}

export async function searchByTopic(
	keywordTerms: string[],
	options: TopicSearchOptions = {}
): Promise<OpenAlexWork[]> {
	const seenIds = new Set<string>();
	const allWorks: OpenAlexWork[] = [];

	for (const searchQuery of batchKeywords(keywordTerms)) {
		const scope = options.titleAbstractOnly ? `title_and_abstract.search:${searchQuery}` : '';

		// Results arrive best match first, so the cap keeps the strongest matches.
		const batchWorks: OpenAlexWork[] = [];
		await paginatedSearchWithCursor(
			withLimits(scope, options),
			options.titleAbstractOnly ? null : searchQuery,
			options.maxResultsPerQuery ?? 600,
			new Set(),
			batchWorks
		);
		for (const work of batchWorks) {
			if (!seenIds.has(work.id)) {
				seenIds.add(work.id);
				allWorks.push(work);
			}
		}
		await sleep(150);
	}

	return allWorks;
}

/**
 * How many works a topic search would find: in all of OpenAlex, and within the
 * limits (open access, dates). Searches of more than four terms run as several
 * queries, so their counts are added up and may include a paper twice.
 */
export async function countTopicMatches(
	terms: string[],
	options: Omit<TopicSearchOptions, 'maxResultsPerQuery'> = {}
): Promise<{ total: number; withinLimits: number }> {
	const count = async (searchQuery: string, limits: SearchLimits) => {
		const filter = withLimits(
			options.titleAbstractOnly ? `title_and_abstract.search:${searchQuery}` : '',
			limits
		);
		const params = await buildParams({
			...(filter ? { filter } : {}),
			...(options.titleAbstractOnly ? {} : { search: searchQuery }),
			select: 'id'
		});
		params.set('per_page', '1');
		const data = await fetchJson<OpenAlexResponse>(`${BASE_URL}/works?${params}`);
		return data.meta.count;
	};
	const limited = !!(options.openAccessOnly || options.dateFrom || options.dateTo);
	let total = 0;
	let withinLimits = 0;
	for (const searchQuery of batchKeywords(terms)) {
		const all = await count(searchQuery, {});
		total += all;
		withinLimits += limited ? await count(searchQuery, options) : all;
	}
	return { total, withinLimits };
}

// ─── Searches that start from one paper ────────────────────────────

export class UnknownPaperError extends Error {}

/** Accepts an OpenAlex ID or URL, or a DOI in any common form, and returns the OpenAlex ID. */
export async function resolveWorkId(input: string): Promise<string> {
	const openalexId = input
		.trim()
		.match(/^(?:https?:\/\/(?:api\.)?openalex\.org\/(?:works\/)?)?(W\d+)$/i);
	if (openalexId) return openalexId[1].toUpperCase();

	const doi = input.trim().match(/10\.\d{4,9}\/\S+/);
	if (!doi) {
		throw new UnknownPaperError(
			`“${input}” is not a paper ID. Enter a DOI (10.1016/…) or an OpenAlex ID (W2741809807).`
		);
	}
	try {
		const params = await buildParams({ select: 'id' });
		const work = await fetchJson<{ id: string }>(
			`${BASE_URL}/works/doi:${encodeURIComponent(doi[0])}?${params}`
		);
		return shortId(work.id);
	} catch (err) {
		if (err instanceof OpenAlexError && err.status === 404) {
			throw new UnknownPaperError(`OpenAlex has no paper with the DOI ${doi[0]}.`);
		}
		throw err;
	}
}

/** Papers that cite the given paper. */
export async function searchCitationsForward(
	paper: string,
	limits: SearchLimits = {},
	maxPages: number = 10
): Promise<OpenAlexWork[]> {
	const allWorks: OpenAlexWork[] = [];
	const filter = withLimits(`cites:${await resolveWorkId(paper)}`, limits);
	await paginatedSearch(filter, null, maxPages, new Set(), allWorks);
	return allWorks;
}

async function getLinkedIds(paper: string, field: 'referenced_works' | 'related_works') {
	const id = await resolveWorkId(paper);
	const params = await buildParams({ select: `id,${field}` });
	const work = await fetchJson<Partial<Record<typeof field, string[]>>>(
		`${BASE_URL}/works/${id}?${params}`
	);
	return work[field] ?? [];
}

/** Papers in the given paper's reference list. */
export async function searchCitationsBackward(
	paper: string,
	limits: SearchLimits = {}
): Promise<OpenAlexWork[]> {
	return getWorksByIds(await getLinkedIds(paper, 'referenced_works'), limits);
}

/** Up to 50 papers OpenAlex considers related to the given one. */
export async function searchRelatedWorks(
	paper: string,
	limits: SearchLimits = {}
): Promise<OpenAlexWork[]> {
	return getWorksByIds((await getLinkedIds(paper, 'related_works')).slice(0, 50), limits);
}

// ─── Batch fetch works by OpenAlex IDs ─────────────────────────────

const shortId = (id: string) => id.replace('https://openalex.org/', '');

export async function getWorksByIds(
	openalexIds: string[],
	limits: SearchLimits = {}
): Promise<OpenAlexWork[]> {
	const allWorks: OpenAlexWork[] = [];

	for (let i = 0; i < openalexIds.length; i += 50) {
		const ids = openalexIds.slice(i, i + 50).map(shortId);
		const filter = withLimits(`openalex:${ids.join('|')}`, limits);
		const { works } = await fetchWorksPage({ filter }, '*');
		allWorks.push(...works);
		await sleep(150);
	}

	return allWorks;
}

/** Works that cite any of the given papers, up to `maxPerBatch` for every 50 papers. */
export async function getWorksCiting(
	openalexIds: string[],
	maxPerBatch: number
): Promise<OpenAlexWork[]> {
	const found = new Map<string, OpenAlexWork>();

	for (let i = 0; i < openalexIds.length; i += 50) {
		const batch: OpenAlexWork[] = [];
		await paginatedSearchWithCursor(
			`cites:${openalexIds
				.slice(i, i + 50)
				.map(shortId)
				.join('|')}`,
			null,
			maxPerBatch,
			new Set(),
			batch
		);
		for (const work of batch) found.set(work.id, work);
		await sleep(150);
	}

	return [...found.values()];
}

// ─── Where a paper's full text can be found ────────────────────────

export interface FullTextLocations {
	hasOpenAlexCopy: boolean;
	/** Direct links to open-access PDFs, best first. */
	openAccess: { url: string; license: string | null }[];
}

/** Looks up a work's current full-text locations (a free request). */
export async function getFullTextLocations(openalexId: string): Promise<FullTextLocations> {
	interface Location {
		is_oa?: boolean;
		pdf_url: string | null;
		license?: string | null;
	}
	const params = await buildParams({ select: 'id,has_content,best_oa_location,locations' });
	const work = await fetchJson<{
		has_content?: { pdf?: boolean } | null;
		best_oa_location: Location | null;
		locations?: Location[];
	}>(`${BASE_URL}/works/${shortId(openalexId)}?${params}`);

	const openAccess = new Map<string, string | null>();
	for (const location of [work.best_oa_location, ...(work.locations ?? [])]) {
		if (location?.pdf_url && location.is_oa && !openAccess.has(location.pdf_url)) {
			openAccess.set(location.pdf_url, location.license ?? null);
		}
	}
	return {
		hasOpenAlexCopy: !!work.has_content?.pdf,
		openAccess: [...openAccess].map(([url, license]) => ({ url, license }))
	};
}

/** Address of OpenAlex's own copy of a PDF. Needs an API key; OpenAlex charges $0.01 per file. */
export function openAlexPdfUrl(openalexId: string, apiKey: string): string {
	return `https://content.openalex.org/works/${shortId(openalexId)}.pdf?api_key=${encodeURIComponent(apiKey)}`;
}

/** Checks a key with a free request and reports what is left of today's allowance. */
export async function testOpenAlexKey(apiKey: string): Promise<{ remainingUsd: number | null }> {
	const res = await fetch(
		`${BASE_URL}/works/W2741809807?select=id&api_key=${encodeURIComponent(apiKey)}`,
		{
			signal: AbortSignal.timeout(20_000)
		}
	);
	if (res.status === 401 || res.status === 403) {
		throw new Error(
			'OpenAlex doesn’t recognise this key. If you just created it, click the link in their email first.'
		);
	}
	if (!res.ok)
		throw new Error(`OpenAlex answered with an error (${res.status}). Try again in a minute.`);
	const remaining = res.headers.get('x-ratelimit-remaining-usd');
	return { remainingUsd: remaining === null ? null : Number(remaining) };
}

// ─── Get paper URL ─────────────────────────────────────────────────

export function getPaperUrl(work: OpenAlexWork): string {
	if (work.open_access?.oa_url) return work.open_access.oa_url;
	if (work.best_oa_location?.pdf_url) return work.best_oa_location.pdf_url;
	if (work.best_oa_location?.landing_page_url) return work.best_oa_location.landing_page_url;
	if (work.doi) return work.doi.startsWith('http') ? work.doi : `https://doi.org/${work.doi}`;
	return '';
}

// ─── Utils ─────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
