import { goto } from '$app/navigation';
import { api, attempt } from './api';

/** Starts a review in the project with the given method, and opens it. */
export const startReview = (projectId: string | null | undefined, methodologyId: string) =>
	attempt(async () => {
		if (!projectId) throw new Error('Choose a project first.');
		const { review } = await api<{ review: { id: string } }>(
			'POST',
			`/api/projects/${projectId}/reviews`,
			{ methodologyId }
		);
		await goto(`/literature-review/active?reviewId=${review.id}`);
	});
