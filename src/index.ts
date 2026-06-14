/**
 * zip-codes-api — TypeScript/JavaScript client for the ZIP Codes API.
 *
 * Isomorphic (browser + Node 18+), zero runtime dependencies (native fetch).
 * US ZIP & Canadian postal data: address validation + ZIP+4, ZIP/postal &
 * place autocomplete, radius search, distance, and 14 years of US Census ACS
 * demographics.
 *
 *   import { ZipCodesClient } from "zip-codes-api";
 *   const client = new ZipCodesClient({ apiKey: "zc_live_..." });
 *   const a = await client.address("200 N Spring St, Los Angeles, CA 90012"); // validate + ZIP+4
 *   const s = await client.suggest("9021");        // ZIP / postal / place autocomplete
 *
 * Docs: https://www.zip-codes.com/api/docs
 */
export { ZipCodesClient } from "./client.js";
export type {
  ClientOptions,
  Credits,
  Envelope,
  Include,
  Meta,
  RadiusOptions,
  Result,
  SuggestOptions,
} from "./client.js";
export {
  APIError,
  AuthenticationError,
  InsufficientCreditsError,
  NotFoundError,
  RateLimitError,
  ValidationError,
  ZipCodesError,
} from "./errors.js";
export type { ZipCodesErrorOptions } from "./errors.js";
