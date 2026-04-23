---
name: video-service
description: Build and extend the dockerized video embedding service. Use this skill when the user asks to add features, fix bugs, write new services, create Dockerfiles, update the API, modify the transcoder, or improve the embed player for this project. Also use when the user asks to write tests, optimize performance, or set up CI/CD for the video service.
---

# Video Embedding Service — Skill

A self-hosted video upload, transcoding, and embedding platform. Think Vimeo embed-only mode, fully dockerized.

## Quick orientation

```
AGENTS.md         ← How the agent should work (read first)
SPECS.md          ← Full feature spec and data model
references/
  architecture.md ← Docker, docker-compose, networking
  transcoder.md   ← FFmpeg, HLS, BullMQ worker
  storage.md      ← MinIO/S3 client, file handling
  player.md       ← Embed HTML, HLS.js, iframe rules
  security.md     ← Auth, validation, error handling
```

## Stack

| Layer | Technology |
|-------|-----------|
| API | Node.js 20 + Fastify or Express + TypeScript |
| Worker | Node.js 20 + BullMQ + FFmpeg |
| Queue | Redis 7 |
| Database | PostgreSQL 16 |
| Storage | MinIO (dev) / AWS S3 (prod) |
| Player | Static HTML + HLS.js |
| Proxy | Nginx |
| Orchestration | Docker Compose |

## How to start a coding task

1. Read `AGENTS.md` (your operating instructions)
2. Read `SPECS.md` (what to build)
3. Read the relevant `references/*.md` for your current task
4. Write code, then validate with `docker compose up --build`

## Common tasks

**Add a new API endpoint** → Read `references/security.md` for auth + validation patterns, then follow existing route structure in `services/api/src/routes/`

**Modify transcoding** → Read `references/transcoder.md` entirely before touching any FFmpeg code

**Change storage behavior** → Read `references/storage.md` for the S3 client setup

**Update the player** → Read `references/player.md` for iframe/HLS.js constraints

**Add a new Docker service** → Read `references/architecture.md` for image standards and docker-compose patterns

## Testing the running service

```bash
# Start everything
docker compose up --build

# Upload a test video
curl -X POST http://localhost/api/v1/videos/upload \
  -F "file=@/path/to/test.mp4" \
  -F "title=My Test Video"

# Check status (replace VIDEO_ID)
curl http://localhost/api/v1/videos/VIDEO_ID

# View embed in browser
open http://localhost/embed/VIDEO_ID

# Health check
curl http://localhost/health
```

## Adding tests

Place unit tests in `services/{service}/src/__tests__/`. Use Vitest:

```typescript
import { describe, it, expect } from 'vitest'
import { getContentType } from '../services/storage'

describe('getContentType', () => {
  it('returns correct type for .m3u8', () => {
    expect(getContentType('master.m3u8')).toBe('application/vnd.apple.mpegurl')
  })
})
```

Integration tests go in `tests/` at the repo root and run against the full docker-compose stack.
