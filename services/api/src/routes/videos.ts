import { Router, Request, Response, NextFunction } from 'express'
import { v4 as uuidv4 } from 'uuid'
import multer from 'multer'
import { z } from 'zod'
import { VideoIdSchema, ListQuerySchema } from '../schema'
import { requireApiKey } from '../middleware/auth'
import { uploadRateLimiter } from '../middleware/rateLimiter'
import { getVideo, listVideos, createVideo, deleteVideo } from '../services/db'
import { uploadToStorage, getContentType, getHlsUrl, deleteFromStorage } from '../services/storage'
import { enqueueTranscode } from '../services/queue'
import { NotFoundError, ValidationError } from '../errors'
import { config } from '../config'

const router = Router()

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.MAX_UPLOAD_SIZE_BYTES,
  },
  fileFilter: (req, file, cb) => {
    const allowed = ['video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/x-matroska']
    if (allowed.includes(file.mimetype)) cb(null, true)
    else cb(new ValidationError('Unsupported video format'))
  },
})

router.post('/upload', uploadRateLimiter, upload.single('file'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.file) throw new ValidationError('No file uploaded')

    const videoId = uuidv4()
    const title = req.body.title || req.file.originalname
    const originalKey = `originals/${videoId}.${req.file.originalname.split('.').pop()}`

    // Upload to storage
    await uploadToStorage(req.file.buffer, originalKey, getContentType(req.file.originalname))

    // Create video record
    const video = await createVideo(title, originalKey, req.file.size)

    // Enqueue transcoding
    await enqueueTranscode(videoId, originalKey)

    res.status(202).json({
      id: video.id,
      status: video.status,
      embedUrl: `${config.PUBLIC_BASE_URL}/embed/${video.id}`,
    })
  } catch (err) {
    next(err)
  }
})

router.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const videoId = VideoIdSchema.parse(req.params.id)
    const video = await getVideo(videoId)

    if (!video) throw new NotFoundError('Video')

    res.json({
      id: video.id,
      title: video.title,
      status: video.status,
      duration: video.duration_sec,
      width: video.width,
      height: video.height,
      embedUrl: `${config.PUBLIC_BASE_URL}/embed/${video.id}`,
      hlsUrl: video.status === 'ready' ? getHlsUrl(video.id) : null,
      createdAt: video.created_at,
    })
  } catch (err) {
    next(err)
  }
})

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const query = ListQuerySchema.parse(req.query)
    const videos = await listVideos(query.status, query.limit, query.offset)

    res.json({
      videos: videos.map(v => ({
        id: v.id,
        title: v.title,
        status: v.status,
        duration: v.duration_sec,
        embedUrl: `${config.PUBLIC_BASE_URL}/embed/${v.id}`,
        createdAt: v.created_at,
      })),
      limit: query.limit,
      offset: query.offset,
    })
  } catch (err) {
    next(err)
  }
})

router.delete('/:id', requireApiKey, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const videoId = VideoIdSchema.parse(req.params.id)
    const video = await getVideo(videoId)

    if (!video) throw new NotFoundError('Video')

    if (video.original_key) {
      await deleteFromStorage(video.original_key).catch(() => {})
    }
    if (video.hls_key) {
      // Delete all files under hls/{videoId}/ prefix
      const prefix = `hls/${videoId}/`
      // Note: actual deletion would need batch delete, simplified for now
      await deleteFromStorage(prefix).catch(() => {})
    }

    await deleteVideo(videoId)

    res.status(204).send()
  } catch (err) {
    next(err)
  }
})

export const videosRouter = router
