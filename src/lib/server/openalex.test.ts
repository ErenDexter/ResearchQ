import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	openAlexRetry,
	searchByAuthorOnly,
	searchByDatabase,
	searchByJournal,
	searchByTopic,
	searchCitationsBackward,
	searchCitationsForward,
	searchRelatedWorks
} from './openalex';

const fetchMock = vi.fn<(url: string) => Promise<Response>>();

/** Serves `total` works the way OpenAlex does: the cursor is in `meta`, and needs a key after page one. */
function servePages(total: number) {
	fetchMock.mockImplementation(async (url) => {
		const params = new URL(url).searchParams;
		const size = Number(params.get('per_page'));
		const cursor = params.get('cursor');
		if (cursor && cursor !== '*' && !params.has('api_key')) {
			return Response.json({ message: 'API key required for cursor paging' }, { status: 401 });
		}
		const start = params.has('page') ? (Number(params.get('page')) - 1) * size : cursor === '*' ? 0 : Number(cursor);
		const end = Math.min(start + size, total);
		return Response.json({
			meta: { count: total, per_page: size, page: null, next_cursor: end < total ? String(end) : null },
			results: Array.from({ length: end - start }, (_, i) => ({ id: `W${start + i}` }))
		});
	});
}

const requested = (call = 0) => new URL(fetchMock.mock.calls[call][0]).searchParams;

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
	openAlexRetry.baseDelayMs = 0;
	vi.stubEnv('OPENALEX_API_KEY', 'test-key');
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
});

describe('paging', () => {
	it('follows the cursor past the first page (regression: cursor was read from the wrong place)', async () => {
		servePages(250);
		expect(await searchByTopic(['biorefinery'])).toHaveLength(250);

		servePages(250);
		expect(await searchCitationsForward('W1')).toHaveLength(250);
	});

	it('reaches later pages without an API key', async () => {
		vi.stubEnv('OPENALEX_API_KEY', '');
		servePages(250);
		expect(await searchByTopic(['biorefinery'])).toHaveLength(250);
		expect(requested(2).get('page')).toBe('3');
		expect(requested(2).has('cursor')).toBe(false);
	});

	it('resumes a publisher search where the last one stopped, with and without a key', async () => {
		for (const key of ['test-key', '']) {
			vi.stubEnv('OPENALEX_API_KEY', key);
			servePages(250);
			const first = await searchByDatabase('P1', ['a'], 100);
			const second = await searchByDatabase('P1', ['a'], 200, first.batchCursors);
			expect(first.works).toHaveLength(100);
			expect(second.works.map((w) => w.id)[0]).toBe('W100');
			expect(second.works).toHaveLength(150);
			expect(second.batchCursors[0].nextCursor).toBeNull();
		}
	});

	it('stops at the requested number of results', async () => {
		servePages(1000);
		expect(await searchByTopic(['biorefinery'], { maxResultsPerQuery: 150 })).toHaveLength(150);
	});
});

describe('searchByTopic filters', () => {
	it('searches everything by default', async () => {
		servePages(1);
		await searchByTopic(['a', 'b']);
		expect(requested().get('search')).toBe('a OR b');
		expect(requested().has('filter')).toBe(false);
	});

	it('limits to titles and abstracts, open access and dates', async () => {
		servePages(1);
		await searchByTopic(['biorefinery AND ("Aspen Plus" OR flowsheet)'], {
			titleAbstractOnly: true,
			openAccessOnly: true,
			dateFrom: '2005-01-01'
		});
		expect(requested().has('search')).toBe(false);
		expect(requested().get('filter')).toBe(
			'title_and_abstract.search:biorefinery AND ("Aspen Plus" OR flowsheet),open_access.is_oa:true,from_publication_date:2005-01-01'
		);
	});
});

describe('limits', () => {
	const limits = { openAccessOnly: true, dateFrom: '2015-01-01', dateTo: null };
	const searches: [string, () => Promise<unknown>][] = [
		['topic', () => searchByTopic(['x'], limits)],
		['journal', () => searchByJournal('Energies', ['x'], limits)],
		['author', () => searchByAuthorOnly('Someone', ['x'], limits)],
		['publisher', () => searchByDatabase('P1', ['x'], 100, undefined, limits)],
		['citing papers', () => searchCitationsForward('W1', limits)],
		['references', () => searchCitationsBackward('W1', limits)],
		['related papers', () => searchRelatedWorks('W1', limits)]
	];

	it.each(searches)('apply to every request of a %s search', async (_, search) => {
		const filters: string[] = [];
		fetchMock.mockImplementation(async (url) => {
			const { pathname, searchParams } = new URL(url);
			if (pathname === '/works') {
				filters.push(searchParams.get('filter') ?? '');
				return Response.json({ meta: { count: 1, next_cursor: null }, results: [{ id: 'W5' }] });
			}
			if (pathname.startsWith('/works/')) {
				return Response.json({ referenced_works: ['W5'], related_works: ['W5'] });
			}
			return Response.json({ results: [{ id: 'https://openalex.org/X1', display_name: 'Found' }] });
		});
		await search();
		expect(filters.length).toBeGreaterThan(0);
		for (const filter of filters) {
			expect(filter).toMatch(/(^|,)open_access\.is_oa:true,from_publication_date:2015-01-01$/);
		}
	});
});

describe('throttling', () => {
	const throttled = (retryAfter: number) =>
		new Response(JSON.stringify({ error: 'Rate limit exceeded', retryAfter }), { status: 429 });

	it('retries and then succeeds', async () => {
		servePages(1);
		fetchMock.mockResolvedValueOnce(throttled(0)).mockResolvedValueOnce(new Response('', { status: 503 }));
		expect(await searchByTopic(['x'])).toHaveLength(1);
		expect(fetchMock).toHaveBeenCalledTimes(3);
	});

	it('retries a dropped connection, then gives up with a clear message', async () => {
		servePages(1);
		fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
		expect(await searchByTopic(['x'])).toHaveLength(1);

		fetchMock.mockRejectedValue(new TypeError('fetch failed'));
		await expect(searchByTopic(['x'])).rejects.toThrow('Could not reach OpenAlex after 5 attempts');
	});

	it('fails at once when the daily budget is spent', async () => {
		fetchMock.mockImplementation(async () => throttled(50_000));
		await expect(searchByTopic(['x'])).rejects.toThrow('allowance is used up');
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('says what to do about a rejected key', async () => {
		fetchMock.mockImplementation(async () => Response.json({ message: 'API key not found' }, { status: 401 }));
		await expect(searchByTopic(['x'])).rejects.toThrow('Check it in Settings');
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it('does not retry a bad request', async () => {
		fetchMock.mockImplementation(async () => new Response('bad filter', { status: 400 }));
		await expect(searchByTopic(['x'])).rejects.toThrow('bad filter');
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});
