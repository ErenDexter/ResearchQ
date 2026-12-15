/**
 * Brings a SQLite database up to date with schema.sqlite.ts at startup.
 *
 * Only ever adds: missing tables, columns and indexes. It never drops, renames
 * or retypes anything, so it is safe to run on every start, on a fresh install
 * and after an upgrade. Postgres deployments use `pnpm db:push:pg` instead.
 */
import type Database from 'better-sqlite3';
import { is, SQL } from 'drizzle-orm';
import {
	getTableConfig,
	SQLiteSyncDialect,
	SQLiteTable,
	type SQLiteColumn
} from 'drizzle-orm/sqlite-core';
import * as schema from './schema.sqlite';

const dialect = new SQLiteSyncDialect();
const quote = (name: string) => `\`${name}\``;

function defaultClause(column: SQLiteColumn): string {
	if (column.default === undefined) return '';
	if (is(column.default, SQL)) return ` DEFAULT ${dialect.sqlToQuery(column.default).sql}`;
	const value = column.default;
	return ` DEFAULT ${typeof value === 'string' ? `'${value.replace(/'/g, "''")}'` : String(value)}`;
}

function columnDefinition(column: SQLiteColumn): string {
	return (
		`${quote(column.name)} ${column.getSQLType()}` +
		(column.primary ? ' PRIMARY KEY' : '') +
		defaultClause(column) +
		(column.notNull ? ' NOT NULL' : '')
	);
}

export function syncSqliteSchema(client: Database.Database): string[] {
	const changes: string[] = [];
	const run = (statement: string, change: string) => {
		client.exec(statement);
		changes.push(change);
	};

	client.transaction(() => {
		const existing = new Set(
			client
				.prepare(`SELECT name FROM sqlite_master WHERE type IN ('table', 'index')`)
				.pluck()
				.all()
		);

		for (const table of Object.values(schema)) {
			if (!is(table, SQLiteTable)) continue;
			const { name, columns, foreignKeys, indexes } = getTableConfig(table);

			const references = foreignKeys.map((key) => {
				const { columns: from, foreignTable, foreignColumns } = key.reference();
				return {
					column: from[0].name,
					clause:
						`REFERENCES ${quote(getTableConfig(foreignTable).name)}(${quote(foreignColumns[0].name)})` +
						` ON UPDATE ${key.onUpdate ?? 'no action'} ON DELETE ${key.onDelete ?? 'no action'}`
				};
			});

			if (!existing.has(name)) {
				const lines = [
					...columns.map(columnDefinition),
					...references.map((r) => `FOREIGN KEY (${quote(r.column)}) ${r.clause}`)
				];
				run(`CREATE TABLE ${quote(name)} (\n\t${lines.join(',\n\t')}\n)`, `table ${name}`);
			} else {
				const present = new Set(
					client.prepare(`SELECT name FROM pragma_table_info(?)`).pluck().all(name)
				);
				for (const column of columns) {
					if (present.has(column.name)) continue;
					const reference = references.find((r) => r.column === column.name);
					run(
						`ALTER TABLE ${quote(name)} ADD COLUMN ${columnDefinition(column)}${reference ? ` ${reference.clause}` : ''}`,
						`column ${name}.${column.name}`
					);
				}
			}

			const wanted = [
				...columns
					.filter((c) => c.isUnique)
					.map((c) => ({ name: c.uniqueName!, unique: true, on: [c.name] })),
				...indexes.map(({ config }) => ({
					name: config.name,
					unique: config.unique,
					on: config.columns.map((c) => (c as SQLiteColumn).name)
				}))
			];
			for (const index of wanted) {
				if (existing.has(index.name)) continue;
				run(
					`CREATE ${index.unique ? 'UNIQUE ' : ''}INDEX ${quote(index.name)} ON ${quote(name)} (${index.on.map(quote).join(', ')})`,
					`index ${index.name}`
				);
			}
		}
	})();

	return changes;
}
