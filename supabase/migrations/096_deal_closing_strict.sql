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
