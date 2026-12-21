-- ============================================================
-- CRM — informe de pérdidas
-- Migration 100.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/loss-report.sql 100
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
-- ##  100_loss_report.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 100_loss_report
--
-- Informe de por qué se pierden las ventas, sumado en la base:
--
--   1. `loss_report_facts`: una fila por negocio cerrado en un intervalo, con
--      el motivo, el vendedor, la etapa en que se perdió, el origen, cuándo
--      entró el cliente y cuánto tardó una persona en contestarle.
--   2. `loss_report`: las cifras de un periodo y del anterior, por motivo,
--      vendedor, etapa, origen, anuncio, día y hora de entrada y tiempo de
--      primera respuesta. El día se corta en la zona de la empresa y los
--      importes van por moneda.
--   3. `loss_report_list`: los negocios perdidos que componen una fila.
--
-- Las tres reciben la empresa y solo las ejecuta el servidor, que decide
-- antes qué puede ver cada persona.
--
-- Se aplica ANTES de desplegar. Solo añade: la aplicación anterior no usa
-- nada de esto y sigue igual. Necesita la 084 y la migración de cierre de
-- negocios (`deal_transitions`, `deal_loss_reasons`, `pipeline_stages.role`).
-- Idempotente. Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
  IF to_regclass('public.deal_transitions') IS NULL OR to_regclass('public.deal_loss_reasons') IS NULL THEN
    RAISE EXCEPTION 'Falta la migración de cierre de negocios: aplícala antes que esta';
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 1. Un negocio cerrado sin fecha de cierre no entra en ningún periodo
-- ------------------------------------------------------------

-- Mismo criterio que la 039: la última modificación es la mejor aproximación.
UPDATE public.deals
SET closed_at = coalesce(updated_at, created_at, now())
WHERE status IN ('won', 'lost') AND closed_at IS NULL;

-- ------------------------------------------------------------
-- 2. Una fila por negocio cerrado
-- ------------------------------------------------------------

-- `p_start` incluido, `p_end` excluido. Las columnas `*_key` son las claves de
-- cada desglose; nulas cuando el negocio no entra en él.
CREATE OR REPLACE FUNCTION public.loss_report_facts(
  p_account uuid, p_start timestamptz, p_end timestamptz,
  p_pipeline uuid DEFAULT NULL, p_assignee uuid DEFAULT NULL, p_unassigned boolean DEFAULT false
) RETURNS TABLE (
  deal_id uuid, status text, value numeric, currency text, assigned_to uuid, pipeline_id uuid,
  contact_id uuid, conversation_id uuid, closed_at timestamptz, reason_note text, source text,
  entry_at timestamptz, response_minutes double precision, hours_to_close double precision,
  reason_key text, seller_key text, stage_key text, ad_key text, response_key text, slot_key text
)
LANGUAGE sql STABLE ROWS 500 SET search_path = '' AS $$
  SELECT
    d.id, d.status, d.value, public.currency_code(d.currency), d.assigned_to, d.pipeline_id,
    d.contact_id, chat.id, d.closed_at,
    CASE WHEN d.status = 'lost' THEN d.lost_reason_note END,
    coalesce(k.source, 'no_contact'),
    entry.at,
    extract(epoch FROM reply.at - entry.at)::double precision / 60,
    extract(epoch FROM d.closed_at - entry.at)::double precision / 3600,
    -- Motivo: solo de los perdidos. Un motivo que no es de la empresa no cuenta.
    CASE WHEN d.status = 'lost' THEN coalesce(reason.id::text, 'none') END,
    coalesce(d.assigned_to::text, 'none'),
    -- Etapa en que se perdió: la de antes del cierre.
    CASE WHEN d.status <> 'lost' THEN NULL
      WHEN closing.created_deal THEN 'direct'
      WHEN st.id IS NOT NULL THEN st.id::text
      ELSE 'unknown' END,
    CASE WHEN k.source_campaign_id IS NOT NULL OR k.source_ad_id IS NOT NULL
      THEN coalesce(k.source_campaign_id, '') || '|' || coalesce(k.source_ad_id, '') END,
    CASE WHEN entry.at IS NULL THEN 'na'
      WHEN reply.at IS NULL THEN 'never'
      WHEN reply.at - entry.at < interval '5 minutes' THEN 'm5'
      WHEN reply.at - entry.at < interval '15 minutes' THEN 'm15'
      WHEN reply.at - entry.at < interval '1 hour' THEN 'h1'
      WHEN reply.at - entry.at < interval '4 hours' THEN 'h4'
      WHEN reply.at - entry.at < interval '24 hours' THEN 'h24'
      ELSE 'over' END,
    (extract(isodow FROM entry.at AT TIME ZONE a.timezone)::integer - 1)::text || ':'
      || extract(hour FROM entry.at AT TIME ZONE a.timezone)::integer::text
  FROM public.accounts a
  JOIN public.deals d ON d.account_id = a.id
  LEFT JOIN public.contacts k ON k.id = d.contact_id AND k.account_id = a.id
  -- Una conversación por contacto y empresa (036).
  LEFT JOIN public.conversations chat ON chat.account_id = a.id AND chat.contact_id = d.contact_id
  LEFT JOIN public.deal_loss_reasons reason ON reason.id = d.lost_reason_id AND reason.account_id = a.id
  -- El cierre que lo dejó perdido: guarda cómo estaba antes.
  LEFT JOIN LATERAL (
    SELECT x.created_deal, (x.previous ->> 'stage_id')::uuid AS stage_before
    FROM public.deal_transitions x
    WHERE x.deal_id = d.id AND x.account_id = a.id AND x.action = 'lost' AND x.undone_at IS NULL
    ORDER BY x.created_at DESC LIMIT 1
  ) closing ON d.status = 'lost'
  -- Sin cierre anotado (perdido antes de existir el libro), la etapa donde
  -- quedó, salvo que sea la de Perdidos.
  LEFT JOIN public.pipeline_stages st
    ON st.pipeline_id = d.pipeline_id
    AND st.id = CASE WHEN closing.created_deal IS NULL THEN d.stage_id ELSE closing.stage_before END
    AND (closing.created_deal IS NOT NULL OR st.role IS DISTINCT FROM 'lost')
  -- El cierre anterior del mismo contacto: lo de antes es de otra venta.
  LEFT JOIN LATERAL (
    SELECT max(o.closed_at) AS at
    FROM public.deals o
    WHERE o.account_id = a.id AND o.contact_id = d.contact_id AND o.id <> d.id
      AND o.status IN ('won', 'lost') AND o.closed_at < d.closed_at
  ) earlier ON d.contact_id IS NOT NULL
  -- Entrada: el primer mensaje del cliente de esta venta.
  LEFT JOIN LATERAL (
    SELECT m.created_at AS at
    FROM public.messages m
    WHERE m.conversation_id = chat.id AND m.sender_type = 'customer' AND m.content_type <> 'call'
      AND m.created_at > greatest(coalesce(earlier.at, '-infinity'::timestamptz), d.closed_at - interval '90 days')
      AND m.created_at <= d.closed_at
    ORDER BY m.created_at, m.id LIMIT 1
  ) entry ON chat.id IS NOT NULL
  -- Primera respuesta de una persona. Lo automático no cuenta.
  LEFT JOIN LATERAL (
    SELECT m.created_at AS at
    FROM public.messages m
    WHERE m.conversation_id = chat.id AND m.sender_type = 'agent' AND m.status <> 'failed'
      AND m.created_at > entry.at AND m.created_at <= d.closed_at
    ORDER BY m.created_at, m.id LIMIT 1
  ) reply ON entry.at IS NOT NULL
  WHERE a.id = p_account
    AND d.status IN ('won', 'lost') AND d.closed_at >= p_start AND d.closed_at < p_end
    AND (p_pipeline IS NULL OR d.pipeline_id = p_pipeline)
    AND (p_assignee IS NULL OR d.assigned_to = p_assignee)
    AND (NOT coalesce(p_unassigned, false) OR d.assigned_to IS NULL);
$$;

-- ------------------------------------------------------------
-- 3. Las cifras de un periodo y del anterior
-- ------------------------------------------------------------

-- `p_from` y `p_to` son días del calendario de la empresa, los dos incluidos.
-- El periodo anterior dura lo mismo y termina la víspera de `p_from`.
-- Cada fila de `rows` lleva los perdidos y ganados del periodo y del anterior
-- y el importe perdido por moneda. Los nombres van aparte, en `reasons`,
-- `sellers`, `stages`, `ads` y `pipelines`.
CREATE OR REPLACE FUNCTION public.loss_report(
  p_account uuid, p_from date, p_to date,
  p_pipeline uuid DEFAULT NULL, p_assignee uuid DEFAULT NULL, p_unassigned boolean DEFAULT false
) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH scope AS MATERIALIZED (
    SELECT a.timezone AS time_zone,
      p_from::timestamp AT TIME ZONE a.timezone AS cur_start,
      (p_to + 1)::timestamp AT TIME ZONE a.timezone AS cur_end,
      (p_from - (p_to - p_from + 1))::timestamp AT TIME ZONE a.timezone AS prev_start
    FROM public.accounts a WHERE a.id = p_account
  ), facts AS MATERIALIZED (
    SELECT f.*, f.closed_at >= s.cur_start AS cur
    FROM scope s CROSS JOIN LATERAL
      public.loss_report_facts(p_account, s.prev_start, s.cur_end, p_pipeline, p_assignee, p_unassigned) f
  ), totals AS (
    SELECT f.cur, jsonb_build_object(
      'lost', count(*) FILTER (WHERE f.status = 'lost'),
      'won', count(*) FILTER (WHERE f.status = 'won'),
      'without_reason', count(*) FILTER (WHERE f.reason_key = 'none'),
      'timed', count(*) FILTER (WHERE f.status = 'lost' AND f.hours_to_close IS NOT NULL),
      'avg_hours', avg(f.hours_to_close) FILTER (WHERE f.status = 'lost'),
      'median_hours', percentile_cont(0.5) WITHIN GROUP (ORDER BY f.hours_to_close) FILTER (WHERE f.status = 'lost')
    ) AS figures
    FROM facts f GROUP BY f.cur
  ), money AS (
    SELECT m.cur, jsonb_agg(jsonb_build_object('currency', m.currency, 'value', m.value, 'deals', m.deals)
      ORDER BY m.currency) AS amounts
    FROM (
      SELECT f.cur, f.currency, sum(f.value) AS value, count(*) AS deals
      FROM facts f WHERE f.status = 'lost' AND f.value > 0 GROUP BY 1, 2
    ) m GROUP BY m.cur
  ), cells AS (
    -- Cada negocio, una vez por desglose en el que entra.
    SELECT f.cur, f.status, f.value, f.currency, v.dim, v.key
    FROM facts f CROSS JOIN LATERAL (VALUES
      ('reason', f.reason_key), ('seller', f.seller_key), ('stage', f.stage_key), ('source', f.source),
      ('ad', f.ad_key), ('response', f.response_key), ('slot', f.slot_key)
    ) AS v(dim, key)
    WHERE v.key IS NOT NULL
  ), counted AS (
    SELECT c.dim, c.key,
      count(*) FILTER (WHERE c.cur AND c.status = 'lost') AS lost,
      count(*) FILTER (WHERE c.cur AND c.status = 'won') AS won,
      count(*) FILTER (WHERE NOT c.cur AND c.status = 'lost') AS prev_lost,
      count(*) FILTER (WHERE NOT c.cur AND c.status = 'won') AS prev_won
    FROM cells c GROUP BY 1, 2
  ), valued AS (
    SELECT v.dim, v.key, jsonb_agg(jsonb_build_object('currency', v.currency, 'value', v.value)
      ORDER BY v.currency) AS amounts
    FROM (
      SELECT c.dim, c.key, c.currency, sum(c.value) AS value
      FROM cells c WHERE c.cur AND c.status = 'lost' AND c.value > 0 GROUP BY 1, 2, 3
    ) v GROUP BY 1, 2
  ), listed AS (
    SELECT n.dim, jsonb_agg(jsonb_build_object(
      'key', n.key, 'lost', n.lost, 'won', n.won, 'prev_lost', n.prev_lost, 'prev_won', n.prev_won,
      'lost_value', coalesce(v.amounts, '[]'::jsonb)) ORDER BY n.lost DESC, n.key) AS list
    FROM counted n LEFT JOIN valued v ON v.dim = n.dim AND v.key = n.key
    GROUP BY n.dim
  ), nothing AS (
    SELECT jsonb_build_object('lost', 0, 'won', 0, 'without_reason', 0, 'timed', 0,
      'avg_hours', NULL, 'median_hours', NULL) AS figures
  )
  SELECT jsonb_build_object(
    'time_zone', s.time_zone,
    'from', p_from, 'to', p_to,
    'previous_from', p_from - (p_to - p_from + 1), 'previous_to', p_from - 1,
    'current', coalesce((SELECT t.figures FROM totals t WHERE t.cur), (SELECT figures FROM nothing)),
    'previous', coalesce((SELECT t.figures FROM totals t WHERE NOT t.cur), (SELECT figures FROM nothing)),
    'lost_value', coalesce((SELECT m.amounts FROM money m WHERE m.cur), '[]'::jsonb),
    'previous_lost_value', coalesce((SELECT m.amounts FROM money m WHERE NOT m.cur), '[]'::jsonb),
    'rows', coalesce((SELECT jsonb_object_agg(l.dim, l.list) FROM listed l), '{}'::jsonb),
    'reasons', (SELECT coalesce(jsonb_object_agg(r.id, jsonb_build_object(
        'label', r.label, 'archived', r.archived_at IS NOT NULL)), '{}'::jsonb)
      FROM public.deal_loss_reasons r WHERE r.account_id = p_account),
    'sellers', (SELECT coalesce(jsonb_object_agg(p.id, p.full_name), '{}'::jsonb)
      FROM public.profiles p WHERE p.account_id = p_account),
    'stages', (SELECT coalesce(jsonb_object_agg(st.id, jsonb_build_object(
        'name', st.name, 'pipeline_id', pl.id, 'pipeline', pl.name, 'position', st.position)), '{}'::jsonb)
      FROM public.pipeline_stages st JOIN public.pipelines pl ON pl.id = st.pipeline_id
      WHERE pl.account_id = p_account),
    'pipelines', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', pl.id, 'name', pl.name)
        ORDER BY pl.created_at NULLS LAST, pl.id), '[]'::jsonb)
      FROM public.pipelines pl WHERE pl.account_id = p_account),
    'ads', (SELECT coalesce(jsonb_object_agg(x.key, jsonb_build_object(
        'campaign', (SELECT c.name FROM public.ad_campaigns c
          WHERE c.account_id = p_account AND c.external_id = nullif(split_part(x.key, '|', 1), '')
          ORDER BY c.created_at, c.id LIMIT 1),
        'ad', (SELECT e.ad_name FROM public.ad_entities e
          WHERE e.account_id = p_account AND e.ad_id = nullif(split_part(x.key, '|', 2), '') LIMIT 1))), '{}'::jsonb)
      FROM (SELECT DISTINCT c.key FROM cells c WHERE c.dim = 'ad') x)
  ) FROM scope s;
$$;

-- ------------------------------------------------------------
-- 4. Los negocios perdidos de una fila
-- ------------------------------------------------------------

-- Perdidos del periodo, del más reciente al más antiguo. Sin `p_dim`, todos.
-- `weekday`, `band` (franja de tres horas) y `cell` (día y franja) salen del
-- día y la hora de entrada. El nombre del contacto y el chat solo viajan si el
-- servidor dice que quien pregunta puede verlos.
CREATE OR REPLACE FUNCTION public.loss_report_list(
  p_account uuid, p_from date, p_to date,
  p_pipeline uuid DEFAULT NULL, p_assignee uuid DEFAULT NULL, p_unassigned boolean DEFAULT false,
  p_dim text DEFAULT NULL, p_key text DEFAULT NULL,
  p_with_contact boolean DEFAULT false, p_with_chat boolean DEFAULT false,
  p_limit integer DEFAULT 50, p_offset integer DEFAULT 0
) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH scope AS MATERIALIZED (
    SELECT p_from::timestamp AT TIME ZONE a.timezone AS cur_start,
      (p_to + 1)::timestamp AT TIME ZONE a.timezone AS cur_end
    FROM public.accounts a WHERE a.id = p_account
  ), matched AS MATERIALIZED (
    SELECT f.*
    FROM scope s CROSS JOIN LATERAL
      public.loss_report_facts(p_account, s.cur_start, s.cur_end, p_pipeline, p_assignee, p_unassigned) f
    WHERE f.status = 'lost' AND (p_dim IS NULL OR p_key = CASE p_dim
      WHEN 'reason' THEN f.reason_key
      WHEN 'seller' THEN f.seller_key
      WHEN 'stage' THEN f.stage_key
      WHEN 'source' THEN f.source
      WHEN 'ad' THEN f.ad_key
      WHEN 'response' THEN f.response_key
      WHEN 'slot' THEN f.slot_key
      WHEN 'weekday' THEN split_part(f.slot_key, ':', 1)
      WHEN 'band' THEN (split_part(f.slot_key, ':', 2)::integer / 3)::text
      WHEN 'cell' THEN split_part(f.slot_key, ':', 1) || ':' || (split_part(f.slot_key, ':', 2)::integer / 3)::text
    END)
  ), page AS (
    SELECT * FROM matched m
    ORDER BY m.closed_at DESC, m.deal_id
    LIMIT least(greatest(coalesce(p_limit, 50), 1), 1000) OFFSET greatest(coalesce(p_offset, 0), 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM matched),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'deal_id', g.deal_id, 'title', d.title, 'value', g.value, 'currency', g.currency,
        'closed_at', g.closed_at,
        'reason_key', g.reason_key,
        'reason', (SELECT r.label FROM public.deal_loss_reasons r
          WHERE r.account_id = p_account AND r.id::text = g.reason_key),
        'reason_note', g.reason_note,
        'seller_key', g.seller_key,
        'seller', (SELECT p.full_name FROM public.profiles p WHERE p.account_id = p_account AND p.id = g.assigned_to),
        'pipeline', (SELECT pl.name FROM public.pipelines pl WHERE pl.account_id = p_account AND pl.id = g.pipeline_id),
        'stage_key', g.stage_key,
        'stage', (SELECT st.name FROM public.pipeline_stages st
          WHERE st.pipeline_id = g.pipeline_id AND st.id::text = g.stage_key),
        'source', g.source,
        'ad_key', g.ad_key,
        'campaign', (SELECT c.name FROM public.ad_campaigns c
          WHERE c.account_id = p_account AND c.external_id = nullif(split_part(g.ad_key, '|', 1), '')
          ORDER BY c.created_at, c.id LIMIT 1),
        'ad', (SELECT e.ad_name FROM public.ad_entities e
          WHERE e.account_id = p_account AND e.ad_id = nullif(split_part(g.ad_key, '|', 2), '') LIMIT 1),
        'entry_at', g.entry_at,
        'response_key', g.response_key, 'response_minutes', g.response_minutes,
        'hours_to_close', g.hours_to_close,
        'contact', CASE WHEN p_with_contact THEN (
          SELECT coalesce(nullif(btrim(k.name), ''), k.phone) FROM public.contacts k
          WHERE k.id = g.contact_id AND k.account_id = p_account) END,
        'conversation_id', CASE WHEN p_with_chat THEN g.conversation_id END
      ) ORDER BY g.closed_at DESC, g.deal_id)
      FROM page g JOIN public.deals d ON d.id = g.deal_id AND d.account_id = p_account), '[]'::jsonb)
  ) FROM scope;
$$;

-- ------------------------------------------------------------
-- 5. Permisos: solo el servidor
-- ------------------------------------------------------------

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'loss_report_facts(uuid, timestamptz, timestamptz, uuid, uuid, boolean)',
    'loss_report(uuid, date, date, uuid, uuid, boolean)',
    'loss_report_list(uuid, date, date, uuid, uuid, boolean, text, text, boolean, boolean, integer, integer)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END;
$$;

INSERT INTO public.schema_release (version, bundle)
VALUES ('100', 'supabase/migrations/100_loss_report.sql')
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
  ('100', 'docs/deploy/loss-report.sql')
ON CONFLICT (version) DO NOTHING;
