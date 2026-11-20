import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.string().default('4000'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  DATABASE_PATH: z.string().default('./data/motorguard.db'),
  JWT_SECRET: z.string().min(32),
  JWT_EXPIRES_IN: z.string().default('12h'),
  ADMIN_USERNAME: z.string().default('admin'),
  ADMIN_PASSWORD: z.string().min(8),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),
  TELEGRAM_ENABLED: z.string().default('false'),
  TELEGRAM_API_BASE: z.string().default('https://api.telegram.org'),
  SEED_DEMO_DEVICE: z.string().default('true'),
  SEED_DEVICE_SECRET: z.string().default(''),
  SEED_DEVICE_IDENTIFIER: z.string().default('MOTORGUARD-ESP32-001'),
  SIMULATION_DEVICE_ID: z.string().default('MOTORGUARD-SIM-001'),
  WARNING_THRESHOLD: z.string().default('1800'),
  FAULT_THRESHOLD: z.string().default('2800'),
  RECOVERY_THRESHOLD: z.string().default('1700'),
  TELEMETRY_INTERVAL_MS: z.string().default('2000'),
  SIMULATION_INTERVAL_MS: z.string().default('2000'),
  OFFLINE_TIMEOUT_SECONDS: z.string().default('60'),
  TELEGRAM_COOLDOWN_SECONDS: z.string().default('300'),
  RETENTION_DAYS: z.string().default('30'),
}).refine((data) => {
  const r = Number(data.RECOVERY_THRESHOLD);
  const w = Number(data.WARNING_THRESHOLD);
  const f = Number(data.FAULT_THRESHOLD);
  return Number.isFinite(r) && Number.isFinite(w) && Number.isFinite(f) && r < w && w < f;
}, {
  message: 'recoveryThreshold must be < warningThreshold < faultThreshold',
  path: ['RECOVERY_THRESHOLD', 'WARNING_THRESHOLD', 'FAULT_THRESHOLD'],
});

export const env = envSchema.parse(process.env);
