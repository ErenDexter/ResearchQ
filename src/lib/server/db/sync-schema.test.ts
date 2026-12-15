import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { generateSQLiteDrizzleJson, generateSQLiteMigration } from 'drizzle-kit/api';
import * as schema from './schema.sqlite';
import { syncSqliteSchema } from './sync-schema';

function describeDatabase(client: Database.Database) {
	const tables = client
		.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
		.pluck()
		.all() as string[];
	return Object.fromEntries(
		tables.map((name) => [
			name,
			{
				columns: (client.prepare('SELECT * FROM pragma_table_info(?)').all(name) as { cid: number; name: string }[])
					.map(({ cid: _, ...column }) => column)
					.sort((a, b) => a.name.localeCompare(b.name)),
				foreignKeys: client
					.prepare('SELECT "from", "table", "to", on_delete FROM pragma_foreign_key_list(?) ORDER BY "from"')
					.all(name),
				indexes: client
					.prepare(`SELECT name, "unique" FROM pragma_index_list(?) WHERE origin = 'c' ORDER BY name`)
					.all(name)
			}
		])
	);
}

async function drizzleKitDatabase() {
	const client = new Database(':memory:');
	const statements = await generateSQLiteMigration(
		await generateSQLiteDrizzleJson({}),
		await generateSQLiteDrizzleJson(schema as Record<string, unknown>)
	);
	for (const statement of statements) client.exec(statement);
	return client;
}

describe('syncSqliteSchema', () => {
	it('creates the same database as drizzle-kit, and changes nothing the second time', async () => {
		const client = new Database(':memory:');
		expect(syncSqliteSchema(client).length).toBeGreaterThan(20);
		expect(describeDatabase(client)).toEqual(describeDatabase(await drizzleKitDatabase()));
		expect(syncSqliteSchema(client)).toEqual([]);
		expect(syncSqliteSchema(await drizzleKitDatabase())).toEqual([]);
	});

	it('upgrades an older database without touching its data', async () => {
		const client = await drizzleKitDatabase();
		client.exec(`
			DROP TABLE paper_files;
			DROP TABLE app_settings;
			ALTER TABLE search_jobs DROP COLUMN follow_rounds;
			ALTER TABLE papers DROP COLUMN pdf_url;
			INSERT INTO projects (id, name, description) VALUES ('p', 'Old project', 'd');
			INSERT INTO papers (id, project_id, title) VALUES ('a', 'p', 'Old paper');
			INSERT INTO search_jobs (id, project_id, type, query) VALUES ('j', 'p', 'topic', 'q');
		`);

		expect(syncSqliteSchema(client)).toEqual(
			expect.arrayContaining(['table paper_files', 'table app_settings', 'column papers.pdf_url'])
		);
		expect(describeDatabase(client)).toEqual(describeDatabase(await drizzleKitDatabase()));
		expect(client.prepare('SELECT title, pdf_url FROM papers').get()).toEqual({ title: 'Old paper', pdf_url: null });
		expect(client.prepare('SELECT follow_rounds FROM search_jobs').pluck().get()).toBe(0);
	});
});
