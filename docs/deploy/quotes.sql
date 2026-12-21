-- ============================================================
-- CRM — cotizaciones
-- Migration 103.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/quotes.sql 103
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
-- ##  103_quotes.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 103_quotes
--
-- Cotizaciones armadas desde el chat.
--
--   1. `quote_settings`: ajustes de la empresa (formato, vigencia, pie,
--      impuesto mostrado, quién cambia precios).
--   2. `quote_counters`: último número emitido por empresa.
--   3. `quotes` y `quote_lines`: la cotización y sus líneas. Cada línea copia
--      nombre y precio del producto: cambiar el catálogo no cambia lo enviado.
--   4. Guardar, numerar, enviar y anular: funciones que solo llama el servidor.
--      Los totales se calculan aquí, en decimal exacto.
--   5. Al borrar un chat o un contacto se retiran los archivos de sus
--      cotizaciones y, con el contacto, su nombre y su nota.
--
-- Se aplica ANTES de desplegar; la aplicación anterior no usa nada de esto.
-- Necesita la migración del catálogo (`products`), la 073, la 078, la 082 y la
-- 085. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- ------------------------------------------------------------
-- 1. Ajustes
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.quote_settings (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  format text NOT NULL DEFAULT 'image' CHECK (format IN ('image', 'pdf')),
  validity_unit text NOT NULL DEFAULT 'hours' CHECK (validity_unit IN ('days', 'hours')),
  validity_amount integer NOT NULL DEFAULT 24,
  number_prefix text NOT NULL DEFAULT '' CHECK (number_prefix ~ '^[A-Za-z0-9-]{0,8}$'),
  business_name text CHECK (business_name IS NULL OR char_length(btrim(business_name)) BETWEEN 1 AND 80),
  business_details text CHECK (business_details IS NULL OR char_length(business_details) <= 300),
  footer_text text CHECK (footer_text IS NULL OR char_length(footer_text) <= 400),
  show_logo boolean NOT NULL DEFAULT true,
  tax_mode text NOT NULL DEFAULT 'hidden' CHECK (tax_mode IN ('hidden', 'included')),
  tax_label text NOT NULL DEFAULT '' CHECK (char_length(tax_label) <= 12),
  tax_rate numeric(5,2) NOT NULL DEFAULT 0 CHECK (tax_rate >= 0 AND tax_rate <= 100),
  price_edit_min_role public.account_role_enum NOT NULL DEFAULT 'supervisor'
    CHECK (price_edit_min_role <> 'viewer'),
  max_discount_percent numeric(5,2) NOT NULL DEFAULT 0
    CHECK (max_discount_percent >= 0 AND max_discount_percent <= 100),
  caption_template text CHECK (caption_template IS NULL OR char_length(caption_template) <= 600),
  seller_label text CHECK (seller_label IS NULL OR (
    seller_label = btrim(seller_label) AND char_length(seller_label) BETWEEN 1 AND 20
    AND seller_label !~ '[[:cntrl:]]')),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT quote_settings_tax CHECK (tax_mode = 'hidden' OR (btrim(tax_label) <> '' AND tax_rate > 0)),
  CONSTRAINT quote_settings_validity CHECK (
    (validity_unit = 'days' AND validity_amount BETWEEN 1 AND 365)
    OR (validity_unit = 'hours' AND validity_amount BETWEEN 1 AND 720))
);

COMMENT ON TABLE public.quote_settings IS
  'Ajustes de cotización de la empresa. Sin fila valen los valores por defecto de las columnas.';
COMMENT ON COLUMN public.quote_settings.price_edit_min_role IS
  'Rol más bajo que cambia precios, añade líneas libres y descuenta sin tope.';
COMMENT ON COLUMN public.quote_settings.max_discount_percent IS
  'Descuento global máximo para quien no llega a `price_edit_min_role`. 0: ninguno.';
COMMENT ON COLUMN public.quote_settings.tax_mode IS
  '`included`: el documento añade «Incluye <tax_label> (<tax_rate> %)». El total no cambia.';
COMMENT ON COLUMN public.quote_settings.validity_unit IS
  'Unidad de la vigencia por defecto: days (1-365) u hours (1-720), con `validity_amount`. Por defecto, 24 horas (A4).';
COMMENT ON COLUMN public.quote_settings.seller_label IS
  'Etiqueta del documento junto al nombre de quien emite. Nula: la del idioma («Asesor»).';

ALTER TABLE public.quote_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.quote_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.quote_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.quote_settings TO service_role;
DROP POLICY IF EXISTS quote_settings_select ON public.quote_settings;
CREATE POLICY quote_settings_select ON public.quote_settings FOR SELECT TO authenticated
  USING (account_id = (SELECT p.account_id FROM public.profiles p WHERE p.user_id = (SELECT auth.uid())));

-- ------------------------------------------------------------
-- 2. Numeración
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.quote_counters (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  last_number bigint NOT NULL DEFAULT 0 CHECK (last_number >= 0)
);
COMMENT ON TABLE public.quote_counters IS
  'Último número de cotización emitido por empresa. Solo lo toca `prepare_quote`.';
ALTER TABLE public.quote_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.quote_counters FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.quote_counters TO service_role;

-- ------------------------------------------------------------
-- 3. Cotizaciones y líneas
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  number bigint CHECK (number IS NULL OR number > 0),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'issued', 'sent', 'accepted', 'voided')),
  revision integer NOT NULL DEFAULT 0,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  conversation_id uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  deal_id uuid REFERENCES public.deals(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  customer_name text CHECK (customer_name IS NULL OR char_length(customer_name) <= 120),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  discount_type text NOT NULL DEFAULT 'none' CHECK (discount_type IN ('none', 'percent', 'amount')),
  discount_value numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
  subtotal numeric(12,2) NOT NULL DEFAULT 0,
  discount_total numeric(12,2) NOT NULL DEFAULT 0,
  total numeric(12,2) NOT NULL DEFAULT 0,
  tax_mode text NOT NULL DEFAULT 'hidden' CHECK (tax_mode IN ('hidden', 'included')),
  tax_label text NOT NULL DEFAULT '',
  tax_rate numeric(5,2) NOT NULL DEFAULT 0,
  tax_amount numeric(12,2) NOT NULL DEFAULT 0,
  validity_unit text NOT NULL DEFAULT 'hours' CHECK (validity_unit IN ('days', 'hours')),
  validity_amount integer NOT NULL DEFAULT 24,
  valid_until timestamptz,
  doc_settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  file_path text,
  file_format text CHECK (file_format IS NULL OR file_format IN ('image', 'pdf')),
  file_bytes integer,
  file_pages integer,
  file_generated_at timestamptz,
  issued_at timestamptz,
  sent_at timestamptz,
  sent_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  last_sent_at timestamptz,
  send_count integer NOT NULL DEFAULT 0,
  last_message_id uuid,
  accepted_at timestamptz,
  accepted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  voided_at timestamptz,
  voided_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  void_reason text CHECK (void_reason IS NULL OR char_length(void_reason) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT quotes_percent_range CHECK (discount_type <> 'percent' OR discount_value <= 100),
  CONSTRAINT quotes_numbered_once_out_of_draft CHECK (status = 'draft' OR number IS NOT NULL),
  CONSTRAINT quotes_file_when_issued CHECK (status <> 'issued' OR file_path IS NOT NULL),
  CONSTRAINT quotes_validity CHECK (
    (validity_unit = 'days' AND validity_amount BETWEEN 1 AND 365)
    OR (validity_unit = 'hours' AND validity_amount BETWEEN 1 AND 720))
);

COMMENT ON TABLE public.quotes IS
  'Cotización de una empresa. La lee quien ve conversaciones; la escribe el servidor.';
COMMENT ON COLUMN public.quotes.number IS
  'Correlativo por empresa, sin huecos. Nulo hasta la primera vista previa. Con número no se borra: se anula.';
COMMENT ON COLUMN public.quotes.status IS
  'draft: editable. issued: con número y archivo, sin enviar. sent: enviada, ya no cambia. accepted. voided. «Vencida» no se guarda: es sent con valid_until (un instante) ya pasado.';
COMMENT ON COLUMN public.quotes.valid_until IS
  'Último instante en que vale. Días: el último segundo del último día en la hora de la empresa. Horas: emisión + horas. Lo fija `prepare_quote`.';
COMMENT ON COLUMN public.quotes.revision IS
  'Sube en cada guardado. El archivo solo se adjunta si no cambió entre tanto.';
COMMENT ON COLUMN public.quotes.doc_settings IS
  'Copia, al numerar, de lo que el documento toma de la empresa (nombre, datos, pie, logotipo, color, prefijo, idioma, etiqueta y nombre de quien atiende) y las fechas ya en la hora de la empresa.';
COMMENT ON COLUMN public.quotes.file_path IS
  'Nombre del objeto en el bucket `chat-media`. Nulo si no hay archivo vigente.';
COMMENT ON COLUMN public.quotes.last_message_id IS
  'Id en `messages` del último envío. Sin clave ajena: el mensaje puede borrarse con su chat.';

CREATE UNIQUE INDEX IF NOT EXISTS quotes_account_number
  ON public.quotes (account_id, number) WHERE number IS NOT NULL;
CREATE INDEX IF NOT EXISTS quotes_contact ON public.quotes (account_id, contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS quotes_conversation ON public.quotes (conversation_id);
CREATE INDEX IF NOT EXISTS quotes_deal ON public.quotes (deal_id);
CREATE INDEX IF NOT EXISTS quotes_sent ON public.quotes (account_id, sent_at) WHERE sent_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.quote_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  quote_id uuid NOT NULL REFERENCES public.quotes(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position BETWEEN 0 AND 59),
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  sku text,
  description text CHECK (description IS NULL OR char_length(description) <= 300),
  unit text NOT NULL DEFAULT '' CHECK (char_length(unit) <= 20),
  quantity numeric(9,3) NOT NULL CHECK (quantity > 0),
  list_price numeric(12,2) CHECK (list_price IS NULL OR list_price >= 0),
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  line_total numeric(12,2) NOT NULL DEFAULT 0,
  UNIQUE (quote_id, position)
);

COMMENT ON TABLE public.quote_lines IS
  'Líneas de una cotización. `name`, `sku`, `description`, `unit` y `list_price` son copia del producto al guardar.';
COMMENT ON COLUMN public.quote_lines.list_price IS
  'Precio de catálogo en el momento de guardar. Nulo en una línea libre.';
COMMENT ON COLUMN public.quote_lines.unit_price IS
  'Precio cobrado por unidad. Distinto de `list_price` solo si lo cambió quien puede.';

ALTER TABLE public.quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quote_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.quotes, public.quote_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.quotes, public.quote_lines TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.quotes, public.quote_lines TO service_role;

DROP POLICY IF EXISTS quotes_select ON public.quotes;
CREATE POLICY quotes_select ON public.quotes FOR SELECT TO authenticated
  USING (account_id = (SELECT public.permitted_account('conversations.read')));
DROP POLICY IF EXISTS quote_lines_select ON public.quote_lines;
CREATE POLICY quote_lines_select ON public.quote_lines FOR SELECT TO authenticated
  USING (account_id = (SELECT public.permitted_account('conversations.read')));

-- Contacto, chat y autor son de la misma empresa (misma regla que la 073).
CREATE OR REPLACE TRIGGER enforce_same_account
  BEFORE INSERT OR UPDATE OF account_id, contact_id, conversation_id, created_by ON public.quotes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_account(
    'account_id', 'contact_id:contact', 'conversation_id:conversation', 'created_by:user');

-- ------------------------------------------------------------
-- 4. Funciones
-- ------------------------------------------------------------

-- Decimales con que se cobra en una moneda: 0 o 2. Las de tres decimales se
-- tratan como de dos.
CREATE OR REPLACE FUNCTION public.currency_decimals(p_currency text) RETURNS integer
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT CASE WHEN upper(btrim(p_currency)) = ANY (ARRAY[
    'BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'
  ]) THEN 0 ELSE 2 END;
$$;

-- Si esta persona puede cambiar precios en esta empresa.
CREATE OR REPLACE FUNCTION public.quote_can_edit_prices(p_account uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce((
    SELECT public.account_role_rank(p.account_role) >= public.account_role_rank(coalesce(
      (SELECT s.price_edit_min_role FROM public.quote_settings s WHERE s.account_id = p_account),
      'supervisor'::public.account_role_enum))
    FROM public.profiles p
    WHERE p.user_id = p_user AND p.account_id = p_account
  ), false);
$$;

-- Totales de una cotización. Única fórmula; la aplicación solo la imita para
-- pintar mientras se escribe (src/lib/quotes/totals.ts).
--   línea     = redondeo(cantidad × precio)
--   subtotal  = suma de líneas
--   descuento = redondeo(subtotal × % / 100), o el importe sin pasar del subtotal
--   total     = subtotal − descuento
--   impuesto  = total − redondeo(total / (1 + tasa / 100)), solo informativo
-- El redondeo es al decimal de la moneda y la mitad sube.
CREATE OR REPLACE FUNCTION public.recalculate_quote(p_quote uuid) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v public.quotes%ROWTYPE;
  d integer;
  v_subtotal numeric;
  v_discount numeric;
  v_total numeric;
BEGIN
  SELECT * INTO v FROM public.quotes WHERE id = p_quote FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'quote_not_found'; END IF;
  d := public.currency_decimals(v.currency);

  IF EXISTS (SELECT 1 FROM public.quote_lines
             WHERE quote_id = p_quote AND round(quantity * unit_price, d) > 9999999999.99) THEN
    RAISE EXCEPTION 'quote_total_too_large';
  END IF;
  UPDATE public.quote_lines SET line_total = round(quantity * unit_price, d) WHERE quote_id = p_quote;
  SELECT coalesce(sum(line_total), 0) INTO v_subtotal FROM public.quote_lines WHERE quote_id = p_quote;
  IF v_subtotal > 9999999999.99 THEN RAISE EXCEPTION 'quote_total_too_large'; END IF;

  v_discount := CASE v.discount_type
    WHEN 'percent' THEN round(v_subtotal * v.discount_value / 100, d)
    WHEN 'amount' THEN least(round(v.discount_value, d), v_subtotal)
    ELSE 0 END;
  v_total := v_subtotal - v_discount;

  UPDATE public.quotes SET
    subtotal = v_subtotal,
    discount_total = v_discount,
    total = v_total,
    tax_amount = CASE WHEN tax_mode = 'included'
      THEN v_total - round(v_total / (1 + tax_rate / 100), d) ELSE 0 END
  WHERE id = p_quote;
END;
$$;

-- Crea un borrador (p_quote nulo) o sustituye el contenido de uno que todavía
-- no se envió. Devuelve su id. Todo o nada.
--
-- p_payload: { contact_id, conversation_id, note, discount_type,
--   discount_value, validity_unit, validity_amount,
--   lines: [{ product_id | null, quantity, unit_price | null,
--             name, description, unit }] }
-- De una línea de catálogo solo se leen product_id, quantity y unit_price: lo
-- demás se copia del producto. De una línea libre (product_id nulo) se leen
-- todos.
CREATE OR REPLACE FUNCTION public.save_quote_draft(
  p_account uuid, p_user uuid, p_quote uuid, p_payload jsonb
) RETURNS uuid
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_quote public.quotes%ROWTYPE;
  v_settings public.quote_settings%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_can_edit boolean := public.quote_can_edit_prices(p_account, p_user);
  v_decimals integer;
  v_contact uuid := nullif(p_payload ->> 'contact_id', '')::uuid;
  v_conversation uuid := nullif(p_payload ->> 'conversation_id', '')::uuid;
  v_note text := nullif(btrim(coalesce(p_payload ->> 'note', '')), '');
  v_discount_type text := coalesce(p_payload ->> 'discount_type', 'none');
  v_discount_value numeric := coalesce((p_payload ->> 'discount_value')::numeric, 0);
  v_validity_unit text;
  v_validity_amount integer;
  v_lines jsonb := coalesce(p_payload -> 'lines', '[]'::jsonb);
  v_old jsonb;
  v_line jsonb;
  v_prev jsonb;
  v_position integer := 0;
  v_product_id uuid;
  v_qty numeric;
  v_price numeric;
  v_list numeric;
  v_name text;
  v_sku text;
  v_description text;
  v_unit text;
  v_kept_product uuid;
  v_cap numeric;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE user_id = p_user AND account_id = p_account) THEN
    RAISE EXCEPTION 'quote_forbidden';
  END IF;
  IF jsonb_typeof(v_lines) <> 'array' OR jsonb_array_length(v_lines) > 60 THEN
    RAISE EXCEPTION 'quote_too_many_lines';
  END IF;
  IF v_discount_type NOT IN ('none', 'percent', 'amount') OR v_discount_value < 0
     OR v_discount_value > 9999999999.99
     OR (v_discount_type = 'percent' AND v_discount_value > 100) THEN
    RAISE EXCEPTION 'quote_invalid_discount';
  END IF;
  IF v_discount_type = 'none' THEN v_discount_value := 0; END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 500 THEN RAISE EXCEPTION 'quote_invalid_note'; END IF;

  INSERT INTO public.quote_settings (account_id) VALUES (p_account)
    ON CONFLICT (account_id) DO NOTHING;
  SELECT * INTO v_settings FROM public.quote_settings WHERE account_id = p_account;

  -- Vigencia: las dos claves juntas, o ninguna (se toman los ajustes).
  IF (p_payload ? 'validity_unit') <> (p_payload ? 'validity_amount') THEN
    RAISE EXCEPTION 'quote_invalid_validity';
  END IF;
  v_validity_unit := coalesce(p_payload ->> 'validity_unit', v_settings.validity_unit);
  IF coalesce(p_payload ->> 'validity_amount', '') !~ '^[0-9]{1,4}$' AND p_payload ? 'validity_amount' THEN
    RAISE EXCEPTION 'quote_invalid_validity';
  END IF;
  v_validity_amount := coalesce((p_payload ->> 'validity_amount')::integer, v_settings.validity_amount);
  IF v_validity_unit NOT IN ('days', 'hours')
     OR (v_validity_unit = 'days' AND v_validity_amount NOT BETWEEN 1 AND 365)
     OR (v_validity_unit = 'hours' AND v_validity_amount NOT BETWEEN 1 AND 720) THEN
    RAISE EXCEPTION 'quote_invalid_validity';
  END IF;

  IF p_quote IS NULL THEN
    IF v_contact IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.contacts WHERE id = v_contact AND account_id = p_account) THEN
      RAISE EXCEPTION 'quote_contact_not_found';
    END IF;
    INSERT INTO public.quotes (account_id, contact_id, created_by, currency, validity_unit, validity_amount)
    SELECT p_account, v_contact, p_user, a.default_currency, v_validity_unit, v_validity_amount
    FROM public.accounts a WHERE a.id = p_account
    RETURNING * INTO v_quote;
  ELSE
    SELECT * INTO v_quote FROM public.quotes WHERE id = p_quote AND account_id = p_account FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'quote_not_found'; END IF;
    IF v_quote.status NOT IN ('draft', 'issued') THEN RAISE EXCEPTION 'quote_locked'; END IF;
  END IF;

  IF v_conversation IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.conversations c
    WHERE c.id = v_conversation AND c.account_id = p_account AND c.contact_id = v_quote.contact_id) THEN
    RAISE EXCEPTION 'quote_conversation_not_found';
  END IF;

  v_decimals := public.currency_decimals(v_quote.currency);
  SELECT coalesce(jsonb_agg(to_jsonb(l)), '[]'::jsonb) INTO v_old
    FROM public.quote_lines l WHERE l.quote_id = v_quote.id;
  DELETE FROM public.quote_lines WHERE quote_id = v_quote.id;

  FOR v_line IN SELECT value FROM jsonb_array_elements(v_lines) LOOP
    v_qty := (v_line ->> 'quantity')::numeric;
    IF v_qty IS NULL OR v_qty <= 0 OR v_qty > 999999.999 OR v_qty <> round(v_qty, 3) THEN
      RAISE EXCEPTION 'quote_invalid_quantity';
    END IF;
    v_product_id := nullif(v_line ->> 'product_id', '')::uuid;
    v_price := (v_line ->> 'unit_price')::numeric;

    IF v_product_id IS NOT NULL THEN
      -- La misma línea tal como estaba guardada, si estaba.
      SELECT o.value INTO v_prev FROM jsonb_array_elements(v_old) o
        WHERE o.value ->> 'product_id' = v_product_id::text LIMIT 1;
      SELECT * INTO v_product FROM public.products
        WHERE id = v_product_id AND account_id = p_account AND is_active;
      IF FOUND THEN
        IF v_product.currency <> v_quote.currency THEN RAISE EXCEPTION 'quote_currency_mismatch'; END IF;
        v_kept_product := v_product.id;
        v_name := v_product.name;
        v_sku := v_product.sku;
        v_description := v_product.description;
        v_unit := v_product.unit;
        v_list := v_product.unit_price;
        v_price := coalesce(v_price, v_list);
        IF NOT v_can_edit AND v_price <> v_list
           AND (v_prev IS NULL OR v_price <> (v_prev ->> 'unit_price')::numeric) THEN
          RAISE EXCEPTION 'quote_price_locked';
        END IF;
      ELSE
        -- Archivado o borrado después de añadirlo: se conserva la copia.
        IF v_prev IS NULL THEN RAISE EXCEPTION 'quote_product_unavailable'; END IF;
        SELECT id INTO v_kept_product FROM public.products
          WHERE id = v_product_id AND account_id = p_account;
        v_name := v_prev ->> 'name';
        v_sku := v_prev ->> 'sku';
        v_description := v_prev ->> 'description';
        v_unit := coalesce(v_prev ->> 'unit', '');
        v_list := (v_prev ->> 'list_price')::numeric;
        v_price := coalesce(v_price, (v_prev ->> 'unit_price')::numeric);
        IF NOT v_can_edit AND v_price <> (v_prev ->> 'unit_price')::numeric THEN
          RAISE EXCEPTION 'quote_price_locked';
        END IF;
      END IF;
    ELSE
      v_kept_product := NULL;
      v_name := btrim(coalesce(v_line ->> 'name', ''));
      v_sku := NULL;
      v_description := nullif(btrim(coalesce(v_line ->> 'description', '')), '');
      v_unit := btrim(coalesce(v_line ->> 'unit', ''));
      v_list := NULL;
      IF v_price IS NULL OR v_name = '' OR char_length(v_name) > 120
         OR char_length(coalesce(v_description, '')) > 300 OR char_length(v_unit) > 20 THEN
        RAISE EXCEPTION 'quote_invalid_line';
      END IF;
      -- Una línea libre es un precio libre: la pone quien puede, o ya estaba.
      IF NOT v_can_edit AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_old) o
        WHERE o.value ->> 'product_id' IS NULL AND o.value ->> 'name' = v_name
          AND (o.value ->> 'unit_price')::numeric = v_price) THEN
        RAISE EXCEPTION 'quote_price_locked';
      END IF;
    END IF;

    IF v_price < 0 OR v_price > 9999999999.99 OR v_price <> round(v_price, v_decimals) THEN
      RAISE EXCEPTION 'quote_invalid_price';
    END IF;

    INSERT INTO public.quote_lines
      (account_id, quote_id, position, product_id, name, sku, description, unit, quantity, list_price, unit_price)
    VALUES
      (p_account, v_quote.id, v_position, v_kept_product, v_name, v_sku, v_description, v_unit, v_qty, v_list, v_price);
    v_position := v_position + 1;
  END LOOP;

  -- El archivo anterior, si lo había, ya no corresponde: nunca se envió
  -- (estado draft o issued), así que se retira de Storage.
  IF v_quote.file_path IS NOT NULL THEN
    INSERT INTO public.background_jobs (account_id, kind, payload)
    VALUES (p_account, 'storage.delete', jsonb_build_object('paths', jsonb_build_array(v_quote.file_path)));
  END IF;

  UPDATE public.quotes SET
    conversation_id = coalesce(v_conversation, conversation_id),
    note = v_note,
    discount_type = v_discount_type,
    discount_value = v_discount_value,
    validity_unit = v_validity_unit,
    validity_amount = v_validity_amount,
    tax_mode = v_settings.tax_mode,
    tax_label = v_settings.tax_label,
    tax_rate = v_settings.tax_rate,
    status = 'draft',
    file_path = NULL, file_format = NULL, file_bytes = NULL, file_pages = NULL, file_generated_at = NULL,
    revision = revision + 1,
    updated_at = now()
  WHERE id = v_quote.id;

  PERFORM public.recalculate_quote(v_quote.id);

  -- Tope de descuento de quien no cambia precios. No se le exige a un
  -- descuento que ya estaba guardado y no toca.
  IF NOT v_can_edit AND v_discount_type <> 'none'
     AND NOT (p_quote IS NOT NULL AND v_discount_type = v_quote.discount_type
              AND v_discount_value = v_quote.discount_value) THEN
    SELECT round(q.subtotal * v_settings.max_discount_percent / 100, v_decimals) INTO v_cap
      FROM public.quotes q WHERE q.id = v_quote.id;
    IF (SELECT q.discount_total FROM public.quotes q WHERE q.id = v_quote.id) > v_cap THEN
      RAISE EXCEPTION 'quote_discount_limit';
    END IF;
  END IF;

  RETURN v_quote.id;
END;
$$;

-- Deja la cotización lista para generar su archivo: le da número si no lo
-- tiene, fija fecha, vigencia, nombre del cliente y la copia de los ajustes
-- de la empresa, y recalcula. No cambia el estado: lo hace el servidor al
-- adjuntar el archivo (`revision` dice si entre tanto se editó).
--
-- Dos personas a la vez esperan turno en la fila del contador: nunca reciben
-- el mismo número, y si la transacción falla el número no se consume.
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
    customer_name = (SELECT left(coalesce(nullif(btrim(k.name), ''), k.phone), 120)
                     FROM public.contacts k WHERE k.id = v.contact_id AND k.account_id = p_account),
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
      'seller_name', (SELECT left(nullif(btrim(p.full_name), ''), 60)
                      FROM public.profiles p
                      WHERE p.user_id = v.created_by AND p.account_id = p_account),
      'seller_label', v_settings.seller_label,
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

-- Anota un envío que Meta ya aceptó. La primera vez pasa a `sent` y enlaza
-- el negocio abierto más reciente del contacto, si lo hay.
CREATE OR REPLACE FUNCTION public.mark_quote_sent(
  p_account uuid, p_quote uuid, p_user uuid, p_message uuid
) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Repetir el aviso del mismo mensaje no cuenta dos envíos.
  IF EXISTS (SELECT 1 FROM public.quotes
             WHERE id = p_quote AND account_id = p_account AND last_message_id = p_message) THEN
    RETURN;
  END IF;
  UPDATE public.quotes q SET
    status = CASE WHEN q.status = 'issued' THEN 'sent' ELSE q.status END,
    sent_at = coalesce(q.sent_at, now()),
    sent_by = coalesce(q.sent_by, p_user),
    last_sent_at = now(),
    send_count = q.send_count + 1,
    last_message_id = p_message,
    deal_id = coalesce(q.deal_id, (
      SELECT d.id FROM public.deals d
      WHERE d.account_id = p_account AND d.contact_id = q.contact_id
        AND coalesce(d.status, 'open') NOT IN ('won', 'lost')
      ORDER BY d.updated_at DESC NULLS LAST, d.id LIMIT 1)),
    updated_at = now()
  WHERE q.id = p_quote AND q.account_id = p_account AND q.status IN ('issued', 'sent', 'accepted');
  IF NOT FOUND THEN RAISE EXCEPTION 'quote_not_sendable'; END IF;
END;
$$;

-- Anula. Un borrador sin número no se anula: se borra. Una aceptada se
-- des-acepta primero (así el negocio vuelve a cuadrar).
CREATE OR REPLACE FUNCTION public.void_quote(
  p_account uuid, p_quote uuid, p_user uuid, p_reason text
) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v public.quotes%ROWTYPE;
BEGIN
  SELECT * INTO v FROM public.quotes WHERE id = p_quote AND account_id = p_account FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'quote_not_found'; END IF;
  IF v.status = 'voided' THEN RETURN; END IF;
  IF v.status = 'accepted' THEN RAISE EXCEPTION 'quote_accepted'; END IF;
  IF v.number IS NULL THEN RAISE EXCEPTION 'quote_not_numbered'; END IF;
  UPDATE public.quotes SET status = 'voided', voided_at = now(), voided_by = p_user,
    void_reason = nullif(left(btrim(coalesce(p_reason, '')), 200), ''),
    revision = revision + 1, updated_at = now()
  WHERE id = p_quote;
END;
$$;

-- ------------------------------------------------------------
-- 5. Ciclo de los datos
-- ------------------------------------------------------------

-- Al borrar un chat o un contacto: los archivos de sus cotizaciones salen de
-- Storage (el mismo trabajo que usa la 085) y la cotización se queda sin
-- archivo. Con el contacto se van además su nombre y la nota. Quedan número,
-- importes y fechas: la numeración no pierde filas.
CREATE OR REPLACE FUNCTION public.release_quote_files() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_by_contact boolean := TG_TABLE_NAME = 'contacts';
BEGIN
  -- Si se borra la empresa entera, todo se va con ella.
  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = OLD.account_id) THEN RETURN OLD; END IF;

  INSERT INTO public.background_jobs (account_id, kind, payload)
  SELECT OLD.account_id, 'storage.delete', jsonb_build_object('paths', jsonb_agg(path))
  FROM (
    SELECT q.file_path AS path, (row_number() OVER (ORDER BY q.file_path) - 1) / 100 AS batch
    FROM public.quotes q
    WHERE q.account_id = OLD.account_id AND q.file_path IS NOT NULL
      AND ((v_by_contact AND q.contact_id = OLD.id) OR (NOT v_by_contact AND q.conversation_id = OLD.id))
  ) AS files
  GROUP BY batch;

  UPDATE public.quotes q SET
    file_path = NULL, file_bytes = NULL, file_pages = NULL, file_generated_at = NULL,
    status = CASE WHEN q.status = 'issued' THEN 'draft' ELSE q.status END,
    customer_name = CASE WHEN v_by_contact THEN NULL ELSE q.customer_name END,
    note = CASE WHEN v_by_contact THEN NULL ELSE q.note END,
    updated_at = now()
  WHERE q.account_id = OLD.account_id
    AND ((v_by_contact AND q.contact_id = OLD.id) OR (NOT v_by_contact AND q.conversation_id = OLD.id))
    AND (q.file_path IS NOT NULL OR (v_by_contact AND (q.customer_name IS NOT NULL OR q.note IS NOT NULL)));
  RETURN OLD;
END;
$$;

CREATE OR REPLACE TRIGGER release_quote_files
  BEFORE DELETE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.release_quote_files();
CREATE OR REPLACE TRIGGER release_quote_files
  BEFORE DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.release_quote_files();

-- ------------------------------------------------------------
-- Permisos: solo el servidor
-- ------------------------------------------------------------

REVOKE ALL ON FUNCTION public.currency_decimals(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.quote_can_edit_prices(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.recalculate_quote(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_quote_draft(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prepare_quote(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_quote_sent(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.void_quote(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_quote_files() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.currency_decimals(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.quote_can_edit_prices(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.recalculate_quote(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_quote_draft(uuid, uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.prepare_quote(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_quote_sent(uuid, uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.void_quote(uuid, uuid, uuid, text) TO service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('103', 'supabase/migrations/103_quotes.sql')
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
  ('103', 'docs/deploy/quotes.sql')
ON CONFLICT (version) DO NOTHING;
