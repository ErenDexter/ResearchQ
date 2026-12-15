import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

// ─── Projects ──────────────────────────────────────────────────────
export const projects = sqliteTable('projects', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	name: text('name').notNull(),
	description: text('description').notNull(),
	status: text('status').notNull().default('active'),
	relevanceDefinition: text('relevance_definition'),
	relevanceCriteria: text('relevance_criteria'),
	customPromptContext: text('custom_prompt_context'),
	createdAt: text('created_at')
		.notNull()
		.default(sql`(CURRENT_TIMESTAMP)`),
	updatedAt: text('updated_at')
		.notNull()
		.default(sql`(CURRENT_TIMESTAMP)`)
});

// ─── Project Dimensions ────────────────────────────────────────────
export const projectDimensions = sqliteTable('project_dimensions', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	projectId: text('project_id')
		.notNull()
		.references(() => projects.id, { onDelete: 'cascade' }),
	name: text('name').notNull(),
	label: text('label').notNull(),
	description: text('description'),
	position: integer('position').notNull().default(0)
});

// ─── Journals ──────────────────────────────────────────────────────
export const journals = sqliteTable('journals', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	name: text('name').notNull(),
	issn: text('issn'),
	openalexId: text('openalex_id'),
	type: text('type').default('journal'),
	publisher: text('publisher'),
	relevanceRank: text('relevance_rank'),
	relevanceScore: real('relevance_score'),
	focusAreas: text('focus_areas'),
	createdAt: text('created_at')
		.notNull()
		.default(sql`(CURRENT_TIMESTAMP)`)
});

// ─── Authors ───────────────────────────────────────────────────────
export const authors = sqliteTable('authors', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	name: text('name').notNull(),
	orcid: text('orcid'),
	openalexId: text('openalex_id'),
	affiliation: text('affiliation'),
	createdAt: text('created_at')
		.notNull()
		.default(sql`(CURRENT_TIMESTAMP)`)
});

// ─── Papers ────────────────────────────────────────────────────────
export const papers = sqliteTable('papers', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	projectId: text('project_id')
		.references(() => projects.id, { onDelete: 'cascade' }),
	title: text('title').notNull(),
	doi: text('doi'),
	openalexId: text('openalex_id'),
	abstract: text('abstract'),
	publicationYear: integer('publication_year'),
	paperUrl: text('paper_url'),
	summary: text('summary'),
	methodologySummary: text('methodology_summary'),
	targetPopulation: text('target_population'),
	focusedRegion: text('focused_region'),
	platformDomain: text('platform_domain'),
	isRelevant: integer('is_relevant', { mode: 'boolean' }),
	relevanceSource: text('relevance_source'),
	sourceType: text('source_type'),
	searchJobId: text('search_job_id'),
	journalName: text('journal_name'),
	citedByCount: integer('cited_by_count'),
	workType: text('work_type'), // OpenAlex type: 'article', 'review', 'preprint', ...
	relevanceConfidence: real('relevance_confidence'), // the model's own 0–1 confidence in its screening decision
	oaStatus: text('oa_status'), // 'gold' | 'green' | 'hybrid' | 'bronze' | 'diamond' | 'closed'
	license: text('license'), // licence of the best open-access copy, e.g. 'cc-by'
	pdfUrl: text('pdf_url'), // direct PDF link of the best open-access copy
	hasOpenalexPdf: integer('has_openalex_pdf', { mode: 'boolean' }), // OpenAlex holds a copy of the PDF
	referencedWorks: text('referenced_works'), // JSON array of OpenAlex ids this paper cites
	needsDimensions: integer('needs_dimensions', { mode: 'boolean' }).notNull().default(false), // details are saved, sorting by dimension is still to do
	linkCount: integer('link_count'), // papers found through reference lists: how many project papers they are linked to
	createdAt: text('created_at')
		.notNull()
		.default(sql`(CURRENT_TIMESTAMP)`)
}, (table) => [
	uniqueIndex('papers_project_openalex_unique').on(table.projectId, table.openalexId),
	index('papers_search_job_idx').on(table.searchJobId)
]);

// ─── Paper ↔ Author ────────────────────────────────────────────────
export const paperAuthors = sqliteTable('paper_authors', {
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

// ─── Keywords ──────────────────────────────────────────────────────
export const keywords = sqliteTable('keywords', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	term: text('term').notNull().unique(),
	isBaseKeyword: integer('is_base_keyword', { mode: 'boolean' }).notNull().default(false)
});

// ─── Project ↔ Keyword ─────────────────────────────────────────────
export const projectKeywords = sqliteTable('project_keywords', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	projectId: text('project_id')
		.notNull()
		.references(() => projects.id, { onDelete: 'cascade' }),
	keywordId: text('keyword_id')
		.notNull()
		.references(() => keywords.id, { onDelete: 'cascade' }),
	isBaseKeyword: integer('is_base_keyword', { mode: 'boolean' }).notNull().default(false),
	relevanceScore: real('relevance_score').default(1.0),
	usageCount: integer('usage_count').notNull().default(0)
}, (table) => [
	uniqueIndex('project_keywords_unique').on(table.projectId, table.keywordId)
]);

// ─── Paper ↔ Keyword ───────────────────────────────────────────────
export const paperKeywords = sqliteTable('paper_keywords', {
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

// ─── Paper ↔ Journal ───────────────────────────────────────────────
export const paperJournals = sqliteTable('paper_journals', {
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

// ─── Search Jobs ───────────────────────────────────────────────────
export const searchJobs = sqliteTable('search_jobs', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	projectId: text('project_id')
		.references(() => projects.id, { onDelete: 'cascade' }),
	type: text('type').notNull(),
	query: text('query').notNull(),
	status: text('status').notNull().default('pending'),
	totalFound: integer('total_found').default(0),
	relevantCount: integer('relevant_count').default(0),
	progressPct: real('progress_pct').default(0),
	error: text('error'),
	retryCount: integer('retry_count').notNull().default(0),
	maxRetries: integer('max_retries').notNull().default(3),
	lastPhase: text('last_phase'),
	maxResults: integer('max_results'),
	dateFrom: text('date_from'),
	dateTo: text('date_to'),
	skipRelevanceFilter: integer('skip_relevance_filter', { mode: 'boolean' }).notNull().default(false),
	openAccessOnly: integer('open_access_only', { mode: 'boolean' }).notNull().default(false), // topic searches
	titleAbstractOnly: integer('title_abstract_only', { mode: 'boolean' }).notNull().default(false), // topic searches: ignore full-text matches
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
	completedPhases: text('completed_phases'),
	statusMessage: text('status_message'),
	createdAt: text('created_at')
		.notNull()
		.default(sql`(CURRENT_TIMESTAMP)`),
	completedAt: text('completed_at')
});

// ─── Search Cursors ────────────────────────────────────────────────
export const searchCursors = sqliteTable('search_cursors', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	projectId: text('project_id')
		.notNull()
		.references(() => projects.id, { onDelete: 'cascade' }),
	publisherId: text('publisher_id').notNull(),
	publisherName: text('publisher_name').notNull(),
	searchQuery: text('search_query').notNull(),
	nextCursor: text('next_cursor'),
	totalFetched: integer('total_fetched').notNull().default(0),
	lastJobId: text('last_job_id')
		.references(() => searchJobs.id, { onDelete: 'set null' }),
	createdAt: text('created_at')
		.notNull()
		.default(sql`(CURRENT_TIMESTAMP)`),
	updatedAt: text('updated_at')
		.notNull()
		.default(sql`(CURRENT_TIMESTAMP)`)
}, (table) => [
	uniqueIndex('search_cursors_unique').on(table.projectId, table.publisherId, table.searchQuery)
]);

// ─── Job Works Cache ───────────────────────────────────────────────
export const jobWorksCache = sqliteTable('job_works_cache', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	jobId: text('job_id')
		.notNull()
		.references(() => searchJobs.id, { onDelete: 'cascade' }),
	openalexId: text('openalex_id').notNull(),
	workData: text('work_data').notNull(),
	stored: integer('stored', { mode: 'boolean' }).notNull().default(false),
	createdAt: text('created_at')
		.notNull()
		.default(sql`(CURRENT_TIMESTAMP)`)
});

// ─── Search Plans: the searches a review needs, run in order ───────
export const searchPlans = sqliteTable('search_plans', {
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
		.default(sql`(CURRENT_TIMESTAMP)`),
	completedAt: text('completed_at')
}, (table) => [
	// One plan per project.
	uniqueIndex('search_plans_project_unique').on(table.projectId)
]);

// ─── Search Steps ──────────────────────────────────────────────────
export const searchSteps = sqliteTable('search_steps', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	planId: text('plan_id')
		.notNull()
		.references(() => searchPlans.id, { onDelete: 'cascade' }),
	jobId: text('job_id')
		.references(() => searchJobs.id, { onDelete: 'set null' }),
	strategy: text('strategy').notNull(), // search type: 'topic'
	label: text('label'), // short name, e.g. "A1 superstructure"
	query: text('query').notNull().default(''),
	maxResults: integer('max_results'),
	dateFrom: text('date_from'),
	dateTo: text('date_to'),
	matches: integer('matches'), // what OpenAlex had for it when it was checked
	matchesWithinLimits: integer('matches_within_limits'), // the same, within the plan's limits
	countedAt: text('counted_at'),
	status: text('status').notNull().default('proposed'),
	reason: text('reason'),
	position: integer('position').notNull().default(0),
	parentStepId: text('parent_step_id'),
	papersFound: integer('papers_found').notNull().default(0),
	relevantFound: integer('relevant_found').notNull().default(0),
	createdAt: text('created_at')
		.notNull()
		.default(sql`(CURRENT_TIMESTAMP)`)
});

// ─── Analysis Tags ─────────────────────────────────────────────────
export const analysisTags = sqliteTable('analysis_tags', {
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

// ─── Review Methodologies ──────────────────────────────────────────
export const reviewMethodologies = sqliteTable('review_methodologies', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	name: text('name').notNull(),
	description: text('description').notNull(),
	type: text('type').notNull(),
	domain: text('domain'),
	isBuiltIn: integer('is_built_in', { mode: 'boolean' }).notNull().default(true),
	createdAt: text('created_at')
		.notNull()
		.default(sql`(CURRENT_TIMESTAMP)`)
});

// ─── Methodology Phases ────────────────────────────────────────────
export const methodologyPhases = sqliteTable('methodology_phases', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	methodologyId: text('methodology_id')
		.notNull()
		.references(() => reviewMethodologies.id, { onDelete: 'cascade' }),
	name: text('name').notNull(),
	description: text('description'),
	position: integer('position').notNull().default(0),
	expectedOutputs: text('expected_outputs')
});

// ─── Project Reviews ───────────────────────────────────────────────
export const projectReviews = sqliteTable('project_reviews', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	projectId: text('project_id')
		.notNull()
		.references(() => projects.id, { onDelete: 'cascade' }),
	methodologyId: text('methodology_id')
		.notNull()
		.references(() => reviewMethodologies.id),
	status: text('status').notNull().default('setup'),
	config: text('config'),
	startedAt: text('started_at'),
	completedAt: text('completed_at'),
	createdAt: text('created_at')
		.notNull()
		.default(sql`(CURRENT_TIMESTAMP)`)
});

// ─── Review Phase Progress ─────────────────────────────────────────
export const reviewPhaseProgress = sqliteTable('review_phase_progress', {
	id: text('id')
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	projectReviewId: text('project_review_id')
		.notNull()
		.references(() => projectReviews.id, { onDelete: 'cascade' }),
	phaseId: text('phase_id')
		.notNull()
		.references(() => methodologyPhases.id),
	status: text('status').notNull().default('pending'),
	notes: text('notes'),
	completedAt: text('completed_at')
});

// ─── Review Outputs ────────────────────────────────────────────────
export const reviewOutputs = sqliteTable('review_outputs', {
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
	contentJson: text('content_json'),
	contentMarkdown: text('content_markdown'),
	generatedAt: text('generated_at')
		.notNull()
		.default(sql`(CURRENT_TIMESTAMP)`)
});

// ─── Paper files (downloaded full text) ─────────────────────────────
// One row per paper whose PDF was requested. The file itself is on disk.
export const paperFiles = sqliteTable('paper_files', {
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
		.default(sql`(CURRENT_TIMESTAMP)`),
	downloadedAt: text('downloaded_at')
}, (table) => [
	uniqueIndex('paper_files_paper_unique').on(table.paperId),
	index('paper_files_project_status_idx').on(table.projectId, table.status)
]);

// ─── App settings ───────────────────────────────────────────────────
// Installation-wide settings from the Settings page, including API keys.
export const appSettings = sqliteTable('app_settings', {
	key: text('key').primaryKey(),
	value: text('value').notNull(),
	updatedAt: text('updated_at')
		.notNull()
		.default(sql`(CURRENT_TIMESTAMP)`)
});

// ─── Spending ───────────────────────────────────────────────────────
// One row per call that costs something. No foreign keys: what was spent stays on
// record after its project or search is deleted. Amounts are millionths of a dollar.
export const apiUsage = sqliteTable('api_usage', {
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
	estimated: integer('estimated', { mode: 'boolean' }).notNull().default(false), // cut off, so counted at the most it can have cost
	priced: integer('priced', { mode: 'boolean' }).notNull().default(true) // false: the model's price wasn't known
}, (table) => [
	index('api_usage_created_idx').on(table.createdAt),
	index('api_usage_job_idx').on(table.jobId)
]);

// Published model prices, refreshed daily (see server/prices.ts).
export const modelPrices = sqliteTable('model_prices', {
	model: text('model').primaryKey(), // 'anthropic/claude-haiku-5-5'
	price: text('price').notNull(), // JSON, see ModelPrice in $lib/spending
	fetchedAt: text('fetched_at').notNull()
});
