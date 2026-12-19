-- Pruebas de las primeras entregas con datos sintéticos y sin servicios externos.
BEGIN;
SET LOCAL statement_timeout = '15s';

DO $$
DECLARE
  v_user uuid := gen_random_uuid();
  v_other_user uuid := gen_random_uuid();
  v_account uuid;
  v_other_account uuid;
  v_contact uuid;
  v_conversation uuid;
  v_scheduled uuid;
  v_lease uuid;
  v_claimed bigint;
  v_notice uuid;
  v_skipped text;
  v_message uuid;
  v_pipeline uuid;
  v_request uuid := gen_random_uuid();
  v_sale jsonb;
  v_replayed jsonb;
BEGIN
  IF public.message_search_text('El CAMIO' || U&'\0301' || 'N y la piña') <> 'el camion y la pina' THEN
    RAISE EXCEPTION 'La búsqueda debe unificar mayúsculas y tildes';
  END IF;

  INSERT INTO auth.users (id, email, email_confirmed_at)
  VALUES (v_user, 'entregas-a@example.invalid', now()), (v_other_user, 'entregas-b@example.invalid', now());
  SELECT account_id INTO STRICT v_account FROM public.profiles WHERE user_id = v_user;
  SELECT account_id INTO STRICT v_other_account FROM public.profiles WHERE user_id = v_other_user;

  INSERT INTO public.quick_replies (account_id, user_id, title, content_text, shortcut)
  VALUES (v_account, v_user, 'Hola', 'Hola', 'hola'),
         (v_other_account, v_other_user, 'Hola', 'Hola', 'hola');
  BEGIN
    INSERT INTO public.quick_replies (account_id, user_id, title, content_text, shortcut)
    VALUES (v_account, v_user, 'Hola otra vez', 'Hola', 'hola');
    RAISE EXCEPTION 'El atajo debe ser único por empresa';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  INSERT INTO public.quick_replies (account_id, user_id, title, content_text)
  SELECT v_account, v_user, 'Respuesta ' || n, 'Hola' FROM generate_series(1, 298) n;
  PERFORM public.create_quick_reply(v_account, v_user, 'Última respuesta', 'text', 'Hola');
  BEGIN
    PERFORM public.create_quick_reply(v_account, v_user, 'Respuesta adicional', 'text', 'Hola');
    RAISE EXCEPTION 'El servidor debe limitar las respuestas de cada empresa';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM <> 'quick_reply_limit' THEN RAISE; END IF;
  END;
  PERFORM public.create_quick_reply(v_other_account, v_other_user, 'Otra empresa', 'text', 'Hola');

  INSERT INTO public.contacts (account_id, user_id, name, phone)
  VALUES (v_account, v_user, 'Contacto sintético', '10000000001') RETURNING id INTO v_contact;
  INSERT INTO public.conversations (account_id, user_id, contact_id)
  VALUES (v_account, v_user, v_contact) RETURNING id INTO v_conversation;

  INSERT INTO public.scheduled_messages (
    account_id, conversation_id, created_by, content_text, scheduled_at, anchor_customer_at, next_attempt_at
  ) VALUES (v_account, v_conversation, v_user, 'Recordatorio', now() - interval '1 minute',
            now() - interval '2 minutes', now() - interval '1 minute')
  RETURNING id INTO v_scheduled;

  SELECT lease_token INTO STRICT v_lease FROM public.claim_due_scheduled_message() WHERE id = v_scheduled;
  SELECT count(*) INTO v_claimed FROM public.claim_scheduled_message_now(v_account, v_scheduled);
  IF v_lease IS NULL OR v_claimed <> 0 THEN
    RAISE EXCEPTION 'Cada mensaje debe tener una sola reserva vigente';
  END IF;
  IF NOT public.finish_scheduled_message(v_scheduled, v_lease, 'sent') THEN
    RAISE EXCEPTION 'El envío debe aceptar la reserva vigente';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.scheduled_messages WHERE id = v_scheduled AND status = 'sent' AND content_text = ''
  ) THEN
    RAISE EXCEPTION 'El envío debe cerrar la reserva y eliminar el texto de la cola';
  END IF;

  INSERT INTO public.messages (conversation_id, sender_type, content_type, content_text)
  VALUES (v_conversation, 'customer', 'text', 'Llegó el camión con 100% algodón')
  RETURNING id INTO v_message;
  IF NOT EXISTS (
    SELECT 1 FROM public.search_messages(v_account, v_user, 'CAMION') WHERE message_id = v_message
  ) OR EXISTS (
    SELECT 1 FROM public.search_messages(v_other_account, v_other_user, 'CAMION')
  ) OR NOT EXISTS (
    SELECT 1 FROM public.search_messages(v_account, v_user, '0%', v_conversation) WHERE message_id = v_message
  ) THEN
    RAISE EXCEPTION 'La búsqueda debe respetar la empresa y tratar los comodines como texto';
  END IF;

  SELECT notice_id INTO v_notice FROM public.claim_away_notice(
    v_account, v_conversation, v_contact, 'mensaje-1', now(), now() - interval '1 hour', now() + interval '1 hour'
  );
  SELECT skipped INTO v_skipped FROM public.claim_away_notice(
    v_account, v_conversation, v_contact, 'mensaje-2', now(), now() - interval '1 hour', now() + interval '1 hour'
  );
  IF v_notice IS NULL OR v_skipped IS DISTINCT FROM 'already_notified' THEN
    RAISE EXCEPTION 'El aviso fuera de horario se reserva una sola vez por cierre';
  END IF;

  INSERT INTO public.pipelines (account_id, user_id, name)
  VALUES (v_account, v_user, 'Embudo sintético') RETURNING id INTO v_pipeline;
  INSERT INTO public.pipeline_stages (pipeline_id, name, position, role)
  VALUES (v_pipeline, 'Nuevo', 0, NULL),
         (v_pipeline, 'Ganado', 1, 'won');
  v_sale := public.deal_close(v_account, v_user, v_request, 'won', p_contact => v_contact, p_value => 100);
  v_replayed := public.deal_close(v_account, v_user, v_request, 'won', p_contact => v_contact, p_value => 100);
  IF (v_sale->>'ok')::boolean IS DISTINCT FROM true
     OR (v_replayed->>'replayed')::boolean IS DISTINCT FROM true
     OR (v_sale->>'transition_id') IS DISTINCT FROM (v_replayed->>'transition_id') THEN
    RAISE EXCEPTION 'Repetir el cierre debe devolver la misma venta: % / %', v_sale, v_replayed;
  END IF;
  v_sale := public.deal_undo(v_account, v_user, (v_sale->>'transition_id')::uuid);
  IF (v_sale->>'ok')::boolean IS DISTINCT FROM true OR EXISTS (
    SELECT 1 FROM public.deals WHERE account_id = v_account AND contact_id = v_contact
  ) THEN
    RAISE EXCEPTION 'Deshacer un cierre que creó el negocio debe retirarlo';
  END IF;

  IF has_function_privilege('authenticated', 'public.search_messages(uuid,uuid,text,uuid,timestamptz,uuid,integer)', 'EXECUTE')
     OR has_table_privilege('authenticated', 'public.away_notices', 'SELECT')
     OR has_table_privilege('authenticated', 'public.deal_transitions', 'SELECT') THEN
    RAISE EXCEPTION 'Las operaciones reservadas al servidor requieren permisos explícitos';
  END IF;
END;
$$;

ROLLBACK;
