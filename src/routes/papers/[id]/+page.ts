import { error } from '@sveltejs/kit';
import type { Paper } from '$lib/papers';
import type { PageLoad } from './$types';

interface PaperDetails extends Paper {
	keywords: { term: string; isBase: boolean }[];
	analysisTags: { dimension: string; value: string }[];
	referenceCount: number | null;
}

export const load: PageLoad = async ({ fetch, params }) => {
	const res = await fetch(`/api/papers/${params.id}`);
	if (res.status === 404) error(404, 'This paper isn’t in ResearchQ. It may have been deleted.');
	if (!res.ok) error(res.status, 'The paper couldn’t be loaded.');
	return { paper: (await res.json()) as PaperDetails };
};
