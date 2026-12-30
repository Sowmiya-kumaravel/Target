import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { initialize } from './db.js';
import { createApp } from './app.js';

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required. Copy .env.example to .env and configure PostgreSQL.');
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
pool.on('error', (error) => console.error('PostgreSQL connection error:', error.message));

try {
  await initialize(pool);
  const staticPath = fileURLToPath(new URL('../dist', import.meta.url));
  const server = createApp(pool, { staticPath }).listen(3001, '127.0.0.1', () => {
    console.log('Targets API listening at http://127.0.0.1:3001');
  });
  server.on('error', async (error) => {
    console.error('Could not start Targets:', error.message);
    process.exitCode = 1;
    await pool.end();
  });
} catch (error) {
  console.error('Could not initialize Targets:', error.message);
  process.exitCode = 1;
  await pool.end();
}
