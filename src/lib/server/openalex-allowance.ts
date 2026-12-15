/**
 * What is left of today's free OpenAlex allowance, and of any credit bought in advance.
 *
 * OpenAlex charges per call, but the first $1 a day is free with a key. Only calls
 * beyond that draw on prepaid credit, and only those count as spending. Every
 * response says what it cost and what remains, so this mostly just listens.
 */
import { z } from 'zod';

export interface Allowance {
	limitUsd: number;
	leftUsd: number;
	prepaidUsd: number;
	resetsAt: string;
}

interface Known extends Allowance {
	apiKey: string;
	checkedAt: number;
	/** The last call was paid from prepaid credit, so the next one will be too. */
	drawingOnPrepaid: boolean;
}
let known: Known | null = null;

/** The free allowance starts again at midnight UTC, so older knowledge is worthless. */
const current = (apiKey: string) =>
	known && known.apiKey === apiKey && Date.parse(known.resetsAt) > Date.now() ? known : null;

export function getAllowance(apiKey: string): Allowance | null {
	const now = current(apiKey);
	if (!now) return null;
	const { limitUsd, leftUsd, prepaidUsd, resetsAt } = now;
	return { limitUsd, leftUsd, prepaidUsd, resetsAt };
}

export function forgetAllowance(): void {
	known = null;
}

const rateLimitSchema = z.object({
	rate_limit: z.object({
		daily_budget_usd: z.number(),
		daily_remaining_usd: z.number(),
		prepaid_balance_usd: z.number().nullish(),
		resets_at: z.string()
	})
});

/** Asks OpenAlex, which is free. Says nothing if it can't: the next response will tell. */
export async function refreshAllowance(apiKey: string, maxAgeMs = 60_000): Promise<void> {
	const now = current(apiKey);
	if (now && Date.now() - now.checkedAt < maxAgeMs) return;
	try {
		const res = await fetch(
			`https://api.openalex.org/rate-limit?api_key=${encodeURIComponent(apiKey)}`,
			{ signal: AbortSignal.timeout(8000) }
		);
		if (!res.ok) return;
		const { rate_limit: limit } = rateLimitSchema.parse(await res.json());
		known = {
			apiKey,
			limitUsd: limit.daily_budget_usd,
			leftUsd: limit.daily_remaining_usd,
			prepaidUsd: limit.prepaid_balance_usd ?? 0,
			resetsAt: limit.resets_at,
			checkedAt: Date.now(),
			drawingOnPrepaid: now?.drawingOnPrepaid ?? false
		};
	} catch (err) {
		console.warn(
			'[openalex] Could not check the allowance:',
			err instanceof Error ? err.message : err
		);
	}
}

/** Whether a call of this price would be paid from prepaid credit. */
export function wouldBeCharged(apiKey: string, usd: number): boolean {
	const now = current(apiKey);
	return !!now && now.prepaidUsd > 0 && (now.drawingOnPrepaid || now.leftUsd < usd);
}

const header = (headers: Headers | null, name: string): number | null => {
	const value = headers?.get(name);
	const n = value ? Number(value) : NaN;
	return Number.isFinite(n) ? n : null;
};

/**
 * Takes note of a call that went through. `expectedUsd` is its list price, used
 * when the response doesn't say. Returns its cost and the part that was charged.
 */
export function noteCall(
	apiKey: string,
	expectedUsd: number,
	headers: Headers | null
): { costUsd: number; chargedUsd: number } {
	const before = current(apiKey);
	const costUsd = header(headers, 'x-ratelimit-cost-usd') ?? expectedUsd;
	const left = header(headers, 'x-ratelimit-remaining-usd');
	const prepaid = header(headers, 'x-ratelimit-prepaid-remaining-usd');
	const reset = header(headers, 'x-ratelimit-reset');

	if (left === null || prepaid === null || reset === null) {
		// PDF downloads don't report what is left, so keep count ourselves.
		if (!before) return { costUsd, chargedUsd: 0 };
		const charged = wouldBeCharged(apiKey, costUsd);
		if (charged) before.prepaidUsd = Math.max(0, before.prepaidUsd - costUsd);
		else before.leftUsd = Math.max(0, before.leftUsd - costUsd);
		return { costUsd, chargedUsd: charged ? costUsd : 0 };
	}

	// What the prepaid balance went down by is exactly what was charged.
	const chargedUsd = before
		? Math.min(costUsd, Math.max(0, before.prepaidUsd - prepaid))
		: prepaid > 0 && left <= 0
			? costUsd
			: 0;
	known = {
		apiKey,
		limitUsd: header(headers, 'x-ratelimit-limit-usd') ?? before?.limitUsd ?? 1,
		leftUsd: left,
		prepaidUsd: prepaid,
		resetsAt: new Date(Date.now() + reset * 1000).toISOString(),
		checkedAt: Date.now(),
		drawingOnPrepaid: costUsd > 0 ? chargedUsd > 0 : (before?.drawingOnPrepaid ?? false)
	};
	return { costUsd, chargedUsd };
}
