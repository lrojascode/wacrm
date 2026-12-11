-- The cookie-authenticated media route resolves an opaque WhatsApp ID to
-- its inbox message before using the account's shared Meta credentials.
CREATE INDEX IF NOT EXISTS idx_messages_whatsapp_media_url
  ON public.messages (media_url)
  WHERE media_url LIKE '/api/whatsapp/media/%';
