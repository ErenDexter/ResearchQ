import type { PageLoad } from './$types';

interface Method {
	id: string;
	name: string;
	description: string;
	type: string;
	domain: string;
	isBuiltIn: boolean;
	phaseCount: number;
}
interface Review {
	id: string;
	methodologyId: string;
	methodologyName: string;
	methodologyType: string;
	status: string;
	createdAt: string;
}

export const load: PageLoad = async ({ fetch, parent }) => {
	const { currentProjectId } = await parent();
	const [methods, reviews] = await Promise.all([
		fetch('/api/literature-review/methods').then((r) => r.json()),
		fetch(`/api/projects/${currentProjectId}/reviews`).then((r) => r.json())
	]);
	return {
		methods: (methods.methods ?? []) as Method[],
		reviews: (reviews.reviews ?? []) as Review[]
	};
};
