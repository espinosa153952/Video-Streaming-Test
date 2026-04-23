import { Request, Response, NextFunction } from 'express'
import { config } from '../config'
import { ApiError } from '../errors'

export function requireApiKey(req: Request, res: Response, next: NextFunction): void {
  const key = req.headers['x-api-key']
  if (!key || !config.API_KEYS.includes(key as string)) {
    res.status(401).json({
      error: { code: 'UNAUTHORIZED', message: 'Invalid or missing API key' }
    })
    return
  }
  next()
}
