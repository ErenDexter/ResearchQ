import { json } from '@sveltejs/kit';
import { downloadQueue } from '$lib/server/download-queue';
import { DownloadError } from '$lib/server/fetch-pdf';
import {
	deletePaperFiles,
	loadPaperFiles,
	loadPaperForDownload,
	openPaperFile,
	storeUploadedPdf
} from '$lib/server/paper-library';
import { DOWNLOAD_ERRORS } from '$lib/downloads';
import type { RequestHandler } from './$types';

const notFound = () => json({ error: 'Paper not found' }, { status: 404 });

const fileOf = async (paperId: string) => (await loadPaperFiles([paperId])).get(paperId) ?? null;

/** The PDF itself; add ?download to save it instead of opening it. `?status` returns its record. */
export const GET: RequestHandler = async ({ params, url }) => {
	if (url.searchParams.has('status')) return json({ file: await fileOf(params.id) });

	const file = await openPaperFile(params.id);
	if (!file) return json({ error: 'This paper’s PDF is not in the library.' }, { status: 404 });
	const disposition = url.searchParams.has('download') ? 'attachment' : 'inline';
	return new Response(file.stream(), {
		headers: {
			'Content-Type': 'application/pdf',
			'Content-Length': String(file.sizeBytes),
			'Content-Disposition': `${disposition}; filename="${file.name}"`,
			'X-Content-Type-Options': 'nosniff',
			'Cache-Control': 'private, no-cache'
		}
	});
};

/** Queues this paper's PDF, ahead of any batch. */
export const POST: RequestHandler = async ({ params }) => {
	if (!(await loadPaperForDownload(params.id))) return notFound();
	// The record says it was saved but the file is gone: forget it and fetch it again.
	const file = await fileOf(params.id);
	if (file?.status === 'downloaded' && !(await openPaperFile(params.id))) {
		await deletePaperFiles([params.id]);
	}
	await downloadQueue.request([params.id], { priority: 1 });
	return json({ file: await fileOf(params.id) }, { status: 202 });
};

/** Adds a PDF the person has. The body is the file. */
export const PUT: RequestHandler = async ({ params, request }) => {
	const paper = await loadPaperForDownload(params.id);
	if (!paper) return notFound();
	if (!request.body) return json({ error: 'No file was sent.' }, { status: 400 });
	try {
		await storeUploadedPdf(paper, request.body as unknown as AsyncIterable<Uint8Array>);
	} catch (err) {
		if (err instanceof DownloadError) {
			const message =
				err.code === 'not_pdf' ? 'That file is not a PDF.' : DOWNLOAD_ERRORS[err.code];
			return json({ error: message }, { status: err.code === 'storage' ? 500 : 400 });
		}
		// adapter-node refuses bodies over BODY_SIZE_LIMIT while they are being read.
		if ((err as { status?: number }).status === 413) {
			return json(
				{ error: 'The server only accepts smaller uploads. Its owner can raise BODY_SIZE_LIMIT.' },
				{ status: 413 }
			);
		}
		throw err;
	}
	return json({ file: await fileOf(params.id) });
};

export const DELETE: RequestHandler = async ({ params }) => {
	await deletePaperFiles([params.id]);
	return json({ file: null });
};
