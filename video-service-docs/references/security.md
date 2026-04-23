# references/security.md — Security Guide

## Threat model

This is a semi-public service: uploads are authenticated, playback is public. The main risks are:

1. **Unauthorized upload** — someone uploads unlimited video without a key
2. **Path traversal** — malicious filenames escaping storage paths
3. **SSRF via upload URL** — if we ever support upload-by-URL
4. **Denial of service** — large uploads or many simultaneous transcode jobs
5. **Secret leakage** — credentials in logs, error responses, or images

---

## API Key authentication

The `DELETE` endpoint and any admin operations require an `X-API-Key` header.
Uploads can optionally require it too (set `REQUIRE_UPLOAD_AUTH=true`).

```typescript
// src/middleware/auth.ts
import { Request, Response, NextFunction } from 'express'

export function requireApiKey(req: Request, res: Response, next: NextFunction) {
  const key = req.headers['x-api-key']
  if (!key || key !== process.env.API_KEY) {
    return res.status(401).json({
      error: { code: 'UNAUTHORIZED', message: 'Invalid or missing API key' }
    })
  }
  next()
}
```

Rules:
- API key must be at least 32 characters
- Store only in environment variables — never in code or logs
- Rotate without downtime by supporting a comma-separated list: `API_KEY=new_key,old_key`

---

## Input validation (Zod)

All incoming data must be validated before use:

```typescript
import { z } from 'zod'

const VideoIdSchema = z.string().uuid()

const UploadQuerySchema = z.object({
  title: z.string().max(200).optional(),
})

const ListQuerySchema = z.object({
  status: z.enum(['pending', 'transcoding', 'ready', 'error']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
})
```

Never use user-provided data as:
- File paths (use only the generated UUID)
- SQL queries (use parameterized queries only)
- Shell arguments (never concatenate into shell strings)

---

## File handling safety

```typescript
// WRONG — never do this
const filename = req.file.originalname
const dest = `/tmp/${filename}`  // path traversal risk!

// CORRECT — always use the generated ID
const videoId = randomUUID()
const dest = `/tmp/${videoId}/input.mp4`
```

Validate MIME type on both the `Content-Type` header AND the actual file magic bytes:

```typescript
import { fileTypeFromBuffer } from 'file-type'

const allowed = new Set(['video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/x-matroska'])

async function validateVideoFile(buffer: Buffer): Promise<void> {
  const type = await fileTypeFromBuffer(buffer)
  if (!type || !allowed.has(type.mime)) {
    throw new Error(`Unsupported file type: ${type?.mime ?? 'unknown'}`)
  }
}
```

---

## Rate limiting

```typescript
// src/middleware/rateLimiter.ts
import rateLimit from 'express-rate-limit'

// Strict limit on uploads to prevent DoS
export const uploadRateLimiter = rateLimit({
  windowMs: 60 * 1000,    // 1 minute
  max: 5,                 // max 5 uploads per minute per IP
  message: { error: { code: 'RATE_LIMITED', message: 'Too many uploads. Try again in a minute.' } },
  standardHeaders: true,
  legacyHeaders: false,
})

// General API rate limit
export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
})
```

---

## Error handling — never leak internals

```typescript
// src/middleware/errorHandler.ts
import { Request, Response, NextFunction } from 'express'

export function errorHandler(err: Error, req: Request, res: Response, next: NextFunction) {
  // Log full error server-side
  console.error({
    requestId: req.headers['x-request-id'],
    error: err.message,
    stack: err.stack,
  })

  // Return sanitized response to client
  if (res.headersSent) return next(err)

  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
      // NEVER include err.message here — it may contain internal paths or SQL
    }
  })
}
```

Expected errors (validation, not found) should be thrown with a typed error class:

```typescript
// src/errors/index.ts
export class NotFoundError extends Error {
  constructor(resource: string) {
    super(`${resource} not found`)
    this.name = 'NotFoundError'
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ValidationError'
  }
}
```

And handled explicitly before the generic error handler:

```typescript
if (err instanceof NotFoundError) {
  return res.status(404).json({ error: { code: 'NOT_FOUND', message: err.message } })
}
if (err instanceof ValidationError) {
  return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: err.message } })
}
```

---

## Security headers (Nginx)

```nginx
# In nginx.conf — apply to all responses
add_header X-Content-Type-Options nosniff;
add_header X-Frame-Options SAMEORIGIN;   # except the player endpoint — see below
add_header X-XSS-Protection "1; mode=block";
add_header Referrer-Policy no-referrer-when-downgrade;

# The /embed/ location MUST allow iframing
location /embed/ {
    add_header X-Frame-Options ALLOWALL;
    # Or use CSP instead:
    add_header Content-Security-Policy "frame-ancestors *";
    proxy_pass http://player:8080;
}
```

---

## Secrets in Docker

Never put secrets in:
- Dockerfiles (`ENV SECRET=...`)
- docker-compose.yml values (only variable references: `${VAR}`)
- Source code or git

Use `.env` locally (gitignored). In production, use:
- Docker Secrets (`docker secret create`)
- Kubernetes Secrets
- AWS Secrets Manager / Vault

---

## Non-root containers

All Node.js services run as the built-in `node` user:

```dockerfile
# At the end of every Node Dockerfile
COPY --chown=node:node . .
USER node
```

The `node` user (UID 1000) exists in all Node Alpine images. Never use `USER root` after the installation phase.

---

## SQL injection prevention

Always use parameterized queries. Never string-concatenate SQL:

```typescript
// WRONG
const video = await db.query(`SELECT * FROM videos WHERE id = '${id}'`)

// CORRECT — with pg (node-postgres)
const video = await db.query('SELECT * FROM videos WHERE id = $1', [id])

// CORRECT — with Prisma (auto-parameterized)
const video = await prisma.video.findUnique({ where: { id } })
```

---

## Startup secret validation

Fail fast on missing secrets — don't start with an incomplete configuration:

```typescript
// src/index.ts — at the very top
const REQUIRED_ENV = [
  'DATABASE_URL', 'REDIS_URL', 'S3_ENDPOINT',
  'S3_ACCESS_KEY', 'S3_SECRET_KEY', 'S3_BUCKET',
  'API_KEY', 'PUBLIC_BASE_URL',
]

for (const key of REQUIRED_ENV) {
  if (!process.env[key]) {
    console.error(`Missing required environment variable: ${key}`)
    process.exit(1)
  }
}

if (process.env.API_KEY!.length < 32) {
  console.error('API_KEY must be at least 32 characters')
  process.exit(1)
}
```
