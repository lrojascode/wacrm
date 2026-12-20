-- Adjuntos de respuestas rápidas (095) con datos sintéticos.
BEGIN;
SET LOCAL statement_timeout = '15s';

CREATE FUNCTION pg_temp.expect_check(p_sql text, p_reason text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RAISE EXCEPTION 'La base debe rechazar: %', p_reason;
EXCEPTION WHEN check_violation THEN
  NULL;
END;
$$;

DO $$
DECLARE
  v_user uuid := gen_random_uuid();
  v_other_user uuid := gen_random_uuid();
  v_account uuid;
  v_other_account uuid;
  v_reply public.quick_replies;
  v_plain public.quick_replies;
  v_path text;
  v_spare text;
  v_unused text[];
  v_file jsonb;
BEGIN
  INSERT INTO auth.users (id, email, email_confirmed_at)
  VALUES (v_user, 'adjuntos-a@example.invalid', now()), (v_other_user, 'adjuntos-b@example.invalid', now());
  SELECT account_id INTO STRICT v_account FROM public.profiles WHERE user_id = v_user;
  SELECT account_id INTO STRICT v_other_account FROM public.profiles WHERE user_id = v_other_user;
  v_path := 'account-' || v_account || '/1700000000000-catalogo.pdf';
  v_spare := 'account-' || v_account || '/1700000000001-otro.pdf';
  v_file := jsonb_build_object('path', v_path, 'kind', 'document', 'filename', 'Catálogo.pdf',
                               'mime', 'application/pdf', 'size', 10);

  -- Crear con adjunto guarda las cinco columnas y deja el texto vacío como pie.
  v_reply := public.create_quick_reply(v_account, v_user, 'Catálogo', 'text', '', NULL, 'catalogo', v_file);
  IF v_reply.attachment_path IS DISTINCT FROM v_path OR v_reply.attachment_kind IS DISTINCT FROM 'document'
     OR v_reply.attachment_filename IS DISTINCT FROM 'Catálogo.pdf' OR v_reply.attachment_mime IS DISTINCT FROM 'application/pdf'
     OR v_reply.attachment_size IS DISTINCT FROM 10 THEN
    RAISE EXCEPTION 'Crear con adjunto debe guardar sus cinco columnas';
  END IF;

  -- La llamada de la aplicación anterior, con siete parámetros por nombre, sigue valiendo.
  v_plain := public.create_quick_reply(p_account => v_account, p_user => v_user, p_title => 'Hola',
                                       p_kind => 'text', p_content => 'Hola', p_shortcut => 'hola');
  IF v_plain.attachment_path IS NOT NULL THEN
    RAISE EXCEPTION 'Sin adjunto, las columnas quedan vacías';
  END IF;

  -- El adjunto de una respuesta cuenta como archivo en uso.
  SELECT array_agg(p ORDER BY p) INTO v_unused FROM public.unused_chat_media(v_account, ARRAY[v_path, v_spare]) AS p;
  IF v_unused IS DISTINCT FROM ARRAY[v_spare] THEN
    RAISE EXCEPTION 'Un archivo de respuesta rápida no debe salir como libre: %', v_unused;
  END IF;
  DELETE FROM public.quick_replies WHERE id = v_reply.id;
  SELECT array_agg(p ORDER BY p) INTO v_unused FROM public.unused_chat_media(v_account, ARRAY[v_path]) AS p;
  IF v_unused IS DISTINCT FROM ARRAY[v_path] THEN
    RAISE EXCEPTION 'Sin respuesta que lo use, el archivo queda libre';
  END IF;

  PERFORM set_config('test.account', v_account::text, true);
  PERFORM set_config('test.other_account', v_other_account::text, true);
  PERFORM set_config('test.user', v_user::text, true);
  PERFORM set_config('test.reply', v_plain.id::text, true);

  IF has_function_privilege('authenticated', 'public.create_quick_reply(uuid,uuid,text,text,text,jsonb,text,jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.create_quick_reply(uuid,uuid,text,text,text,jsonb,text,jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.create_quick_reply(uuid,uuid,text,text,text,jsonb,text,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Crear respuestas rápidas sigue reservado al servidor';
  END IF;
  IF to_regprocedure('public.create_quick_reply(uuid,uuid,text,text,text,jsonb,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'La versión de siete parámetros debe desaparecer: dos firmas harían ambigua la llamada';
  END IF;
END;
$$;

-- Las reglas valen también con la sesión de la persona, no solo en el servidor.
SELECT set_config('request.jwt.claims',
  jsonb_build_object('sub', current_setting('test.user'), 'role', 'authenticated')::text, true);
SELECT set_config('request.jwt.claim.sub', current_setting('test.user'), true);
SET LOCAL ROLE authenticated;

SELECT pg_temp.expect_check(format(
  $q$UPDATE public.quick_replies SET attachment_path = 'account-%s/a.pdf', attachment_kind = 'document',
     attachment_filename = 'a.pdf', attachment_mime = 'application/pdf', attachment_size = 1 WHERE id = %L$q$,
  current_setting('test.other_account'), current_setting('test.reply')), 'un archivo en la carpeta de otra empresa');
SELECT pg_temp.expect_check(format(
  $q$UPDATE public.quick_replies SET attachment_path = 'account-%s/a.pdf' WHERE id = %L$q$,
  current_setting('test.account'), current_setting('test.reply')), 'una ruta sin las demás columnas');
SELECT pg_temp.expect_check(format(
  $q$UPDATE public.quick_replies SET attachment_path = 'account-%s/x/y.pdf', attachment_kind = 'document',
     attachment_filename = 'y.pdf', attachment_mime = 'application/pdf', attachment_size = 1 WHERE id = %L$q$,
  current_setting('test.account'), current_setting('test.reply')), 'una subcarpeta');
SELECT pg_temp.expect_check(format(
  $q$UPDATE public.quick_replies SET attachment_path = 'account-%s/../z.pdf', attachment_kind = 'document',
     attachment_filename = 'z.pdf', attachment_mime = 'application/pdf', attachment_size = 1 WHERE id = %L$q$,
  current_setting('test.account'), current_setting('test.reply')), 'una ruta que sube de carpeta');
SELECT pg_temp.expect_check(format(
  $q$UPDATE public.quick_replies SET attachment_path = 'account-%s/a.ogg', attachment_kind = 'audio',
     attachment_filename = 'a.ogg', attachment_mime = 'audio/ogg', attachment_size = 1 WHERE id = %L$q$,
  current_setting('test.account'), current_setting('test.reply')), 'un audio');
SELECT pg_temp.expect_check(format(
  $q$UPDATE public.quick_replies SET attachment_path = 'account-%s/a.pdf', attachment_kind = 'document',
     attachment_filename = 'a.pdf', attachment_mime = 'application/pdf', attachment_size = 16777217 WHERE id = %L$q$,
  current_setting('test.account'), current_setting('test.reply')), 'un archivo de más de 16 MB');
SELECT pg_temp.expect_check(format(
  $q$UPDATE public.quick_replies SET content_text = repeat('a', 1025), attachment_path = 'account-%s/a.pdf',
     attachment_kind = 'document', attachment_filename = 'a.pdf', attachment_mime = 'application/pdf',
     attachment_size = 1 WHERE id = %L$q$,
  current_setting('test.account'), current_setting('test.reply')), 'un pie de más de 1024 caracteres');
SELECT pg_temp.expect_check(format(
  $q$UPDATE public.quick_replies SET kind = 'interactive', content_text = NULL,
     interactive_payload = '{"kind":"buttons","body":"x","buttons":[{"id":"a","title":"A"}]}',
     attachment_path = 'account-%s/a.pdf', attachment_kind = 'document', attachment_filename = 'a.pdf',
     attachment_mime = 'application/pdf', attachment_size = 1 WHERE id = %L$q$,
  current_setting('test.account'), current_setting('test.reply')), 'un archivo en una respuesta interactiva');

DO $$
BEGIN
  UPDATE public.quick_replies
  SET attachment_path = 'account-' || current_setting('test.account') || '/1700000000002-foto.jpg',
      attachment_kind = 'image', attachment_filename = 'Foto.jpg', attachment_mime = 'image/jpeg', attachment_size = 2048
  WHERE id = current_setting('test.reply')::uuid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Un adjunto válido en la carpeta propia debe aceptarse';
  END IF;
END;
$$;

RESET ROLE;
ROLLBACK;
