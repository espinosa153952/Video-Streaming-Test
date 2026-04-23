import { Queue } from 'bullmq'
import Redis from 'ioredis'
import { config } from '../config'

const redis = new Redis(config.REDIS_URL)

export const transcodeQueue = new Queue('transcode', {
  connection: redis,
})

export async function checkRedisHealth(): Promise<void> {
  const pong = await redis.ping()
  if (pong !== 'PONG') throw new Error('Redis not responding')
}

export async function enqueueTranscode(videoId: string, originalKey: string) {
  await transcodeQueue.add('transcode', {
    videoId,
    originalKey,
  }, {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 2000,
    },
  })
}
