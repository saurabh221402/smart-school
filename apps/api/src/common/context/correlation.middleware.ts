import { randomUUID } from 'node:crypto';
import { Injectable, type NestMiddleware } from '@nestjs/common';
import { CORRELATION_HEADER } from '@smartschool/contracts';
import type { NextFunction, Request, Response } from 'express';
import { requestContext } from './request-context';

const SAFE_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** Gives every request a correlation id shown in errors for support (PRD 10.6). */
@Injectable()
export class CorrelationMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const incoming = req.header(CORRELATION_HEADER);
    const id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
    res.setHeader(CORRELATION_HEADER, id);
    (req as Request & { id?: string }).id = id;
    requestContext.run({ correlationId: id, ip: req.ip, userAgent: req.header('user-agent') }, () => next());
  }
}
