import { json } from '@sveltejs/kit';
import { and, count, desc, eq, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { FOLLOW_STARTS, SCREENING_MODES, SEARCH_TYPES, type ScreeningMode } from '$lib/search-jobs';
import { FOLLOW_DIRECTIONS, FOLLOW_LIMITS } from '$lib/settings';
import { db } from '$lib/server/db';
import { papers, projectKeywords, projects, searchJobs } from '$lib/server/db/schema';
import { jobQueue } from '$lib/server/job-queue';
import { OPTIONAL_QUERY_TYPES, usesProjectKeywords } from '$lib/server/jobs';
import { accessCondition } from '$lib/server/paper-filters';
import { resolveProjectId } from '$lib/server/project-context';
import { resolveWorkId, UnknownPaperError } from '$lib/server/openalex';
import { getCapabilities } from '$lib/server/settings';
import { asSpendingCapError, assertRoomForAi } from '$lib/server/spending';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url, cookies }) => {
	const projectId = await resolveProjectId(url.searchParams.get('projectId'), cookies);

	const jobs = await db
		.select()
		.from(searchJobs)
		.where(projectId ? eq(searchJobs.projectId, projectId) : undefined)
		.orderBy(desc(searchJobs.createdAt), desc(searchJobs.round));
	return json(jobs);
};

const date = z
	.union([z.literal(''), z.iso.date('Dates must be real dates, written YYYY-MM-DD')])
	.nullish()
	.transform((d) => d || null);
const limited = ({ min, max }: { min: number; max: number }) =>
	z.coerce.number().transform((n) => Math.min(max, Math.max(min, Math.round(n) || min)));

const bodySchema = z.object({
	type: z.enum(
		[...SEARCH_TYPES, 'ai_screening'],
		`type must be one of: ${SEARCH_TYPES.join(', ')}, ai_screening`
	),
	query: z
		.string()
		.nullish()
		.transform((q) => q?.trim() ?? ''),
	projectId: z.string().nullish(),
	maxResults: z.coerce.number().nullish(),
	dateFrom: date,
	dateTo: date,
	openAccessOnly: z.boolean().nullish(),
	titleAbstractOnly: z.boolean().nullish(),
	screening: z.enum(SCREENING_MODES).nullish(),
	/** Older clients: true means "include everything". */
	skipRelevanceFilter: z.boolean().nullish(),
	follow: z
		.object({
			enabled: z.boolean(),
			direction: z.enum(FOLLOW_DIRECTIONS).optional(),
			rounds: limited(FOLLOW_LIMITS.rounds).optional(),
			perRound: limited(FOLLOW_LIMITS.perRound).optional(),
			minLinks: limited(FOLLOW_LIMITS.minLinks).optional()
		})
		.nullish()
});

const fail = (error: string, status = 400) => json({ error }, { status });

export const POST: RequestHandler = async ({ request, cookies }) => {
	const parsed = bodySchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) return fail(parsed.error.issues[0].message);
	const body = parsed.data;
	const { type } = body;

	const projectId = await resolveProjectId(body.projectId, cookies);
	if (!projectId) return fail('No project found. Create a project first.');
	const [project] = await db
		.select({ id: projects.id })
		.from(projects)
		.where(eq(projects.id, projectId))
		.limit(1);
	if (!project) return fail('Project not found', 404);

	// Catch what can be caught now, rather than as a failed search a minute later.
	const capabilities = await getCapabilities();
	const follow = { ...capabilities.follow, ...body.follow };
	let query = body.query;

	// Screening covers what is already in the project, so the default for searches doesn't apply.
	const openAccessOnly =
		body.openAccessOnly ?? (type !== 'ai_screening' && capabilities.openAccessByDefault);

	if (type === 'ai_screening') {
		if (!capabilities.ai) {
			return fail('AI is off. Choose a provider and add its API key in Settings first.', 409);
		}
		const [{ waiting }] = await db
			.select({ waiting: count() })
			.from(papers)
			.where(
				and(
					eq(papers.projectId, projectId),
					openAccessOnly ? accessCondition('open') : undefined,
					or(
						isNull(papers.isRelevant),
						and(
							eq(papers.isRelevant, true),
							or(isNull(papers.summary), eq(papers.needsDimensions, true))
						)
					)
				)
			);
		if (waiting === 0) return fail('Every paper is already screened.');
	} else if (type === 'follow_references') {
		if (!(FOLLOW_STARTS as readonly string[]).includes(query)) query = 'included';
	} else if (!query && !OPTIONAL_QUERY_TYPES.includes(type)) {
		return fail('query is required for this search type');
	}

	if (usesProjectKeywords(type, query)) {
		const [{ n }] = await db
			.select({ n: count() })
			.from(projectKeywords)
			.where(eq(projectKeywords.projectId, projectId));
		if (n === 0) {
			return fail(
				'This search uses the project’s keywords, and there are none yet. Add some on the Keywords page first.'
			);
		}
	}
	if (type === 'citation_forward' || type === 'citation_backward' || type === 'related') {
		try {
			query = await resolveWorkId(query);
		} catch (err) {
			if (err instanceof UnknownPaperError) return fail(err.message);
			// OpenAlex is unreachable right now: let the job retry on its own.
		}
	}

	const screeningMode: ScreeningMode =
		type === 'ai_screening'
			? 'ai'
			: (body.screening ??
				(body.skipRelevanceFilter ? 'include_all' : capabilities.screenByDefault ? 'ai' : 'none'));

	if (screeningMode === 'ai' && capabilities.ai) {
		try {
			await assertRoomForAi();
		} catch (err) {
			const cap = asSpendingCapError(err);
			if (cap) return fail(cap.message, 409);
			throw err;
		}
	}

	const isFollow = type === 'follow_references';
	const following = isFollow || (type !== 'ai_screening' && follow.enabled);

	const [job] = await db
		.insert(searchJobs)
		.values({
			projectId,
			type,
			query,
			status: 'pending',
			maxResults:
				(type === 'database' || type === 'topic') && body.maxResults
					? Math.min(Math.max(Math.round(body.maxResults) || 200, 50), 10000)
					: null,
			dateFrom: body.dateFrom,
			dateTo: body.dateTo,
			screeningMode,
			skipRelevanceFilter: screeningMode === 'include_all',
			openAccessOnly,
			titleAbstractOnly: type === 'topic' && !!body.titleAbstractOnly,
			// A reference search is itself the first round.
			round: isFollow ? 1 : 0,
			followRounds: following ? follow.rounds - (isFollow ? 1 : 0) : 0,
			followDirection: follow.direction,
			followPerRound: following ? follow.perRound : null,
			followMinLinks: following ? follow.minLinks : null
		})
		.returning();

	// One job at a time keeps us within the providers' rate limits.
	jobQueue.enqueue(job.id);
	return json(job, { status: 201 });
};
