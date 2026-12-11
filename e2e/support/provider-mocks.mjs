// Test-process transport only: never imported by application source/builds.
import { randomUUID } from 'node:crypto';
import { makeViewerTestPdf } from './pdf-fixture.mjs';
const originalFetch = globalThis.fetch;

function summaryFixtureText(body) {
  if (typeof body !== 'string') return null;
  const { model, messages } = JSON.parse(body);
  if (model !== 'e2e-summary-check') return null;
  const parts = messages.flatMap(({ role, content }) => {
    if (role === 'system') return [];
    return typeof content === 'string' ? [{ type: 'text', text: content }] : content;
  });
  const hasEarlyMessage = parts.some((part) => part.text?.includes('E2E-ACUERDO-ANTIGUO'));
  const hasPdf = parts.some((part) => part.file?.file_data?.startsWith('data:application/pdf;base64,'));
  return `Historial antiguo: ${hasEarlyMessage ? 'sí' : 'no'}. PDF: ${hasPdf ? 'sí' : 'no'}.`;
}

if (process.env.E2E_PROVIDER_MOCKS === '1') {
  globalThis.fetch = async function (input, init) {
    const url = new URL(
      typeof input === 'string' || input instanceof URL ? input : input.url
    );
    const local = [
      'localhost',
      '127.0.0.1',
      '[::1]',
      'host.docker.internal',
    ].includes(url.hostname);
    if (local) return originalFetch(input, init);
    const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (
      !supabase ||
      !['localhost', '127.0.0.1', '[::1]'].includes(new URL(supabase).hostname)
    )
      throw new Error('Provider doubles require a loopback Supabase');
    if (url.hostname === 'graph.facebook.com') {
      const mediaId = url.pathname.split('/').at(-1);
      if (mediaId?.startsWith('e2e-viewer-pdf-')) {
        return Response.json({
          url: `https://lookaside.fbsbx.com/${mediaId}`,
          mime_type: 'application/pdf',
        });
      }
      return Response.json({
        messaging_product: 'whatsapp',
        messages: [{ id: `wamid.e2e.${randomUUID()}` }],
        data: [],
      });
    }
    if (
      url.hostname === 'lookaside.fbsbx.com' &&
      url.pathname.startsWith('/e2e-viewer-pdf-')
    ) {
      if (url.pathname.endsWith('-missing')) return new Response(null, { status: 404 });
      return new Response(makeViewerTestPdf(), { headers: { 'Content-Type': 'application/pdf' } });
    }
    if (url.hostname === 'api.openai.com') {
      return Response.json({
        choices: [{ message: { content: summaryFixtureText(init?.body) ?? 'Borrador IA de prueba local' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      });
    }
    if (url.hostname === 'api.anthropic.com') {
      return Response.json({
        content: [{ type: 'text', text: 'Borrador IA de prueba local' }],
        usage: { input_tokens: 10, output_tokens: 5 },
      });
    }
    throw new Error(
      `External request blocked by E2E transport: ${url.hostname}`
    );
  };
}
