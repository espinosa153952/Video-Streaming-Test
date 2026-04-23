import { z } from 'zod'

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production']).default('production'),
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string(),
  S3_ENDPOINT: z.string().url(),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  S3_BUCKET: z.string().min(1),
  S3_REGION: z.string().default('us-east-1'),
  MAX_UPLOAD_SIZE_MB: z.coerce.number().int().min(1).max(2048).default(2048),
  API_KEY: z.string().min(32),
  PUBLIC_BASE_URL: z.string().url(),
  REQUIRE_UPLOAD_AUTH: z.coerce.boolean().default(false),
})

const parsed = envSchema.safeParse(process.env)
if (!parsed.success) {
  console.error('Invalid environment configuration:')
  parsed.error.errors.forEach((err) => console.error(`- ${err.path.join('.')}: ${err.message}`))
  process.exit(1)
}

const env = parsed.data
const apiKeys = env.API_KEY.split(',').map((key) => key.trim()).filter(Boolean)
if (apiKeys.length === 0) {
  console.error('API_KEY must contain at least one valid key')
  process.exit(1)
}

export const config = {
  ...env,
  API_KEYS: apiKeys,
  MAX_UPLOAD_SIZE_BYTES: env.MAX_UPLOAD_SIZE_MB * 1024 * 1024,
}
