import type { ApiErrorBody, ErrorCode } from '@smartschool/contracts';

/** Typed API error carrying the stable code and the correlation id for support. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK',
    readonly correlationId?: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(code);
  }
}

export interface AuthBridge {
  token: () => string | null;
  membershipId: () => string | null;
  branchId: () => string | null;
  /** Refreshes the access token once; returns false when the session is gone. */
  refresh: () => Promise<boolean>;
  onSessionLost: () => void;
}

let bridge: AuthBridge | null = null;
export const setAuthBridge = (b: AuthBridge | null) => {
  bridge = b;
};

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Required by the API for money movements and messages (PRD 13). */
  idempotencyKey?: string;
  signal?: AbortSignal;
}

async function raw(path: string, opts: RequestOptions & { form?: FormData }): Promise<Response> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const token = bridge?.token();
  if (token) headers.authorization = `Bearer ${token}`;
  const membership = bridge?.membershipId();
  if (membership) headers['x-membership-id'] = membership;
  const branch = bridge?.branchId();
  if (branch) headers['x-branch-id'] = branch;
  if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;
  try {
    return await fetch(`/api/v1${path}`, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.form ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
      credentials: 'same-origin',
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'NETWORK');
  }
}

/** Multipart upload (documents, imports) through the same auth and refresh handling. */
export function apiUpload<T>(path: string, form: FormData): Promise<T> {
  return api<T>(path, { method: 'POST', form });
}

/** Authenticated file download (templates, exports). */
export async function apiDownload(path: string, fileName: string): Promise<void> {
  let res = await raw(path, {});
  if (res.status === 401 && bridge && (await bridge.refresh())) res = await raw(path, {});
  if (!res.ok) throw new ApiError(res.status, 'INTERNAL_ERROR');
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
  a.click();
  URL.revokeObjectURL(url);
}

export async function api<T>(path: string, opts: RequestOptions & { form?: FormData } = {}): Promise<T> {
  let res = await raw(path, opts);
  if (res.status === 401 && bridge) {
    const body = (await res.clone().json().catch(() => null)) as ApiErrorBody | null;
    if (body?.error.code === 'TOKEN_EXPIRED' || body?.error.code === 'UNAUTHENTICATED') {
      if (await bridge.refresh()) res = await raw(path, opts);
      else bridge.onSessionLost();
    }
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const err = (data as ApiErrorBody | null)?.error;
    throw new ApiError(res.status, err?.code ?? 'INTERNAL_ERROR', err?.correlationId, err?.details);
  }
  return data as T;
}
