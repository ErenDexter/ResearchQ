/**
 * Vitest setup: every test file gets its own throwaway SQLite database, and
 * SvelteKit's `$env/dynamic/private` reads straight from process.env.
 */
import { vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Tests must not depend on, or spend, the developer's own keys.
for (const name of [
	'LLM',
	'LLM_PROVIDER',
	'AI_GATEWAY_KEY',
	'ANTHROPIC_API_KEY',
	'GOOGLE_GENERATIVE_AI_API_KEY',
	'OPENAI_API_KEY',
	'OPENALEX_API_KEY',
	'OPENALEX_EMAIL'
]) {
	delete process.env[name];
}

// Nor fetch anything on their own.
process.env.PRICE_LIST = 'off';

process.env.DB_DIALECT = 'sqlite';
const folder = mkdtempSync(join(tmpdir(), 'researchq-test-'));
process.env.DATABASE_URL = join(folder, 'test.db');
process.env.PAPERS_DIR = join(folder, 'papers');

vi.mock('$env/dynamic/private', () => ({ env: process.env }));
