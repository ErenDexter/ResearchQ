import type { PageLoad } from './$types';

interface Intelligence {
	authorNetwork: {
		authors: { id?: string; name: string; affiliation: string | null; paperCount: number; topKeywords: string[] }[];
		coAuthorPairs: { author1: string; author2: string; sharedPapers: number }[];
	};
	trends: { keywordTrends: { keyword: string; years: { year: number; count: number }[] }[] };
	duplicates: {
		paper1: { id: string; title: string };
		paper2: { id: string; title: string };
		similarity: number;
	}[];
}

export const load: PageLoad = async ({ fetch, parent }) => {
	const { currentProjectId } = await parent();
	const res = await fetch(`/api/projects/${currentProjectId}/intelligence`);
	if (!res.ok) throw new Error('The overview couldn’t be loaded.');
	return (await res.json()) as Intelligence;
};
