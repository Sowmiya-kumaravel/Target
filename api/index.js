import pg from 'pg';
import { createApp } from '../server/app.js';

// Vercel entry point. Run `npm run db:setup` once to create the tables before the first deploy.
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3, connectionTimeoutMillis: 10000 });
pool.on('error', (error) => console.error('PostgreSQL connection error:', error.message));

export default createApp(pool);
