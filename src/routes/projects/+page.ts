import type { PageLoad } from './$types';

interface Project {
	id: string;
	name: string;
	description: string;
	status: string;
	paperCount: number;
	keywordCount: number;
	createdAt: string;
}

export const load: PageLoad = async ({ fetch }) => {
	const res = await fetch('/api/projects');
	if (!res.ok) throw new Error('The projects couldn’t be loaded.');
	// Not "projects": the sidebar's list has that name.
	return { list: (await res.json()).projects as Project[] };
};
