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
