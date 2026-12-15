import type { Job } from '$lib/activity.svelte';
import type { SpendingReport } from '$lib/spending';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, parent, url, depends }) => {
	depends('app:spending');
	const { currentProjectId } = await parent();
	const range = url.searchParams.get('range') === 'all' ? ('all' as const) : ('month' as const);
	const [report, jobs] = await Promise.all([
		fetch(`/api/spending?range=${range}`).then((r) => {
			if (!r.ok) throw new Error('The spending records couldn’t be loaded.');
			return r.json() as Promise<SpendingReport>;
		}),
		currentProjectId
			? fetch(`/api/jobs?projectId=${currentProjectId}`).then((r) => (r.ok ? (r.json() as Promise<Job[]>) : []))
			: []
	]);
	return { range, report, stopped: jobs.filter((j) => j.status === 'stopped' && j.stopReason === 'cap') };
};
