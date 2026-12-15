import type { PageLoad } from './$types';

interface Analysis {
	totalPapers: number;
	relevantPapers: number;
	byYear: { year: number | null; count: number }[];
	byRegion: { region: string; count: number }[];
	byPlatform: { platform: string; count: number }[];
	tagDistribution: { dimension: string; value: string; count: number }[];
	dimensions: { name: string; label: string; description: string | null }[];
}

export const load: PageLoad = async ({ fetch, parent }) => {
	const { currentProjectId } = await parent();
	const res = await fetch(`/api/analysis?projectId=${currentProjectId}`);
	if (!res.ok) throw new Error('The analysis couldn’t be loaded.');
	return { analysis: (await res.json()) as Analysis };
};
