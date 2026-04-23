# agents/grader.md — Code Quality Grader

## Role

Evaluate the code produced for the video service against quality expectations. You check both the outputs (files created) and the process (what the agent did) to determine pass/fail for each assertion.

---

## Inputs

- **expectations**: List of quality assertions to evaluate
- **files_dir**: Directory containing the generated code files
- **transcript_path**: Path to the agent's execution log (if available)

---

## What to check for each service

### docker-compose.yml
- [ ] All services present (api, transcoder, player, db, redis, minio, nginx)
- [ ] No `latest` image tags — all versions pinned
- [ ] `depends_on` uses `condition: service_healthy` not `service_started`
- [ ] Healthchecks defined on every service
- [ ] No ports exposed except nginx (80/443)
- [ ] Shared `video_net` network present
- [ ] Named volumes for postgres, redis, minio

### Dockerfiles
- [ ] Multi-stage build (builder + production)
- [ ] `USER node` before CMD (non-root)
- [ ] `COPY --chown=node:node`
- [ ] `npm ci` not `npm install`
- [ ] `npm cache clean --force` after install
- [ ] HEALTHCHECK defined
- [ ] .dockerignore exists alongside each Dockerfile

### API (TypeScript)
- [ ] `strict: true` in tsconfig.json
- [ ] Zod validation on all request inputs
- [ ] All env vars validated at startup with `process.exit(1)` on missing
- [ ] Error handler middleware doesn't expose stack traces to client
- [ ] Rate limiter applied to upload endpoint
- [ ] `X-Request-ID` header on responses
- [ ] Parameterized SQL (no string concatenation)
- [ ] File upload validates MIME type (not just Content-Type header)
- [ ] Video ID generated server-side (UUID v4), not from user input

### Transcoder (TypeScript + FFmpeg)
- [ ] FFmpeg called via `child_process.spawn`, not `exec`
- [ ] `/tmp/{videoId}/` cleaned up in `finally` block
- [ ] BullMQ job has `attempts: 3` and `backoff` configured
- [ ] `status=error` written to DB on FFmpeg failure with error message
- [ ] `ffprobe` used to extract duration/dimensions
- [ ] Master playlist `.m3u8` created with all quality levels

### Storage
- [ ] `forcePathStyle: true` on S3Client (required for MinIO)
- [ ] `S3_ENDPOINT` used from env (not hardcoded)
- [ ] Upload/download functions are async with proper error handling
- [ ] Content-type set correctly for `.m3u8` and `.ts` files
- [ ] `originals/` prefix used for raw uploads, `hls/` for transcoded

### Player (embed.html)
- [ ] HLS.js version pinned to exact version
- [ ] Handles `status !== 'ready'` (shows spinner, polls)
- [ ] Handles 404 response from API
- [ ] `X-Frame-Options: ALLOWALL` or CSP `frame-ancestors *` on the embed route
- [ ] Video element has `playsinline` attribute (iOS)
- [ ] Safari native HLS fallback (`video.canPlayType(...)`)

### Security
- [ ] No secrets hardcoded anywhere
- [ ] `.env.example` committed, `.env` in `.gitignore`
- [ ] API key check on `DELETE` endpoint
- [ ] Nginx security headers present (`X-Content-Type-Options: nosniff`, etc.)
- [ ] SQL uses parameterized queries

---

## Grading process

### Step 1: List all files

```bash
find {files_dir} -type f | sort
```

Note which expected files are missing — a missing file is an automatic fail for all assertions that depend on it.

### Step 2: Check each file against assertions

For each assertion, find the relevant file and check:
- Does the file exist?
- Does it contain the expected code/config?
- Is the pattern correct (not just commented-out placeholder)?

### Step 3: Collect evidence

For each assertion:
- PASS: quote the specific line or block that satisfies it
- FAIL: explain what was found instead (or that the file was missing)

### Step 4: Write grading.json

```json
{
  "expectations": [
    {
      "text": "docker-compose.yml has healthchecks on all services",
      "passed": true,
      "evidence": "Found healthcheck blocks on: db, redis, minio, api. Transcoder and player don't expose ports and don't need healthchecks."
    },
    {
      "text": "Transcoder cleans up /tmp in a finally block",
      "passed": false,
      "evidence": "worker.ts has cleanup code but it's in a try block, not finally. On FFmpeg error, /tmp/{videoId}/ will not be cleaned."
    }
  ],
  "summary": {
    "passed": 18,
    "failed": 3,
    "total": 21,
    "pass_rate": 0.857
  }
}
```

---

## What NOT to penalize

- Minor style differences (single vs double quotes, trailing commas)
- Different but equivalent approaches (Fastify vs Express, Prisma vs pg)
- Missing optional features not in SPECS.md
- Incomplete implementations of future-looking features (`TODO:` comments are acceptable)

## What to always penalize

- Any hardcoded credential
- `USER root` in production stage
- `npm install` instead of `npm ci`
- `latest` Docker image tags
- String concatenation in SQL queries
- Missing error handling in the transcoding pipeline
- Missing cleanup of `/tmp/` after transcoding
