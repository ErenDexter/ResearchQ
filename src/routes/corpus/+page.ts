import { DOWNLOAD_SCOPES, type DownloadOverview, type DownloadScope } from '$lib/downloads';
import type { PaperPage } from '$lib/papers';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, parent, url }) => {
	const { currentProjectId } = await parent();
	const show = url.searchParams.get('show') === 'failed' ? ('failed' as const) : ('saved' as const);
	const page = url.searchParams.get('page') ?? '1';

	const overview = (scope: DownloadScope) =>
		fetch(`/api/projects/${currentProjectId}/downloads?scope=${scope}`).then(async (r) => {
			if (!r.ok) throw new Error('The corpus couldn’t be loaded.');
			return (await r.json()) as DownloadOverview;
		});
	const [scopes, list] = await Promise.all([
		Promise.all(DOWNLOAD_SCOPES.map(async (scope) => [scope, await overview(scope)] as const)),
		fetch(
			`/api/papers?projectId=${currentProjectId}&pdf=${show}&sort=${show === 'saved' ? 'year' : 'cited'}&limit=50&page=${page}`
		).then((r) => r.json() as Promise<PaperPage>)
	]);
	return {
		show,
		list,
		scopes: Object.fromEntries(scopes) as Record<DownloadScope, DownloadOverview>
	};
};
