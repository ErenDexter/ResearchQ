import type { Job } from '$lib/activity.svelte';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, parent }) => {
	const { currentProjectId } = await parent();
	const res = await fetch(`/api/jobs?projectId=${currentProjectId}`);
	return { jobs: (res.ok ? await res.json() : []) as Job[] };
};
