/**
 * The one place that talks to a language model.
 *
 * The provider, key and model come from Settings (see settings.ts). AI is
 * optional: with no provider configured, `getModel()` throws
 * AiNotConfiguredError, which callers turn into "AI is off" rather than a
 * failure. Code that can work without AI asks `isAiAvailable()` first.
 *
 * Every model made here is metered: each attempt of each call, retries included,
 * is held against the spending cap before it is sent and recorded afterwards
 * (see spending.ts). Nothing else may create a model, or that would leak.
 */
import {
	APICallError,
	createGateway,
	generateText,
	NoObjectGeneratedError,
	NoOutputGeneratedError,
	Output,
	RetryError,
	wrapLanguageModel,
	type LanguageModel
} from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { z } from 'zod';
import { AI_PROVIDER_INFO } from '$lib/settings';
import { AI_PURPOSES, type AiPurpose } from '$lib/spending';
import { costInMicros, findPrice } from './prices';
import { getAiConfig, type AiConfig } from './settings';
import { asSpendingCapError, holdForAi } from './spending';

export class AiNotConfiguredError extends Error {
	constructor() {
		super('AI is off. Choose a provider and add its API key in Settings to use this.');
		this.name = 'AiNotConfiguredError';
	}
}

type ProviderModel = Parameters<typeof wrapLanguageModel>[0]['model'];

function createProviderModel({ provider, apiKey, model }: AiConfig): ProviderModel {
	switch (provider) {
		case 'anthropic':
			return createAnthropic({ apiKey })(model);
		case 'google':
			return createGoogleGenerativeAI({ apiKey })(model);
		case 'openai':
			return createOpenAI({ apiKey })(model);
		case 'gateway':
			return createGateway({ apiKey })(model);
	}
}

/** Long enough for a slow model to write a long section; a call still silent after this is lost. */
const CALL_TIMEOUT_MS = 10 * 60_000;

/** Connection problems from before the request was sent, so there was nothing to charge for. */
const NEVER_SENT = new Set([
	'ENOTFOUND',
	'EAI_AGAIN',
	'ECONNREFUSED',
	'ENETUNREACH',
	'EHOSTUNREACH',
	'UND_ERR_CONNECT_TIMEOUT'
]);

/** Providers don't charge for calls they answer with an error, only for lost answers. */
function mayBeCharged(err: unknown): boolean {
	const { statusCode, cause } = (err ?? {}) as { statusCode?: number; cause?: { code?: string } };
	if (statusCode !== undefined) return statusCode < 400;
	return !NEVER_SENT.has(cause?.code ?? '');
}

/** Wraps a model so that every call is held against the spending cap, and recorded. */
export function metered(
	model: ProviderModel,
	config: Pick<AiConfig, 'provider' | 'model'>,
	purpose: AiPurpose
): LanguageModel {
	return wrapLanguageModel({
		model,
		middleware: {
			specificationVersion: 'v3',
			// A limit on the answer is what makes the most a call can cost knowable.
			transformParams: async ({ params }) => {
				const longest = (await findPrice(config.provider, config.model))?.price.maxOutput;
				const limit = AI_PURPOSES[purpose].maxOutputTokens;
				return { ...params, maxOutputTokens: Math.min(limit, longest ?? limit) };
			},
			wrapGenerate: async ({ doGenerate, params }) => {
				// Real text has three or more bytes to a token, so counting two overestimates safely.
				const sent = JSON.stringify([params.prompt, params.responseFormat, params.tools]);
				const inputTokens = Math.ceil(Buffer.byteLength(sent) / 2) + 1000;
				const limit = params.maxOutputTokens ?? AI_PURPOSES[purpose].maxOutputTokens;
				const held = await holdForAi(config, purpose, inputTokens, limit);

				let result: Awaited<ReturnType<typeof doGenerate>>;
				try {
					result = await doGenerate();
				} catch (err) {
					await (mayBeCharged(err) ? held.settleUnknown() : held.release());
					throw err;
				}

				const { inputTokens: input, outputTokens: output } = result.usage;
				if (input.total === undefined || output.total === undefined) {
					await held.settleUnknown();
					return result;
				}
				const cacheRead = input.cacheRead ?? 0;
				const cacheWrite = input.cacheWrite ?? 0;
				// The gateway knows what it charged. For the others it is tokens times price.
				const charged = Number(result.providerMetadata?.gateway?.cost ?? NaN);
				const known = await findPrice(config.provider, config.model);
				await held.settle({
					inputTokens: input.total,
					outputTokens: output.total,
					costMicros: Number.isFinite(charged)
						? Math.ceil(charged * 1e6)
						: known
							? costInMicros(known.price, {
									input: Math.max(0, input.total - cacheRead - cacheWrite),
									cacheRead,
									cacheWrite,
									output: output.total
								})
							: 0
				});
				return result;
			}
		}
	});
}

export const createModel = (config: AiConfig, purpose: AiPurpose): LanguageModel =>
	metered(createProviderModel(config), config, purpose);

export async function getModel(purpose: AiPurpose): Promise<LanguageModel> {
	const config = await getAiConfig();
	if (!config) throw new AiNotConfiguredError();
	return createModel(config, purpose);
}

/** 409 when the request was fine but Settings or the spending cap don't allow it; 502 otherwise. */
export const aiErrorStatus = (err: unknown): 409 | 502 =>
	err instanceof AiNotConfiguredError || asSpendingCapError(err) ? 409 : 502;

/** Turns a provider error into a sentence that says what to do about it. */
export async function describeAiError(err: unknown, config?: AiConfig | null): Promise<string> {
	const cause = RetryError.isInstance(err) ? err.lastError : err;
	const message = cause instanceof Error ? cause.message : String(cause);
	if (!APICallError.isInstance(cause)) return message;

	const active = config ?? (await getAiConfig());
	const label = active ? AI_PROVIDER_INFO[active.provider].label : 'The AI provider';
	switch (cause.statusCode) {
		case 401:
		case 403:
			return `${label} didn’t accept the API key. Check it in Settings. (${message})`;
		case 402:
			return `${label} says the account has no credit left. (${message})`;
		case 404:
			return `${label} doesn’t offer the model “${active?.model}” to this key. Pick another in Settings. (${message})`;
		case 429:
			return `${label} is limiting requests, or the account’s quota is used up. Wait a little, then retry. (${message})`;
		default:
			return cause.statusCode
				? `${label} returned an error: ${message}`
				: `Couldn’t reach ${label}: ${message}`;
	}
}

/**
 * Thrown when the model answered but its output could not be turned into
 * data matching the schema (as opposed to API/network failures, which are
 * rethrown as-is so callers can fail and retry the job).
 */
export class MalformedLlmOutputError extends Error {
	constructor(
		message: string,
		readonly text: string | undefined
	) {
		super(message);
		this.name = 'MalformedLlmOutputError';
	}
}

/**
 * Generate a value matching `schema` using the provider's structured-output
 * (JSON schema) mode. If the provider ignores the response format and wraps
 * JSON in prose or code fences, the raw text is parsed leniently as a fallback.
 */
export async function generateStructured<T>(
	purpose: AiPurpose,
	schema: z.ZodType<T>,
	prompt: string,
	model?: LanguageModel
): Promise<T> {
	try {
		const { output } = await generateText({
			model: model ?? (await getModel(purpose)),
			prompt,
			output: Output.object({ schema }),
			abortSignal: AbortSignal.timeout(CALL_TIMEOUT_MS)
		});
		return output;
	} catch (err) {
		if (NoOutputGeneratedError.isInstance(err)) {
			// The model stopped before finishing (e.g. hit the output token limit).
			throw new MalformedLlmOutputError(
				'The model stopped before completing its answer.',
				undefined
			);
		}
		if (!NoObjectGeneratedError.isInstance(err)) throw err;
		const parsed = schema.safeParse(extractJson(err.text ?? ''));
		if (parsed.success) return parsed.data;
		console.error('LLM output did not match the expected schema:', err.text);
		throw new MalformedLlmOutputError(
			'The model returned output in an unexpected format.',
			err.text
		);
	}
}

/** Generates prose. Rejects text that was cut short rather than returning half a section. */
export async function generateProse(purpose: AiPurpose, prompt: string): Promise<string> {
	const { text, finishReason } = await generateText({
		model: await getModel(purpose),
		prompt,
		abortSignal: AbortSignal.timeout(CALL_TIMEOUT_MS)
	});
	if (finishReason === 'length') {
		throw new MalformedLlmOutputError('The model stopped before completing its answer.', text);
	}
	return text.trim();
}

/** Best-effort extraction of a JSON value from model text (handles code fences and surrounding prose). */
export function extractJson(text: string): unknown {
	const unfenced = text
		.trim()
		.replace(/^```(?:json)?\s*/i, '')
		.replace(/\s*```$/, '')
		.trim();
	try {
		return JSON.parse(unfenced);
	} catch {
		// fall through to the outermost {...} / [...] span
	}
	const start = unfenced.search(/[[{]/);
	const end = Math.max(unfenced.lastIndexOf('}'), unfenced.lastIndexOf(']'));
	if (start >= 0 && end > start) {
		try {
			return JSON.parse(unfenced.slice(start, end + 1));
		} catch {
			// not JSON
		}
	}
	return undefined;
}
