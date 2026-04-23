# SPECS.md — Video Embedding Service

## What this service does

A self-hosted platform for uploading, transcoding, and embedding videos — similar to Vimeo's embed-only mode. Users upload a video, get an embed code (`<iframe>`), and can place it on any website. No accounts for viewers, no ads, no recommendations.

---

## Services (Docker containers)

| Container | Image | Purpose | Port (internal) |
|-----------|-------|---------|-----------------|
| `api` | node:20-alpine | REST API, upload handler | 3000 |
| `transcoder` | node:20-alpine + ffmpeg | HLS transcoding worker | — (worker only) |
| `player` | nginx:alpine | Embed page + video player | 8080 |
| `db` | postgres:16-alpine | Metadata, video records | 5432 |
| `redis` | redis:7-alpine | Job queue (BullMQ) | 6379 |
| `minio` | minio/minio | S3-compatible object storage (dev) | 9000 / 9001 |
| `nginx` | nginx:alpine | Reverse proxy + TLS termination | 80 / 443 |

---

## Data model

### `videos` table

```sql
CREATE TABLE videos (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title         TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending',
  -- status: pending | transcoding | ready | error
  original_key  TEXT,            -- S3/MinIO key of raw upload
  hls_key       TEXT,            -- S3/MinIO prefix of HLS segments
  duration_sec  INTEGER,
  width         INTEGER,
  height        INTEGER,
  size_bytes    BIGINT,
  error_message TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

## API Endpoints

### `POST /api/v1/videos/upload`

Upload a video file. Returns a video ID immediately; transcoding happens async.

**Request**: `multipart/form-data`
- `file`: video file (mp4, mov, avi, mkv — max 2GB)
- `title`: string (optional, defaults to filename)

**Response 202**:
```json
{
  "id": "uuid",
  "status": "pending",
  "embedUrl": "https://your-domain/embed/uuid"
}
```

**Validation**:
- Max file size: 2GB (configurable via `MAX_UPLOAD_SIZE_MB`)
- Allowed MIME types: `video/mp4`, `video/quicktime`, `video/x-msvideo`, `video/x-matroska`
- Reject if no video stream detected (after upload, before enqueue)

---

### `GET /api/v1/videos/:id`

Get video metadata and status.

**Response 200**:
```json
{
  "id": "uuid",
  "title": "My Video",
  "status": "ready",
  "duration": 142,
  "embedUrl": "https://your-domain/embed/uuid",
  "hlsUrl": "https://your-domain/hls/uuid/master.m3u8",
  "createdAt": "2026-01-01T00:00:00Z"
}
```

---

### `DELETE /api/v1/videos/:id`

Delete video and all associated storage. Requires `X-API-Key` header.

---

### `GET /api/v1/videos`

List all videos. Supports `?status=ready&limit=20&offset=0`.

---

### `GET /health`

Returns `{ "status": "ok", "db": "ok", "redis": "ok" }` — used by Docker healthchecks.

---

## Transcoding pipeline

### Trigger

After upload is saved to MinIO, API enqueues a BullMQ job:
```json
{ "videoId": "uuid", "originalKey": "originals/uuid.mp4" }
```

### Transcoder worker does:

1. Download original from MinIO to `/tmp/{videoId}/input.mp4`
2. Run FFmpeg to produce HLS:
   ```
   ffmpeg -i input.mp4 \
     -filter_complex "[v:0]split=3[v1][v2][v3]" \
     -map "[v1]" -map a:0 -vf scale=1920:1080 -b:v 5000k -hls_time 6 ... 1080p.m3u8 \
     -map "[v2]" -map a:0 -vf scale=1280:720  -b:v 2800k -hls_time 6 ... 720p.m3u8 \
     -map "[v3]" -map a:0 -vf scale=854:480   -b:v 1400k -hls_time 6 ... 480p.m3u8 \
     -var_stream_map "..." -master_pl_name master.m3u8 \
     -hls_segment_filename .../seg_%v_%03d.ts ...
   ```
3. Upload all `.m3u8` and `.ts` files to MinIO under `hls/{videoId}/`
4. Update video record: `status=ready`, populate `duration_sec`, `width`, `height`
5. Delete `/tmp/{videoId}/` and optionally delete `originals/{videoId}.*`

### On error:
- Update video record: `status=error`, `error_message=<ffmpeg stderr>`
- BullMQ retry: 3 attempts with exponential backoff

---

## Embed page

### URL

`GET /embed/:id`

Served by the `player` container (Nginx + static HTML). Must:
- Be a minimal HTML page (~50 lines)
- Load HLS.js from CDN
- Fetch `/api/v1/videos/:id` to get the `hlsUrl`
- Play the video in a `<video>` element
- Handle `status !== 'ready'` gracefully (show spinner or error message)
- Be embeddable via `<iframe>` on any domain (`X-Frame-Options: ALLOWALL`)

### Embed code (what users copy):
```html
<iframe
  src="https://your-domain/embed/VIDEO_ID"
  width="640"
  height="360"
  frameborder="0"
  allowfullscreen>
</iframe>
```

---

## Storage layout (MinIO / S3)

```
videos-bucket/
├── originals/
│   └── {videoId}.{ext}         ← raw upload, deleted after transcoding
└── hls/
    └── {videoId}/
        ├── master.m3u8
        ├── 1080p.m3u8
        ├── 720p.m3u8
        ├── 480p.m3u8
        └── seg_0_000.ts, seg_0_001.ts, ...
```

---

## Environment variables

```env
# API
NODE_ENV=production
PORT=3000
DATABASE_URL=postgresql://user:pass@db:5432/videodb
REDIS_URL=redis://redis:6379
S3_ENDPOINT=http://minio:9000
S3_ACCESS_KEY=minioadmin
S3_SECRET_KEY=minioadmin
S3_BUCKET=videos-bucket
S3_REGION=us-east-1
MAX_UPLOAD_SIZE_MB=2048
API_KEY=your-secret-api-key-here
PUBLIC_BASE_URL=https://your-domain.com

# Transcoder (same vars + no PORT needed)
CONCURRENCY=2            # number of parallel transcode jobs
KEEP_ORIGINALS=false     # delete raw upload after transcoding?
```

---

## docker-compose.yml structure

```yaml
version: '3.9'
services:
  db:        # postgres:16-alpine
  redis:     # redis:7-alpine
  minio:     # minio/minio
  api:       # built from ./services/api
  transcoder: # built from ./services/transcoder
  player:    # built from ./services/player
  nginx:     # built from ./services/nginx
```

All services on a shared `video_net` bridge network. Only `nginx` exposes ports 80/443 externally.

---

## File structure

```
video-service/
├── docker-compose.yml
├── docker-compose.dev.yml      ← overrides for local dev (volume mounts)
├── .env.example
├── AGENTS.md
├── SPECS.md
├── services/
│   ├── api/
│   │   ├── Dockerfile
│   │   ├── .dockerignore
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── index.ts
│   │       ├── routes/
│   │       │   ├── videos.ts
│   │       │   └── health.ts
│   │       ├── middleware/
│   │       │   ├── auth.ts
│   │       │   ├── errorHandler.ts
│   │       │   └── rateLimiter.ts
│   │       ├── services/
│   │       │   ├── storage.ts
│   │       │   └── queue.ts
│   │       ├── db/
│   │       │   ├── client.ts
│   │       │   └── migrations/
│   │       └── errors/
│   │           └── index.ts
│   ├── transcoder/
│   │   ├── Dockerfile
│   │   ├── .dockerignore
│   │   ├── package.json
│   │   └── src/
│   │       ├── worker.ts
│   │       ├── ffmpeg.ts
│   │       └── storage.ts
│   ├── player/
│   │   ├── Dockerfile
│   │   └── public/
│   │       └── embed.html
│   └── nginx/
│       ├── Dockerfile
│       └── nginx.conf
└── references/
    ├── architecture.md
    ├── transcoder.md
    ├── storage.md
    ├── player.md
    └── security.md
```

---

## Quality requirements

- `docker compose up --build` must succeed from a clean clone
- `GET /health` returns 200 within 30 seconds of startup
- Upload → embed playable in under 5 minutes for a 100MB video
- No video content served via the API server (always MinIO/CDN)
- Player page must work on Chrome, Firefox, Safari (HLS.js handles this)
