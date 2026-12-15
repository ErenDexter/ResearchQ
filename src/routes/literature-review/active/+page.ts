import { error } from '@sveltejs/kit';
import type { PageLoad } from './$types';

export interface Phase {
	id: string;
	name: string;
	description: string | null;
	expectedOutputs: string[];
	progress: { status: string; notes: string | null };
}

export interface Output {
	id: string;
	phaseId: string | null;
	outputType: string;
	title: string;
	contentJson: string | null;
	contentMarkdown: string | null;
	generatedAt: string;
}

export const load: PageLoad = async ({ fetch, parent, url }) => {
	const { currentProjectId } = await parent();
	const reviewId = url.searchParams.get('reviewId');
	const res = reviewId
		? await fetch(`/api/projects/${currentProjectId}/reviews/${reviewId}`)
		: null;
	if (!res?.ok) {
		error(404, 'This review isn’t in the current project. Pick one from Literature review.');
	}
	const data = await res.json();
	return {
		review: data.review as { id: string; status: string },
		method: data.methodology as { name: string; type: string } | null,
		phases: ((data.phases ?? []) as Phase[]).map((p) => ({
			...p,
			expectedOutputs: p.expectedOutputs ?? []
		})),
		outputs: (data.outputs ?? []) as Output[]
	};
};
