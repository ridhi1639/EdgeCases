import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(__dirname, '../.env');
if (!process.env.DATABASE_URL && fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile(envPath);
  } catch {
    // Ignore if already loaded or unreadable
  }
}

const rawDbUrl = process.env.DATABASE_URL || '';
export const isDatabaseConfigured =
  Boolean(rawDbUrl) &&
  !rawDbUrl.includes('<project-ref>') &&
  !rawDbUrl.includes('<password>') &&
  !rawDbUrl.includes('<region>');

export const config = {
  port: Number(process.env.PORT || 8000),
  isProd: process.env.NODE_ENV === 'production',
  clientOrigins: (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  databaseUrl: rawDbUrl,
  databaseSsl: process.env.DATABASE_SSL !== 'false',
  jwtSecret: process.env.JWT_SECRET || 'dev-edgecases-jwt-secret-change-in-production',
  jwtExpiresDays: Number(process.env.JWT_EXPIRES_DAYS || 7),
  compilerProvider: (process.env.COMPILER_PROVIDER || 'judge0').toLowerCase(),
  compilerApiUrl: (process.env.COMPILER_API_URL || 'https://ce.judge0.com').replace(/\/+$/, ''),
  compilerApiKey: process.env.COMPILER_API_KEY || '',
  compilerApiHost: process.env.COMPILER_API_HOST || '',
  compilerTimeoutMs: Number(process.env.COMPILER_TIMEOUT_MS || 15000),
};

if (config.isProd && config.jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters in production');
}
