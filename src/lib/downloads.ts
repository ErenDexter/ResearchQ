/** Full-text download vocabulary shared by the server and the interface. */

export type FileStatus = 'queued' | 'downloading' | 'downloaded' | 'failed';
export type FileSource = 'openalex' | 'open_access' | 'unpaywall' | 'upload';

export const FILE_SOURCE_LABELS: Record<FileSource, string> = {
	openalex: 'OpenAlex',
	open_access: 'Open-access link',
	unpaywall: 'Unpaywall',
	upload: 'Added by you'
};

export type DownloadErrorCode =
	| 'allowance'
	| 'cap'
	| 'bad_key'
	| 'needs_key'
	| 'blocked'
	| 'not_pdf'
	| 'too_large'
	| 'unreachable'
	| 'storage'
	| 'no_copy';

/** Why a download failed and what to do about it, most useful explanation first. */
export const DOWNLOAD_ERRORS: Record<DownloadErrorCode, string> = {
	storage:
		'The file couldn’t be saved. Check that the disk has space and the papers folder is writable.',
	allowance:
		'Today’s OpenAlex allowance is used up, and no other link worked. It resets at midnight UTC.',
	cap: 'Getting it from OpenAlex would go over your spending cap, and no other link worked. Raise the cap on the Spending page, then try again.',
	bad_key: 'OpenAlex didn’t accept the API key. Check it in Settings.',
	needs_key: 'OpenAlex has this PDF. Add a free OpenAlex key in Settings to download it.',
	too_large: 'The file is larger than 200 MB.',
	blocked:
		'The publisher’s site blocks automatic downloads. Open the paper, save the PDF and add it here.',
	not_pdf: 'The link leads to a web page, not a PDF. Open the paper, save the PDF and add it here.',
	unreachable: 'The site didn’t respond. Try again later.',
	no_copy: 'No open-access PDF is known for this paper. If you have access to it, add the PDF here.'
};

/** Errors that only a person can get past, so retrying automatically is pointless. */
export const NEEDS_PERSON: readonly DownloadErrorCode[] = [
	'blocked',
	'not_pdf',
	'no_copy',
	'too_large'
];

/** OpenAlex's price for one of its own copies, and what a free account gets each day. */
export const OPENALEX_USD_PER_PDF = 0.01;
export const OPENALEX_FREE_USD_PER_DAY = 1;

export interface PaperFile {
	status: FileStatus;
	source: FileSource | null;
	fileName: string | null;
	sizeBytes: number | null;
	license: string | null;
	errorCode: DownloadErrorCode | null;
	error: string | null;
	downloadedAt: string | null;
}

export interface DownloadOverview {
	counts: Record<FileStatus, number>;
	totalBytes: number;
	/** Papers in the chosen scope that have no PDF yet, are not waiting for one and may have a free copy. */
	missing: number;
	/** Papers in the scope without a PDF that a batch leaves out, because they are behind a paywall. */
	closed: number;
	/** How many of those OpenAlex holds a copy of. */
	missingOnOpenAlex: number;
}

export const DOWNLOAD_SCOPES = ['included', 'not_excluded', 'failed'] as const;
export type DownloadScope = (typeof DOWNLOAD_SCOPES)[number];

export function formatBytes(bytes: number): string {
	if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
	if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
	return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
}
