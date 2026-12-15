import type { Job } from '$lib/activity.svelte';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, parent, url }) => {
	const { currentProjectId } = await parent();
	const [jobs, papers] = await Promise.all([
		fetch(`/api/jobs?projectId=${currentProjectId}`).then((r) => (r.ok ? r.json() : [])),
		fetch(`/api/papers?projectId=${currentProjectId}&limit=1`).then((r) => (r.ok ? r.json() : null))
	]);
	return {
		jobs: jobs as Job[],
		counts: (papers?.counts ?? { included: 0, unscreened: 0, excluded: 0 }) as {
			included: number;
			unscreened: number;
			excluded: number;
		},
		// Links elsewhere can open this page with a search filled in.
		type: url.searchParams.get('type'),
		query: url.searchParams.get('q') ?? ''
	};
};
