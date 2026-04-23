# Video Embedding Service

Self-hosted video upload, transcoding, and embedding platform. Upload a video → get an `<iframe>` embed code → works on any website.

## Quick start

```bash
cp .env.example .env
# Edit .env — at minimum set API_KEY and PUBLIC_BASE_URL

docker compose up --build
```

Then open http://localhost in your browser.

## Upload your first video

```bash
curl -X POST http://localhost/api/v1/videos/upload \
  -F "file=@/path/to/video.mp4" \
  -F "title=My First Video"

# Returns:
# { "id": "uuid", "status": "pending", "embedUrl": "http://localhost/embed/uuid" }
```

Wait for transcoding (~1–5 min depending on file size), then embed:

```html
<iframe
  src="http://localhost/embed/VIDEO_ID"
  width="640" height="360"
  frameborder="0" allowfullscreen>
</iframe>
```

## Architecture

```
Browser
  │
  └── Nginx (port 80/443)
       ├── /api/*       → API Server (Node.js + TypeScript)
       ├── /embed/*     → Player (static HTML + HLS.js)
       └── /hls/*       → MinIO (video segments)

API Server
  └── BullMQ Queue → Transcoder Worker
                          └── FFmpeg → HLS segments → MinIO

PostgreSQL  ← video metadata
Redis       ← job queue
MinIO       ← object storage (swap for S3 in production)
```

## Services

| Service | Purpose |
|---------|---------|
| `api` | REST API, upload handling |
| `transcoder` | FFmpeg worker, HLS generation |
| `player` | Static embed page |
| `db` | PostgreSQL — video metadata |
| `redis` | BullMQ job queue |
| `minio` | Object storage (dev only) |
| `nginx` | Reverse proxy, TLS |

## Documentation

| File | What's in it |
|------|-------------|
| `AGENTS.md` | How to work with AI agents on this project |
| `SPECS.md` | Full feature specification and data model |
| `references/architecture.md` | Docker and service architecture |
| `references/transcoder.md` | FFmpeg, HLS, BullMQ |
| `references/storage.md` | S3/MinIO client and patterns |
| `references/player.md` | Embed HTML and HLS.js |
| `references/security.md` | Auth, validation, error handling |
| `agents/grader.md` | Quality checklist for AI-generated code |
| `agents/reviewer.md` | Code review guide |
| `agents/planner.md` | Feature planning guide |

## Production deployment

1. Replace MinIO with AWS S3 (remove `S3_ENDPOINT` from `.env`)
2. Set `PUBLIC_BASE_URL` to your domain
3. Mount TLS certificates at `./certs/` for Nginx
4. Set a strong random `API_KEY`
5. Set `NODE_ENV=production`

## Development

```bash
# Hot reload
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build

# View logs for a specific service
docker compose logs -f transcoder

# Access MinIO console
open http://localhost:9001  # admin/admin (dev only)

# Run tests
docker compose exec api npm test
```
