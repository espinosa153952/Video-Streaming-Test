import { z } from 'zod'

export const VideoStatusSchema = z.enum(['pending', 'transcoding', 'ready', 'error'])

export const VideoIdSchema = z.string().uuid()

export const UploadBodySchema = z.object({
  title: z.string().max(200).optional(),
})

export const ListQuerySchema = z.object({
  status: VideoStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
})
