// Which AI app (if any) the current request came through, so the audit trail can say so.
import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';

export const requestContext = new AsyncLocalStorage<{ via: string }>();

/** Lets the MCP tools call this server's own API as a user. Random per process and never sent anywhere else. */
export const INTERNAL_SECRET = crypto.randomBytes(32).toString('base64url');
