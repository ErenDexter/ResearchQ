import type { PageLoad } from './$types';

interface Author {
	id: string;
	name: string;
	orcid: string | null;
	affiliation: string | null;
	paperCount: number;
}

export const load: PageLoad = async ({ fetch, parent, url }) => {
	const { currentProjectId } = await parent();
	const params = new URLSearchParams({
		projectId: currentProjectId ?? '',
		limit: '50',
		page: url.searchParams.get('page') ?? '1',
		search: url.searchParams.get('search') ?? ''
	});
	const res = await fetch(`/api/authors?${params}`);
	if (!res.ok) throw new Error('The authors couldn’t be loaded.');
	return (await res.json()) as { authors: Author[]; total: number; page: number; limit: number };
};
