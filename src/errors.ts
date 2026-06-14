/**
 * Error types for the ZIP Codes API client. Every error carries the API's
 * machine-readable `code` (e.g. "CREDIT_INSUFFICIENT"), the HTTP `status`,
 * the `requestId` (quote it in support requests), and `retryable`.
 */

export interface ZipCodesErrorOptions {
  code?: string;
  status?: number;
  requestId?: string;
  retryable?: boolean;
  response?: unknown;
}

export class ZipCodesError extends Error {
  readonly code?: string;
  readonly status?: number;
  readonly requestId?: string;
  readonly retryable: boolean;
  readonly response?: unknown;

  constructor(message: string, opts: ZipCodesErrorOptions = {}) {
    super(message);
    this.name = new.target.name;
    this.code = opts.code;
    this.status = opts.status;
    this.requestId = opts.requestId;
    this.retryable = opts.retryable ?? false;
    this.response = opts.response;
    // Restore prototype chain when targeting ES5/older bundlers.
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** 401/403 — missing, invalid, or restricted API key. */
export class AuthenticationError extends ZipCodesError {}
/** 402 — out of credits or daily limit reached. */
export class InsufficientCreditsError extends ZipCodesError {}
/** 400 — malformed request (bad/missing parameter). */
export class ValidationError extends ZipCodesError {}
/** 404 — no match found for the requested code/address. */
export class NotFoundError extends ZipCodesError {}
/** 5xx or any other unexpected response. */
export class APIError extends ZipCodesError {}

/** 429 — per-minute rate limit exceeded. `retryAfter` is seconds to wait. */
export class RateLimitError extends ZipCodesError {
  readonly retryAfter?: number;
  constructor(message: string, opts: ZipCodesErrorOptions & { retryAfter?: number } = {}) {
    super(message, opts);
    this.retryAfter = opts.retryAfter;
  }
}

export function errorFromResponse(
  status: number,
  body: any,
  headers: Headers | undefined,
): ZipCodesError {
  const err = (body && body.error) || {};
  const message: string = err.message || `HTTP ${status}`;
  const requestId: string | undefined = body?.meta?.request_id;
  const retryable: boolean =
    typeof err.retryable === "boolean" ? err.retryable : status === 429 || status >= 500;
  const opts: ZipCodesErrorOptions = { code: err.code, status, requestId, retryable, response: body };

  switch (status) {
    case 401:
    case 403:
      return new AuthenticationError(message, opts);
    case 402:
      return new InsufficientCreditsError(message, opts);
    case 400:
      return new ValidationError(message, opts);
    case 404:
      return new NotFoundError(message, opts);
    case 429: {
      let retryAfter: number | undefined;
      const ra = headers?.get("retry-after");
      if (ra && !Number.isNaN(Number(ra))) retryAfter = Math.floor(Number(ra));
      return new RateLimitError(message, { ...opts, retryAfter });
    }
    default:
      return new APIError(message, opts);
  }
}
