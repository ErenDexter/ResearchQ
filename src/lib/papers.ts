import type { PaperFile } from './downloads';
import type { Tone } from './components/ui/Status.svelte';

/**
 * Ways to narrow a list by how freely its papers can be read:
 * - open   — OpenAlex knows a free copy, though sometimes only as a web page
 * - pdf    — that free copy is a PDF that can be downloaded
 * - closed — behind a paywall
 */
export const PAPER_ACCESS = ['open', 'pdf', 'closed'] as const;
export type PaperAccess = (typeof PAPER_ACCESS)[number];

export const PAPER_ACCESS_LABELS: Record<PaperAccess, string> = {
	open: 'Open access',
	pdf: 'Open, with a PDF',
	closed: 'Closed access'
};

/** A paper as the papers API returns it. */
export interface Paper {
	id: string;
	title: string;
	doi: string | null;
	openalexId: string | null;
	abstract: string | null;
	publicationYear: number | null;
	paperUrl: string | null;
	summary: string | null;
	methodologySummary: string | null;
	targetPopulation: string | null;
	focusedRegion: string | null;
	platformDomain: string | null;
	isRelevant: boolean | null;
	relevanceSource: string | null;
	relevanceConfidence: number | null;
	sourceType: string | null;
	journalName: string | null;
	citedByCount: number | null;
	linkCount: number | null;
	workType: string | null;
	oaStatus: string | null;
	license: string | null;
	pdfUrl: string | null;
	hasOpenalexPdf: boolean | null;
	authors: { name: string; orcid: string | null; affiliation: string | null }[];
	file: PaperFile | null;
}

export interface PaperPage<T = Paper> {
	papers: T[];
	total: number;
	counts: { included: number; unscreened: number; excluded: number };
	page: number;
	limit: number;
}

/** Values the AI uses for "the abstract doesn't say". */
export const isStated = (value: string | null | undefined): value is string =>
	!!value && !/^(not specified|general|extraction failed|n\/a|none)\b/i.test(value.trim());

export function decisionStatus(paper: Pick<Paper, 'isRelevant' | 'relevanceSource'>): { label: string; tone: Tone } {
	if (paper.isRelevant === null) return { label: 'To screen', tone: 'neutral' };
	if (!paper.isRelevant) return { label: 'Excluded', tone: 'neg' };
	return paper.relevanceSource === 'ai_fallback'
		? { label: 'Included, please check', tone: 'warn' }
		: { label: 'Included', tone: 'pos' };
}

export const authorLine = (authors: { name: string }[], most = 3) =>
	authors
		.slice(0, most)
		.map((a) => a.name)
		.join(', ') + (authors.length > most ? ` +${authors.length - most}` : '');

/** Titles from OpenAlex can contain markup such as <i> and <sub>. */
export const plainTitle = (title: string) => title.replace(/<\/?[a-z][^>]*>/gi, '').replace(/\s+/g, ' ').trim();
