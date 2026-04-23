import express from 'express'
import { config } from './config'
import { requestIdMiddleware } from './middleware/requestId'
import { apiRateLimiter } from './middleware/rateLimiter'
import { errorHandler } from './middleware/errorHandler'
import { videosRouter } from './routes/videos'
import { checkDatabaseHealth } from './services/db'
import { checkRedisHealth } from './services/queue'

const app = express()
app.disable('x-powered-by')
app.use(requestIdMiddleware)
app.use(express.json())
app.use(express.urlencoded({ extended: false }))
app.use(apiRateLimiter)

app.use('/api/v1/videos', videosRouter)

app.get('/health', async (req, res) => {
  const health = { status: 'ok', db: 'ok', redis: 'ok' }

  try {
    await checkDatabaseHealth()
  } catch (error) {
    health.db = 'error'
    health.status = 'error'
  }

  try {
    await checkRedisHealth()
  } catch (error) {
    health.redis = 'error'
    health.status = 'error'
  }

  res.status(health.status === 'ok' ? 200 : 503).json(health)
})

app.use(errorHandler)

export default app
