import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_DATABASE_URL = 'postgresql://pjow:pjow_dev_password@localhost:5432/pjow';

export async function runMigrations(existingPool?: pg.Pool): Promise<string[]> {
  const pool =
    existingPool ??
    new Pool({
      connectionString: process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL,
    });

  const shouldClose = !existingPool;
  const applied: string[] = [];

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename   TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);

    const migrationsDir = path.join(__dirname, 'migrations');
    const files = (await readdir(migrationsDir))
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));

    for (const file of files) {
      const sql = await readFile(path.join(migrationsDir, file), 'utf8');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query(
          `INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING`,
          [file],
        );
        await client.query('COMMIT');
        applied.push(file);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }

    return applied;
  } finally {
    if (shouldClose) {
      await pool.end();
    }
  }
}

const isCli =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isCli) {
  runMigrations()
    .then((files) => {
      console.log(`[db:migrate] Applied ${files.length} migration(s): ${files.join(', ')}`);
    })
    .catch((err: unknown) => {
      console.error('[db:migrate] Failed:', err);
      process.exitCode = 1;
    });
}
