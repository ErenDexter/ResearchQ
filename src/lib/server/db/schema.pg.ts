import { boolean, doublePrecision, index, integer, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// ─── Projects ──────────────────────────────────────────────────────
export const projects = pgTable('projects', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	name: text('name').notNull(),
	description: text('description').notNull(),
	status: text('status').notNull().default('active'), // 'active' | 'archived'
	relevanceDefinition: text('relevance_definition'), // LLM-generated paragraph
	relevanceCriteria: text('relevance_criteria'), // JSON: { relevant: string[], notRelevant: string[] }
	customPromptContext: text('custom_prompt_context'), // optional override
	createdAt: text('created_at')
		.notNull()
		.default(sql`now()::text`),
	updatedAt: text('updated_at')
		.notNull()
		.default(sql`now()::text`)
});

// ─── Project Dimensions (analysis framework per project) ───────────
export const projectDimensions = pgTable('project_dimensions', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	projectId: text('project_id')
		.notNull()
		.references(() => projects.id, { onDelete: 'cascade' }),
	name: text('name').notNull(), // e.g. "when", "methodology_type"
	label: text('label').notNull(), // e.g. "Timeline", "Methodology Type"
	description: text('description'), // what this dimension measures
	position: integer('position').notNull().default(0)
});

// ─── Journals ───────────────────────────────────────────────────────
export const journals = pgTable('journals', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	name: text('name').notNull(),
	issn: text('issn'),
	openalexId: text('openalex_id'),
	type: text('type').default('journal'), // 'journal' | 'conference' | 'proceedings' | 'repository' | 'other'
	publisher: text('publisher'), // e.g. 'ACM', 'IEEE', 'Elsevier', 'Springer', 'Wiley', 'SAGE', 'Taylor and Francis', 'Oxford Academics', 'AIS'
	relevanceRank: text('relevance_rank'), // 'core' | 'relevant' | 'peripheral'
	relevanceScore: doublePrecision('relevance_score'),
	focusAreas: text('focus_areas'), // JSON array of strings
	createdAt: text('created_at')
		.notNull()
		.default(sql`now()::text`)
});

// ─── Authors ────────────────────────────────────────────────────────
export const authors = pgTable('authors', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	name: text('name').notNull(),
	orcid: text('orcid'),
	openalexId: text('openalex_id'),
	affiliation: text('affiliation'),
	createdAt: text('created_at')
		.notNull()
		.default(sql`now()::text`)
});

// ─── Papers ─────────────────────────────────────────────────────────
export const papers = pgTable('papers', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	projectId: text('project_id')
		.references(() => projects.id, { onDelete: 'cascade' }),
	title: text('title').notNull(),
	doi: text('doi'),
	openalexId: text('openalex_id'), // unique per project (see papers_project_openalex_unique)
	abstract: text('abstract'),
	publicationYear: integer('publication_year'),
	paperUrl: text('paper_url'),
	summary: text('summary'),
	methodologySummary: text('methodology_summary'),
	targetPopulation: text('target_population'),
	focusedRegion: text('focused_region'),
	platformDomain: text('platform_domain'),
	isRelevant: boolean('is_relevant'), // null = not screened yet
	relevanceSource: text('relevance_source'), // 'ai' | 'ai_fallback' | 'auto_include' | 'manual' — who made the screening decision
	sourceType: text('source_type'), // 'journal_search' | 'author_search' | 'topic_search' | 'citation_search' | 'related_search'
	searchJobId: text('search_job_id'),
	journalName: text('journal_name'),
	citedByCount: integer('cited_by_count'),
	workType: text('work_type'), // OpenAlex type: 'article', 'review', 'preprint', ...
	relevanceConfidence: doublePrecision('relevance_confidence'), // the model's own 0–1 confidence in its screening decision
	oaStatus: text('oa_status'), // 'gold' | 'green' | 'hybrid' | 'bronze' | 'diamond' | 'closed'
	license: text('license'), // licence of the best open-access copy, e.g. 'cc-by'
	pdfUrl: text('pdf_url'), // direct PDF link of the best open-access copy
	hasOpenalexPdf: boolean('has_openalex_pdf'), // OpenAlex holds a copy of the PDF
	referencedWorks: text('referenced_works'), // JSON array of OpenAlex ids this paper cites
	needsDimensions: boolean('needs_dimensions').notNull().default(false), // details are saved, sorting by dimension is still to do
	linkCount: integer('link_count'), // papers found through reference lists: how many project papers they are linked to
	createdAt: text('created_at')
		.notNull()
		.default(sql`now()::text`)
}, (table) => [
	uniqueIndex('papers_project_openalex_unique').on(table.projectId, table.openalexId),
	index('papers_search_job_idx').on(table.searchJobId)
]);

// ─── Paper ↔ Author (many-to-many) ─────────────────────────────────
export const paperAuthors = pgTable('paper_authors', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	paperId: text('paper_id')
		.notNull()
		.references(() => papers.id, { onDelete: 'cascade' }),
	authorId: text('author_id')
		.notNull()
		.references(() => authors.id, { onDelete: 'cascade' }),
	position: integer('position')
}, (table) => [
	uniqueIndex('paper_authors_unique').on(table.paperId, table.authorId)
]);

// ─── Keywords ───────────────────────────────────────────────────────
export const keywords = pgTable('keywords', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	term: text('term').notNull().unique(),
	isBaseKeyword: boolean('is_base_keyword').notNull().default(false)
});

// ─── Project ↔ Keyword (scoped keywords with relevance) ────────────
export const projectKeywords = pgTable('project_keywords', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	projectId: text('project_id')
		.notNull()
		.references(() => projects.id, { onDelete: 'cascade' }),
	keywordId: text('keyword_id')
		.notNull()
		.references(() => keywords.id, { onDelete: 'cascade' }),
	isBaseKeyword: boolean('is_base_keyword').notNull().default(false),
	relevanceScore: doublePrecision('relevance_score').default(1.0),
	usageCount: integer('usage_count').notNull().default(0)
}, (table) => [
	uniqueIndex('project_keywords_unique').on(table.projectId, table.keywordId)
]);

// ─── Paper ↔ Keyword (many-to-many) ─────────────────────────────────
export const paperKeywords = pgTable('paper_keywords', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	paperId: text('paper_id')
		.notNull()
		.references(() => papers.id, { onDelete: 'cascade' }),
	keywordId: text('keyword_id')
		.notNull()
		.references(() => keywords.id, { onDelete: 'cascade' })
}, (table) => [
	uniqueIndex('paper_keywords_unique').on(table.paperId, table.keywordId)
]);

// ─── Paper ↔ Journal ────────────────────────────────────────────────
export const paperJournals = pgTable('paper_journals', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	paperId: text('paper_id')
		.notNull()
		.references(() => papers.id, { onDelete: 'cascade' }),
	journalId: text('journal_id')
		.notNull()
		.references(() => journals.id, { onDelete: 'cascade' })
}, (table) => [
	uniqueIndex('paper_journals_unique').on(table.paperId, table.journalId)
]);

// ─── Search Jobs ────────────────────────────────────────────────────
export const searchJobs = pgTable('search_jobs', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	projectId: text('project_id')
		.references(() => projects.id, { onDelete: 'cascade' }),
	type: text('type').notNull(), // 'journal' | 'author' | 'topic' | 'citation_forward' | 'citation_backward' | 'related' | 'database'
	query: text('query').notNull(),
	status: text('status').notNull().default('pending'),
	// 'pending' | 'queued' | 'searching' | 'filtering' | 'extracting' | 'completed' | 'failed'
	totalFound: integer('total_found').default(0),
	relevantCount: integer('relevant_count').default(0),
	progressPct: doublePrecision('progress_pct').default(0),
	error: text('error'),
	retryCount: integer('retry_count').notNull().default(0),
	maxRetries: integer('max_retries').notNull().default(3),
	lastPhase: text('last_phase'), // for resume on retry
	maxResults: integer('max_results'), // cap on papers to fetch (used by database strategy)
	dateFrom: text('date_from'), // YYYY-MM-DD — filter papers published on or after this date
	dateTo: text('date_to'), // YYYY-MM-DD — filter papers published on or before this date
	skipRelevanceFilter: boolean('skip_relevance_filter').notNull().default(false), // if true, skip Gemini Phase 3, mark all as relevant
	openAccessOnly: boolean('open_access_only').notNull().default(false), // topic searches
	titleAbstractOnly: boolean('title_abstract_only').notNull().default(false), // topic searches: ignore full-text matches
	screeningMode: text('screening_mode'), // 'ai' | 'none' (leave for a person) | 'include_all'; null on jobs from older versions
	stopReason: text('stop_reason'), // 'cap' when the spending cap stopped it; null when a person did
	spentMicros: integer('spent_micros').notNull().default(0), // what it has cost so far, in millionths of a dollar
	notice: text('notice'), // something the user should know about a job that did finish
	followRounds: integer('follow_rounds').notNull().default(0), // further rounds of reference following after this job
	followDirection: text('follow_direction').notNull().default('references'), // 'references' | 'cited_by' | 'both'
	followPerRound: integer('follow_per_round'), // most papers to add per round
	followMinLinks: integer('follow_min_links'), // a candidate must be linked to at least this many project papers
	round: integer('round').notNull().default(0), // 0 = started by a person, n = nth reference-following round
	parentJobId: text('parent_job_id'),
	completedPhases: text('completed_phases'), // JSON array e.g. ["search","store","filter","extract","keywords"]
	statusMessage: text('status_message'), // live progress detail shown in UI
	createdAt: text('created_at')
		.notNull()
		.default(sql`now()::text`),
	completedAt: text('completed_at')
});

// ─── Search Cursors (resumable pagination for database searches) ────
export const searchCursors = pgTable('search_cursors', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	projectId: text('project_id')
		.notNull()
		.references(() => projects.id, { onDelete: 'cascade' }),
	publisherId: text('publisher_id').notNull(),
	publisherName: text('publisher_name').notNull(),
	searchQuery: text('search_query').notNull(),
	nextCursor: text('next_cursor'), // null means exhausted
	totalFetched: integer('total_fetched').notNull().default(0),
	lastJobId: text('last_job_id')
		.references(() => searchJobs.id, { onDelete: 'set null' }),
	createdAt: text('created_at')
		.notNull()
		.default(sql`now()::text`),
	updatedAt: text('updated_at')
		.notNull()
		.default(sql`now()::text`)
}, (table) => [
	uniqueIndex('search_cursors_unique').on(table.projectId, table.publisherId, table.searchQuery)
]);

// ─── Job Works Cache (OpenAlex results staged for resilient processing) ──
export const jobWorksCache = pgTable('job_works_cache', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	jobId: text('job_id')
		.notNull()
		.references(() => searchJobs.id, { onDelete: 'cascade' }),
	openalexId: text('openalex_id').notNull(),
	workData: text('work_data').notNull(), // full OpenAlexWork JSON
	stored: boolean('stored').notNull().default(false), // Phase 2 processed
	createdAt: text('created_at')
		.notNull()
		.default(sql`now()::text`)
});

// ─── Search Plans: the searches a review needs, run in order ───────
export const searchPlans = pgTable('search_plans', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	projectId: text('project_id')
		.notNull()
		.references(() => projects.id, { onDelete: 'cascade' }),
	name: text('name').notNull(),
	status: text('status').notNull().default('planning'), // 'planning' | 'running' | 'paused' | 'waiting' | 'done'
	settings: text('settings'), // JSON PlanSettings: limits, screening and reference following for every search
	message: text('message'), // why it is paused or waiting
	followJobId: text('follow_job_id'), // first round of the reference following that ends the plan
	createdAt: text('created_at')
		.notNull()
		.default(sql`now()::text`),
	completedAt: text('completed_at')
}, (table) => [
	// One plan per project.
	uniqueIndex('search_plans_project_unique').on(table.projectId)
]);

// ─── Search Steps (individual steps within a plan) ──────────────────
export const searchSteps = pgTable('search_steps', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	planId: text('plan_id')
		.notNull()
		.references(() => searchPlans.id, { onDelete: 'cascade' }),
	jobId: text('job_id')
		.references(() => searchJobs.id, { onDelete: 'set null' }), // its latest run
	strategy: text('strategy').notNull(), // search type: 'topic'
	label: text('label'), // short name, e.g. "A1 superstructure"
	query: text('query').notNull().default(''),
	maxResults: integer('max_results'),
	dateFrom: text('date_from'),
	dateTo: text('date_to'),
	matches: integer('matches'), // what OpenAlex had for it when it was checked
	matchesWithinLimits: integer('matches_within_limits'), // the same, within the plan's limits
	countedAt: text('counted_at'),
	status: text('status').notNull().default('proposed'), // unused: a step's state is its job's
	reason: text('reason'), // why the search is in the plan
	position: integer('position').notNull().default(0),
	parentStepId: text('parent_step_id'), // which step generated this one
	papersFound: integer('papers_found').notNull().default(0),
	relevantFound: integer('relevant_found').notNull().default(0),
	createdAt: text('created_at')
		.notNull()
		.default(sql`now()::text`)
});

// ─── Analysis Tags (analysis-framework dimensions) ──────────────────
export const analysisTags = pgTable('analysis_tags', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	paperId: text('paper_id')
		.notNull()
		.references(() => papers.id, { onDelete: 'cascade' }),
	dimension: text('dimension').notNull(),
	value: text('value').notNull()
}, (table) => [
	index('analysis_tags_paper_idx').on(table.paperId)
]);

// ─── Review Methodologies (global library) ──────────────────────────
export const reviewMethodologies = pgTable('review_methodologies', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	name: text('name').notNull(),
	description: text('description').notNull(),
	type: text('type').notNull(), // 'systematic' | 'scoping' | 'meta_analysis' | 'qualitative' | 'mixed' | 'mapping' | 'rapid' | 'custom'
	domain: text('domain'), // 'health' | 'software_engineering' | 'social_sciences' | 'general'
	isBuiltIn: boolean('is_built_in').notNull().default(true),
	createdAt: text('created_at')
		.notNull()
		.default(sql`now()::text`)
});

// ─── Methodology Phases (steps within a methodology) ────────────────
export const methodologyPhases = pgTable('methodology_phases', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	methodologyId: text('methodology_id')
		.notNull()
		.references(() => reviewMethodologies.id, { onDelete: 'cascade' }),
	name: text('name').notNull(),
	description: text('description'),
	position: integer('position').notNull().default(0),
	expectedOutputs: text('expected_outputs') // JSON array of output type identifiers
});

// ─── Project Reviews (methodology applied to a project) ─────────────
export const projectReviews = pgTable('project_reviews', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	projectId: text('project_id')
		.notNull()
		.references(() => projects.id, { onDelete: 'cascade' }),
	methodologyId: text('methodology_id')
		.notNull()
		.references(() => reviewMethodologies.id),
	status: text('status').notNull().default('setup'), // 'setup' | 'in_progress' | 'completed'
	config: text('config'), // JSON: method-specific parameters
	startedAt: text('started_at'),
	completedAt: text('completed_at'),
	createdAt: text('created_at')
		.notNull()
		.default(sql`now()::text`)
});

// ─── Review Phase Progress (tracking per phase) ─────────────────────
export const reviewPhaseProgress = pgTable('review_phase_progress', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	projectReviewId: text('project_review_id')
		.notNull()
		.references(() => projectReviews.id, { onDelete: 'cascade' }),
	phaseId: text('phase_id')
		.notNull()
		.references(() => methodologyPhases.id),
	status: text('status').notNull().default('pending'), // 'pending' | 'in_progress' | 'completed' | 'skipped'
	notes: text('notes'),
	completedAt: text('completed_at')
});

// ─── Review Outputs (generated deliverables) ────────────────────────
export const reviewOutputs = pgTable('review_outputs', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	projectReviewId: text('project_review_id')
		.notNull()
		.references(() => projectReviews.id, { onDelete: 'cascade' }),
	phaseId: text('phase_id')
		.references(() => methodologyPhases.id),
	outputType: text('output_type').notNull(),
	title: text('title').notNull(),
	contentJson: text('content_json'), // structured data for tables/charts
	contentMarkdown: text('content_markdown'), // narrative/text content
	generatedAt: text('generated_at')
		.notNull()
		.default(sql`now()::text`)
});

// ─── Paper files (downloaded full text) ─────────────────────────────
// One row per paper whose PDF was requested. The file itself is on disk.
export const paperFiles = pgTable('paper_files', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	paperId: text('paper_id')
		.notNull()
		.references(() => papers.id, { onDelete: 'cascade' }),
	projectId: text('project_id')
		.notNull()
		.references(() => projects.id, { onDelete: 'cascade' }),
	status: text('status').notNull().default('queued'), // 'queued' | 'downloading' | 'downloaded' | 'failed'
	priority: integer('priority').notNull().default(0), // single requests go ahead of batches
	source: text('source'), // 'openalex' | 'open_access' | 'unpaywall' | 'upload'
	sourceUrl: text('source_url'),
	fileName: text('file_name'), // relative to the project's folder
	sizeBytes: integer('size_bytes'),
	sha256: text('sha256'),
	license: text('license'),
	errorCode: text('error_code'),
	error: text('error'),
	attempts: integer('attempts').notNull().default(0),
	requestedAt: text('requested_at')
		.notNull()
		.default(sql`now()::text`),
	downloadedAt: text('downloaded_at')
}, (table) => [
	uniqueIndex('paper_files_paper_unique').on(table.paperId),
	index('paper_files_project_status_idx').on(table.projectId, table.status)
]);

// ─── App settings ───────────────────────────────────────────────────
// Installation-wide settings from the Settings page, including API keys.
export const appSettings = pgTable('app_settings', {
	key: text('key').primaryKey(),
	value: text('value').notNull(),
	updatedAt: text('updated_at')
		.notNull()
		.default(sql`now()::text`)
});

// ─── Spending ───────────────────────────────────────────────────────
// One row per call that costs something. No foreign keys: what was spent stays on
// record after its project or search is deleted. Amounts are millionths of a dollar.
export const apiUsage = pgTable('api_usage', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	createdAt: text('created_at').notNull(), // ISO 8601, UTC
	service: text('service').notNull(), // 'anthropic' | 'google' | 'openai' | 'gateway' | 'openalex'
	model: text('model'),
	purpose: text('purpose').notNull(), // see $lib/spending
	projectId: text('project_id'),
	jobId: text('job_id'),
	inputTokens: integer('input_tokens').notNull().default(0),
	outputTokens: integer('output_tokens').notNull().default(0),
	costMicros: integer('cost_micros').notNull(), // while held: the most the call can cost
	freeMicros: integer('free_micros').notNull().default(0), // covered by a free allowance
	status: text('status').notNull(), // 'held' (call in progress) | 'done'
	estimated: boolean('estimated').notNull().default(false), // cut off, so counted at the most it can have cost
	priced: boolean('priced').notNull().default(true) // false: the model's price wasn't known
}, (table) => [
	index('api_usage_created_idx').on(table.createdAt),
	index('api_usage_job_idx').on(table.jobId)
]);

// Published model prices, refreshed daily (see server/prices.ts).
export const modelPrices = pgTable('model_prices', {
	model: text('model').primaryKey(), // 'anthropic/claude-haiku-5-5'
	price: text('price').notNull(), // JSON, see ModelPrice in $lib/spending
	fetchedAt: text('fetched_at').notNull()
});
