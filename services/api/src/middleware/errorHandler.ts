import { Request, Response, NextFunction } from 'express'

export function errorHandler(err: Error, req: Request, res: Response, next: NextFunction) {
  console.error({
    requestId: (req as any).requestId,
    error: err.message,
    stack: err.stack,
  })

  if (res.headersSent) return next(err)

  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
    }
  })
}
