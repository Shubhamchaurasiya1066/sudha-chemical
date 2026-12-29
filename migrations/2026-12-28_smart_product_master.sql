BEGIN;

CREATE TABLE IF NOT EXISTS public.product_master_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT,
  updated_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT products_canonical_name_nonempty CHECK (length(btrim(canonical_name)) > 0),
  CONSTRAINT products_normalized_name_nonempty CHECK (length(normalized_name) > 0),
  CONSTRAINT products_normalized_name_unique UNIQUE (normalized_name)
);

CREATE TABLE IF NOT EXISTS public.product_master_aliases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES public.product_master_products(id) ON DELETE CASCADE,
  alias_text TEXT NOT NULL,
  normalized_alias_key TEXT NOT NULL,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT product_aliases_text_nonempty CHECK (length(btrim(alias_text)) > 0),
  CONSTRAINT product_aliases_key_nonempty CHECK (length(normalized_alias_key) > 0),
  CONSTRAINT product_aliases_normalized_key_unique UNIQUE (normalized_alias_key)
);

CREATE INDEX IF NOT EXISTS products_active_name_search_idx
  ON public.product_master_products (is_active, normalized_name text_pattern_ops);
CREATE INDEX IF NOT EXISTS product_aliases_product_id_idx
  ON public.product_master_aliases (product_id);
CREATE INDEX IF NOT EXISTS product_aliases_normalized_search_idx
  ON public.product_master_aliases (normalized_alias_key text_pattern_ops);

COMMIT;
