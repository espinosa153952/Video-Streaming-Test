import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3'
import fs from 'fs/promises'
import { createWriteStream } from 'fs'
import { Readable } from 'stream'
import path from 'path'
import { config } from '../config'

const s3 = new S3Client({
  endpoint: config.S3_ENDPOINT,
  region: config.S3_REGION,
  credentials: {
    accessKeyId: config.S3_ACCESS_KEY,
    secretAccessKey: config.S3_SECRET_KEY,
  },
  forcePathStyle: true,
})

export async function uploadToStorage(localPath: string, s3Key: string, contentType: string): Promise<void> {
  const fileBuffer = await fs.readFile(localPath)
  await s3.send(new PutObjectCommand({
    Bucket: config.S3_BUCKET,
    Key: s3Key,
    Body: fileBuffer,
    ContentType: contentType,
  }))
}

export async function downloadFromStorage(s3Key: string, localPath: string): Promise<void> {
  const response = await s3.send(new GetObjectCommand({
    Bucket: config.S3_BUCKET,
    Key: s3Key,
  }))
  await fs.mkdir(path.dirname(localPath), { recursive: true })
  const body = response.Body as Readable
  const writeStream = createWriteStream(localPath)
  await new Promise<void>((resolve, reject) => {
    body.pipe(writeStream)
    body.on('error', reject)
    writeStream.on('finish', resolve)
  })
}