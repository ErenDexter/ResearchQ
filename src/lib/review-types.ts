/** Review vocabulary shared by the server and the interface. */

/** Outputs written by the AI. The others are built from the project's own data. */
export const AI_OUTPUTS: ReadonlySet<string> = new Set([
	'narrative_summary',
	'thematic_synthesis',
	'protocol_document',
	'annotated_bibliography',
	'gap_map',
	'quality_appraisal_table',
	'risk_of_bias_table',
	'conceptual_framework',
	'summary_of_findings',
	'grade_evidence_table',
	'coding_framework'
]);

/** Outputs some methods call for that need effect sizes, which ResearchQ doesn't extract. */
export const UNAVAILABLE_OUTPUTS: ReadonlySet<string> = new Set([
	'forest_plot_data',
	'funnel_plot_data'
]);

export const REVIEW_TYPES = [
	{ value: 'systematic', label: 'Systematic review' },
	{ value: 'scoping', label: 'Scoping review' },
	{ value: 'meta_analysis', label: 'Meta-analysis' },
	{ value: 'qualitative', label: 'Qualitative synthesis' },
	{ value: 'mixed', label: 'Mixed methods' },
	{ value: 'mapping', label: 'Mapping study' },
	{ value: 'rapid', label: 'Rapid review' },
	{ value: 'custom', label: 'Custom' }
] as const;

export const REVIEW_FIELDS = [
	{ value: 'general', label: 'Any field' },
	{ value: 'health', label: 'Health sciences' },
	{ value: 'software_engineering', label: 'Software engineering' },
	{ value: 'social_sciences', label: 'Social sciences' }
] as const;

const labelIn = (list: readonly { value: string; label: string }[], value: string) =>
	list.find((i) => i.value === value)?.label;
export const reviewTypeLabel = (type: string) =>
	labelIn(REVIEW_TYPES, type) ?? type.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
export const reviewFieldLabel = (field: string) =>
	labelIn(REVIEW_FIELDS, field) ?? field.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

const ACRONYMS: Record<string, string> = { prisma: 'PRISMA', grade: 'GRADE' };
export const outputLabel = (type: string) =>
	type
		.split('_')
		.map(
			(word, i) => ACRONYMS[word] ?? (i === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word)
		)
		.join(' ');

export const REVIEW_STATUS: Record<string, { label: string; tone: 'neutral' | 'accent' | 'pos' }> = {
	setup: { label: 'Not started', tone: 'neutral' },
	in_progress: { label: 'In progress', tone: 'accent' },
	completed: { label: 'Completed', tone: 'pos' }
};
