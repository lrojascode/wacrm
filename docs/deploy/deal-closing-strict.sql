-- ============================================================
-- CRM — cierre de negocios, protección
-- Migration 096.
--
-- GENERATED FILE — do not edit. Regenerate with:
--   ./scripts/deploy/bundle-migrations.sh docs/deploy/deal-closing-strict.sql 096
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
-- ##  096_deal_closing_strict.sql
-- ############################################################

BEGIN;
-- ============================================================
-- 096_deal_closing_strict
--
-- Un negocio se cierra, se reabre y cambia de monto una vez cerrado solo por
-- las funciones del servidor de la 094. Desde una sesión de navegador:
--
--   - no cambian `status`, `closed_at` ni los datos del cierre;
--   - un negocio cerrado no cambia de monto, moneda, etapa ni embudo;
--   - un negocio abierto no entra en una etapa de Ganados o Perdidos.
--
-- Título, notas, contacto, responsable y fecha estimada se siguen editando.
-- El servidor y el SQL de mantenimiento no tienen sesión y no se limitan.
--
-- CUÁNDO: DESPUÉS de desplegar la versión que cierra por el servidor. Las
-- pestañas abiertas con la versión anterior dejan de poder cerrar negocios
-- hasta que recargan. Necesita la 094. Idempotente. Ejecutar en una
-- transacción.
--
-- Vuelta atrás, en caliente:
--   DROP TRIGGER IF EXISTS guard_deal_writes ON public.deals;
-- ============================================================

SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
  IF to_regclass('public.deal_transitions') IS NULL THEN
    RAISE EXCEPTION 'La 096 necesita la 094 (cierre de negocios) aplicada antes.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_deal_writes() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_role text;
BEGIN
  -- El servidor, y los disparadores que limpian al borrar un contacto.
  IF (SELECT auth.uid()) IS NULL OR current_setting('wacrm.deal_guard', true) = 'off' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF coalesce(NEW.status, 'open') <> 'open' OR NEW.closed_at IS NOT NULL OR NEW.lost_reason_id IS NOT NULL
      OR NEW.lost_reason_note IS NOT NULL OR NEW.products_note IS NOT NULL OR NEW.closed_by IS NOT NULL
      OR NEW.is_new_customer IS NOT NULL
    THEN
      RAISE EXCEPTION 'A deal is closed through the server' USING ERRCODE = '42501';
    END IF;
  ELSE
    IF NEW.status IS DISTINCT FROM OLD.status OR NEW.closed_at IS DISTINCT FROM OLD.closed_at
      OR NEW.lost_reason_id IS DISTINCT FROM OLD.lost_reason_id
      OR NEW.lost_reason_note IS DISTINCT FROM OLD.lost_reason_note
      OR NEW.products_note IS DISTINCT FROM OLD.products_note
      OR NEW.closed_by IS DISTINCT FROM OLD.closed_by
      OR NEW.is_new_customer IS DISTINCT FROM OLD.is_new_customer
    THEN
      RAISE EXCEPTION 'A deal is closed and reopened through the server' USING ERRCODE = '42501';
    END IF;
    IF coalesce(OLD.status, 'open') <> 'open' AND (
      NEW.value IS DISTINCT FROM OLD.value OR NEW.currency IS DISTINCT FROM OLD.currency
      OR NEW.stage_id IS DISTINCT FROM OLD.stage_id OR NEW.pipeline_id IS DISTINCT FROM OLD.pipeline_id)
    THEN
      RAISE EXCEPTION 'A closed deal keeps its amount and stage' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Entrar en una etapa de cierre es cerrar.
  IF TG_OP = 'INSERT' OR NEW.stage_id IS DISTINCT FROM OLD.stage_id THEN
    SELECT s.role INTO v_role FROM public.pipeline_stages s WHERE s.id = NEW.stage_id;
    IF v_role IN ('won', 'lost') THEN
      RAISE EXCEPTION 'A deal enters a closing stage through the server' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_deal_writes() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER guard_deal_writes BEFORE INSERT OR UPDATE ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.guard_deal_writes();

INSERT INTO public.schema_release (version, bundle)
VALUES ('096', 'supabase/migrations/096_deal_closing_strict.sql')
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
  ('096', 'docs/deploy/deal-closing-strict.sql')
ON CONFLICT (version) DO NOTHING;
