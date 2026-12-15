/**
 * Background PDF downloads.
 *
 * The queue is the paper_files table, so it survives restarts: whatever was
 * waiting or in progress simply continues. Each paper is tried in this order:
 *
 *   1. OpenAlex's own copy (needs an API key; $0.01 each, $1 a day is free)
 *   2. the open-access links OpenAlex knows
 *   3. any further open-access links Unpaywall knows (needs a contact email)
 *
 * One paper failing never affects the others, and a spent OpenAlex allowance
 * only pauses that one source.
 */
import { join } from 'node:path';
import { and, asc, count, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import {
	DOWNLOAD_ERRORS,
	OPENALEX_USD_PER_PDF,
	type DownloadErrorCode,
	type DownloadOverview,
	type DownloadScope,
	type FileSource,
	type FileStatus
} from '$lib/downloads';
import { db } from './db';
import { chunk, numeric } from './db/helpers';
import { paperFiles, papers } from './db/schema';
import { DownloadError, fetchPdf } from './fetch-pdf';
import { getFullTextLocations, openAlexPdfUrl } from './openalex';
import {
	loadPaperForDownload,
	projectFolder,
	recordSavedFile,
	type PaperForDownload
} from './paper-library';
import { getDownloadSources, getOpenAlexConfig } from './settings';
import { beginOpenAlexCall, SpendingCapError, spendingFor } from './spending';

/** Adjustable by tests. */
export const downloadPace = { workers: 3, pauseMs: 300, maxShortWaitMs: 60_000 };

const MAX_LINKS_PER_PAPER = 6;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ─── Finding a copy ────────────────────────────────────────────────

/** OpenAlex refused because today's allowance is spent; don't ask again until then. */
let openAlexPausedUntil = 0;

export function resetOpenAlexPause(): void {
	openAlexPausedUntil = 0;
}

async function fetchFromOpenAlex(paper: PaperForDownload, apiKey: string, path: string) {
	for (let attempt = 1; ; attempt++) {
		const call = await beginOpenAlexCall(apiKey, OPENALEX_USD_PER_PDF, 'pdf').catch((err) => {
			if (err instanceof SpendingCapError) throw new DownloadError('cap', err.message);
			throw err;
		});
		try {
			const file = await fetchPdf(openAlexPdfUrl(paper.openalexId!, apiKey), path);
			await call.done(null);
			return file;
		} catch (err) {
			// A refusal is free. Anything else may have failed after OpenAlex sent the file.
			await call.failed(!(err instanceof DownloadError && err.message.startsWith('HTTP ')));
			if (!(err instanceof DownloadError)) throw err;
			if (err.message === 'HTTP 401' || err.message === 'HTTP 403') {
				throw new DownloadError('bad_key', err.message);
			}
			const refused = err.message === 'HTTP 429' || err.message === 'HTTP 402';
			const wait = err.retryAfterMs ?? (refused ? 5000 * attempt : null);
			if (refused && (err.message === 'HTTP 402' || wait! > downloadPace.maxShortWaitMs)) {
				openAlexPausedUntil = Date.now() + Math.max(wait!, 60_000);
				throw new DownloadError('allowance', err.message);
			}
			if (!refused || attempt >= 3) throw err;
			await sleep(wait!);
		}
	}
}

async function findUnpaywallLinks(doi: string, email: string) {
	const res = await fetch(
		`https://api.unpaywall.org/v2/${encodeURIComponent(doi)}?email=${encodeURIComponent(email)}`,
		{ signal: AbortSignal.timeout(30_000) }
	);
	if (!res.ok) return [];
	const record = (await res.json()) as {
		oa_locations?: { url_for_pdf: string | null; license: string | null }[];
	};
	return (record.oa_locations ?? []).flatMap((l) =>
		l.url_for_pdf ? [{ url: l.url_for_pdf, license: l.license }] : []
	);
}

/** Tries every source in turn. Throws the most useful explanation if none works. */
async function downloadPaper(paper: PaperForDownload): Promise<void> {
	const path = join(projectFolder(paper.projectId), paper.fileName);
	const [sources, { apiKey, email }] = await Promise.all([
		getDownloadSources(),
		getOpenAlexConfig()
	]);

	const failures: DownloadError[] = [];
	const tried = new Set<string>();
	const attempt = async (
		source: FileSource,
		sourceUrl: string,
		license: string | null,
		run: () => ReturnType<typeof fetchPdf>
	): Promise<boolean> => {
		try {
			await recordSavedFile(paper, await run(), { source, sourceUrl, license });
			return true;
		} catch (err) {
			if (!(err instanceof DownloadError)) throw err;
			// A full disk fails every source the same way, so don't keep trying.
			if (err.code === 'storage') throw err;
			failures.push(err);
			return false;
		}
	};
	const tryLinks = async (source: FileSource, links: { url: string; license: string | null }[]) => {
		for (const { url, license } of links) {
			if (tried.size >= MAX_LINKS_PER_PAPER) return false;
			if (tried.has(url)) continue;
			tried.add(url);
			if (await attempt(source, url, license, () => fetchPdf(url, path))) return true;
		}
		return false;
	};

	// Ask OpenAlex for current locations; fall back to what was stored with the paper.
	const locations = {
		hasOpenAlexCopy: paper.hasOpenalexPdf ?? false,
		openAccess: paper.pdfUrl ? [{ url: paper.pdfUrl, license: paper.license }] : []
	};
	if (paper.openalexId) {
		try {
			Object.assign(locations, await getFullTextLocations(paper.openalexId));
		} catch (err) {
			console.warn(
				`[downloads] Could not refresh the locations of ${paper.openalexId}:`,
				err instanceof Error ? err.message : err
			);
		}
	}

	if (sources.openAlex && locations.hasOpenAlexCopy && paper.openalexId) {
		if (!apiKey) {
			failures.push(new DownloadError('needs_key', 'No OpenAlex key'));
		} else if (Date.now() < openAlexPausedUntil) {
			failures.push(new DownloadError('allowance', 'OpenAlex allowance is spent'));
		} else {
			const address = `https://content.openalex.org/works/${paper.openalexId.match(/W\d+$/)?.[0]}.pdf`;
			const run = () => fetchFromOpenAlex(paper, apiKey, path);
			if (await attempt('openalex', address, paper.license, run)) return;
		}
	}
	if (sources.openAccess && (await tryLinks('open_access', locations.openAccess))) return;
	if (sources.unpaywall && email && paper.doi) {
		const links = await findUnpaywallLinks(paper.doi, email).catch(() => []);
		if (await tryLinks('unpaywall', links)) return;
	}

	const order = Object.keys(DOWNLOAD_ERRORS) as DownloadErrorCode[];
	failures.sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code));
	throw failures[0] ?? new DownloadError('no_copy', 'No open-access copy known');
}

// ─── The queue ─────────────────────────────────────────────────────

class DownloadQueue {
	private workers = 0;
	private woken = false;

	/**
	 * Asks for the PDFs of these papers. Papers that already have one, or are
	 * already waiting, are left alone. Returns how many were newly queued.
	 */
	async request(paperIds: string[], { priority = 0 } = {}): Promise<number> {
		let queued = 0;
		for (const ids of chunk([...new Set(paperIds)], 200)) {
			const rows = await db
				.select({ id: papers.id, projectId: papers.projectId, status: paperFiles.status })
				.from(papers)
				.leftJoin(paperFiles, eq(paperFiles.paperId, papers.id))
				.where(inArray(papers.id, ids));

			const requestedAt = new Date().toISOString();
			const wanted = rows.filter((r) => r.projectId && (!r.status || r.status === 'failed'));
			for (const { id, projectId } of wanted) {
				const values = { status: 'queued', priority, requestedAt, error: null, errorCode: null };
				await db
					.insert(paperFiles)
					.values({ paperId: id, projectId: projectId!, ...values })
					.onConflictDoUpdate({ target: paperFiles.paperId, set: values });
			}
			queued += wanted.length;

			// Someone is waiting for this one: move it ahead of a batch it is already part of.
			const waiting = rows.filter((r) => r.status === 'queued').map((r) => r.id);
			if (priority > 0 && waiting.length > 0) {
				await db.update(paperFiles).set({ priority }).where(inArray(paperFiles.paperId, waiting));
			}
		}
		this.wake();
		return queued;
	}

	/** Forgets papers that are still waiting. Downloads in progress finish. */
	async cancel(projectId: string): Promise<number> {
		const removed = await db
			.delete(paperFiles)
			.where(and(eq(paperFiles.projectId, projectId), eq(paperFiles.status, 'queued')))
			.returning({ id: paperFiles.id });
		return removed.length;
	}

	/** Continues after a restart. */
	async recover(): Promise<void> {
		await db
			.update(paperFiles)
			.set({ status: 'queued' })
			.where(eq(paperFiles.status, 'downloading'));
		this.wake();
	}

	/** Resolves when nothing is waiting or running. Used by tests. */
	async idle(): Promise<void> {
		while (this.workers > 0) await sleep(5);
	}

	private wake(): void {
		this.woken = true;
		while (this.workers < downloadPace.workers) {
			this.workers++;
			void this.work();
		}
	}

	private async work(): Promise<void> {
		for (;;) {
			this.woken = false;
			const next = await this.claimNext().catch((err) => {
				console.error('[downloads] Could not read the queue:', err);
				return null;
			});
			if (next) {
				await this.process(next);
				await sleep(downloadPace.pauseMs);
			} else if (!this.woken) {
				break;
			}
		}
		this.workers--;
	}

	private async claimNext(): Promise<string | null> {
		for (;;) {
			const [candidate] = await db
				.select({ id: paperFiles.id })
				.from(paperFiles)
				.where(eq(paperFiles.status, 'queued'))
				.orderBy(desc(paperFiles.priority), asc(paperFiles.requestedAt), asc(paperFiles.id))
				.limit(1);
			if (!candidate) return null;
			// The status check makes this safe when two workers pick the same row.
			const [claimed] = await db
				.update(paperFiles)
				.set({ status: 'downloading', attempts: sql`${paperFiles.attempts} + 1` })
				.where(and(eq(paperFiles.id, candidate.id), eq(paperFiles.status, 'queued')))
				.returning({ paperId: paperFiles.paperId });
			if (claimed) return claimed.paperId;
		}
	}

	private async process(paperId: string): Promise<void> {
		try {
			const paper = await loadPaperForDownload(paperId);
			if (paper) {
				await spendingFor({ projectId: paper.projectId }, () => downloadPaper(paper));
			}
		} catch (err) {
			const code: DownloadErrorCode = err instanceof DownloadError ? err.code : 'unreachable';
			if (!(err instanceof DownloadError)) console.error(`[downloads] ${paperId}:`, err);
			await db
				.update(paperFiles)
				.set({ status: 'failed', errorCode: code, error: DOWNLOAD_ERRORS[code] })
				.where(eq(paperFiles.paperId, paperId))
				.catch((dbErr) => console.error('[downloads] Could not record a failure:', dbErr));
		}
	}
}

export const downloadQueue = new DownloadQueue();

// ─── What a batch would cover ──────────────────────────────────────

function scopeCondition(projectId: string, scope: DownloadScope) {
	return and(
		eq(papers.projectId, projectId),
		scope === 'failed'
			? eq(paperFiles.status, 'failed')
			: or(isNull(paperFiles.status), eq(paperFiles.status, 'failed')),
		scope === 'included' ? eq(papers.isRelevant, true) : undefined,
		scope === 'not_excluded'
			? or(eq(papers.isRelevant, true), isNull(papers.isRelevant))
			: undefined
	);
}

/** Not known to be behind a paywall. Trying those would only fill the list of failures. */
const mayHaveCopy = or(isNull(papers.oaStatus), ne(papers.oaStatus, 'closed'));

/** Papers in the scope that don't have a PDF, aren't waiting for one and may have a free copy. */
export async function listMissing(projectId: string, scope: DownloadScope): Promise<string[]> {
	const rows = await db
		.select({ id: papers.id })
		.from(papers)
		.leftJoin(paperFiles, eq(paperFiles.paperId, papers.id))
		.where(and(scopeCondition(projectId, scope), scope === 'failed' ? undefined : mayHaveCopy))
		.orderBy(desc(papers.citedByCount), asc(papers.id));
	return rows.map((r) => r.id);
}

export async function getDownloadOverview(
	projectId: string,
	scope: DownloadScope
): Promise<DownloadOverview> {
	const [byStatus, [missing]] = await Promise.all([
		db
			.select({
				status: paperFiles.status,
				n: count(),
				bytes: numeric(sql`COALESCE(SUM(${paperFiles.sizeBytes}), 0)`)
			})
			.from(paperFiles)
			.where(eq(paperFiles.projectId, projectId))
			.groupBy(paperFiles.status),
		db
			.select({
				n: count(),
				closed: numeric(
					sql`COALESCE(SUM(CASE WHEN ${papers.oaStatus} = 'closed' THEN 1 ELSE 0 END), 0)`
				),
				onOpenAlex: numeric(
					sql`COALESCE(SUM(CASE WHEN ${papers.hasOpenalexPdf} THEN 1 ELSE 0 END), 0)`
				)
			})
			.from(papers)
			.leftJoin(paperFiles, eq(paperFiles.paperId, papers.id))
			.where(scopeCondition(projectId, scope))
	]);

	const counts: Record<FileStatus, number> = {
		queued: 0,
		downloading: 0,
		downloaded: 0,
		failed: 0
	};
	for (const row of byStatus) counts[row.status as FileStatus] = row.n;
	return {
		counts,
		totalBytes: byStatus.find((r) => r.status === 'downloaded')?.bytes ?? 0,
		missing: scope === 'failed' ? missing.n : missing.n - missing.closed,
		closed: missing.closed,
		missingOnOpenAlex: missing.onOpenAlex
	};
}
