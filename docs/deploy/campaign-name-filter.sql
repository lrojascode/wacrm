-- ============================================================
-- CRM — filtro de campañas por inicio del nombre
-- Migration 110.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/campaign-name-filter.sql 110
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
-- ##  110_campaign_name_filter.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 110_campaign_name_filter
--
-- Filtro de campañas por el inicio del nombre.
--
--   1. `ad_accounts.campaign_name_prefix`: con qué empiezan las campañas de
--      esa cuenta de Meta que se muestran. Sin valor, se muestran todas.
--   2. `campaign_report` añade `matches_filter` a cada fila. Las campañas
--      manuales y las de otras plataformas siempre coinciden.
--
-- Se aplica ANTES de desplegar; la aplicación anterior ignora la columna y la
-- clave nuevas. No cambia datos existentes. Necesita la 084. Idempotente.
-- Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.ad_accounts ADD COLUMN IF NOT EXISTS campaign_name_prefix text;

ALTER TABLE public.ad_accounts DROP CONSTRAINT IF EXISTS ad_accounts_campaign_name_prefix_check;
ALTER TABLE public.ad_accounts ADD CONSTRAINT ad_accounts_campaign_name_prefix_check CHECK (
  campaign_name_prefix IS NULL
  OR (campaign_name_prefix = btrim(campaign_name_prefix) AND char_length(campaign_name_prefix) BETWEEN 1 AND 60)
);

COMMENT ON COLUMN public.ad_accounts.campaign_name_prefix IS
  'Inicio del nombre de las campañas de Meta que se muestran. Nulo: todas.';

-- La 061 concede la lectura columna a columna.
GRANT SELECT (campaign_name_prefix) ON public.ad_accounts TO authenticated;

-- Igual que en la 084, más `matches_filter`.
CREATE OR REPLACE FUNCTION public.campaign_report(p_since timestamptz, p_until timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT account_id, (p_since AT TIME ZONE time_zone)::date AS first_day, (p_until AT TIME ZONE time_zone)::date AS last_day
    FROM public.report_scope()
  ), spend AS (
    SELECT campaign_id, jsonb_agg(jsonb_build_object('currency', currency, 'value', spend) ORDER BY currency) AS spend,
      sum(impressions) AS impressions, sum(clicks) AS clicks, sum(messaging_started) AS messaging_started
    FROM (
      SELECT m.campaign_id, public.currency_code(m.currency) AS currency, sum(m.spend) AS spend,
        sum(m.impressions) AS impressions, sum(m.clicks) AS clicks, sum(m.messaging_started) AS messaging_started
      FROM me JOIN public.ad_metrics_daily m
        ON m.account_id = me.account_id AND m.date BETWEEN me.first_day AND me.last_day
      GROUP BY 1, 2
    ) by_currency GROUP BY campaign_id
  ), attributed AS MATERIALIZED (
    -- Una sola lectura de cada tabla: los permisos se comprueban fila a fila.
    SELECT k.id, k.source_campaign_id AS external_id, k.created_at
    FROM public.contacts k
    WHERE k.account_id = (SELECT account_id FROM me) AND k.source_campaign_id IS NOT NULL
  ), won AS MATERIALIZED (
    SELECT d.contact_id, public.currency_code(d.currency) AS currency, d.value
    FROM public.deals d
    WHERE d.account_id = (SELECT account_id FROM me) AND d.status = 'won' AND d.closed_at BETWEEN p_since AND p_until
  ), leads AS (
    SELECT external_id, count(*) AS leads FROM attributed
    WHERE created_at BETWEEN p_since AND p_until GROUP BY 1
  ), sales AS (
    SELECT external_id, sum(deals) AS deals,
      jsonb_agg(jsonb_build_object('currency', currency, 'value', value) ORDER BY currency) AS revenue
    FROM (
      SELECT a.external_id, won.currency, count(*) AS deals, sum(won.value) AS value
      FROM won JOIN attributed a ON a.id = won.contact_id
      GROUP BY 1, 2
    ) by_currency GROUP BY external_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name, 'platform', coalesce(a.platform, 'other'),
    'effective_status', c.effective_status, 'currency', public.currency_code(c.currency), 'is_manual', c.is_manual,
    'spend', coalesce(spend.spend, '[]'::jsonb), 'impressions', coalesce(spend.impressions, 0),
    'clicks', coalesce(spend.clicks, 0), 'messaging_started', spend.messaging_started,
    'leads', coalesce(leads.leads, 0), 'deals_won', coalesce(sales.deals, 0),
    'revenue', coalesce(sales.revenue, '[]'::jsonb),
    'matches_filter', a.platform IS DISTINCT FROM 'meta' OR c.is_manual OR a.campaign_name_prefix IS NULL
      OR starts_with(lower(ltrim(c.name)), lower(a.campaign_name_prefix))
  ) ORDER BY c.name, c.id), '[]'::jsonb)
  FROM me JOIN public.ad_campaigns c ON c.account_id = me.account_id
  LEFT JOIN public.ad_accounts a ON a.id = c.ad_account_id
  LEFT JOIN spend ON spend.campaign_id = c.id
  LEFT JOIN leads ON leads.external_id = c.external_id
  LEFT JOIN sales ON sales.external_id = c.external_id;
$$;

REVOKE ALL ON FUNCTION public.campaign_report(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.campaign_report(timestamptz, timestamptz) TO authenticated, service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('110', 'supabase/migrations/110_campaign_name_filter.sql')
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
  ('110', 'docs/deploy/campaign-name-filter.sql')
ON CONFLICT (version) DO NOTHING;
