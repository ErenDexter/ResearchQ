import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { json } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import yazl from 'yazl';
import { db } from '$lib/server/db';
import { projects } from '$lib/server/db/schema';
import { exportSavedPapers } from '$lib/server/export';
import { projectFolder } from '$lib/server/paper-library';
import type { RequestHandler } from './$types';

/**
 * Every saved PDF of the project in one ZIP, with lists (JSON, CSV, BibTeX) that
 * match each file to its paper. Streamed, so its size is not limited by memory.
 */
export const GET: RequestHandler = async ({ params }) => {
	const [project] = await db.select().from(projects).where(eq(projects.id, params.id)).limit(1);
	if (!project) return json({ error: 'Project not found' }, { status: 404 });

	const { papers, json: list, csv, bibtex } = await exportSavedPapers(params.id);
	const folder = projectFolder(params.id);
	const present = papers.filter((p) => p.pdfFile && existsSync(join(folder, p.pdfFile)));
	if (present.length === 0) {
		return json({ error: 'No PDFs have been saved in this project yet.' }, { status: 404 });
	}

	const zip = new yazl.ZipFile();
	zip.addBuffer(Buffer.from(list), 'papers.json');
	zip.addBuffer(Buffer.from(csv), 'papers.csv');
	zip.addBuffer(Buffer.from(bibtex), 'papers.bib');
	// PDFs are compressed already, so just store them.
	for (const paper of present) {
		zip.addFile(join(folder, paper.pdfFile!), `pdfs/${paper.pdfFile}`, { compress: false });
	}
	zip.end();

	const name = project.name
		.replace(/[^a-z0-9]+/gi, '-')
		.replace(/^-+|-+$/g, '')
		.toLowerCase();
	return new Response(Readable.toWeb(zip.outputStream as Readable) as ReadableStream, {
		headers: {
			'Content-Type': 'application/zip',
			'Content-Disposition': `attachment; filename="${name || 'papers'}.zip"`
		}
	});
};
