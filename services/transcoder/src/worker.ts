import 'dotenv/config'
import { Worker } from 'bullmq'
import Redis from 'ioredis'
import path from 'path'
import fs from 'fs/promises'
import { spawn } from 'child_process'
import { config } from './config'
import { updateVideo, getVideo } from './services/db'
import { downloadFromStorage, uploadToStorage } from './services/storage'

const redis = new Redis(config.REDIS_URL)

interface TranscodeJob {
  videoId: string
  originalKey: string
}

async function transcodeToHLS(inputPath: string, outputDir: string): Promise<{ durationSec: number; width: number; height: number }> {
  await fs.mkdir(outputDir, { recursive: true })

  const args = [
    '-i', inputPath,
    '-filter_complex', '[0:v]split=3[v1][v2][v3]',
    '-map', '[v1]', '-map', '0:a:0',
    '-c:v', 'libx264', '-crf', '20', '-preset', 'fast',
    '-vf', 'scale=1920:-2',
    '-c:a', 'aac', '-b:a', '128k',
    '-hls_time', '6', '-hls_playlist_type', 'vod',
    '-hls_segment_filename', path.join(outputDir, 'seg_0_%03d.ts'),
    path.join(outputDir, '1080p.m3u8'),
    '-map', '[v2]', '-map', '0:a:0',
    '-c:v', 'libx264', '-crf', '23', '-preset', 'fast',
    '-vf', 'scale=1280:-2',
    '-c:a', 'aac', '-b:a', '128k',
    '-hls_time', '6', '-hls_playlist_type', 'vod',
    '-hls_segment_filename', path.join(outputDir, 'seg_1_%03d.ts'),
    path.join(outputDir, '720p.m3u8'),
    '-map', '[v3]', '-map', '0:a:0',
    '-c:v', 'libx264', '-crf', '26', '-preset', 'fast',
    '-vf', 'scale=854:-2',
    '-c:a', 'aac', '-b:a', '96k',
    '-hls_time', '6', '-hls_playlist_type', 'vod',
    '-hls_segment_filename', path.join(outputDir, 'seg_2_%03d.ts'),
    path.join(outputDir, '480p.m3u8'),
  ]

  await new Promise<void>((resolve, reject) => {
    const proc = spawn('ffmpeg', ['-y', ...args])
    let stderr = ''
    proc.stderr.on('data', (d) => { stderr += d.toString() })
    proc.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`FFmpeg exited ${code}:\n${stderr}`))
    })
  })

  // Probe video metadata
  const metadata = await new Promise<{ durationSec: number; width: number; height: number }>((resolve, reject) => {
    const proc = spawn('ffprobe', [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_streams',
      '-show_format',
      inputPath,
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

  return metadata
}

async function processJob(job: TranscodeJob) {
  const { videoId, originalKey } = job
  const tmpDir = `/tmp/${videoId}`
  const inputPath = path.join(tmpDir, 'input.mp4')
  const outputDir = path.join(tmpDir, 'hls')

  try {
    await updateVideo(videoId, { status: 'transcoding' })

    // Download original
    await downloadFromStorage(originalKey, inputPath)

    // Transcode
    const metadata = await transcodeToHLS(inputPath, outputDir)

    // Create master playlist
    const masterContent = `#EXTM3U
#EXT-X-VERSION:3

#EXT-X-STREAM-INF:BANDWIDTH=5200000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"
1080p.m3u8

#EXT-X-STREAM-INF:BANDWIDTH=2900000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2"
720p.m3u8

#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=854x480,CODECS="avc1.64001e,mp4a.40.2"
480p.m3u8
`
    await fs.writeFile(path.join(outputDir, 'master.m3u8'), masterContent)

    // Upload all files
    const files = await fs.readdir(outputDir)
    for (const file of files) {
      const localPath = path.join(outputDir, file)
      const s3Key = `hls/${videoId}/${file}`
      await uploadToStorage(localPath, s3Key, file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t')
    }

    // Update video record
    await updateVideo(videoId, {
      status: 'ready',
      hls_key: `hls/${videoId}/master.m3u8`,
      duration_sec: metadata.durationSec,
      width: metadata.width,
      height: metadata.height,
    })

  } catch (error) {
    console.error(`Transcoding failed for ${videoId}:`, error)
    await updateVideo(videoId, {
      status: 'error',
      error_message: error instanceof Error ? error.message : 'Unknown error',
    })
    throw error
  } finally {
    // Cleanup
    try {
      await fs.rm(tmpDir, { recursive: true, force: true })
    } catch {}
  }
}

const worker = new Worker('transcode', async (job) => {
  await processJob(job.data)
}, {
  connection: redis,
  concurrency: 1, // One transcode at a time
})

worker.on('completed', (job) => {
  console.log(`Job ${job.id} completed`)
})

worker.on('failed', (job, err) => {
  console.error(`Job ${job?.id} failed:`, err)
})

console.log('Transcoder worker started')