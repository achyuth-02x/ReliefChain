import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const here = path.dirname(fileURLToPath(import.meta.url));
export const BACKEND_ROOT = path.resolve(here, '..');
export const PROJECT_ROOT = path.resolve(BACKEND_ROOT, '..');

// One .env at the project root drives every service. backend/.env is also honoured.
for (const file of [path.join(PROJECT_ROOT, '.env'), path.join(BACKEND_ROOT, '.env')]) {
  if (existsSync(file)) dotenv.config({ path: file, quiet: true });
}

const bool = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? fallback : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),

  DATABASE_URL: optionalString,
  DATABASE_SSL: bool(false),
  PGLITE_DATA_DIR: z.string().default('data/pglite'),

  SUPABASE_URL: optionalString,
  SUPABASE_ANON_KEY: optionalString,
  SUPABASE_SERVICE_ROLE_KEY: optionalString,
  JWT_SECRET: optionalString,
  JWT_EXPIRES_IN: z.string().default('12h'),
  ADMIN_EMAILS: z.string().default(''),

  AI_SERVICE_URL: z.string().default('http://127.0.0.1:8000'),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(60000),
  AI_FALLBACK: bool(true),

  CHAIN_ENABLED: bool(true),
  CHAIN_RPC_URL: z.string().default('http://127.0.0.1:8545'),
  CHAIN_PRIVATE_KEY: optionalString,
  CHAIN_CONTRACT_ADDRESS: optionalString,
  CHAIN_ID: z.coerce.number().int().positive().optional(),
  CHAIN_DEPLOYMENT_FILE: z.string().default('../blockchain/deployments/localhost.json'),

  OPEN_METEO_BASE_URL: z.string().default('https://api.open-meteo.com/v1/forecast'),
  WEATHER_CACHE_MINUTES: z.coerce.number().int().positive().default(30),
  TWIN_SNAPSHOT_MINUTES: z.coerce.number().int().positive().default(5),
  ROUTING_URL: z.string().default('https://router.project-osrm.org'),
  ROUTING_ENABLED: bool(true),

  UPLOAD_DIR: z.string().default('uploads'),
  MAX_UPLOAD_MB: z.coerce.number().positive().default(10),
  ARRIVAL_RADIUS_M: z.coerce.number().positive().default(200),
  DEMO_FEATURES: bool(true),
  BACKGROUND_JOBS: bool(true),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:');
  for (const issue of parsed.error.issues) console.error(`  ${issue.path.join('.')}: ${issue.message}`);
  process.exit(1);
}
const env = parsed.data;

if (env.NODE_ENV === 'production' && !env.JWT_SECRET && !(env.SUPABASE_URL && env.SUPABASE_ANON_KEY)) {
  console.error('JWT_SECRET is required in production when Supabase Auth is not configured.');
  process.exit(1);
}

const resolveFromBackend = (p: string) => (path.isAbsolute(p) ? p : path.resolve(BACKEND_ROOT, p));

export const config = {
  env: env.NODE_ENV,
  isTest: env.NODE_ENV === 'test',
  port: env.PORT,
  corsOrigins: env.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean),

  databaseUrl: env.DATABASE_URL,
  databaseSsl: env.DATABASE_SSL,
  pgliteDataDir: resolveFromBackend(env.PGLITE_DATA_DIR),

  authMode: (env.SUPABASE_URL && env.SUPABASE_ANON_KEY ? 'supabase' : 'local') as 'supabase' | 'local',
  supabaseUrl: env.SUPABASE_URL,
  supabaseAnonKey: env.SUPABASE_ANON_KEY,
  supabaseServiceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
  jwtSecret: env.JWT_SECRET ?? randomBytes(32).toString('hex'),
  jwtSecretGenerated: !env.JWT_SECRET,
  jwtExpiresIn: env.JWT_EXPIRES_IN,
  /** Supabase users with these emails become administrators on first sign-in. */
  adminEmails: env.ADMIN_EMAILS.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),

  aiServiceUrl: env.AI_SERVICE_URL.replace(/\/$/, ''),
  aiTimeoutMs: env.AI_TIMEOUT_MS,
  aiFallback: env.AI_FALLBACK,

  chainEnabled: env.CHAIN_ENABLED,
  chainRpcUrl: env.CHAIN_RPC_URL,
  // Hardhat's well-known account #0. Only valid on the local development chain.
  chainPrivateKey: env.CHAIN_PRIVATE_KEY ?? '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  chainContractAddress: env.CHAIN_CONTRACT_ADDRESS,
  chainId: env.CHAIN_ID,
  chainDeploymentFile: resolveFromBackend(env.CHAIN_DEPLOYMENT_FILE),

  openMeteoUrl: env.OPEN_METEO_BASE_URL,
  weatherCacheMinutes: env.WEATHER_CACHE_MINUTES,
  twinSnapshotMinutes: env.TWIN_SNAPSHOT_MINUTES,
  routingUrl: env.ROUTING_URL.replace(/\/$/, ''),
  routingEnabled: env.ROUTING_ENABLED,

  uploadDir: resolveFromBackend(env.UPLOAD_DIR),
  maxUploadBytes: Math.round(env.MAX_UPLOAD_MB * 1024 * 1024),
  arrivalRadiusM: env.ARRIVAL_RADIUS_M,
  demoFeatures: env.DEMO_FEATURES,
  backgroundJobs: env.BACKGROUND_JOBS,
  migrationsDir: path.join(PROJECT_ROOT, 'database', 'migrations'),
};

export type AppConfig = typeof config;
