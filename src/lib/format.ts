/** Numbers and dates as they appear on screen. */

export const fmt = (n: number) => n.toLocaleString('en');

/** Full counts up to 10,000, then 16K. */
export const compact = (n: number) =>
	n < 10_000 ? fmt(n) : n.toLocaleString('en', { notation: 'compact', maximumFractionDigits: 1 });

export const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

/** Database timestamps are UTC but SQLite writes them without saying so. */
export function parseDate(value: string): Date {
	const iso = value.trim().replace(' ', 'T');
	return new Date(/(Z|[+-]\d\d(:?\d\d)?)$/.test(iso) ? iso.replace(/([+-]\d\d)$/, '$1:00') : `${iso}Z`);
}

export function timeAgo(value: string, now = Date.now()): string {
	const date = parseDate(value);
	const minutes = Math.floor((now - date.getTime()) / 60_000);
	if (minutes < 1) return 'just now';
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h ago`;
	const days = Math.floor(hours / 24);
	if (days < 7) return `${days}d ago`;
	const sameYear = date.getFullYear() === new Date(now).getFullYear();
	return date.toLocaleDateString('en-GB', {
		day: 'numeric',
		month: 'short',
		...(sameYear ? {} : { year: 'numeric' })
	});
}

export const doiUrl = (doi: string) => (doi.startsWith('http') ? doi : `https://doi.org/${doi}`);

export const sentence = (text: string) => {
	const words = text.replace(/[_-]+/g, ' ').trim();
	return words.charAt(0).toUpperCase() + words.slice(1);
};
