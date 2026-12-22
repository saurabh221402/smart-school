import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from 'pg';
import { requireEnv } from './env';

/** Applies sql/post-migrate.sql (RLS, grants) as the owner role. Idempotent. */
export async function postMigrate(ownerUrl: string, appUrl: string): Promise<void> {
  const appRole = new URL(appUrl).username;
  if (!/^[a-z_][a-z0-9_]*$/.test(appRole)) throw new Error('Unsafe app role name');
  const sql = readFileSync(path.resolve(__dirname, '../sql/post-migrate.sql'), 'utf8').replaceAll(
    '__APP_ROLE__',
    appRole,
  );
  const client = new Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  postMigrate(requireEnv('DATABASE_URL'), requireEnv('DATABASE_APP_URL'))
    .then(() => console.log('post-migrate: RLS policies and grants applied'))
    .catch((e: unknown) => {
      console.error(e);
      process.exit(1);
    });
}
