-- ============================================================
-- CRM — catálogo de productos
-- Migration 102.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/product-catalog.sql 102
--
-- HOW TO APPLY
--   1. Supabase Cloud -> SQL Editor -> New query.
--   2. Paste this whole file and run it.
--   3. THEN deploy the new app code (merge to main + redeploy).
--
-- Order matters, and this way round is the safe one: every change here
-- is additive (new tables, new columns with defaults), so the code
-- currently running in production keeps working against the new schema.
-- Deploying first would instead point the new code at tables that do
-- not exist yet.
--
-- Safe to re-run: tables use CREATE TABLE IF NOT EXISTS, columns use
-- ADD COLUMN IF NOT EXISTS, constraints and policies are dropped before
-- being recreated, and functions use CREATE OR REPLACE.
--
-- IF THE EDITOR STILL REPORTS A SYNTAX ERROR
--   It is splitting the script into statements and getting it wrong, not
--   objecting to the SQL. Run the file one section at a time: each
--   `-- ####` banner below starts a migration, and they are independent
--   in that order. The apostrophes in comments that caused this once
--   already are rewritten by the generator (see sanitize-comments.py).
-- ============================================================


-- ############################################################
-- ##  102_product_catalog.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 102_product_catalog
--
-- Catálogo de productos de cada empresa: lo que la vendedora elige al armar
-- una cotización.
--
--   1. `products`: nombre, código, precio final, moneda, unidad, foto.
--   2. Lo lee cualquier integrante de la empresa. Solo escribe el servidor.
--
-- Se aplica ANTES de desplegar; la aplicación anterior no la usa y sigue
-- igual. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  sku text CHECK (sku IS NULL OR (sku = btrim(sku) AND char_length(sku) BETWEEN 1 AND 40)),
  description text CHECK (description IS NULL OR char_length(description) <= 300),
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  unit text NOT NULL DEFAULT '' CHECK (char_length(unit) <= 20),
  image_url text CHECK (image_url IS NULL OR char_length(image_url) <= 1000),
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  repurchase_days integer CHECK (repurchase_days IS NULL OR repurchase_days BETWEEN 1 AND 730),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.products IS
  'Catálogo de la empresa. Lo lee quien pertenece a ella; lo escribe el servidor.';
COMMENT ON COLUMN public.products.unit_price IS
  'Precio final, con impuesto incluido, en `currency`. Sin decimales si la moneda no los usa.';
COMMENT ON COLUMN public.products.sku IS
  'Código propio de la empresa. Único en ella sin distinguir mayúsculas. Opcional.';
COMMENT ON COLUMN public.products.unit IS
  'Texto corto que acompaña a la cantidad: kg, caja, hora. Vacío: no se muestra.';
COMMENT ON COLUMN public.products.repurchase_days IS
  'Días hasta la recompra habitual. Lo usará el recordatorio de recompra; aquí solo se guarda.';
COMMENT ON COLUMN public.products.is_active IS
  'Falso: archivado. No aparece en el cotizador; las cotizaciones ya hechas no cambian.';

CREATE UNIQUE INDEX IF NOT EXISTS products_account_sku
  ON public.products (account_id, lower(sku)) WHERE sku IS NOT NULL;
CREATE INDEX IF NOT EXISTS products_account_list
  ON public.products (account_id, is_active, sort_order, name, id);

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.products FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.products TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.products TO service_role;

DROP POLICY IF EXISTS products_select ON public.products;
-- Cualquier integrante de la empresa: la de su perfil, calculada una vez por
-- consulta. No usa `member_account()` (082), que puede no estar aplicada (D32).
CREATE POLICY products_select ON public.products FOR SELECT TO authenticated
  USING (account_id = (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid())));

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('102', 'supabase/migrations/102_product_catalog.sql')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ############################################################
-- ##  REGISTRO DE APLICACION  (P0-SEC-07)
-- ############################################################

-- Deja constancia de que este bundle se aplicó, para que
-- docs/deploy/check-applied.sql pueda responder "que le falta a este
-- proyecto" sin deducirlo del esquema.
--
-- Una fila por MIGRACION, no por bundle: los bundles se solapan
-- (full-install contiene todas), asi que registrar por archivo haria
-- imposible saber si una migracion concreta esta puesta.
--
-- ON CONFLICT DO NOTHING: reejecutar no duplica filas ni reescribe la
-- fecha. La primera aplicacion es el dato con valor; la repeticion no.
CREATE TABLE IF NOT EXISTS public.schema_release (
  version TEXT PRIMARY KEY,
  bundle TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  applied_by TEXT NOT NULL DEFAULT current_user
);
ALTER TABLE public.schema_release ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.schema_release FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.schema_release TO service_role;

INSERT INTO public.schema_release (version, bundle) VALUES
  ('102', 'docs/deploy/product-catalog.sql')
ON CONFLICT (version) DO NOTHING;
