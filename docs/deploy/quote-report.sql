-- ============================================================
-- CRM — informe de cotizaciones
-- Migration 105.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/quote-report.sql 105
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
-- ##  105_quote_report.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 105_quote_report
--
-- Informe de cotizaciones por vendedor y moneda: enviadas, aceptadas y sus
-- importes entre dos fechas de la empresa. Corre con la sesión de quien
-- pregunta: ve lo que sus permisos le dejan ver.
--
-- Se aplica ANTES de desplegar. Necesita la migración de cotizaciones y la
-- 084. Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

-- Una cotización cuenta como enviada el día de su primer envío y como
-- aceptada el día en que se aceptó, en la zona horaria de la empresa. Las
-- anuladas no cuentan.
CREATE OR REPLACE FUNCTION public.quote_report(p_from date, p_to date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH me AS MATERIALIZED (
    SELECT s.account_id, s.time_zone FROM public.report_scope() s
  ), days AS (
    SELECT q.sent_by, q.currency, q.total, q.status,
      (q.sent_at AT TIME ZONE me.time_zone)::date AS sent_day,
      (q.accepted_at AT TIME ZONE me.time_zone)::date AS accepted_day
    FROM me JOIN public.quotes q ON q.account_id = me.account_id
    WHERE q.sent_at IS NOT NULL AND q.status <> 'voided'
      AND p_to >= p_from AND p_to - p_from <= 366
  ), grouped AS (
    SELECT d.sent_by AS user_id, d.currency,
      count(*) FILTER (WHERE d.sent_day BETWEEN p_from AND p_to) AS sent,
      coalesce(sum(d.total) FILTER (WHERE d.sent_day BETWEEN p_from AND p_to), 0) AS sent_amount,
      count(*) FILTER (WHERE d.status = 'accepted' AND d.accepted_day BETWEEN p_from AND p_to) AS accepted,
      coalesce(sum(d.total) FILTER (
        WHERE d.status = 'accepted' AND d.accepted_day BETWEEN p_from AND p_to), 0) AS accepted_amount
    FROM days d
    GROUP BY d.sent_by, d.currency
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'user_id', g.user_id, 'currency', g.currency,
    'sent', g.sent, 'sent_amount', g.sent_amount,
    'accepted', g.accepted, 'accepted_amount', g.accepted_amount
  ) ORDER BY g.accepted_amount DESC, g.sent DESC, g.user_id), '[]'::jsonb)
  FROM grouped g
  WHERE g.sent > 0 OR g.accepted > 0;
$$;

REVOKE ALL ON FUNCTION public.quote_report(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_report(date, date) TO authenticated, service_role;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('105', 'supabase/migrations/105_quote_report.sql')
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
  ('105', 'docs/deploy/quote-report.sql')
ON CONFLICT (version) DO NOTHING;
