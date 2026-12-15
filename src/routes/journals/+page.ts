import type { PageLoad } from './$types';

interface Venue {
	id: string;
	name: string;
	openalexId: string | null;
	type: string | null;
	publisher: string | null;
	paperCount: number;
	relevantPaperCount?: number;
	relevanceRank: string | null;
}

export const load: PageLoad = async ({ fetch, parent }) => {
	const { currentProjectId } = await parent();
	const res = await fetch(`/api/journals?projectId=${currentProjectId}`);
	if (!res.ok) throw new Error('The venues couldn’t be loaded.');
	return { venues: (await res.json()) as Venue[] };
};
