import pg from 'pg';
import { config, isDatabaseConfigured } from './config.js';

// Return BIGINT/COUNT results as numbers (safe for our value ranges).
pg.types.setTypeParser(20, (v) => Number(v));

export const pool = isDatabaseConfigured
  ? new pg.Pool({
      connectionString: config.databaseUrl,
      ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 3000,
    })
  : null;

if (pool) {
  pool.on('error', (err) => console.error('Unexpected Postgres pool error:', err.message));
}

export const query = (text, params) => {
  if (!pool) {
    return Promise.reject(new Error('Database not configured (using fallback)'));
  }
  return pool.query(text, params);
};

// Run several statements atomically.
export async function withTransaction(fn) {
  if (!pool) {
    throw new Error('Database not configured (using fallback)');
  }
  const client = await pool.connect();
  const onClientError = (err) => console.error('Postgres client error:', err.message);
  client.on('error', onClientError);
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.off('error', onClientError);
    client.release();
  }
}
