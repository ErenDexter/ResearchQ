import { error } from '@sveltejs/kit';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, params }) => {
	const res = await fetch(`/api/projects/${params.id}`);
	if (!res.ok) error(404, 'This project doesn’t exist. It may have been deleted.');
	const { project, dimensions, keywords } = await res.json();

	let criteria: { relevant?: string[]; notRelevant?: string[] } = {};
	try {
		criteria = JSON.parse(project.relevanceCriteria ?? '{}') ?? {};
	} catch {
		// unreadable criteria are treated as none
	}
	return {
		project: project as { id: string; name: string; description: string; relevanceDefinition: string | null },
		criteria: { relevant: criteria.relevant ?? [], notRelevant: criteria.notRelevant ?? [] },
		dimensions: dimensions as { id: string; name: string; label: string; description: string | null }[],
		keywordCount: (keywords as unknown[]).length
	};
};
