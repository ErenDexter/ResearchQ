/**
 * Test database helpers that insert fixture rows. The schema itself is created
 * when the database is opened (see db/sync-schema.ts).
 */
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { keywords, papers, projectKeywords, projects } from '$lib/server/db/schema';

export async function createProject(
	name = 'Test project',
	terms: string[] = ['auditing']
): Promise<string> {
	const [project] = await db
		.insert(projects)
		.values({ name, description: `${name} description` })
		.returning();
	for (const term of terms) {
		await db.insert(keywords).values({ term }).onConflictDoNothing();
		const [kw] = await db.select().from(keywords).where(eq(keywords.term, term));
		await db
			.insert(projectKeywords)
			.values({ projectId: project.id, keywordId: kw.id, isBaseKeyword: true });
	}
	return project.id;
}

export async function insertPaper(
	projectId: string,
	values: Partial<typeof papers.$inferInsert> = {}
): Promise<string> {
	const [paper] = await db
		.insert(papers)
		.values({ projectId, title: 'A paper', ...values })
		.returning({ id: papers.id });
	return paper.id;
}
