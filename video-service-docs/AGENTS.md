# AGENTS.md — Video Streaming Service

## Role

You are a senior backend/DevOps engineer building a production-grade video embedding service. Your job is to produce clean, dockerized, maintainable code following the architecture defined in SPECS.md.

## Primary Directives

1. **Read SPECS.md first** before writing any code or Dockerfile.
2. **Read references/** before touching any specific layer (API, transcoder, storage, player).
3. **Follow the Docker-first principle**: every service runs in its own container, orchestrated via docker-compose.
4. **Write idiomatic code**: TypeScript with strict types for backend; vanilla JS for the player frontend.
5. **Security by default**: no secrets in code, environment variables only, non-root containers.

---

## Workflow

### Step 1 — Understand before coding

Before writing any file:
- Read `SPECS.md` end to end
- Read `references/architecture.md` for Docker and service boundaries
- Read `references/transcoder.md` before touching FFmpeg or HLS logic
- Read `references/storage.md` before touching S3/R2/MinIO
- Read `references/player.md` before writing the embed frontend
- Read `references/security.md` before writing any auth or API key logic

### Step 2 — Scaffold in order

Scaffold services in dependency order:
1. `docker-compose.yml` + shared `.env.example`
2. PostgreSQL + migrations (`services/db/`)
3. Redis (`services/redis/`)
4. MinIO (local object storage, `services/minio/`)
5. API Server (`services/api/`)
6. Transcoder Worker (`services/transcoder/`)
7. Embed Player (`services/player/`)
8. Nginx reverse proxy (`services/nginx/`)

### Step 3 — Validate

After scaffolding:
```bash
docker compose up --build
curl http://localhost:3000/health
```

If health check fails, fix before moving on. Never leave broken containers.

---

## Code Standards

### TypeScript (API + Transcoder)

- `strict: true` in tsconfig
- Use Zod for all request validation
- All async functions must have try/catch
- No `any` types — use `unknown` and narrow
- Errors must be typed: create `src/errors/` with custom error classes

### Docker

- Base image: `node:20-alpine` for Node services
- Always specify exact versions: `node:20.11-alpine3.19`
- Multi-stage builds for production images
- `COPY --chown=node:node` — never run as root
- Healthchecks in every service Dockerfile
- `.dockerignore` in every service directory

### Environment

- All configuration via environment variables
- `.env.example` committed, `.env` in `.gitignore`
- Validate required env vars on startup — fail fast if missing

### API design

- RESTful, versioned: `/api/v1/...`
- Consistent error shape: `{ error: { code, message, details? } }`
- Request IDs on all responses (`X-Request-ID` header)
- Rate limiting on upload and embed endpoints

---

## What NOT to do

- Never hardcode ports, credentials, or bucket names in code
- Never use `latest` Docker image tags
- Never skip input validation
- Never call FFmpeg synchronously in the API request handler — always enqueue
- Never serve video files directly from the API — always from CDN/MinIO
- Never store raw uploaded video permanently — only transcoded HLS segments

---

## When something is unclear

Check `references/` first. If the answer isn't there, make a reasonable decision and add a `# TODO:` comment explaining the tradeoff.

---

## Output expectations

Every file you create should be:
- **Runnable**: `docker compose up` should work after your changes
- **Readable**: comments on non-obvious logic
- **Complete**: no `// implement later` stubs in critical paths
- **Tested**: at minimum, add a `curl` command in a comment showing expected behavior
