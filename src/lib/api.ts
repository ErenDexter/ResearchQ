import { toast } from 'svelte-sonner';

/** Calls our own API. Throws an Error with a message fit to show. */
export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
	let res: Response;
	try {
		res = await fetch(path, {
			method,
			...(body === undefined
				? {}
				: { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
		});
	} catch {
		throw new Error('Couldn’t reach the server. Check that ResearchQ is still running.');
	}
	const data = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(data.error ?? data.message ?? `Something went wrong (${res.status}).`);
	return data as T;
}

export const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Runs something a person asked for and shows a toast if it fails. Returns whether it worked. */
export async function attempt(action: () => Promise<unknown>): Promise<boolean> {
	try {
		await action();
		return true;
	} catch (err) {
		toast.error(messageOf(err));
		return false;
	}
}
