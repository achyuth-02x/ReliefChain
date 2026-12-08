import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import multer from 'multer';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = 'error',
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new HttpError(400, msg, 'bad_request', details);
export const unauthorized = (msg = 'Please sign in to continue.') => new HttpError(401, msg, 'unauthorized');
export const forbidden = (msg = 'Your role does not have permission for this action.') =>
  new HttpError(403, msg, 'forbidden');
export const notFound = (what = 'Record') => new HttpError(404, `${what} not found.`, 'not_found');
export const conflict = (msg: string, details?: unknown) => new HttpError(409, msg, 'conflict', details);
export const unavailable = (msg: string, details?: unknown) => new HttpError(503, msg, 'service_unavailable', details);

/** Wraps an async route so rejected promises reach the error handler. */
export const asyncHandler =
  <R extends Request = Request>(fn: (req: R, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    fn(req as R, res, next).catch(next);
  };

const PG_MESSAGES: Record<string, [number, string]> = {
  '23505': [409, 'A record with the same unique value already exists.'],
  '23503': [409, 'This record is linked to another record that does not exist or is still in use.'],
  '23514': [400, 'A value is outside the allowed range.'],
  '23502': [400, 'A required value is missing.'],
  '22P02': [400, 'A value has an invalid format.'],
};

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: {
        code: 'validation_error',
        message: 'Some fields are invalid. Please check the highlighted values.',
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    });
  }
  if (err instanceof multer.MulterError) {
    const message = err.code === 'LIMIT_FILE_SIZE' ? 'The uploaded file is too large.' : `Upload error: ${err.message}`;
    return res.status(400).json({ error: { code: 'upload_error', message } });
  }
  const pgCode = (err as { code?: string })?.code;
  if (pgCode && PG_MESSAGES[pgCode]) {
    const [status, message] = PG_MESSAGES[pgCode];
    const constraint = (err as { constraint?: string }).constraint;
    return res.status(status).json({ error: { code: `db_${pgCode}`, message, details: constraint ? { constraint } : undefined } });
  }
  if ((err as { type?: string })?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'bad_json', message: 'The request body is not valid JSON.' } });
  }
  console.error(`[error] ${req.method} ${req.originalUrl}:`, err);
  return res.status(500).json({ error: { code: 'internal_error', message: 'Something went wrong on the server.' } });
}
