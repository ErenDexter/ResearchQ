import type { PageLoad } from './$types';

export interface MatrixPaper {
	id: string;
	title: string;
	publicationYear: number | null;
	summary: string | null;
	methodologySummary: string | null;
	targetPopulation: string | null;
	focusedRegion: string | null;
	platformDomain: string | null;
	journalName: string | null;
	publisher: string | null;
	authors: string[];
	keywords: string[];
	tags: Record<string, string>;
}

export const load: PageLoad = async ({ fetch, parent, url }) => {
	const { currentProjectId } = await parent();
	const params = new URLSearchParams(url.searchParams);
	// A comparison is about the papers in the review, unless asked otherwise.
	if (!params.has('screening')) params.set('screening', 'included');
	if (params.get('screening') === 'all') params.delete('screening');
	const filters = params.toString();
	params.set('limit', '30');

	const [list, project, venues] = await Promise.all([
		fetch(`/api/projects/${currentProjectId}/cross-reference?${params}`).then((r) => {
			if (!r.ok) throw new Error('The matrix couldn’t be loaded.');
			return r.json() as Promise<{ papers: MatrixPaper[]; total: number; page: number; limit: number }>;
		}),
		fetch(`/api/projects/${currentProjectId}/dimensions`).then((r) => (r.ok ? r.json() : { dimensions: [] })),
		fetch(`/api/journals?projectId=${currentProjectId}`).then((r) => (r.ok ? r.json() : []))
	]);
	return {
		...list,
		filters,
		dimensions: project.dimensions as { name: string; label: string }[],
		publishers: [
			...new Set((venues as { publisher: string | null }[]).flatMap((v) => (v.publisher ? [v.publisher] : [])))
		].sort()
	};
};
