/**
 * Protocol files: a project's screening criteria, dimensions, keywords and
 * search plan in one JSON file, so a review can be shared, repeated and
 * reported. Exports also record what each search found when it last ran.
 *
 * The importer accepts files written by hand too, including an earlier layout
 * where reference following was nested as `followReferences.follow`.
 */
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { SCREENING_MODES } from '$lib/search-jobs';
import { PROTOCOL_FORMAT, PROTOCOL_VERSION, type PlanRun } from '$lib/search-plan';
import { FOLLOW_DIRECTIONS } from '$lib/settings';
import { db } from './db';
import { keywords, projectDimensions, projectKeywords, projects } from './db/schema';
import { loadPromptContext } from './project-context';
import {
	applyToPlan,
	cleanSearches,
	getPlanView,
	PlanError,
	type PlanSettingsPatch
} from './search-plan';

const text = z.string().trim();
const follow = z.object({
	enabled: z.boolean().optional(),
	direction: z.enum(FOLLOW_DIRECTIONS).optional(),
	rounds: z.number().optional(),
	perRound: z.number().optional(),
	minLinks: z.number().optional()
});

export const protocolSchema = z.object({
	format: z.string().optional(),
	version: z.number().optional(),
	project: z.object({
		name: text.min(1, 'The file gives no project name.').max(200),
		description: text.max(20_000).optional()
	}),
	relevanceDefinition: text.max(20_000).nullish(),
	relevanceCriteria: z
		.object({
			relevant: z.array(text).default([]),
			notRelevant: z.array(text).default([])
		})
		.nullish(),
	dimensions: z
		.array(
			z.object({
				name: text.min(1, 'Every dimension needs a name.'),
				label: text.optional(),
				description: text.nullish()
			})
		)
		.default([]),
	keywords: z.array(text).default([]),
	search: z
		.object({
			openAccessOnly: z.boolean().optional(),
			titleAbstractOnly: z.boolean().optional(),
			screening: z.enum(SCREENING_MODES).optional()
		})
		.default({}),
	followReferences: follow.extend({ follow: follow.optional() }).nullish(),
	queries: z
		.array(
			z.object({
				id: text.optional(),
				label: text.nullish(),
				query: z.string(),
				maxResults: z.number().nullish(),
				dateFrom: z.string().nullish(),
				dateTo: z.string().nullish(),
				note: z.string().nullish()
			})
		)
		.default([])
});
export type Protocol = z.infer<typeof protocolSchema>;

/** Reads a protocol file, or says plainly what is wrong with it. */
export function parseProtocol(raw: unknown): Protocol {
	const parsed = protocolSchema.safeParse(raw);
	if (!parsed.success) {
		const issue = parsed.error.issues[0];
		const where = issue.path.length ? ` (at ${issue.path.join('.')})` : '';
		throw new PlanError(`This isn’t a protocol file ResearchQ can read: ${issue.message}${where}`);
	}
	if (parsed.data.format && parsed.data.format !== PROTOCOL_FORMAT) {
		throw new PlanError('This isn’t a ResearchQ protocol file.');
	}
	if ((parsed.data.version ?? PROTOCOL_VERSION) > PROTOCOL_VERSION) {
		throw new PlanError(
			'This protocol was written by a newer version of ResearchQ. Update ResearchQ to read it.'
		);
	}
	return parsed.data;
}

function planPartOf(protocol: Protocol) {
	const f = protocol.followReferences;
	// A followReferences section means following, unless it says otherwise.
	const following = f
		? { ...f, ...f.follow, enabled: f.follow?.enabled ?? f.enabled ?? true }
		: null;
	const settings: PlanSettingsPatch = {
		openAccessOnly: protocol.search.openAccessOnly,
		titleAbstractOnly: protocol.search.titleAbstractOnly,
		screening: protocol.search.screening,
		follow: following
			? {
					enabled: following.enabled,
					direction: following.direction,
					rounds: following.rounds,
					perRound: following.perRound,
					minLinks: following.minLinks
				}
			: { enabled: false }
	};
	const searches = protocol.queries.map((q) => ({
		label: q.label ?? q.id ?? null,
		query: q.query,
		maxResults: q.maxResults ?? null,
		dateFrom: q.dateFrom ?? null,
		dateTo: q.dateTo ?? null,
		note: q.note ?? null
	}));
	return { settings, searches };
}

async function uniqueName(name: string): Promise<string> {
	const taken = new Set(
		(await db.select({ name: projects.name }).from(projects)).map((p) => p.name)
	);
	if (!taken.has(name)) return name;
	for (let n = 2; ; n++) if (!taken.has(`${name} (${n})`)) return `${name} (${n})`;
}

/** Makes a new project from a protocol file. Nothing is left behind if it fails. */
export async function importProtocol(
	raw: unknown
): Promise<{ projectId: string; name: string; searches: number }> {
	const protocol = parseProtocol(raw);
	const { settings, searches } = planPartOf(protocol);
	cleanSearches(searches); // every search is checked before anything is saved

	const name = await uniqueName(protocol.project.name);
	const [project] = await db
		.insert(projects)
		.values({
			name,
			description: protocol.project.description || protocol.relevanceDefinition || name,
			relevanceDefinition: protocol.relevanceDefinition ?? null,
			relevanceCriteria: protocol.relevanceCriteria
				? JSON.stringify(protocol.relevanceCriteria)
				: null
		})
		.returning({ id: projects.id });
	try {
		for (const [position, d] of protocol.dimensions.entries()) {
			await db.insert(projectDimensions).values({
				projectId: project.id,
				name: d.name,
				label: d.label || d.name,
				description: d.description ?? null,
				position
			});
		}
		for (const term of new Set(protocol.keywords.map((k) => k.toLowerCase()).filter(Boolean))) {
			await db.insert(keywords).values({ term }).onConflictDoNothing({ target: keywords.term });
			const [keyword] = await db
				.select({ id: keywords.id })
				.from(keywords)
				.where(eq(keywords.term, term))
				.limit(1);
			await db
				.insert(projectKeywords)
				.values({
					projectId: project.id,
					keywordId: keyword.id,
					isBaseKeyword: true,
					relevanceScore: 1
				})
				.onConflictDoNothing();
		}
		const { added } = await applyToPlan(project.id, settings, searches);
		return { projectId: project.id, name, searches: added };
	} catch (err) {
		await db.delete(projects).where(eq(projects.id, project.id));
		throw err;
	}
}

/** Adds a protocol's searches and settings to an existing project's plan. Its criteria stay as they are. */
export async function importIntoPlan(
	projectId: string,
	raw: unknown
): Promise<{ added: number; skipped: number }> {
	const { settings, searches } = planPartOf(parseProtocol(raw));
	return applyToPlan(projectId, settings, searches);
}

const lastRun = (run: PlanRun | null | undefined) =>
	run
		? {
				status: run.status,
				ranAt: run.completedAt ?? run.createdAt,
				found: run.found,
				added: run.added,
				included: run.included,
				excluded: run.excluded,
				unscreened: run.unscreened
			}
		: null;

/** The project's protocol, with what each search found when it last ran. */
export async function exportProtocol(projectId: string) {
	const ctx = await loadPromptContext(projectId);
	const plan = await getPlanView(projectId);
	const [project] = await db
		.select({ relevanceDefinition: projects.relevanceDefinition })
		.from(projects)
		.where(eq(projects.id, projectId))
		.limit(1);
	const dimensions = await db
		.select()
		.from(projectDimensions)
		.where(eq(projectDimensions.projectId, projectId))
		.orderBy(asc(projectDimensions.position));
	const { follow, ...search } = plan.settings;
	return {
		format: PROTOCOL_FORMAT,
		version: PROTOCOL_VERSION,
		exportedAt: new Date().toISOString(),
		project: { name: ctx.projectName, description: ctx.projectDescription },
		relevanceDefinition: project?.relevanceDefinition ?? null,
		relevanceCriteria: ctx.relevanceCriteria,
		dimensions: dimensions.map((d) => ({
			name: d.name,
			label: d.label,
			description: d.description
		})),
		keywords: ctx.baseKeywords,
		search,
		followReferences: {
			...follow,
			lastRuns: plan.followRounds.map(lastRun)
		},
		queries: plan.searches.map((s) => ({
			label: s.label,
			query: s.query,
			maxResults: s.maxResults,
			...(s.dateFrom ? { dateFrom: s.dateFrom } : {}),
			...(s.dateTo ? { dateTo: s.dateTo } : {}),
			...(s.note ? { note: s.note } : {}),
			lastRun: lastRun(s.run)
		})),
		totals: {
			found: plan.totals.found,
			added: plan.totals.added,
			included: plan.totals.included,
			unscreened: plan.totals.unscreened,
			spentUsd: plan.totals.spentMicros / 1e6
		}
	};
}
