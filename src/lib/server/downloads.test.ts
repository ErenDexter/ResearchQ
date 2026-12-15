/**
 * Downloads against a real local web server, so redirects, streaming, sizes and
 * the files on disk are exercised for real. Only OpenAlex itself is stubbed.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from './db';
import { appSettings, paperFiles } from './db/schema';
import {
	downloadPace,
	downloadQueue,
	getDownloadOverview,
	listMissing,
	resetOpenAlexPause
} from './download-queue';
import { downloadLimits, isPrivateAddress } from './fetch-pdf';
import { getFullTextLocations, openAlexPdfUrl, type FullTextLocations } from './openalex';
import { buildFileName, deletePaperFiles, openPaperFile, projectFolder } from './paper-library';
import { saveSettings } from './settings';
import { createProject, insertPaper } from '../../test/db';

vi.mock('./openalex', async (importOriginal) => ({
	...(await importOriginal<typeof import('./openalex')>()),
	getFullTextLocations: vi.fn(),
	openAlexPdfUrl: vi.fn()
}));

const PDF = Buffer.concat([
	Buffer.from('%PDF-1.7\n'),
	Buffer.alloc(5000, 'x'),
	Buffer.from('%%EOF')
]);

let server: Server;
let base: string;
const requests: string[] = [];
let openAlexAnswer: () => { status: number; headers?: Record<string, string> } = () => ({
	status: 200
});

beforeAll(async () => {
	server = createServer((req, res) => {
		const path = req.url!;
		requests.push(path);
		if (path.startsWith('/openalex/')) {
			const { status, headers } = openAlexAnswer();
			return void res.writeHead(status, headers).end(status === 200 ? PDF : '');
		}
		if (path === '/redirect') {
			return void res
				.writeHead(302, { location: '/needs-cookie', 'set-cookie': 'visit=1; Path=/' })
				.end();
		}
		if (path === '/needs-cookie') {
			const known = req.headers.cookie === 'visit=1';
			return void res.writeHead(known ? 200 : 403).end(known ? PDF : '');
		}
		if (path === '/loop') return void res.writeHead(302, { location: '/loop' }).end();
		if (path === '/page') return void res.writeHead(200).end('<html>Please accept cookies</html>');
		if (path === '/blocked') return void res.writeHead(403).end();
		if (path === '/dropped') {
			res.writeHead(200, { 'content-length': '999999' }).write(PDF);
			return void setTimeout(() => res.destroy(), 20);
		}
		res.writeHead(200).end(PDF);
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	downloadLimits.allowPrivateHosts = true;
	downloadPace.pauseMs = 0;
});
afterAll(() => void server.close());

function locations(...links: string[]): FullTextLocations {
	return {
		hasOpenAlexCopy: false,
		openAccess: links.map((l) => ({ url: base + l, license: 'cc-by' }))
	};
}

beforeEach(async () => {
	requests.length = 0;
	openAlexAnswer = () => ({ status: 200 });
	resetOpenAlexPause();
	await db.delete(appSettings);
	vi.mocked(openAlexPdfUrl).mockImplementation(
		(id, key) => `${base}/openalex/${id.match(/W\d+/)}?api_key=${key}`
	);
	vi.mocked(getFullTextLocations).mockReset().mockResolvedValue(locations('/ok.pdf'));
});
afterEach(() => {
	downloadLimits.maxBytes = 200 * 1024 * 1024;
	downloadLimits.allowPrivateHosts = true;
});

let next = 1;
async function setup(values: Parameters<typeof insertPaper>[1] = {}) {
	const projectId = await createProject('Downloads');
	const paperId = await insertPaper(projectId, {
		title: 'A <i>Biorefinery</i> Study: Crème & Co.',
		publicationYear: 2024,
		openalexId: `https://openalex.org/W${next++}`,
		isRelevant: true,
		...values
	});
	return { projectId, paperId };
}
async function download(paperId: string) {
	await downloadQueue.request([paperId], { priority: 1 });
	await downloadQueue.idle();
	const [row] = await db.select().from(paperFiles).where(eq(paperFiles.paperId, paperId));
	return row;
}

describe('downloading one paper', () => {
	it('saves the file with a readable name and records where it came from', async () => {
		const { projectId, paperId } = await setup();
		const row = await download(paperId);
		expect(row).toMatchObject({
			status: 'downloaded',
			source: 'open_access',
			license: 'cc-by',
			sizeBytes: PDF.length,
			attempts: 1,
			error: null
		});
		expect(row.fileName).toMatch(/^2024_a-biorefinery-study-creme-co_W\d+\.pdf$/);
		expect(readdirSync(projectFolder(projectId))).toEqual([row.fileName]);
		expect(readFileSync(`${projectFolder(projectId)}/${row.fileName}`).equals(PDF)).toBe(true);

		const file = await openPaperFile(paperId);
		expect(Buffer.from(await new Response(file!.stream()).arrayBuffer()).equals(PDF)).toBe(true);
	});

	it('follows redirects that depend on cookies', async () => {
		vi.mocked(getFullTextLocations).mockResolvedValue(locations('/redirect'));
		expect((await download((await setup()).paperId)).status).toBe('downloaded');
	});

	it('moves on to the next link when one fails', async () => {
		vi.mocked(getFullTextLocations).mockResolvedValue(
			locations('/blocked', '/page', '/loop', '/ok.pdf')
		);
		expect((await download((await setup()).paperId)).status).toBe('downloaded');
		expect(requests.at(-1)).toBe('/ok.pdf');
	});

	it.each([
		['/page', 'not_pdf'],
		['/blocked', 'blocked'],
		['/dropped', 'unreachable']
	])('explains %s as %s and leaves no partial file behind', async (link, code) => {
		vi.mocked(getFullTextLocations).mockResolvedValue(locations(link));
		const { projectId, paperId } = await setup();
		const row = await download(paperId);
		expect(row).toMatchObject({ status: 'failed', errorCode: code });
		expect(row.error).toBeTruthy();
		const folder = projectFolder(projectId);
		expect(existsSync(folder) ? readdirSync(folder) : []).toEqual([]);
	});

	it('refuses files over the size limit and addresses on the private network', async () => {
		downloadLimits.maxBytes = 1000;
		expect((await download((await setup()).paperId)).errorCode).toBe('too_large');
		downloadLimits.maxBytes = 1e9;
		downloadLimits.allowPrivateHosts = false;
		requests.length = 0;
		expect((await download((await setup()).paperId)).errorCode).toBe('blocked');
		expect(requests).toEqual([]);
	});

	it('says so when no copy is known', async () => {
		vi.mocked(getFullTextLocations).mockResolvedValue(locations());
		expect((await download((await setup()).paperId)).errorCode).toBe('no_copy');
	});

	it('uses the link stored with the paper when OpenAlex can’t be reached', async () => {
		vi.mocked(getFullTextLocations).mockRejectedValue(new Error('offline'));
		const { paperId } = await setup({ pdfUrl: `${base}/stored.pdf` });
		expect((await download(paperId)).status).toBe('downloaded');
		expect(requests).toEqual(['/stored.pdf']);
	});

	it('can be retried after a failure', async () => {
		vi.mocked(getFullTextLocations).mockResolvedValueOnce(locations('/blocked'));
		const { paperId } = await setup();
		expect((await download(paperId)).status).toBe('failed');
		expect(await download(paperId)).toMatchObject({
			status: 'downloaded',
			attempts: 2,
			errorCode: null
		});
	});
});

describe('OpenAlex’s own copies', () => {
	const held = (...links: string[]) => ({ ...locations(...links), hasOpenAlexCopy: true });

	it('are tried first, and the API key is never stored', async () => {
		await saveSettings({ openAlex: { key: 'secret-openalex-key' } });
		vi.mocked(getFullTextLocations).mockResolvedValue(held('/ok.pdf'));
		const row = await download((await setup()).paperId);
		expect(row).toMatchObject({ status: 'downloaded', source: 'openalex' });
		expect(requests).toHaveLength(1);
		expect(JSON.stringify(row)).not.toContain('secret-openalex-key');
	});

	it('are optional: without a key other links are used, and the key is suggested if none works', async () => {
		vi.mocked(getFullTextLocations).mockResolvedValue(held('/ok.pdf'));
		expect((await download((await setup()).paperId)).source).toBe('open_access');
		vi.mocked(getFullTextLocations).mockResolvedValue(held('/blocked'));
		expect((await download((await setup()).paperId)).errorCode).toBe('needs_key');
	});

	it('pause when the daily allowance is spent, while other sources carry on', async () => {
		await saveSettings({ openAlex: { key: 'secret-openalex-key' } });
		openAlexAnswer = () => ({ status: 429, headers: { 'retry-after': '40000' } });
		vi.mocked(getFullTextLocations).mockResolvedValue(held());
		expect((await download((await setup()).paperId)).errorCode).toBe('allowance');
		requests.length = 0;
		vi.mocked(getFullTextLocations).mockResolvedValue(held('/ok.pdf'));
		expect((await download((await setup()).paperId)).source).toBe('open_access');
		expect(requests).toEqual(['/ok.pdf']);
	});

	it('report a rejected key', async () => {
		await saveSettings({ openAlex: { key: 'secret-openalex-key' } });
		openAlexAnswer = () => ({ status: 401 });
		vi.mocked(getFullTextLocations).mockResolvedValue(held());
		expect((await download((await setup()).paperId)).errorCode).toBe('bad_key');
	});

	it('can be turned off', async () => {
		await saveSettings({
			openAlex: { key: 'secret-openalex-key' },
			downloads: { openAlex: false }
		});
		vi.mocked(getFullTextLocations).mockResolvedValue(held('/ok.pdf'));
		expect((await download((await setup()).paperId)).source).toBe('open_access');
	});
});

describe('batches', () => {
	it('download every paper once, skip what is saved, and keep going past failures', async () => {
		const projectId = await createProject('Batch');
		const paperIds: string[] = [];
		for (let i = 0; i < 25; i++) {
			paperIds.push(
				await insertPaper(projectId, {
					title: `Paper ${i}`,
					openalexId: `https://openalex.org/W${9000 + i}`,
					isRelevant: i < 20 ? true : i < 23 ? null : false,
					hasOpenalexPdf: i % 2 === 0
				})
			);
		}
		vi.mocked(getFullTextLocations).mockImplementation(async (id) =>
			locations(id.endsWith('5') ? '/blocked' : `/${id.slice(-4)}.pdf`)
		);

		expect(await getDownloadOverview(projectId, 'included')).toMatchObject({
			missing: 20,
			missingOnOpenAlex: 10
		});
		expect(await listMissing(projectId, 'not_excluded')).toHaveLength(23);

		const wanted = await listMissing(projectId, 'included');
		expect(await downloadQueue.request(wanted)).toBe(20);
		expect(await downloadQueue.request(wanted)).toBe(0);
		await downloadQueue.idle();

		const overview = await getDownloadOverview(projectId, 'included');
		expect(overview.counts).toEqual({ queued: 0, downloading: 0, downloaded: 18, failed: 2 });
		expect(overview.totalBytes).toBe(18 * PDF.length);
		expect(new Set(requests.filter((r) => r.endsWith('.pdf'))).size).toBe(18);
		expect(await listMissing(projectId, 'failed')).toHaveLength(2);
	});

	it('leave out papers behind a paywall, but try one when asked', async () => {
		const { projectId, paperId } = await setup({ oaStatus: 'closed' });
		await insertPaper(projectId, { title: 'Open', isRelevant: true, oaStatus: 'gold' });
		await insertPaper(projectId, { title: 'Not known', isRelevant: true });

		expect(await getDownloadOverview(projectId, 'included')).toMatchObject({
			missing: 2,
			closed: 1
		});
		expect(await listMissing(projectId, 'included')).toHaveLength(2);
		expect(await listMissing(projectId, 'included')).not.toContain(paperId);

		// Asking for that one paper still looks, and a failure can be retried with the others.
		vi.mocked(getFullTextLocations).mockResolvedValue(locations());
		expect(await download(paperId)).toMatchObject({ status: 'failed', errorCode: 'no_copy' });
		expect(await listMissing(projectId, 'failed')).toEqual([paperId]);
		expect((await getDownloadOverview(projectId, 'failed')).missing).toBe(1);
	});

	it('can be cancelled, and continue after a restart', async () => {
		const { projectId, paperId } = await setup();
		await db.insert(paperFiles).values({ projectId, paperId, status: 'downloading' });
		const waiting = await insertPaper(projectId, { title: 'Waiting' });
		await db.insert(paperFiles).values({ projectId, paperId: waiting, status: 'queued' });
		expect(await downloadQueue.cancel(projectId)).toBe(1);

		await downloadQueue.recover();
		await downloadQueue.idle();
		expect((await getDownloadOverview(projectId, 'included')).counts).toMatchObject({
			downloaded: 1,
			queued: 0
		});
	});
});

describe('the library', () => {
	it('removes files from the disk with their papers, and notices files removed by hand', async () => {
		const { projectId, paperId } = await setup();
		await download(paperId);
		await deletePaperFiles([paperId]);
		expect(readdirSync(projectFolder(projectId))).toEqual([]);
		expect(await openPaperFile(paperId)).toBeNull();
	});

	it('names files safely for any title', () => {
		const name = (title: string, firstAuthor: string | null = null) =>
			buildFileName({
				id: 'abcdefgh-1',
				title,
				publicationYear: null,
				openalexId: null,
				firstAuthor
			});
		expect(name('../../etc/passwd')).toBe('undated_etc-passwd_abcdefgh.pdf');
		expect(name('জৈব শোধনাগার', 'María José García-López')).toBe(
			'undated_garcia-lopez_abcdefgh.pdf'
		);
		expect(name('x'.repeat(500)).length).toBeLessThan(120);
	});
});

describe('isPrivateAddress', () => {
	it.each([
		'127.0.0.1',
		'10.1.2.3',
		'192.168.1.1',
		'169.254.169.254',
		'::1',
		'fd00::1',
		'::ffff:10.0.0.1'
	])('blocks %s', (address) => expect(isPrivateAddress(address)).toBe(true));
	it.each(['8.8.8.8', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8'])('allows %s', (address) =>
		expect(isPrivateAddress(address)).toBe(false)
	);
});
