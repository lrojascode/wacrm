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
