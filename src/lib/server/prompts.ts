/**
 * Dynamic prompt builder — generates Gemini prompts from project context.
 * Zero hardcoded domain references.
 */

export interface PromptContext {
	projectName: string;
	projectDescription: string;
	relevanceDefinition: string;
	relevanceCriteria: { relevant: string[]; notRelevant: string[] };
	dimensions: { name: string; label: string; description: string }[];
	baseKeywords: string[];
}

export interface PaperInput {
	id: string;
	title: string;
	abstract: string;
	keywords: string[];
	publicationYear?: number;
}

// ─── Relevance Filter Prompt ───────────────────────────────────────

/** Covers any real abstract; guards against records whose "abstract" is the whole paper. */
const MAX_ABSTRACT_CHARS = 4000;

export function buildRelevanceFilterPrompt(ctx: PromptContext, papers: PaperInput[]): string {
	const paperList = papers
		.map(
			(p, i) =>
				`[${i}]\nTitle: ${p.title}\nAbstract: ${p.abstract.slice(0, MAX_ABSTRACT_CHARS) || 'No abstract available'}\nKeywords: ${p.keywords.join(', ')}`
		)
		.join('\n\n---\n\n');

	const relevantCriteria = ctx.relevanceCriteria.relevant
		.map((c) => `- ${c}`)
		.join('\n');
	const notRelevantCriteria = ctx.relevanceCriteria.notRelevant
		.map((c) => `- ${c}`)
		.join('\n');

	return `You are an expert research analyst for the domain: "${ctx.projectName}".

Context: ${ctx.projectDescription}

Your task is to determine which of the following papers are genuinely relevant to this research domain.

${ctx.relevanceDefinition}

A paper is RELEVANT if it:
${relevantCriteria}

A paper is NOT relevant if it:
${notRelevantCriteria}

Respond with a JSON object {"results": [...]} containing exactly one entry per paper, with these fields:
- "index": the paper's number shown in brackets, e.g. 0 for [0]
- "isRelevant": boolean
- "confidence": number between 0 and 1, how sure you are of the decision

Some papers have no abstract. Judge those from the title, and lower the confidence to match.

Papers:

${paperList}

Respond ONLY with the JSON object. No other text.`;
}

// ─── Metadata Extraction Prompt ────────────────────────────────────

export function buildMetadataExtractionPrompt(ctx: PromptContext, paper: PaperInput): string {
	return `You are an expert research analyst for the domain: "${ctx.projectName}".

Context: ${ctx.projectDescription}

Analyze this academic paper and extract structured metadata.

Title: ${paper.title}
Abstract: ${paper.abstract || 'No abstract available'}
Keywords: ${paper.keywords.join(', ') || 'None'}
Year: ${paper.publicationYear || 'Unknown'}

Extract and return a JSON object with these fields:
- "summary": A concise 2-line summary of the paper (max 200 characters)
- "methodologySummary": A 2-line description of the methodology used (max 200 characters). If not evident, use "Methodology not specified in abstract"
- "targetPopulation": The specific population or group studied (e.g., affected users, subjects, stakeholders). If general, use "General"
- "focusedRegion": The geographic region or country of focus. If not specified, use "Not specified"
- "platformDomain": The platform, system, or domain context of the study. Use a short label.
- "extractedKeywords": An array of 3-6 specific keywords most relevant to this paper within the domain of "${ctx.projectName}"

Respond ONLY with a valid JSON object. No other text.`;
}

// ─── Analysis Framework Classification Prompt ──────────────────────

export function buildAnalysisClassificationPrompt(
	ctx: PromptContext,
	paper: PaperInput & { summary?: string; methodologySummary?: string }
): string {
	const dimensionInstructions = ctx.dimensions
		.map((d) => `- "${d.name}": ${d.label} — ${d.description || 'Classify accordingly'}`)
		.join('\n');

	const dimensionKeys = ctx.dimensions.map((d) => `"${d.name}"`).join(', ');

	return `You are an expert research analyst classifying a paper in the domain of "${ctx.projectName}".

Context: ${ctx.projectDescription}

Paper details:
Title: ${paper.title}
Abstract: ${paper.abstract || 'No abstract available'}
${paper.summary ? `Summary: ${paper.summary}` : ''}
${paper.methodologySummary ? `Methodology: ${paper.methodologySummary}` : ''}
Year: ${paper.publicationYear || 'Unknown'}

Classify this paper along the following dimensions:
${dimensionInstructions}

Return a JSON object with keys: ${dimensionKeys}
Each value should be a concise classification string. If a dimension doesn't apply, use "Not specified".

Respond ONLY with a valid JSON object. No other text.`;
}

// ─── Keyword Relevance Evaluation Prompt ───────────────────────────

export function buildKeywordRelevancePrompt(
	ctx: PromptContext,
	candidateKeywords: string[]
): string {
	const keywordList = candidateKeywords.map((k, i) => `${i + 1}. "${k}"`).join('\n');

	return `You are an expert research analyst for the domain: "${ctx.projectName}".

Context: ${ctx.projectDescription}

Current base keywords for this domain: ${ctx.baseKeywords.join(', ')}

Evaluate whether each of the following candidate keywords is relevant to this specific research domain. A keyword is relevant if it would help discover papers that are genuinely about this research topic, not just tangentially related.

Candidate keywords:
${keywordList}

Respond with a JSON object {"results": [...]} containing one entry per keyword, with these fields:
- "keyword": the keyword string, exactly as given
- "isRelevant": boolean (true if genuinely relevant to the domain)
- "score": number between 0 and 1 (relevance confidence)

Respond ONLY with the JSON object. No other text.`;
}

// ─── Search Proposal Prompt ────────────────────────────────────────

export interface StepResults {
	strategyType: string;
	query: string;
	papersFound: number;
	relevantPapers: { title: string; authors: string[]; venue: string; keywords: string[] }[];
	topNewAuthors: { name: string; paperCount: number }[];
	topNewVenues: { name: string; paperCount: number }[];
	topNewKeywords: { term: string; frequency: number }[];
}

export function buildSearchProposalPrompt(ctx: PromptContext, results: StepResults): string {
	const paperSummary = results.relevantPapers
		.slice(0, 10)
		.map(
			(p, i) =>
				`${i + 1}. "${p.title}" — Authors: ${p.authors.join(', ')} — Venue: ${p.venue} — Keywords: ${p.keywords.join(', ')}`
		)
		.join('\n');

	const authorSummary = results.topNewAuthors
		.slice(0, 10)
		.map((a) => `- ${a.name} (${a.paperCount} papers)`)
		.join('\n');

	const venueSummary = results.topNewVenues
		.slice(0, 10)
		.map((v) => `- ${v.name} (${v.paperCount} papers)`)
		.join('\n');

	const keywordSummary = results.topNewKeywords
		.slice(0, 15)
		.map((k) => `- "${k.term}" (found ${k.frequency} times)`)
		.join('\n');

	return `You are a research strategy advisor for the domain: "${ctx.projectName}".

Context: ${ctx.projectDescription}

A search was just completed:
- Strategy: ${results.strategyType} search for "${results.query}"
- Total papers found: ${results.papersFound}
- Relevant papers: ${results.relevantPapers.length}

Top relevant papers found:
${paperSummary}

Prolific new authors discovered:
${authorSummary || 'None notable'}

Top venues (journals/conferences):
${venueSummary || 'None notable'}

Frequently occurring new keywords:
${keywordSummary || 'None notable'}

Based on these results, suggest 2-5 follow-up search strategies to expand the literature coverage. Each strategy should be one of:
- "journal": Search a specific journal/venue (provide the exact venue name)
- "author": Search a specific author (provide the exact author name)
- "topic": Search by keywords (provide 3-5 keyword terms)

For each suggestion, explain WHY this search would be valuable.

Respond with a JSON array of objects:
- "type": "journal" | "author" | "topic"
- "query": the search query (venue name, author name, or comma-separated keywords)
- "reason": why this search is recommended (1-2 sentences)
- "priority": "high" | "medium" | "low"

Respond ONLY with a valid JSON array. No other text.`;
}

// ─── Project Setup Prompt ──────────────────────────────────────────

export function buildProjectSetupPrompt(name: string, description: string): string {
	return `You are an expert research methodology advisor. A researcher is setting up a systematic literature review tool for the following research domain:

Domain name: "${name}"
Description: ${description}

Generate the following to configure this research tool:

1. "keywords": An array of 15-25 specific search keywords that would be effective for discovering relevant papers on OpenAlex. Include both broad and specific terms. Keywords should be lowercase.

2. "dimensions": An array of 5-10 analysis framework dimensions for classifying papers. Each dimension should have:
   - "name": a short snake_case identifier (e.g., "methodology_type", "study_design")
   - "label": a human-readable label (e.g., "Methodology Type", "Study Design")
   - "description": what this dimension captures and example values

3. "relevanceDefinition": A paragraph defining what makes a paper relevant to this specific research domain.

4. "relevanceCriteria": An object with:
   - "relevant": array of 4-6 criteria that make a paper relevant
   - "notRelevant": array of 3-4 criteria that make a paper NOT relevant (exclusion criteria)

Respond ONLY with a valid JSON object containing these 4 fields. No other text.`;
}

// ─── Search Plan Prompts ───────────────────────────────────────────

export interface SearchPlanOptions {
	titleAbstractOnly: boolean;
	openAccessOnly: boolean;
	/** Searches already in the plan, which shouldn't be suggested again. */
	existing: string[];
	/** What the person asked for, in their own words. */
	request?: string;
}

/** The query language, as ResearchQ hands it to OpenAlex. */
const syntaxFor = ({ titleAbstractOnly }: Pick<SearchPlanOptions, 'titleAbstractOnly'>) =>
	`How these searches work:
- They run on OpenAlex, which searches ${titleAbstractOnly ? 'titles and abstracts only' : 'titles, abstracts and full texts'}.
- Use AND, OR and NOT in capitals, (brackets) to group, and "double quotes" for exact phrases.
- Words are stemmed, so "simulation" also finds "simulations". There are no wildcards and no field tags.
- Never use commas or semicolons: ResearchQ splits a search at them into separate searches.
- Results arrive best match first, and each search keeps only its best few hundred, so a precise search beats a broad one.`;

function describeProject(ctx: PromptContext): string {
	const criteria = (items: string[]) => items.map((c) => `- ${c}`).join('\n') || '- (none given)';
	return `Project: "${ctx.projectName}"

${ctx.projectDescription}

${ctx.relevanceDefinition ? `What counts as relevant: ${ctx.relevanceDefinition}\n\n` : ''}A paper belongs if it:
${criteria(ctx.relevanceCriteria.relevant)}

A paper does not belong if it:
${criteria(ctx.relevanceCriteria.notRelevant)}${ctx.baseKeywords.length ? `\n\nThe project's keywords: ${ctx.baseKeywords.slice(0, 40).join('; ')}` : ''}`;
}

export function buildSearchPlanPrompt(ctx: PromptContext, options: SearchPlanOptions): string {
	return `You are an expert in systematic literature searching. Plan the searches for this literature review.

${describeProject(ctx)}

${syntaxFor(options)}

Write 5 to 8 searches that together find the papers this review needs${options.openAccessOnly ? ' (only open-access papers will be kept)' : ''}. Each search covers one part of the topic, such as one kind of study, method or product, so that they overlap little. Aim for each to match between 50 and 2,000 papers.
${options.request ? `\nThe researcher asked: "${options.request}"\n` : ''}${options.existing.length ? `\nThe plan already has these searches. Don't repeat them; cover what they miss:\n${options.existing.map((q) => `- ${q}`).join('\n')}\n` : ''}
Respond with a JSON object {"searches": [...]}, one entry per search, with these fields:
- "label": a short name of up to 40 characters, e.g. "Process simulation"
- "query": the search itself, following the rules above
- "note": one sentence on what this search covers and why the review needs it

Respond ONLY with the JSON object. No other text.`;
}

export interface SearchToRevise {
	label: string;
	query: string;
	note: string;
	/** How many papers it matched, or null when OpenAlex couldn't run it. */
	matches: number | null;
	problem: string | null;
}

export function buildSearchRevisionPrompt(
	ctx: PromptContext,
	options: Pick<SearchPlanOptions, 'titleAbstractOnly' | 'openAccessOnly'>,
	searches: SearchToRevise[]
): string {
	const list = searches
		.map(
			(s, i) =>
				`[${i}] ${s.label}\nQuery: ${s.query}\nPurpose: ${s.note}\nResult: ${
					s.problem
						? `OpenAlex couldn't run it: ${s.problem}`
						: `${s.matches} matching papers${options.openAccessOnly ? ' with open access' : ''}`
				}`
		)
		.join('\n\n');
	return `You are an expert in systematic literature searching. Some planned searches for this literature review need revising.

${describeProject(ctx)}

${syntaxFor(options)}

These searches were tried on OpenAlex:

${list}

Revise each so that it keeps its purpose but matches between 50 and 2,000 papers: narrow a search that matches too many, for example by adding a required term with AND; broaden one that matches too few, for example with OR synonyms or fewer required terms; and fix one that couldn't run.

Respond with a JSON object {"searches": [...]} with exactly one entry per search above, in the same order, with the fields "label", "query" and "note".

Respond ONLY with the JSON object. No other text.`;
}
