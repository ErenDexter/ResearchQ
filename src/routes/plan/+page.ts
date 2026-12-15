import type { PlanView } from '$lib/search-plan';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, parent, depends }) => {
	depends('app:plan');
	const { currentProjectId } = await parent();
	const [plan, papers] = await Promise.all([
		fetch(`/api/projects/${currentProjectId}/plan`).then(async (r) => {
			if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'The plan couldn’t be loaded.');
			return (await r.json()) as PlanView;
		}),
		fetch(`/api/papers?projectId=${currentProjectId}&limit=1`).then((r) => (r.ok ? r.json() : null))
	]);
	return {
		plan,
		counts: (papers?.counts ?? { included: 0, unscreened: 0, excluded: 0 }) as {
			included: number;
			unscreened: number;
			excluded: number;
		}
	};
};
