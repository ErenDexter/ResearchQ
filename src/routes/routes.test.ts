/**
 * Route-level tests: call the real handlers against a throwaway SQLite DB.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Cookies } from '@sveltejs/kit';
import { db } from '$lib/server/db';
import {
	methodologyPhases,
	paperFiles,
	projects,
	reviewMethodologies,
	searchCursors,
	searchJobs,
	searchPlans,
	searchSteps
} from '$lib/server/db/schema';
import { eq } from 'drizzle-orm';
import { createProject, insertPaper } from '../test/db';
import { GET as listProjects } from './api/projects/+server';
import { GET as listMethods } from './api/literature-review/methods/+server';
import { POST as createJob } from './api/jobs/+server';
import { GET as listPapers } from './api/papers/+server';
import { GET as readFile, PUT as uploadFile } from './api/papers/[id]/file/+server';
import { GET as downloadZip } from './api/projects/[id]/downloads/zip/+server';
import { POST as bulkPapers } from './api/projects/[id]/papers/+server';
import { PATCH as patchSettings } from './api/settings/+server';
import { GET as readSpending, PATCH as patchSpending } from './api/spending/+server';
import { POST as continueJob } from './api/jobs/[id]/+server';
import { PATCH as patchPlan, POST as planAction } from './api/projects/[id]/plan/+server';
import { POST as addPlanSearches } from './api/projects/[id]/plan/searches/+server';
import { GET as exportProtocol } from './api/projects/[id]/protocol/+server';
import { DELETE as deleteProject } from './api/projects/[id]/+server';
import { POST as importProtocol } from './api/projects/import/+server';
import { load as layoutLoad } from './+layout.server';

// Jobs are recorded but never run.
vi.mock('$lib/server/job-queue', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/job-queue')>();
	actual.jobQueue.enqueue = vi.fn();
	actual.jobQueue.has = () => false;
	return actual;
});

function cookies(values: Record<string, string> = {}): Cookies {
	return { get: (name: string) => values[name] } as unknown as Cookies;
}

// The handlers only read the fields they need; cast the minimal event.
const event = (e: Record<string, unknown>) => e as any;

let older: string;
let newer: string;

beforeAll(async () => {
	older = await createProject('Older', ['k1', 'k2']);
	newer = await createProject('Newer', ['k1']);
	await insertPaper(older, { title: 'one', openalexId: 'W1' });
	await insertPaper(older, { title: 'two', openalexId: 'W2' });
	await insertPaper(newer, { title: 'one', openalexId: 'W1' });
});

describe('GET /api/projects', () => {
	it('returns real per-project counts (regression: correlated subquery bound to the wrong id)', async () => {
		const res = await listProjects(event({}));
		const { projects } = await res.json();
		const byName = Object.fromEntries(projects.map((p: { name: string }) => [p.name, p]));
		expect(byName.Older).toMatchObject({ paperCount: 2, keywordCount: 2 });
		expect(byName.Newer).toMatchObject({ paperCount: 1, keywordCount: 1 });
	});
});

describe('GET /api/literature-review/methods', () => {
	it('counts phases per methodology', async () => {
		const [method] = await db
			.insert(reviewMethodologies)
			.values({ name: 'M', description: 'd', type: 't' })
			.returning();
		await db.insert(methodologyPhases).values([
			{ methodologyId: method.id, name: 'p1' },
			{ methodologyId: method.id, name: 'p2' }
		]);
		const { methods } = await (await listMethods(event({ url: new URL('http://x/') }))).json();
		expect(methods.find((m: { id: string }) => m.id === method.id).phaseCount).toBe(2);
	});
});

describe('root layout load', () => {
	it('uses the project cookie, falling back to the newest project', async () => {
		const run = (c: Record<string, string>) =>
			layoutLoad(event({ url: new URL('http://x/'), cookies: cookies(c) })) as Promise<{
				currentProjectId: string;
			}>;
		// createdAt has one-second resolution, so both projects may share a timestamp;
		// the fallback must still be one of them and the cookie must win.
		expect([older, newer]).toContain((await run({})).currentProjectId);
		expect((await run({ currentProjectId: older })).currentProjectId).toBe(older);
		expect((await run({ currentProjectId: 'deleted-project' })).currentProjectId).not.toBe(
			'deleted-project'
		);
	});
});

describe('POST /api/jobs', () => {
	const post = (body: unknown) =>
		createJob(
			event({
				request: new Request('http://x/', { method: 'POST', body: JSON.stringify(body) }),
				cookies: cookies()
			})
		);

	it('rejects unsupported types and missing queries', async () => {
		expect((await post({ type: 'telepathy', query: 'x', projectId: older })).status).toBe(400);
		expect((await post({ type: 'journal', query: ' ', projectId: older })).status).toBe(400);
	});

	it('accepts a topic search without a query (uses project keywords)', async () => {
		const res = await post({ type: 'topic', projectId: older });
		expect(res.status).toBe(201);
		expect((await res.json()).query).toBe('');
	});
});

describe('POST /api/jobs options', () => {
	const post = async (body: unknown) => {
		const res = await createJob(
			event({
				request: new Request('http://x/', { method: 'POST', body: JSON.stringify(body) }),
				cookies: cookies()
			})
		);
		return { status: res.status, body: await res.json() };
	};

	it('leaves papers for a person when AI is not set up', async () => {
		const { status, body } = await post({ type: 'topic', query: 'x', projectId: older });
		expect(status).toBe(201);
		expect(body).toMatchObject({ screeningMode: 'none', followRounds: 0 });
	});

	it('follows references only when asked, within sensible limits', async () => {
		const { body } = await post({
			type: 'topic',
			query: 'x',
			projectId: older,
			follow: { enabled: true, rounds: 50, perRound: 40 }
		});
		expect(body).toMatchObject({
			followRounds: 5,
			followPerRound: 40,
			followMinLinks: 2,
			round: 0
		});
		const direct = await post({
			type: 'follow_references',
			projectId: older,
			follow: { enabled: true, rounds: 2 }
		});
		expect(direct.body).toMatchObject({ query: 'included', round: 1, followRounds: 1 });
	});

	it('limits any kind of search to open access, by choice or by the default in Settings', async () => {
		const limited = async (body: object) =>
			(await post({ projectId: older, query: 'x', ...body })).body.openAccessOnly;
		expect(await limited({ type: 'journal' })).toBe(false);
		expect(await limited({ type: 'journal', openAccessOnly: true })).toBe(true);

		const settings = (openAccessOnly: boolean) =>
			patchSettings(
				event({
					request: new Request('http://x/', {
						method: 'PATCH',
						body: JSON.stringify({ search: { openAccessOnly } })
					})
				})
			);
		await settings(true);
		expect(await limited({ type: 'author' })).toBe(true);
		expect(await limited({ type: 'author', openAccessOnly: false })).toBe(false);
		await settings(false);
	});

	it('explains what is missing before starting', async () => {
		const empty = await createProject('No keywords', []);
		expect((await post({ type: 'topic', projectId: empty })).body.error).toContain('Keywords page');
		expect((await post({ type: 'ai_screening', projectId: older })).body.error).toContain(
			'Settings'
		);
		expect(
			(await post({ type: 'citation_backward', query: 'some title', projectId: older })).body.error
		).toContain('DOI');
		expect(
			(await post({ type: 'topic', query: 'x', projectId: older, dateFrom: '2024-99-99' })).status
		).toBe(400);
	});
});

describe('papers list', () => {
	it('filters by screening decision and by PDF, and applies bulk decisions', async () => {
		const projectId = await createProject('Filters');
		const [a, b, c] = [
			await insertPaper(projectId, { title: 'a', isRelevant: true }),
			await insertPaper(projectId, { title: 'b' }),
			await insertPaper(projectId, { title: 'c', isRelevant: false })
		];
		await db
			.insert(paperFiles)
			.values({ projectId, paperId: a, status: 'downloaded', fileName: 'a.pdf' });
		await db.insert(paperFiles).values({ projectId, paperId: b, status: 'failed' });
		const list = async (query: string) => {
			const url = new URL(`http://x/?projectId=${projectId}&${query}`);
			return (await (await listPapers(event({ url, cookies: cookies() }))).json()).papers.map(
				(p: { title: string }) => p.title
			);
		};
		expect(await list('screening=included')).toEqual(['a']);
		expect(await list('screening=unscreened')).toEqual(['b']);
		expect(await list('screening=excluded')).toEqual(['c']);
		expect(await list('pdf=saved')).toEqual(['a']);
		expect((await list('pdf=missing')).sort()).toEqual(['b', 'c']);
		expect(await list('pdf=failed')).toEqual(['b']);

		const bulk = (action: string, paperIds: string[]) =>
			bulkPapers(
				event({
					params: { id: projectId },
					request: new Request('http://x/', {
						method: 'POST',
						body: JSON.stringify({ action, paperIds })
					})
				})
			);
		expect(await (await bulk('include', [b, c])).json()).toEqual({ changed: 2 });
		expect(await list('screening=included')).toHaveLength(3);
		// Papers of another project are never touched.
		const other = await insertPaper(older, { title: 'other', openalexId: 'W77' });
		expect(await (await bulk('delete', [a, other])).json()).toEqual({ changed: 1 });
	});
});

describe('downloading a project as ZIP', () => {
	it('contains the PDFs and lists that match them to their papers', async () => {
		const projectId = await createProject('Zip');
		const paperId = await insertPaper(projectId, {
			title: 'Zipped',
			openalexId: 'https://openalex.org/W5',
			isRelevant: true
		});
		const zip = () => downloadZip(event({ params: { id: projectId } }));
		expect((await zip()).status).toBe(404);

		const pdf = '%PDF-1.4\n' + 'content '.repeat(300);
		const upload = (body: string) =>
			uploadFile(
				event({
					params: { id: paperId },
					request: new Request('http://x/', { method: 'PUT', body })
				})
			);
		expect((await upload('<html>not a pdf</html>')).status).toBe(400);
		expect((await upload(pdf)).status).toBe(200);

		const archive = Buffer.from(await (await zip()).arrayBuffer());
		expect(archive.subarray(0, 2).toString()).toBe('PK');
		expect(archive.includes('pdfs/undated_zipped_W5.pdf')).toBe(true);
		expect(archive.includes('papers.json') && archive.includes('papers.bib')).toBe(true);
		expect(archive.includes(pdf)).toBe(true);

		const served = await readFile(
			event({ params: { id: paperId }, url: new URL('http://x/?download') })
		);
		expect(served.headers.get('content-disposition')).toContain(
			'attachment; filename="undated_zipped_W5.pdf"'
		);
		expect(await served.text()).toBe(pdf);
	});
});

describe('spending API', () => {
	const send = async (body: unknown) => {
		const request = new Request('http://x/', { method: 'PATCH', body: JSON.stringify(body) });
		const res = await patchSpending(event({ request, url: new URL('http://x/') }));
		return { status: res.status, body: await res.json() };
	};

	it('saves and removes the cap, and refuses nonsense', async () => {
		expect((await send({ cap: { usd: 5, period: 'month' } })).body.summary.cap).toEqual({
			usd: 5,
			period: 'month'
		});
		for (const bad of [
			{},
			null,
			{ cap: { usd: -1, period: 'month' } },
			{ cap: { usd: '5', period: 'month' } },
			{ cap: { usd: 5, period: 'week' } },
			{ price: { provider: 'anthropic', model: '', value: null } }
		]) {
			expect((await send(bad)).status, JSON.stringify(bad)).toBe(400);
		}
		const report = await (
			await readSpending(event({ url: new URL('http://x/?range=all') }))
		).json();
		expect(report.summary.cap.usd).toBe(5);
		expect(report.days).toHaveLength(30);
		expect((await send({ cap: null })).body.summary.cap).toBeNull();
	});

	it('won’t start or continue AI work at the cap, but will without AI', async () => {
		await patchSettings(
			event({
				request: new Request('http://x/', {
					method: 'PATCH',
					body: JSON.stringify({
						ai: { provider: 'anthropic', keys: { anthropic: 'sk-ant-test-key' } }
					})
				})
			})
		);
		await send({ cap: { usd: 0, period: 'total' } });
		const start = async (screening: string) => {
			const body = { type: 'topic', query: 'x', projectId: older, screening };
			const request = new Request('http://x/', { method: 'POST', body: JSON.stringify(body) });
			return createJob(event({ request, cookies: cookies() }));
		};
		const refused = await start('ai');
		expect(refused.status).toBe(409);
		expect((await refused.json()).error).toContain('spending cap');
		expect((await start('none')).status).toBe(201);

		const [stopped] = await db
			.insert(searchJobs)
			.values({
				projectId: older,
				type: 'topic',
				query: 'x',
				status: 'stopped',
				stopReason: 'cap',
				screeningMode: 'ai'
			})
			.returning();
		const resume = (body: object) => {
			const request = new Request('http://x/', { method: 'POST', body: JSON.stringify(body) });
			return continueJob(event({ params: { id: stopped.id }, request }));
		};
		expect((await resume({})).status).toBe(409);
		const resumed = await (await resume({ withoutAi: true })).json();
		expect(resumed).toMatchObject({ status: 'pending', stopReason: null, screeningMode: 'none' });

		await send({ cap: null });
		await patchSettings(
			event({
				request: new Request('http://x/', {
					method: 'PATCH',
					body: JSON.stringify({ ai: { provider: 'none' } })
				})
			})
		);
	});
});

describe('search plan API', () => {
	type Handler = (e: any) => Promise<Response> | Response;
	const call = async (handler: Handler, id: string, body: unknown, method = 'POST') => {
		const request = new Request('http://x/', { method, body: JSON.stringify(body) });
		const res = await handler(event({ params: { id }, request, url: new URL('http://x/') }));
		return { status: res.status, body: await res.json() };
	};
	const setSpending = (body: unknown) =>
		patchSpending(
			event({
				request: new Request('http://x/', { method: 'PATCH', body: JSON.stringify(body) }),
				url: new URL('http://x/')
			})
		);
	const setAi = (ai: unknown) =>
		patchSettings(
			event({
				request: new Request('http://x/', { method: 'PATCH', body: JSON.stringify({ ai }) })
			})
		);

	it('checks what it is sent, and won’t start AI screening at the spending cap', async () => {
		const projectId = await createProject('Planned review', []);
		expect((await call(addPlanSearches, projectId, { searches: [{ query: ' ' }] })).status).toBe(
			400
		);
		const added = await call(addPlanSearches, projectId, {
			searches: [{ label: 'Pyrolysis', query: 'biomass AND pyrolysis' }]
		});
		expect(added.body).toMatchObject({
			added: 1,
			skipped: 0,
			plan: { searches: [{ label: 'Pyrolysis' }] }
		});
		expect((await call(planAction, projectId, { action: 'dance' })).status).toBe(400);
		expect(
			(await call(patchPlan, projectId, { settings: { screening: 'sometimes' } }, 'PATCH')).status
		).toBe(400);
		expect((await call(planAction, 'no-such-project', { action: 'run' })).status).toBe(404);
		// Drafting searches needs AI, which is off here.
		const draft = await call(planAction, projectId, { action: 'draft' });
		expect(draft.status).toBe(409);
		expect(draft.body.error).toContain('AI is off');

		await setAi({ provider: 'anthropic', keys: { anthropic: 'sk-ant-test-key' } });
		await setSpending({ cap: { usd: 0, period: 'total' } });
		await call(patchPlan, projectId, { settings: { screening: 'ai' } }, 'PATCH');
		const refused = await call(planAction, projectId, { action: 'run' });
		expect(refused.status).toBe(409);
		expect(refused.body.error).toContain('spending cap');

		// Without AI screening the cap doesn't stand in the way.
		await call(patchPlan, projectId, { settings: { screening: 'none' } }, 'PATCH');
		const ran = await call(planAction, projectId, { action: 'run' });
		expect(ran.body).toMatchObject({
			status: 'running',
			searches: [{ run: { status: 'pending' } }]
		});

		await setSpending({ cap: null });
		await setAi({ provider: 'none' });
	});

	it('saves a protocol file, and makes a new project from one', async () => {
		const projectId = await createProject('Protocol source', []);
		await call(addPlanSearches, projectId, {
			searches: [{ label: 'One', query: 'lignin AND solvolysis' }]
		});
		const res = await exportProtocol(event({ params: { id: projectId } }));
		expect(res.headers.get('content-disposition')).toBe(
			'attachment; filename="protocol-source-protocol.json"'
		);
		const file = await res.json();
		expect(file.queries).toEqual([
			{ label: 'One', query: 'lignin AND solvolysis', maxResults: 300, lastRun: null }
		]);

		const made = await call(importProtocol, '', file);
		expect(made.status).toBe(201);
		expect(made.body).toMatchObject({ project: { name: 'Protocol source (2)' }, searches: 1 });
		const broken = await importProtocol(
			event({ request: new Request('http://x/', { method: 'POST', body: '{ not json' }) })
		);
		expect(broken.status).toBe(400);
	});
});

describe('deleting a project', () => {
	it('removes it with its plan, searches and publisher cursors', async () => {
		const projectId = await createProject('To delete', []);
		const [job] = await db
			.insert(searchJobs)
			.values({ projectId, type: 'topic', query: 'x', status: 'completed' })
			.returning();
		const [plan] = await db
			.insert(searchPlans)
			.values({ projectId, name: 'Search plan' })
			.returning();
		await db
			.insert(searchSteps)
			.values({ planId: plan.id, strategy: 'topic', query: 'x', jobId: job.id });
		await db.insert(searchCursors).values({
			projectId,
			publisherId: 'P1',
			publisherName: 'Publisher',
			searchQuery: 'x',
			lastJobId: job.id
		});

		const res = await deleteProject(event({ params: { id: projectId } }));
		expect(res.status).toBe(200);
		expect(await db.select().from(projects).where(eq(projects.id, projectId))).toEqual([]);
		expect(await db.select().from(searchJobs).where(eq(searchJobs.projectId, projectId))).toEqual(
			[]
		);
		expect(await db.select().from(searchPlans).where(eq(searchPlans.projectId, projectId))).toEqual(
			[]
		);
	});
});

describe('settings API', () => {
	it('saves keys without ever returning them', async () => {
		const save = async (body: unknown) => {
			const res = await patchSettings(
				event({
					request: new Request('http://x/', { method: 'PATCH', body: JSON.stringify(body) })
				})
			);
			return { status: res.status, text: await res.text() };
		};
		const saved = await save({ openAlex: { key: 'top-secret-openalex' } });
		expect(saved.status).toBe(200);
		expect(saved.text).not.toContain('top-secret');
		expect(JSON.parse(saved.text).openAlex.key).toMatchObject({ set: true, hint: 'alex' });
		expect((await save({ follow: { rounds: 0 } })).status).toBe(400);
		expect((await save('nonsense')).status).toBe(400);
		await save({ openAlex: { key: null } });
	});
});
