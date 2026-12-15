/** Search-job vocabulary shared by the server, the interface and review outputs. */

export const SEARCH_TYPES = [
	'topic',
	'journal',
	'author',
	'database',
	'citation_backward',
	'citation_forward',
	'related',
	'follow_references'
] as const;

export type SearchType = (typeof SEARCH_TYPES)[number];

/** Everything the job queue can run: searches, plus screening papers that are already in the project. */
export type JobType = SearchType | 'ai_screening';

export const JOB_TYPE_LABELS: Record<JobType, string> = {
	topic: 'Topic',
	journal: 'Journal',
	author: 'Author',
	database: 'Publisher',
	citation_backward: 'References of one paper',
	citation_forward: 'Papers citing one paper',
	related: 'Related papers',
	follow_references: 'Reference lists',
	ai_screening: 'AI screening'
};

/**
 * How a search's papers are screened:
 * - ai          — the AI model decides, and its decision can be changed
 * - none        — they wait for a person
 * - include_all — everything found is included
 */
export const SCREENING_MODES = ['ai', 'none', 'include_all'] as const;
export type ScreeningMode = (typeof SCREENING_MODES)[number];

/** Which papers reference following starts from. Stored as the job's query. */
export const FOLLOW_STARTS = ['included', 'not_excluded'] as const;
export type FollowStart = (typeof FOLLOW_STARTS)[number];

export const FINISHED_JOB_STATUSES = ['completed', 'failed', 'stopped'] as const;

export const isFinished = (status: string) =>
	(FINISHED_JOB_STATUSES as readonly string[]).includes(status);

export interface JobSummary {
	type: string;
	query: string;
	round?: number;
	followDirection?: string;
}

/** What a job searched for, in words. */
export function jobTitle(job: JobSummary): string {
	if (job.type === 'ai_screening') return 'Papers waiting to be screened';
	if (job.type === 'follow_references') {
		const what = {
			references: 'Papers your papers cite',
			cited_by: 'Papers that cite yours',
			both: 'Papers cited by or citing yours'
		}[job.followDirection ?? 'references'];
		return job.round && job.round > 1 ? `${what}, round ${job.round}` : (what ?? 'Reference lists');
	}
	return job.query || 'Project keywords';
}
