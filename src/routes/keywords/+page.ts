import type { PageLoad } from './$types';

interface Keyword {
	id: string;
	term: string;
	isBaseKeyword: boolean;
	relevanceScore: number | null;
}

export const load: PageLoad = async ({ fetch, parent }) => {
	const { currentProjectId } = await parent();
	const res = await fetch(`/api/keywords?projectId=${currentProjectId}`);
	if (!res.ok) throw new Error('The keywords couldn’t be loaded.');
	return { keywords: (await res.json()) as Keyword[] };
};
