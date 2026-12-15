import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { aiErrorStatus, describeAiError } from '$lib/server/llm';
import { spendingFor } from '$lib/server/spending';
import {
	analyzeAuthorNetwork,
	analyzeTrends,
	analyzeGaps,
	findDuplicates
} from '$lib/server/research-intelligence';

export const GET: RequestHandler = async ({ params, url }) => {
	const section = url.searchParams.get('section');

	// Allow fetching individual sections for performance
	if (section === 'authors') {
		return json(await analyzeAuthorNetwork(params.id));
	}
	if (section === 'trends') {
		return json(await analyzeTrends(params.id));
	}
	if (section === 'gaps') {
		try {
			return json(await spendingFor({ projectId: params.id }, () => analyzeGaps(params.id)));
		} catch (err) {
			return json({ error: await describeAiError(err) }, { status: aiErrorStatus(err) });
		}
	}
	if (section === 'duplicates') {
		return json({ duplicates: await findDuplicates(params.id) });
	}

	// Everything that needs no AI
	const [authorNetwork, trends, duplicates] = await Promise.all([
		analyzeAuthorNetwork(params.id),
		analyzeTrends(params.id),
		findDuplicates(params.id)
	]);

	return json({
		authorNetwork,
		trends,
		duplicates
	});
};
