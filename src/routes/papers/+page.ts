import type { PaperPage } from '$lib/papers';
import type { PageLoad } from './$types';

/** The address holds the filters, so a filtered list can be bookmarked and Back works. */
export const load: PageLoad = async ({ fetch, parent, url }) => {
	const { currentProjectId } = await parent();
	const params = new URLSearchParams(url.searchParams);
	// Links from older versions
	if (params.get('relevant') === 'true') {
		params.delete('relevant');
		params.set('screening', 'included');
	}
	const year = params.get('year');
	if (year) {
		params.delete('year');
		params.set('yearMin', year);
		params.set('yearMax', year);
	}
	params.set('projectId', currentProjectId ?? '');
	params.set('limit', '50');

	const res = await fetch(`/api/papers?${params}`);
	if (!res.ok) throw new Error('The papers couldn’t be loaded.');
	params.delete('page');
	return { list: (await res.json()) as PaperPage, filters: params.toString() };
};
