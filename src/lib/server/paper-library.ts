/**
 * The PDFs on disk: one folder per project, one readable file name per paper.
 * The paper_files table records what is there and where it came from.
 */
import { createReadStream } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { PaperFile } from '$lib/downloads';
import { db } from './db';
import { chunk } from './db/helpers';
import { authors, paperAuthors, paperFiles, papers } from './db/schema';
import { savePdf, type SavedPdf } from './fetch-pdf';
import { getPapersFolder } from './settings';

const slug = (text: string, maxLength: number) =>
	text
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/<[^>]+>/g, ' ')
		.replace(/[^a-z0-9]+/g, '-')
		.slice(0, maxLength)
		.replace(/^-+|-+$/g, '');

/** e.g. 2024_das-prangon_superstructure-optimisation-of-a-biorefinery_W4401741382.pdf */
export function buildFileName(paper: {
	id: string;
	title: string;
	publicationYear: number | null;
	openalexId: string | null;
	firstAuthor: string | null;
}): string {
	const surname = paper.firstAuthor?.trim().split(/\s+/).at(-1) ?? '';
	return (
		[
			paper.publicationYear ?? 'undated',
			slug(surname, 30),
			slug(paper.title, 70),
			// Always last and always present, so names are unique and traceable.
			paper.openalexId?.match(/W\d+$/)?.[0] ?? paper.id.slice(0, 8)
		]
			.filter(Boolean)
			.join('_') + '.pdf'
	);
}

export const projectFolder = (projectId: string) => join(getPapersFolder(), projectId);

export interface PaperForDownload {
	id: string;
	projectId: string;
	title: string;
	doi: string | null;
	openalexId: string | null;
	pdfUrl: string | null;
	license: string | null;
	hasOpenalexPdf: boolean | null;
	fileName: string;
}

/** Loads a paper with the file name its PDF gets. Null if it was deleted or has no project. */
export async function loadPaperForDownload(paperId: string): Promise<PaperForDownload | null> {
	const [paper] = await db.select().from(papers).where(eq(papers.id, paperId)).limit(1);
	if (!paper?.projectId) return null;
	const [first] = await db
		.select({ name: authors.name })
		.from(paperAuthors)
		.innerJoin(authors, eq(authors.id, paperAuthors.authorId))
		.where(eq(paperAuthors.paperId, paperId))
		.orderBy(asc(paperAuthors.position))
		.limit(1);
	return {
		id: paper.id,
		projectId: paper.projectId,
		title: paper.title,
		doi: paper.doi,
		openalexId: paper.openalexId,
		pdfUrl: paper.pdfUrl,
		license: paper.license,
		hasOpenalexPdf: paper.hasOpenalexPdf,
		fileName: buildFileName({ ...paper, firstAuthor: first?.name ?? null })
	};
}

/** The columns the interface shows, keyed by paper. */
export async function loadPaperFiles(paperIds: string[]): Promise<Map<string, PaperFile>> {
	const files = new Map<string, PaperFile>();
	for (const ids of chunk(paperIds)) {
		const rows = await db.select().from(paperFiles).where(inArray(paperFiles.paperId, ids));
		for (const row of rows) {
			files.set(row.paperId, {
				status: row.status as PaperFile['status'],
				source: row.source as PaperFile['source'],
				fileName: row.fileName,
				sizeBytes: row.sizeBytes,
				license: row.license,
				errorCode: row.errorCode as PaperFile['errorCode'],
				error: row.error,
				downloadedAt: row.downloadedAt
			});
		}
	}
	return files;
}

/** Opens a stored PDF, or returns null if there is none (or it was removed from the disk). */
export async function openPaperFile(paperId: string) {
	const [file] = await db
		.select()
		.from(paperFiles)
		.where(and(eq(paperFiles.paperId, paperId), eq(paperFiles.status, 'downloaded')))
		.limit(1);
	if (!file?.fileName) return null;
	const path = join(projectFolder(file.projectId), file.fileName);
	const info = await stat(path).catch(() => null);
	if (!info?.isFile()) return null;
	return {
		name: file.fileName,
		sizeBytes: info.size,
		stream: () => Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>
	};
}

export async function recordSavedFile(
	paper: PaperForDownload,
	saved: SavedPdf,
	details: { source: string; sourceUrl: string | null; license: string | null }
): Promise<void> {
	const values = {
		...details,
		status: 'downloaded',
		fileName: paper.fileName,
		sizeBytes: saved.sizeBytes,
		sha256: saved.sha256,
		errorCode: null,
		error: null,
		downloadedAt: new Date().toISOString()
	};
	await db
		.insert(paperFiles)
		.values({ paperId: paper.id, projectId: paper.projectId, ...values })
		.onConflictDoUpdate({ target: paperFiles.paperId, set: values });
}

/** Stores a PDF a person provides. */
export async function storeUploadedPdf(
	paper: PaperForDownload,
	body: AsyncIterable<Uint8Array>
): Promise<void> {
	const saved = await savePdf(body, join(projectFolder(paper.projectId), paper.fileName));
	await recordSavedFile(paper, saved, { source: 'upload', sourceUrl: null, license: null });
}

/** Deletes the stored PDFs of these papers, from the disk and the records. */
export async function deletePaperFiles(paperIds: string[]): Promise<void> {
	for (const ids of chunk(paperIds)) {
		const rows = await db.delete(paperFiles).where(inArray(paperFiles.paperId, ids)).returning();
		for (const row of rows) {
			if (row.fileName) await rm(join(projectFolder(row.projectId), row.fileName), { force: true });
		}
	}
}

export async function deleteProjectFolder(projectId: string): Promise<void> {
	await rm(projectFolder(projectId), { recursive: true, force: true });
}
