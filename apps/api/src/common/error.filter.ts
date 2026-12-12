import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ContractValidationError } from './zod.pipe';

const CODES: Record<number, string> = {
  400: 'VALIDATION',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'RULE_VIOLATION',
  429: 'RATE_LIMITED',
};

/**
 * Renders every error as the contract's `errorResponse`: { error: { code, message, issues? } }.
 * Unexpected errors become 500 with a generic message; details go to the log, never the client.
 */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly log = new Logger('Error');

  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<{ status: (n: number) => { json: (b: unknown) => void } }>();
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Something went wrong';
    let issues: { path: string; message: string }[] | undefined;

    if (err instanceof ContractValidationError) {
      status = 400;
      message = err.message;
      issues = err.issues;
    } else if (err instanceof HttpException) {
      status = err.getStatus();
      const r = err.getResponse();
      const m = typeof r === 'string' ? r : (r as { message?: unknown }).message;
      message = Array.isArray(m) ? m.join('; ') : String(m ?? err.message);
    } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      status = 409;
      message = 'A record with the same unique value already exists';
    } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
      status = 404;
      message = 'Not found';
    } else {
      this.log.error((err as Error)?.stack ?? String(err));
    }

    const code = CODES[status] ?? (status >= 500 ? 'INTERNAL' : 'ERROR');
    res.status(status).json({ error: { code, message, ...(issues ? { issues } : {}) } });
  }
}
