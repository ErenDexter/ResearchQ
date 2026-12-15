/**
 * Sequential in-process job queue.
 * Prevents concurrent searches that would hit provider rate limits.
 *
 * The queue lives in memory, so `recoverInterruptedJobs()` runs at server
 * start to reconcile jobs that were queued or running when the process died.
 */

import { asc, eq, inArray } from 'drizzle-orm';
import { db } from './db';
import { searchJobs } from './db/schema';
import { requestStop, runSearchJob } from './jobs';

const ACTIVE_JOB_STATUSES = ['pending', 'queued', 'searching', 'filtering', 'extracting'];

type FinishedListener = (jobId: string) => unknown;

class JobQueue {
	private queue: string[] = [];
	private running = false;
	private currentJobId: string | null = null;
	private listeners: FinishedListener[] = [];

	/** Calls `listener` after every job the queue runs, however it ended. */
	onFinished(listener: FinishedListener): () => void {
		this.listeners.push(listener);
		return () => {
			this.listeners = this.listeners.filter((l) => l !== listener);
		};
	}

	private async notify(jobId: string): Promise<void> {
		for (const listener of this.listeners) {
			try {
				await listener(jobId);
			} catch (err) {
				console.error(`[queue] After job ${jobId}:`, err);
			}
		}
	}

	enqueue(jobId: string): void {
		if (this.has(jobId)) return;
		this.queue.push(jobId);
		console.log(`[queue] Job ${jobId} enqueued. Queue length: ${this.queue.length}`);
		this.processNext();
	}

	/** True if the job is waiting in the queue or currently running. */
	has(jobId: string): boolean {
		return this.currentJobId === jobId || this.queue.includes(jobId);
	}

	private async processNext(): Promise<void> {
		if (this.running || this.queue.length === 0) return;

		this.running = true;
		this.currentJobId = this.queue.shift()!;

		console.log(`[queue] Starting job ${this.currentJobId}`);

		const jobId = this.currentJobId;
		try {
			const next = await runSearchJob(jobId);
			// A further round of reference following goes ahead of unrelated searches.
			if (next && !this.queue.includes(next)) this.queue.unshift(next);
		} catch (err) {
			console.error(`[queue] Job ${jobId} failed:`, err);
		} finally {
			// Still marked as running, so what listeners queue waits its turn.
			await this.notify(jobId);
			this.currentJobId = null;
			this.running = false;
			// Process next job in queue
			this.processNext();
		}
	}

	getStatus(): { queueLength: number; currentJobId: string | null; pendingJobIds: string[] } {
		return {
			queueLength: this.queue.length,
			currentJobId: this.currentJobId,
			pendingJobIds: [...this.queue]
		};
	}

	/** Stops a job: a waiting one at once, a running one at its next safe point. */
	async stop(jobId: string): Promise<boolean> {
		if (this.currentJobId === jobId) {
			requestStop(jobId);
			return true;
		}
		if (!this.cancel(jobId)) return false;
		await db
			.update(searchJobs)
			.set({
				status: 'stopped',
				statusMessage: 'Stopped before it started.',
				completedAt: new Date().toISOString()
			})
			.where(eq(searchJobs.id, jobId));
		return true;
	}

	cancel(jobId: string): boolean {
		const idx = this.queue.indexOf(jobId);
		if (idx >= 0) {
			this.queue.splice(idx, 1);
			console.log(`[queue] Job ${jobId} cancelled from queue`);
			return true;
		}
		return false;
	}
}

export const jobQueue = new JobQueue();

/**
 * Queues a stopped or failed job again. It resumes from its last completed
 * phase; `withoutAi` finishes it with the papers left for a person to screen.
 */
export async function continueJob(
	jobId: string,
	options: { withoutAi?: boolean } = {}
): Promise<typeof searchJobs.$inferSelect | undefined> {
	const [updated] = await db
		.update(searchJobs)
		.set({
			status: 'pending',
			error: null,
			notice: null,
			stopReason: null,
			completedAt: null,
			retryCount: 0, // a person asked, so automatic restarts count from zero again
			statusMessage: 'Continuing from the last checkpoint…',
			...(options.withoutAi ? { screeningMode: 'none' } : {})
		})
		.where(eq(searchJobs.id, jobId))
		.returning();
	if (updated) jobQueue.enqueue(jobId);
	return updated;
}

export const INTERRUPTED_JOB_MESSAGE =
	'The server restarted several times while this was running. Retry to continue from the last checkpoint.';

/**
 * Picks up jobs left behind by a previous process. Every phase resumes from its
 * checkpoint, so interrupted jobs simply continue. A job that has been
 * interrupted too often may be what is bringing the server down, so it is
 * marked failed and waits for a person to retry it.
 */
export async function recoverInterruptedJobs(): Promise<void> {
	const stale = await db
		.select({
			id: searchJobs.id,
			status: searchJobs.status,
			retryCount: searchJobs.retryCount,
			maxRetries: searchJobs.maxRetries
		})
		.from(searchJobs)
		.where(inArray(searchJobs.status, ACTIVE_JOB_STATUSES))
		.orderBy(asc(searchJobs.createdAt));

	for (const job of stale) {
		if (jobQueue.has(job.id)) continue;
		const wasRunning = job.status !== 'pending' && job.status !== 'queued';
		if (wasRunning && job.retryCount >= job.maxRetries) {
			await db
				.update(searchJobs)
				.set({
					status: 'failed',
					error: INTERRUPTED_JOB_MESSAGE,
					statusMessage: INTERRUPTED_JOB_MESSAGE,
					completedAt: new Date().toISOString()
				})
				.where(eq(searchJobs.id, job.id));
			continue;
		}
		if (wasRunning) {
			await db
				.update(searchJobs)
				.set({
					status: 'pending',
					retryCount: job.retryCount + 1,
					statusMessage: 'Continuing after a restart…'
				})
				.where(eq(searchJobs.id, job.id));
		}
		jobQueue.enqueue(job.id);
	}

	if (stale.length > 0) console.log(`[queue] Recovered ${stale.length} interrupted job(s)`);
}
