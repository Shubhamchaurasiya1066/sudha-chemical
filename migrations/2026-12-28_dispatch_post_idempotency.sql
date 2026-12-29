CREATE TABLE IF NOT EXISTS public.api_idempotency_requests (
  operation_scope text NOT NULL,
  request_id uuid NOT NULL,
  request_hash char(64) NOT NULL,
  response_status smallint,
  response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
  CONSTRAINT api_idempotency_requests_pkey
    PRIMARY KEY (operation_scope, request_id),
  CONSTRAINT api_idempotency_requests_hash_check
    CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT api_idempotency_requests_response_check
    CHECK (
      (response_status IS NULL AND response_body IS NULL)
      OR (
        response_status IS NOT NULL
        AND response_status BETWEEN 200 AND 299
        AND response_body IS NOT NULL
      )
    ),
  CONSTRAINT api_idempotency_requests_expiry_check
    CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS api_idempotency_requests_expires_at_idx
  ON public.api_idempotency_requests (expires_at)
  WHERE response_status IS NOT NULL;
