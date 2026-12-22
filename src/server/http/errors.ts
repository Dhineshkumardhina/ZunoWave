import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';

export class HttpError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

export function asyncHandler<TReq extends Request = Request>(
  fn: (req: TReq, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req as TReq, res, next)).catch(next);
  };
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const requestId = (req as Request & { requestId?: string }).requestId;

  if (err instanceof HttpError) {
    res.status(err.status).json({
      error: err.message,
      code: err.code,
      requestId,
    });
    return;
  }

  if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
    res.status(400).json({
      error: 'Malformed JSON request body.',
      code: 'INVALID_JSON',
      requestId,
    });
    return;
  }

  if (
    err &&
    typeof err === 'object' &&
    'type' in err &&
    (err as { type?: string }).type === 'entity.too.large'
  ) {
    res.status(413).json({
      error: 'Request payload exceeds the maximum allowed size.',
      code: 'PAYLOAD_TOO_LARGE',
      requestId,
    });
    return;
  }

  if (err instanceof ZodError) {
    const firstIssue = err.issues[0];
    res.status(400).json({
      error: firstIssue?.message || 'Request validation failed.',
      code: 'VALIDATION_ERROR',
      requestId,
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      res.status(409).json({
        error: 'A record with this unique identifier already exists.',
        code: 'CONFLICT',
        requestId,
      });
      return;
    }
    if (err.code === 'P2025') {
      res.status(404).json({
        error: 'Requested resource was not found.',
        code: 'NOT_FOUND',
        requestId,
      });
      return;
    }
  }

  // Never leak stack traces, DB credentials, or internal SDK errors
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'unhandled_api_error',
      requestId,
      path: req.path,
      method: req.method,
      errorName: err instanceof Error ? err.name : 'UnknownError',
    })
  );

  res.status(500).json({
    error: 'Internal server error.',
    code: 'INTERNAL_ERROR',
    requestId,
  });
}
