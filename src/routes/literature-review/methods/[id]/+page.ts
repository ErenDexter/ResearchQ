import { error } from '@sveltejs/kit';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, params }) => {
	const res = await fetch(`/api/literature-review/methods/${params.id}`);
	if (!res.ok) error(404, 'This review method doesn’t exist. It may have been deleted.');
	const data = await res.json();
	return {
		method: data.method as {
			id: string;
			name: string;
			description: string;
			type: string;
			domain: string;
			isBuiltIn: boolean;
		},
		phases: (data.phases ?? []) as {
			id: string;
			name: string;
			description: string | null;
			expectedOutputs: string[];
		}[]
	};
};
