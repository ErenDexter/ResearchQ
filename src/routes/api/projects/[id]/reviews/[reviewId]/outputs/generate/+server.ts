import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { generateOutput, OutputGenerationError } from '$lib/server/literature-review';
import { aiErrorStatus, describeAiError } from '$lib/server/llm';
import { spendingFor } from '$lib/server/spending';

export const POST: RequestHandler = async ({ params, request }) => {
	const body = await request.json();
	const { outputType, phaseId } = body;

	if (!outputType || typeof outputType !== 'string') {
		return json({ error: 'outputType is required' }, { status: 400 });
	}

	try {
		const output = await spendingFor({ projectId: params.id }, () =>
			generateOutput(params.id, params.reviewId, outputType, phaseId)
		);
		return json({ output }, { status: 201 });
	} catch (e) {
		if (e instanceof OutputGenerationError) {
			return json({ error: e.message }, { status: e.status });
		}
		const status = aiErrorStatus(e);
		if (status === 502) console.error('Output generation failed:', e);
		return json({ error: await describeAiError(e) }, { status });
	}
};
