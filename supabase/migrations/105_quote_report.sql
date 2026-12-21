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
