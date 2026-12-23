-- ============================================================
-- CRM — texto del cierre en el historial al borrar un contacto
-- Migration 108.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/deal-history-text.sql 108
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
-- ##  108_deal_history_contact_text.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 108_deal_history_contact_text
--
-- Al borrar un contacto, el texto libre del cierre de sus negocios (qué se
-- vendió y el detalle del motivo de pérdida) se va con él (094, plan 05).
-- La 094 lo vacía en `deals`; esta lo vacía también en el historial
-- (`deal_transitions.previous`), donde cada cierre, reapertura o deshacer
-- guarda cómo estaba el negocio.
--
--   1. `clear_deal_transition_text`: antes de borrar el contacto, deja a
--      nulo `products_note` y `lost_reason_note` en el historial de sus
--      negocios. El resto del historial no cambia: deshacer y los informes
--      lo siguen usando, y deshacer devuelve el texto vacío, como ya está
--      el negocio.
--
-- Solo actúa sobre contactos que se borren desde ahora. Se aplica ANTES de
-- desplegar; la aplicación no cambia. Necesita la 094. Idempotente.
-- Ejecutar en una transacción.
-- ============================================================

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.clear_deal_transition_text() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Al borrar la empresa entera, el historial cae con ella.
  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE id = OLD.account_id) THEN RETURN OLD; END IF;

  UPDATE public.deal_transitions t
    SET previous = t.previous || jsonb_build_object('products_note', NULL, 'lost_reason_note', NULL)
    WHERE t.account_id = OLD.account_id
      AND t.deal_id IN (
        SELECT d.id FROM public.deals d WHERE d.account_id = OLD.account_id AND d.contact_id = OLD.id
      )
      AND (t.previous ->> 'products_note' IS NOT NULL OR t.previous ->> 'lost_reason_note' IS NOT NULL);
  RETURN OLD;
END;
$$;

CREATE OR REPLACE TRIGGER clear_deal_transition_text BEFORE DELETE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.clear_deal_transition_text();

REVOKE ALL ON FUNCTION public.clear_deal_transition_text() FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------

INSERT INTO public.schema_release (version, bundle)
VALUES ('108', 'supabase/migrations/108_deal_history_contact_text.sql')
ON CONFLICT (version) DO NOTHING;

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
  ('108', 'docs/deploy/deal-history-text.sql')
ON CONFLICT (version) DO NOTHING;
