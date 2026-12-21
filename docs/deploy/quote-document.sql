-- ============================================================
-- CRM — diseño del documento de cotización
-- Migration 106.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/quote-document.sql 106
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
-- ##  106_quote_document.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 106_quote_document
--
-- Diseño del documento de cotización y datos que lo completan:
--   1. `quote_settings`: datos de pago del pie (título, hasta tres columnas),
--      cabecera oscura o clara y color del título.
--   2. `quote_sellers`: el nombre con que cada persona firma como asesor en
--      su empresa. Sin fila vale el nombre de su perfil.
--   3. `quotes`: nombre del cliente y del asesor escritos en el cotizador.
--   4. `set_quote_next_number`: la numeración puede empezar o saltar a un
--      número más alto, nunca volver atrás.
--   5. `prepare_quote` copia todo lo anterior en `doc_settings`.
--
-- Se aplica ANTES de desplegar. La aplicación anterior no lee las columnas
-- nuevas y `prepare_quote` le devuelve lo mismo que antes más claves que
-- ignora. Necesita la 103. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Ajustes del documento
-- ------------------------------------------------------------

ALTER TABLE public.quote_settings
  ADD COLUMN IF NOT EXISTS payment_title text,
  ADD COLUMN IF NOT EXISTS payment_blocks jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS doc_header text NOT NULL DEFAULT 'dark',
  ADD COLUMN IF NOT EXISTS doc_accent text;

ALTER TABLE public.quote_settings
  DROP CONSTRAINT IF EXISTS quote_settings_payment_title,
  DROP CONSTRAINT IF EXISTS quote_settings_payment_blocks,
  DROP CONSTRAINT IF EXISTS quote_settings_doc_header,
  DROP CONSTRAINT IF EXISTS quote_settings_doc_accent;
ALTER TABLE public.quote_settings
  ADD CONSTRAINT quote_settings_payment_title
    CHECK (payment_title IS NULL OR char_length(btrim(payment_title)) BETWEEN 1 AND 80),
  ADD CONSTRAINT quote_settings_payment_blocks
    CHECK (jsonb_typeof(payment_blocks) = 'array' AND jsonb_array_length(payment_blocks) <= 3
           AND octet_length(payment_blocks::text) <= 2000),
  ADD CONSTRAINT quote_settings_doc_header CHECK (doc_header IN ('dark', 'light')),
  ADD CONSTRAINT quote_settings_doc_accent
    CHECK (doc_accent IS NULL OR doc_accent ~ '^#[0-9A-Fa-f]{6}$');

COMMENT ON COLUMN public.quote_settings.payment_blocks IS
  'Columnas del pie con los datos de pago: [{"title": "...", "body": "..."}], hasta 3. El servidor valida cada campo.';
COMMENT ON COLUMN public.quote_settings.doc_header IS
  'Cabecera del documento: dark (fondo oscuro, para logos claros) o light.';
COMMENT ON COLUMN public.quote_settings.doc_accent IS
  'Color del título y del total (#RRGGBB). Nulo: el del tema de la empresa.';

-- ------------------------------------------------------------
-- 2. Nombre de asesor de cada persona
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.quote_sellers (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (
    name = btrim(name) AND char_length(name) BETWEEN 1 AND 60 AND name !~ '[[:cntrl:]]'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, user_id)
);
COMMENT ON TABLE public.quote_sellers IS
  'Nombre con que cada persona firma sus cotizaciones. Sin fila, el de su perfil.';

CREATE INDEX IF NOT EXISTS quote_sellers_user_idx ON public.quote_sellers (user_id);

ALTER TABLE public.quote_sellers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.quote_sellers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.quote_sellers TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.quote_sellers TO service_role;
-- Cada persona lee el suyo, en la empresa de su perfil. Escribe el servidor.
DROP POLICY IF EXISTS quote_sellers_select ON public.quote_sellers;
CREATE POLICY quote_sellers_select ON public.quote_sellers FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid())
         AND account_id = (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid())));

-- ------------------------------------------------------------
-- 3. Nombres escritos en el cotizador
-- ------------------------------------------------------------

ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS customer_name_input text,
  ADD COLUMN IF NOT EXISTS seller_name text;
ALTER TABLE public.quotes
  DROP CONSTRAINT IF EXISTS quotes_customer_name_input,
  DROP CONSTRAINT IF EXISTS quotes_seller_name;
ALTER TABLE public.quotes
  ADD CONSTRAINT quotes_customer_name_input CHECK (customer_name_input IS NULL OR (
    customer_name_input = btrim(customer_name_input)
    AND char_length(customer_name_input) BETWEEN 1 AND 120
    AND customer_name_input !~ '[[:cntrl:]]')),
  ADD CONSTRAINT quotes_seller_name CHECK (seller_name IS NULL OR (
    seller_name = btrim(seller_name) AND char_length(seller_name) BETWEEN 1 AND 60
    AND seller_name !~ '[[:cntrl:]]'));
COMMENT ON COLUMN public.quotes.customer_name_input IS
  'Nombre del cliente escrito en el cotizador. Nulo: el del contacto.';
COMMENT ON COLUMN public.quotes.seller_name IS
  'Asesor escrito en el cotizador. Nulo: el guardado de quien la creó o el de su perfil.';

-- ------------------------------------------------------------
-- 4. Próximo número
-- ------------------------------------------------------------

-- Fija el número que recibirá la próxima cotización. Solo hacia arriba: un
-- número ya usado no se repite. Devuelve el próximo número vigente.
CREATE OR REPLACE FUNCTION public.set_quote_next_number(p_account uuid, p_next bigint)
RETURNS bigint
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_last bigint;
BEGIN
  IF p_next IS NULL OR p_next < 1 OR p_next > 99999999 THEN
    RAISE EXCEPTION 'quote_invalid_number';
  END IF;
  INSERT INTO public.quote_counters (account_id, last_number) VALUES (p_account, 0)
    ON CONFLICT (account_id) DO NOTHING;
  SELECT last_number INTO v_last FROM public.quote_counters
    WHERE account_id = p_account FOR UPDATE;
  IF p_next <= v_last THEN RAISE EXCEPTION 'quote_number_used'; END IF;
  UPDATE public.quote_counters SET last_number = p_next - 1 WHERE account_id = p_account;
  RETURN p_next;
END;
$$;
REVOKE ALL ON FUNCTION public.set_quote_next_number(uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_quote_next_number(uuid, bigint) TO service_role;

-- ------------------------------------------------------------
-- 5. prepare_quote con los datos nuevos
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.prepare_quote(p_account uuid, p_quote uuid, p_locale text)
RETURNS public.quotes
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v public.quotes%ROWTYPE;
  v_settings public.quote_settings%ROWTYPE;
  v_account public.accounts%ROWTYPE;
  v_number bigint;
  v_lines integer;
  v_valid_until timestamptz;
BEGIN
  SELECT * INTO v FROM public.quotes WHERE id = p_quote AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'quote_not_found'; END IF;
  IF v.status NOT IN ('draft', 'issued') THEN RAISE EXCEPTION 'quote_locked'; END IF;
  SELECT count(*) INTO v_lines FROM public.quote_lines WHERE quote_id = p_quote;
  IF v_lines = 0 THEN RAISE EXCEPTION 'quote_empty'; END IF;

  INSERT INTO public.quote_settings (account_id) VALUES (p_account)
    ON CONFLICT (account_id) DO NOTHING;
  SELECT * INTO v_settings FROM public.quote_settings WHERE account_id = p_account;
  SELECT * INTO v_account FROM public.accounts WHERE id = p_account;

  -- Vigencia (D30). Días: hasta el último segundo del último día en la hora de
  -- la empresa. Horas: desde ahora.
  v_valid_until := CASE v.validity_unit
    WHEN 'hours' THEN now() + make_interval(hours => v.validity_amount)
    ELSE (((now() AT TIME ZONE v_account.timezone)::date + v.validity_amount + 1)::timestamp
          AT TIME ZONE v_account.timezone) - interval '1 second'
  END;

  v_number := v.number;
  IF v_number IS NULL THEN
    INSERT INTO public.quote_counters AS c (account_id, last_number) VALUES (p_account, 1)
    ON CONFLICT (account_id) DO UPDATE SET last_number = c.last_number + 1
    RETURNING c.last_number INTO v_number;
  END IF;

  -- El archivo anterior de una cotización todavía sin enviar deja de valer.
  IF v.file_path IS NOT NULL THEN
    INSERT INTO public.background_jobs (account_id, kind, payload)
    VALUES (p_account, 'storage.delete', jsonb_build_object('paths', jsonb_build_array(v.file_path)));
  END IF;

  UPDATE public.quotes SET
    number = v_number,
    status = 'draft',
    issued_at = now(),
    valid_until = v_valid_until,
    customer_name = coalesce(v.customer_name_input,
                    (SELECT left(coalesce(nullif(btrim(k.name), ''), k.phone), 120)
                     FROM public.contacts k WHERE k.id = v.contact_id AND k.account_id = p_account)),
    tax_mode = v_settings.tax_mode,
    tax_label = v_settings.tax_label,
    tax_rate = v_settings.tax_rate,
    doc_settings = jsonb_build_object(
      'business_name', coalesce(nullif(btrim(v_settings.business_name), ''),
                                nullif(btrim(v_account.brand_name), ''), v_account.name),
      'business_details', v_settings.business_details,
      'footer_text', v_settings.footer_text,
      'logo_url', CASE WHEN v_settings.show_logo THEN v_account.logo_url END,
      'theme', v_account.theme,
      'number_prefix', v_settings.number_prefix,
      'seller_name', coalesce(
        v.seller_name,
        (SELECT s.name FROM public.quote_sellers s
         WHERE s.account_id = p_account AND s.user_id = v.created_by),
        (SELECT left(nullif(btrim(p.full_name), ''), 60)
         FROM public.profiles p
         WHERE p.user_id = v.created_by AND p.account_id = p_account)),
      'seller_label', v_settings.seller_label,
      'payment_title', v_settings.payment_title,
      'payment_blocks', v_settings.payment_blocks,
      'doc_header', v_settings.doc_header,
      'doc_accent', v_settings.doc_accent,
      'validity_unit', v.validity_unit,
      'issued_local', to_char(now() AT TIME ZONE v_account.timezone, 'YYYY-MM-DD"T"HH24:MI'),
      'valid_until_local', to_char(v_valid_until AT TIME ZONE v_account.timezone, 'YYYY-MM-DD"T"HH24:MI'),
      'locale', p_locale),
    file_path = NULL, file_bytes = NULL, file_pages = NULL, file_generated_at = NULL,
    file_format = CASE WHEN v_settings.format = 'pdf' OR v_lines > 15 THEN 'pdf' ELSE 'image' END,
    revision = revision + 1,
    updated_at = now()
  WHERE id = p_quote;

  PERFORM public.recalculate_quote(p_quote);
  SELECT * INTO v FROM public.quotes WHERE id = p_quote;
  RETURN v;
END;
$$;

INSERT INTO public.schema_release (version, bundle)
VALUES ('106', 'supabase/migrations/106_quote_document.sql')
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
  ('106', 'docs/deploy/quote-document.sql')
ON CONFLICT (version) DO NOTHING;
