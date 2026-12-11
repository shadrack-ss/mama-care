import { BadRequestException, PipeTransform } from '@nestjs/common';
import { ROUTES, type RouteKey } from '@mama-care/shared';

/** The slice of a zod schema this pipe uses (keeps zod a dependency of the shared package only). */
interface Schema {
  safeParse(v: unknown):
    | { success: true; data: unknown }
    | { success: false; error: { issues: { path: (string | number)[]; message: string }[] } };
}

/** Thrown for a body that fails its contract schema; the filter renders the issues. */
export class ContractValidationError extends BadRequestException {
  constructor(public readonly issues: { path: string; message: string }[]) {
    super('Request does not match the contract');
  }
}

/** Validates a request body against the route's request schema in contract.ts. */
export class ContractBody implements PipeTransform {
  private readonly schema: Schema;
  constructor(route: RouteKey) {
    const entry = ROUTES[route] as { request?: Schema };
    if (!entry.request) throw new Error(`${route} has no request schema`);
    this.schema = entry.request;
  }
  transform(value: unknown): unknown {
    const r = this.schema.safeParse(value ?? {});
    if (!r.success) {
      throw new ContractValidationError(
        r.error.issues.map((i) => ({ path: i.path.join('.') || '(root)', message: i.message })),
      );
    }
    return r.data;
  }
}
