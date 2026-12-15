/**
 * Downloads one PDF from an address we were given by OpenAlex or Unpaywall.
 *
 * Those addresses come from outside, so this only talks to public http(s)
 * hosts (checked again on every redirect), limits the size, and keeps a file
 * only if it really is a PDF. Files are written under a temporary name and
 * renamed when complete, so a crash never leaves a half file that looks whole.
 */
import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { BlockList, isIP, isIPv6 } from 'node:net';
import { dirname } from 'node:path';
import type { DownloadErrorCode } from '$lib/downloads';

export class DownloadError extends Error {
	constructor(
		readonly code: DownloadErrorCode,
		/** Detail for the log. Never include an address here: it may contain an API key. */
		message: string,
		/** How long the server asks us to wait before trying again, if it said so. */
		readonly retryAfterMs: number | null = null
	) {
		super(message);
		this.name = 'DownloadError';
	}
}

/** Limits, adjustable by tests. */
export const downloadLimits = {
	maxBytes: 200 * 1024 * 1024,
	timeoutMs: 180_000,
	allowPrivateHosts: false
};

const MAX_REDIRECTS = 10;
const USER_AGENT = 'Mozilla/5.0 (compatible; ResearchQ; open-access paper download)';

const privateAddresses = new BlockList();
for (const [network, prefix] of [
	['0.0.0.0', 8],
	['10.0.0.0', 8],
	['100.64.0.0', 10],
	['127.0.0.0', 8],
	['169.254.0.0', 16],
	['172.16.0.0', 12],
	['192.168.0.0', 16]
] as const) {
	privateAddresses.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
	['::', 127],
	['fc00::', 7],
	['fe80::', 10]
] as const) {
	privateAddresses.addSubnet(network, prefix, 'ipv6');
}

export function isPrivateAddress(address: string): boolean {
	const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
	if (mapped) return privateAddresses.check(mapped, 'ipv4');
	return privateAddresses.check(address, isIPv6(address) ? 'ipv6' : 'ipv4');
}

/** Keeps a link in third-party data from reaching services on the server's own network. */
async function assertPublicHost(url: URL): Promise<void> {
	if (url.protocol !== 'https:' && url.protocol !== 'http:') {
		throw new DownloadError('not_pdf', `Unsupported link type ${url.protocol}`);
	}
	if (downloadLimits.allowPrivateHosts) return;
	const host = url.hostname.replace(/^\[|\]$/g, '');
	let addresses: string[];
	try {
		addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
	} catch {
		throw new DownloadError('unreachable', 'Host not found');
	}
	if (addresses.some(isPrivateAddress)) {
		throw new DownloadError('blocked', 'The link points to a private network address');
	}
}

function retryAfterMs(res: Response): number | null {
	const header = res.headers.get('retry-after');
	if (!header) return null;
	const seconds = Number(header);
	const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
	return Number.isFinite(ms) && ms > 0 ? ms : null;
}

function describeStatus(res: Response): DownloadError {
	const message = `HTTP ${res.status}`;
	if (res.status === 429 || res.status >= 500) {
		return new DownloadError('unreachable', message, retryAfterMs(res));
	}
	if (res.status === 404 || res.status === 410) return new DownloadError('no_copy', message);
	return new DownloadError('blocked', message);
}

/** Like fetch, but checks every hop and carries cookies, which some publishers' redirects rely on. */
async function followRedirects(address: string, signal: AbortSignal): Promise<Response> {
	let url = new URL(address);
	const cookies = new Map<string, Map<string, string>>();

	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		await assertPublicHost(url);
		const jar = cookies.get(url.host) ?? new Map<string, string>();
		const res = await fetch(url, {
			redirect: 'manual',
			signal,
			headers: {
				'User-Agent': USER_AGENT,
				Accept: 'application/pdf,*/*;q=0.8',
				...(jar.size > 0 ? { Cookie: [...jar].map((c) => c.join('=')).join('; ') } : {})
			}
		});
		const location = res.headers.get('location');
		if (res.status < 300 || res.status >= 400 || !location) return res;

		for (const cookie of res.headers.getSetCookie()) {
			const [name, ...value] = cookie.split(';', 1)[0].split('=');
			jar.set(name.trim(), value.join('='));
		}
		cookies.set(url.host, jar);
		await res.body?.cancel();
		url = new URL(location, url);
	}
	throw new DownloadError('blocked', 'Too many redirects');
}

export interface SavedPdf {
	sizeBytes: number;
	sha256: string;
}

/** Writes a stream to `path` if it is a PDF within the size limit. */
export async function savePdf(chunks: AsyncIterable<Uint8Array>, path: string): Promise<SavedPdf> {
	const temporary = `${path}.part`;
	const hash = createHash('sha256');
	let sizeBytes = 0;
	let head = Buffer.alloc(0);
	let verified = false;

	const toStorageError = (err: unknown) =>
		new DownloadError('storage', err instanceof Error ? err.message : String(err));

	let file;
	try {
		await mkdir(dirname(path), { recursive: true });
		file = await open(temporary, 'w');
	} catch (err) {
		throw toStorageError(err);
	}

	// The PDF header may follow a little leading junk, so look at the first kilobyte.
	const verify = () => {
		if (!head.includes('%PDF-')) throw new DownloadError('not_pdf', 'The response is not a PDF');
		verified = true;
	};

	try {
		for await (const chunk of chunks) {
			sizeBytes += chunk.byteLength;
			if (sizeBytes > downloadLimits.maxBytes) {
				throw new DownloadError('too_large', 'Larger than the size limit');
			}
			if (!verified) {
				head = Buffer.concat([head, chunk.subarray(0, 1024)]);
				if (head.byteLength >= 1024) verify();
			}
			hash.update(chunk);
			await file.write(chunk).catch((err) => {
				throw toStorageError(err);
			});
		}
		if (!verified) verify();
		await file.close();
		file = null;
		await rename(temporary, path).catch((err) => {
			throw toStorageError(err);
		});
		return { sizeBytes, sha256: hash.digest('hex') };
	} finally {
		await file?.close().catch(() => {});
		await rm(temporary, { force: true }).catch(() => {});
	}
}

export async function fetchPdf(url: string, path: string): Promise<SavedPdf> {
	const signal = AbortSignal.timeout(downloadLimits.timeoutMs);
	try {
		const res = await followRedirects(url, signal);
		if (!res.ok || !res.body) {
			await res.body?.cancel();
			throw describeStatus(res);
		}
		if (Number(res.headers.get('content-length')) > downloadLimits.maxBytes) {
			await res.body.cancel();
			throw new DownloadError('too_large', 'Larger than the size limit');
		}
		return await savePdf(res.body as unknown as AsyncIterable<Uint8Array>, path);
	} catch (err) {
		if (err instanceof DownloadError) throw err;
		// Dropped connection, DNS failure, TLS problem or timeout.
		throw new DownloadError('unreachable', err instanceof Error ? err.message : String(err));
	}
}
