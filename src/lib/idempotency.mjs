import { createHash } from 'node:crypto';

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]),
    );
  }
  return value;
}

export function hashRequestPayload(payload) {
  return createHash('sha256')
    .update(JSON.stringify(canonicalize(payload)))
    .digest('hex');
}

export class IdempotencyConflictError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.name = 'IdempotencyConflictError';
    this.status = status;
  }
}

/** Run within the caller's PostgreSQL transaction. */
export async function executeIdempotently(run, {
  operationScope,
  requestId,
  payload,
}, action) {
  const requestHash = hashRequestPayload(payload);
  const claimed = await run(
    `INSERT INTO public.api_idempotency_requests (
       operation_scope, request_id, request_hash
     )
     VALUES ($1, $2, $3)
     ON CONFLICT (operation_scope, request_id) DO NOTHING
     RETURNING request_id`,
    [operationScope, requestId, requestHash],
  );

  if (claimed.length === 0) {
    const rows = await run(
      `SELECT request_hash, response_status, response_body
       FROM public.api_idempotency_requests
       WHERE operation_scope = $1 AND request_id = $2`,
      [operationScope, requestId],
    );
    const existing = rows[0];
    if (!existing) {
      throw new Error('Idempotency record disappeared during request processing.');
    }
    if (existing.request_hash !== requestHash) {
      throw new IdempotencyConflictError(
        'This Idempotency-Key was already used with a different request payload.',
      );
    }
    if (!existing.response_status || !existing.response_body) {
      throw new Error('Idempotency request has no completed response.');
    }
    return {
      status: Number(existing.response_status),
      body: existing.response_body,
      replayed: true,
    };
  }

  const response = await action();
  if (!Number.isInteger(response.status) || response.status < 200 || response.status > 299) {
    throw new Error('Only successful responses can be stored for idempotency.');
  }

  const saved = await run(
    `UPDATE public.api_idempotency_requests
     SET response_status = $3, response_body = $4::jsonb
     WHERE operation_scope = $1 AND request_id = $2
       AND request_hash = $5 AND response_status IS NULL
     RETURNING request_id`,
    [operationScope, requestId, response.status, JSON.stringify(response.body), requestHash],
  );
  if (saved.length !== 1) {
    throw new Error('Unable to complete idempotency record.');
  }

  return { ...response, replayed: false };
}
