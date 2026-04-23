# references/storage.md — Object Storage (MinIO / S3)

## Why object storage?

Video files must NOT be served from the API server. Object storage provides:
- Independent scaling of storage vs compute
- Native CDN integration
- Cheap per-GB cost
- Built-in redundancy

---

## MinIO in development vs S3 in production

The service uses the AWS S3 SDK with a custom endpoint so the same code works for both:

```typescript
// src/services/storage.ts
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import fs from 'fs/promises'
import { createReadStream } from 'fs'
import { Readable } from 'stream'
import path from 'path'

const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT,        // http://minio:9000 in dev, undefined for real AWS
  region: process.env.S3_REGION ?? 'us-east-1',
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY!,
    secretAccessKey: process.env.S3_SECRET_KEY!,
  },
  forcePathStyle: true,                     // required for MinIO
})

const BUCKET = process.env.S3_BUCKET!

export async function uploadToStorage(
  localPath: string,
  s3Key: string,
  contentType: string
): Promise<void> {
  const fileBuffer = await fs.readFile(localPath)
  await s3.send(new PutObjectCommand({
    Bucket: BUCKET,
    Key: s3Key,
    Body: fileBuffer,
    ContentType: contentType,
  }))
}

export async function downloadFromStorage(s3Key: string, localPath: string): Promise<void> {
  const response = await s3.send(new GetObjectCommand({
    Bucket: BUCKET,
    Key: s3Key,
  }))
  await fs.mkdir(path.dirname(localPath), { recursive: true })
  const body = response.Body as Readable
  const writeStream = (await import('fs')).createWriteStream(localPath)
  await new Promise<void>((resolve, reject) => {
    body.pipe(writeStream)
    body.on('error', reject)
    writeStream.on('finish', resolve)
  })
}

export async function deleteFromStorage(s3Key: string): Promise<void> {
  await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: s3Key }))
}

// Generate a presigned URL for direct upload (avoids buffering in API)
export async function getUploadPresignedUrl(s3Key: string, expiresIn = 3600): Promise<string> {
  const { PutObjectCommand } = await import('@aws-sdk/client-s3')
  return getSignedUrl(s3, new PutObjectCommand({ Bucket: BUCKET, Key: s3Key }), { expiresIn })
}
```

---

## Content types by file extension

```typescript
export function getContentType(filename: string): string {
  const ext = path.extname(filename).toLowerCase()
  const map: Record<string, string> = {
    '.m3u8': 'application/vnd.apple.mpegurl',
    '.ts':   'video/mp2t',
    '.mp4':  'video/mp4',
    '.mov':  'video/quicktime',
    '.avi':  'video/x-msvideo',
    '.mkv':  'video/x-matroska',
  }
  return map[ext] ?? 'application/octet-stream'
}
```

---

## MinIO initialization (bucket + policy)

MinIO needs the bucket created and the `hls/` prefix set to public-read. Use a one-time init script or a `minio-init` service:

```yaml
# in docker-compose.yml
minio-init:
  image: minio/mc:latest
  depends_on:
    minio: { condition: service_healthy }
  entrypoint: |
    /bin/sh -c "
      mc alias set local http://minio:9000 ${S3_ACCESS_KEY} ${S3_SECRET_KEY}
      mc mb --ignore-existing local/${S3_BUCKET}
      mc anonymous set download local/${S3_BUCKET}/hls/
      exit 0
    "
  networks: [video_net]
  restart: "no"
```

This makes `hls/**` publicly readable (no auth required for video playback) while `originals/**` remains private.

---

## CORS policy for MinIO

HLS.js fetches `.m3u8` and `.ts` files from the browser. MinIO needs CORS configured:

```json
{
  "CORSRules": [
    {
      "AllowedOrigins": ["*"],
      "AllowedMethods": ["GET", "HEAD"],
      "AllowedHeaders": ["*"],
      "ExposeHeaders": ["Content-Length", "Content-Type"],
      "MaxAgeSeconds": 86400
    }
  ]
}
```

Set via mc:
```bash
mc cors set local/videos-bucket cors.json
```

Or via Nginx (see architecture.md) — proxy all `/hls/` requests through Nginx which adds CORS headers.

---

## File size limits

| Where | Config | Default |
|---|---|---|
| API upload | `MAX_UPLOAD_SIZE_MB` env | 2048 (2GB) |
| Multer (Node.js) | `limits.fileSize` | matches env var |
| Nginx | `client_max_body_size` | must be ≥ API limit |

Setting in the API:
```typescript
import multer from 'multer'

const upload = multer({
  storage: multer.memoryStorage(),  // buffer in memory for small files
  limits: {
    fileSize: parseInt(process.env.MAX_UPLOAD_SIZE_MB ?? '2048') * 1024 * 1024,
  },
  fileFilter: (req, file, cb) => {
    const allowed = ['video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/x-matroska']
    if (allowed.includes(file.mimetype)) cb(null, true)
    else cb(new Error('Unsupported video format'))
  },
})
```

> For files > ~50MB, switch to streaming upload (pipe req stream to S3, don't buffer in memory).

---

## Storage path conventions

```
{BUCKET}/
├── originals/{videoId}.{ext}    ← raw upload (private, deleted after transcode)
└── hls/
    └── {videoId}/
        ├── master.m3u8          ← public
        ├── 1080p.m3u8           ← public
        ├── 720p.m3u8            ← public
        ├── 480p.m3u8            ← public
        └── seg_N_NNN.ts         ← public
```

Never put the video ID in a path segment that users control. Always generate it server-side (UUID v4).

---

## Public URL construction

```typescript
function getHlsUrl(videoId: string): string {
  const base = process.env.PUBLIC_BASE_URL  // e.g. https://video.example.com
  return `${base}/hls/${videoId}/master.m3u8`
}
```

The `PUBLIC_BASE_URL` resolves to Nginx in both dev and production. Nginx proxies `/hls/` to MinIO internally.

---

## Production: switching to AWS S3

1. Set `S3_ENDPOINT` to empty string (or remove it)
2. Set `S3_ACCESS_KEY` and `S3_SECRET_KEY` to IAM credentials
3. Set `S3_BUCKET` to your S3 bucket name
4. Set `S3_REGION` to your bucket region
5. Remove `forcePathStyle: true` from the S3Client config
6. Set the bucket policy in AWS Console (public-read on `hls/*`)
7. Optionally configure CloudFront CDN pointing to the bucket

No code changes needed — only environment variables.
