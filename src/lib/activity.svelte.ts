/**
 * Watches the current project's searches and downloads.
 *
 * One poller for the whole app: often while something is running, rarely when
 * nothing is. Pages read `activity.jobs` and `activity.downloads`, and reload
 * their data when `activity.version` changes.
 */
import { toast } from 'svelte-sonner';
import { api } from './api';
import type { FileStatus } from './downloads';
import { plural } from './format';
import { jobTitle } from './search-jobs';
import { formatUsd, type SpendingSummary } from './spending';

export interface Job {
	id: string;
	type: string;
	query: string;
	status: string;
	totalFound: number | null;
	relevantCount: number | null;
	progressPct: number | null;
	statusMessage: string | null;
	error: string | null;
	notice: string | null;
	stopReason: string | null;
	spentMicros: number;
	screeningMode: string | null;
	round: number;
	followRounds: number;
	followDirection: string;
	parentJobId: string | null;
	openAccessOnly: boolean;
	titleAbstractOnly: boolean;
	dateFrom: string | null;
	dateTo: string | null;
	createdAt: string;
	completedAt: string | null;
}

const BUSY_MS = 2500;
const QUIET_MS = 20_000;

class Activity {
	jobs = $state.raw<Job[]>([]);
	downloads = $state.raw<Record<FileStatus, number>>({ queued: 0, downloading: 0, downloaded: 0, failed: 0 });
	spending = $state.raw<SpendingSummary | null>(null);
	/** Goes up whenever data on the server has changed in the background. */
	version = $state(0);

	downloading = $derived(this.downloads.queued + this.downloads.downloading);
	busy = $derived(this.jobs.length > 0 || this.downloading > 0);

	#projectId = '';
	#timer: ReturnType<typeof setTimeout> | undefined;
	#started: { downloaded: number; failed: number } | null = null;

	/** Starts watching a project. Returns a function that stops. */
	watch(projectId: string): () => void {
		this.#projectId = projectId;
		this.jobs = [];
		this.downloads = { queued: 0, downloading: 0, downloaded: 0, failed: 0 };
		this.#started = null;
		void this.#poll(true);
		return () => clearTimeout(this.#timer);
	}

	/** Checks now, e.g. right after starting something. */
	refresh(): Promise<void> {
		return this.#poll(false);
	}

	async #poll(first: boolean): Promise<void> {
		clearTimeout(this.#timer);
		const projectId = this.#projectId;
		if (!projectId) return;
		try {
			const next = await api<{
				jobs: Job[];
				downloads: Record<FileStatus, number>;
				spending: SpendingSummary;
			}>('GET', `/api/activity?projectId=${projectId}`);
			if (projectId !== this.#projectId) return;
			const before = { jobs: this.jobs, downloads: this.downloads, downloading: this.downloading };
			this.jobs = next.jobs;
			this.downloads = next.downloads;
			this.#warnNearCap(next.spending);
			this.spending = next.spending;
			if (!first) await this.#announce(before);
			if (this.downloading > 0) this.#started ??= { ...next.downloads };
		} catch {
			// The server may be restarting; keep trying quietly.
		}
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => void this.#poll(false), this.busy ? BUSY_MS : QUIET_MS);
	}

	/** Once, when spending passes four fifths of the cap, so there is time to raise it. */
	#warnNearCap({ cap, spentUsd, blocked }: SpendingSummary): void {
		const before = this.spending;
		if (!cap || blocked || before?.cap?.usd !== cap.usd || before.cap.period !== cap.period) return;
		const line = cap.usd * 0.8;
		if (before.spentUsd < line && spentUsd >= line) {
			toast.warning('Close to your spending cap', {
				description: `${formatUsd(spentUsd)} of ${formatUsd(cap.usd)} is spent. Work stops when the cap is reached.`,
				duration: 10_000
			});
		}
	}

	async #announce(before: { jobs: Job[]; downloads: Record<FileStatus, number>; downloading: number }) {
		const running = new Set(this.jobs.map((j) => j.id));
		const finished = before.jobs.filter((j) => !running.has(j.id));
		for (const { id } of finished) {
			const job = await api<Job>('GET', `/api/jobs/${id}`).catch(() => null);
			if (job?.status === 'completed') {
				toast.success(jobTitle(job), { description: job.statusMessage ?? undefined });
			} else if (job?.status === 'failed') {
				toast.error(`${jobTitle(job)} stopped`, { description: job.error ?? undefined, duration: 10_000 });
			} else if (job?.status === 'stopped' && job.stopReason === 'cap') {
				toast.warning('Stopped at your spending cap', {
					description: `${jobTitle(job)}: everything found so far is saved. Raise the cap to continue.`,
					duration: 15_000
				});
			}
		}

		if (before.downloading > 0 && this.downloading === 0 && this.#started) {
			const saved = this.downloads.downloaded - this.#started.downloaded;
			const failed = Math.max(0, this.downloads.failed - this.#started.failed);
			// Single downloads show their result where they were asked for.
			if (saved + failed > 1) {
				toast.success(`${plural(Math.max(0, saved), 'PDF')} saved`, {
					description: failed > 0 ? `${plural(failed, 'paper')} couldn’t be downloaded. See Corpus.` : undefined
				});
			}
			this.#started = null;
		}

		const changed =
			finished.length > 0 ||
			before.downloads.downloaded !== this.downloads.downloaded ||
			before.downloads.failed !== this.downloads.failed ||
			before.jobs.some((j) => this.jobs.find((n) => n.id === j.id)?.status !== j.status);
		if (changed) this.version++;
	}
}

export const activity = new Activity();
