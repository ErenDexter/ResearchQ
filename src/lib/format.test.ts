import { describe, expect, it } from 'vitest';
import { compact, parseDate, plural, sentence, timeAgo } from './format';

describe('dates', () => {
	it('reads SQLite, Postgres and ISO timestamps as the same UTC moment', () => {
		const expected = Date.UTC(2026, 11, 14, 8, 30, 0);
		for (const value of ['2026-12-14 08:30:00', '2026-12-14 08:30:00+00', '2026-12-14T08:30:00.000Z']) {
			expect(parseDate(value).getTime()).toBe(expected);
		}
		expect(parseDate('2026-12-14 14:30:00.123+06').getTime()).toBe(expected + 123);
	});

	it('is relative when recent and a short date after a week', () => {
		const now = Date.UTC(2026, 11, 14, 12);
		expect(timeAgo('2026-12-14 11:59:40', now)).toBe('just now');
		expect(timeAgo('2026-12-14 09:00:00', now)).toBe('3h ago');
		expect(timeAgo('2026-12-01 12:00:00', now)).toBe('1 Dec');
		expect(timeAgo('2025-12-01 12:00:00', now)).toBe('1 Dec 2025');
	});
});

describe('text', () => {
	it('formats counts and labels', () => {
		expect(compact(9_999)).toBe('9,999');
		expect(compact(16_480)).toBe('16.5K');
		expect(plural(1, 'paper')).toBe('1 paper');
		expect(plural(0, 'paper')).toBe('0 papers');
		expect(sentence('prisma_flow_diagram')).toBe('Prisma flow diagram');
	});
});
