# references/transcoder.md — FFmpeg & HLS Transcoding

## Why HLS?

HLS (HTTP Live Streaming) splits a video into small `.ts` segments (6 seconds each) plus `.m3u8` playlist files. This enables:
- **Adaptive bitrate**: player switches quality based on bandwidth
- **Seekable streams**: each segment is independent
- **CDN-friendly**: segments are static files, cache perfectly
- **Universal support**: HLS.js makes it work on all browsers

---

## Transcoder container Dockerfile

```dockerfile
FROM node:20.11-alpine3.19 AS builder
WORKDIR /app
COPY package*.json tsconfig.json ./
RUN npm ci
COPY src/ ./src/
RUN npm run build

FROM node:20.11-alpine3.19 AS production
# Install FFmpeg
RUN apk add --no-cache ffmpeg
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=builder /app/dist ./dist
USER node
CMD ["node", "dist/worker.ts"]
```

---

## FFmpeg command for multi-bitrate HLS

The transcoder produces 3 quality levels from a single FFmpeg pass:

```bash
ffmpeg \
  -i /tmp/{videoId}/input.mp4 \
  -filter_complex "[0:v]split=3[v1][v2][v3]" \
  \
  -map "[v1]" -map 0:a:0 \
    -c:v libx264 -crf 20 -preset fast -vf "scale=1920:-2" \
    -c:a aac -b:a 128k \
    -hls_time 6 -hls_playlist_type vod \
    -hls_segment_filename /tmp/{videoId}/seg_0_%03d.ts \
    /tmp/{videoId}/1080p.m3u8 \
  \
  -map "[v2]" -map 0:a:0 \
    -c:v libx264 -crf 23 -preset fast -vf "scale=1280:-2" \
    -c:a aac -b:a 128k \
    -hls_time 6 -hls_playlist_type vod \
    -hls_segment_filename /tmp/{videoId}/seg_1_%03d.ts \
    /tmp/{videoId}/720p.m3u8 \
  \
  -map "[v3]" -map 0:a:0 \
    -c:v libx264 -crf 26 -preset fast -vf "scale=854:-2" \
    -c:a aac -b:a 96k \
    -hls_time 6 -hls_playlist_type vod \
    -hls_segment_filename /tmp/{videoId}/seg_2_%03d.ts \
    /tmp/{videoId}/480p.m3u8
```

### Then create the master playlist manually:

```
#EXTM3U
#EXT-X-VERSION:3

#EXT-X-STREAM-INF:BANDWIDTH=5200000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"
1080p.m3u8

#EXT-X-STREAM-INF:BANDWIDTH=2900000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2"
720p.m3u8

#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=854x480,CODECS="avc1.64001e,mp4a.40.2"
480p.m3u8
```

---

## TypeScript FFmpeg wrapper

```typescript
// src/ffmpeg.ts
import { spawn } from 'child_process'
import path from 'path'
import fs from 'fs/promises'

export interface TranscodeResult {
  durationSec: number
  width: number
  height: number
  segments: string[]   // all file paths produced
}

export async function transcodeToHLS(
  inputPath: string,
  outputDir: string,
  videoId: string
): Promise<TranscodeResult> {
  await fs.mkdir(outputDir, { recursive: true })

  await runFFmpeg([
    '-i', inputPath,
    '-filter_complex', '[0:v]split=3[v1][v2][v3]',
    // 1080p
    '-map', '[v1]', '-map', '0:a:0',
    '-c:v', 'libx264', '-crf', '20', '-preset', 'fast',
    '-vf', 'scale=1920:-2',
    '-c:a', 'aac', '-b:a', '128k',
    '-hls_time', '6', '-hls_playlist_type', 'vod',
    '-hls_segment_filename', path.join(outputDir, 'seg_0_%03d.ts'),
    path.join(outputDir, '1080p.m3u8'),
    // 720p
    '-map', '[v2]', '-map', '0:a:0',
    '-c:v', 'libx264', '-crf', '23', '-preset', 'fast',
    '-vf', 'scale=1280:-2',
    '-c:a', 'aac', '-b:a', '128k',
    '-hls_time', '6', '-hls_playlist_type', 'vod',
    '-hls_segment_filename', path.join(outputDir, 'seg_1_%03d.ts'),
    path.join(outputDir, '720p.m3u8'),
    // 480p
    '-map', '[v3]', '-map', '0:a:0',
    '-c:v', 'libx264', '-crf', '26', '-preset', 'fast',
    '-vf', 'scale=854:-2',
    '-c:a', 'aac', '-b:a', '96k',
    '-hls_time', '6', '-hls_playlist_type', 'vod',
    '-hls_segment_filename', path.join(outputDir, 'seg_2_%03d.ts'),
    path.join(outputDir, '480p.m3u8'),
  ])

  const metadata = await probeVideo(inputPath)
  const segments = await collectOutputFiles(outputDir)

  return {
    durationSec: metadata.durationSec,
    width: metadata.width,
    height: metadata.height,
    segments,
  }
}

function runFFmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', ['-y', ...args])
    let stderr = ''
    proc.stderr.on('data', (d) => { stderr += d.toString() })
    proc.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`FFmpeg exited ${code}:\n${stderr}`))
    })
  })
}

async function probeVideo(filePath: string): Promise<{ durationSec: number, width: number, height: number }> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffprobe', [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_streams',
      '-show_format',
      filePath,
    ])
    let out = ''
    proc.stdout.on('data', (d) => { out += d.toString() })
    proc.on('close', (code) => {
      if (code !== 0) return reject(new Error('ffprobe failed'))
      const data = JSON.parse(out)
      const video = data.streams.find((s: any) => s.codec_type === 'video')
      resolve({
        durationSec: Math.floor(parseFloat(data.format.duration)),
        width: video?.width ?? 0,
        height: video?.height ?? 0,
      })
    })
  })
}

async function collectOutputFiles(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir)
  return entries.map(e => path.join(dir, e))
}
```

---

## BullMQ worker setup

```typescript
// src/worker.ts
import { Worker, Job } from 'bullmq'
import Redis from 'ioredis'
import path from 'path'
import fs from 'fs/promises'
import { transcodeToHLS } from './ffmpeg'
import { downloadFromStorage, uploadToStorage, deleteFromStorage } from './storage'
import { updateVideoStatus } from './db'

const connection = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null })

const worker = new Worker(
  'transcoding',
  async (job: Job) => {
    const { videoId, originalKey } = job.data
    const tmpDir = `/tmp/${videoId}`
    const inputPath = `${tmpDir}/input.mp4`
    const hlsDir = `${tmpDir}/hls`

    try {
      await updateVideoStatus(videoId, 'transcoding')

      // 1. Download original
      await downloadFromStorage(originalKey, inputPath)

      // 2. Transcode
      const result = await transcodeToHLS(inputPath, hlsDir, videoId)

      // 3. Write master playlist
      await writeMasterPlaylist(hlsDir)

      // 4. Upload all HLS files
      const files = await fs.readdir(hlsDir)
      for (const file of files) {
        const localPath = path.join(hlsDir, file)
        const s3Key = `hls/${videoId}/${file}`
        await uploadToStorage(localPath, s3Key, getContentType(file))
      }

      // 5. Update DB
      await updateVideoStatus(videoId, 'ready', {
        hlsKey: `hls/${videoId}`,
        durationSec: result.durationSec,
        width: result.width,
        height: result.height,
      })

      // 6. Cleanup
      if (process.env.KEEP_ORIGINALS !== 'true') {
        await deleteFromStorage(originalKey)
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  },
  {
    connection,
    concurrency: parseInt(process.env.CONCURRENCY ?? '2'),
  }
)

worker.on('failed', async (job, err) => {
  if (job) {
    console.error(`Job ${job.id} failed: ${err.message}`)
    await updateVideoStatus(job.data.videoId, 'error', { errorMessage: err.message })
  }
})
```

---

## BullMQ job configuration (in API)

```typescript
// services/api/src/services/queue.ts
import { Queue } from 'bullmq'
import Redis from 'ioredis'

const connection = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null })
export const transcodingQueue = new Queue('transcoding', { connection })

export async function enqueueTranscode(videoId: string, originalKey: string) {
  await transcodingQueue.add(
    'transcode',
    { videoId, originalKey },
    {
      attempts: 3,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: { count: 100 },
      removeOnFail: { count: 50 },
    }
  )
}
```

---

## Tmp directory management

- Always clean up `/tmp/{videoId}/` in a `finally` block — never leave it on failure
- Estimate: 1080p @ 1min ≈ 500MB tmp space. Provision at least 10GB for the transcoder volume
- If disk is full, the FFmpeg process will exit with code 1 — handle this gracefully

---

## Error messages to handle gracefully

| FFmpeg error | Likely cause | Action |
|---|---|---|
| `Invalid data found` | Corrupted file | Mark as error, inform user |
| `No such file or directory` | Download failed | Retry |
| `Conversion failed` | Unsupported codec | Mark as error |
| `Out of disk space` | Full /tmp | Alert ops, fail job |
| `No audio stream` | Video-only file | Add `-an` flag and retry |

---

## Performance estimates

| Input size | 720p output | Transcode time (2 vCPU) |
|---|---|---|
| 50 MB | ~30 MB HLS | ~45 sec |
| 500 MB | ~300 MB HLS | ~7 min |
| 2 GB | ~1.2 GB HLS | ~28 min |
