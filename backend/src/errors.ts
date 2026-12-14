import type { ErrorCode } from './types.js';

/** An error that is safe to show to the client. Anything else becomes INTERNAL_ERROR. */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    public readonly status: number,
    message: string,
    public readonly details?: string[],
    public readonly suggestions?: string[],
  ) {
    super(message);
    this.name = 'AppError';
  }
}

/** Raised when a query spec fails semantic validation against the catalog. */
export class SpecValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(issues.join('; '));
    this.name = 'SpecValidationError';
  }
}
