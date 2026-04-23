import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { config } from '../config'
import path from 'path'

const s3 = new S3Client({
  endpoint: config.S3_ENDPOINT,
  region: config.S3_REGION,
  credentials: {
    accessKeyId: config.S3_ACCESS_KEY,
    secretAccessKey: config.S3_SECRET_KEY,
  },
  forcePathStyle: true,
})

export async function uploadToStorage(buffer: Buffer, s3Key: string, contentType: string): Promise<void> {
  await s3.send(new PutObjectCommand({
    Bucket: config.S3_BUCKET,
    Key: s3Key,
    Body: buffer,
    ContentType: contentType,
  }))
}

export async function deleteFromStorage(s3Key: string): Promise<void> {
  await s3.send(new DeleteObjectCommand({
    Bucket: config.S3_BUCKET,
    Key: s3Key,
  }))
}

export function getContentType(filename: string): string {
  const ext = path.extname(filename).toLowerCase()
  const map: Record<string, string> = {
    '.m3u8': 'application/vnd.apple.mpegurl',
    '.ts': 'video/mp2t',
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.avi': 'video/x-msvideo',
    '.mkv': 'video/x-matroska',
  }
  return map[ext] ?? 'application/octet-stream'
}

export function getHlsUrl(videoId: string): string {
  return `${config.PUBLIC_BASE_URL}/hls/${videoId}/master.m3u8`
}
