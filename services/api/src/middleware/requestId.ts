import { Request, Response, NextFunction } from 'express'
import { v4 as uuidv4 } from 'uuid'

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction) {
  const requestId = req.header('x-request-id')?.trim() || uuidv4()
  res.setHeader('X-Request-ID', requestId)
  ;(req as unknown as { requestId: string }).requestId = requestId
  next()
}
