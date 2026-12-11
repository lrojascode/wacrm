import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { loginAs } from './support/auth';
import { inboxFixture, providerFixture, signedClient } from './support/inbox';

test('summarizes the whole thread after closing and preserves the protected note on the daily run', async ({
  page, request,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium');
  const cronSecret = process.env.AUTOMATION_CRON_SECRET;
  if (!cronSecret) throw new Error('Missing AUTOMATION_CRON_SECRET for local summary test');
  const cron = () => request.get('/api/ai/summary/cron', {
    headers: { 'x-cron-secret': cronSecret },
  });
  const fixture = await inboxFixture();
  const inactive = await inboxFixture();
  const provider = await providerFixture(fixture);
  const summary = (conversationId = fixture.id) => fixture.admin.from('ai_conversation_summaries')
    .select('note_text, unreadable_attachments, updated_at')
    .eq('conversation_id', conversationId)
    .maybeSingle();
  const usageCount = async () => {
    const { count, error } = await fixture.admin.from('ai_usage_log')
      .select('id', { count: 'exact', head: true })
      .eq('conversation_id', fixture.id)
      .eq('mode', 'summary');
    if (error) throw error;
    return count;
  };

  try {
    const config = await fixture.admin.from('ai_configs').update({
      model: 'e2e-summary-check',
      context_messages: 20,
      reply_read_pdfs: false,
      summary_read_pdfs: true,
      summary_on_close: true,
      summary_daily_enabled: false,
      summary_daily_time: '00:00',
      summary_time_zone: 'UTC',
    }).eq('account_id', fixture.accountId);
    if (config.error) throw config.error;

    await fixture.message({
      content_text: 'E2E-ACUERDO-ANTIGUO',
      created_at: '2020-01-01T00:00:00.000Z',
    });
    await inactive.message({
      content_text: 'E2E-ACUERDO-ANTIGUO',
      created_at: '2020-01-01T00:00:00.000Z',
    });
    const later = await fixture.admin.from('messages').insert(
      Array.from({ length: 21 }, (_, index) => ({
        conversation_id: fixture.id,
        sender_type: 'customer',
        content_type: 'text',
        content_text: `Seguimiento ${index + 1}`,
        created_at: new Date(Date.parse('2020-01-02T00:00:00.000Z') + index * 1_000).toISOString(),
      })),
    );
    if (later.error) throw later.error;

    const pdf = `/api/whatsapp/media/e2e-viewer-pdf-${randomUUID()}`;
    await fixture.message({
      content_type: 'document',
      content_text: 'archivo-antiguo.pdf',
      media_url: `${pdf}-missing`,
    });
    await fixture.message({
      content_type: 'document',
      content_text: 'cotizacion.pdf',
      media_url: pdf,
    });
    await fixture.message({ content_text: '¿Recibieron la cotización?' });

    await loginAs(page, 'acmeAgent');
    await page.goto(`/inbox/${fixture.id}`);
    const thread = page.getByTestId('message-thread');
    await expect(thread.getByText('¿Recibieron la cotización?')).toBeVisible();
    const draft = await page.request.post('/api/ai/draft', {
      data: { conversation_id: fixture.id },
    });
    expect(draft.ok()).toBe(true);
    expect(await draft.json()).toMatchObject({
      draft: 'Historial antiguo: no. PDF: no.',
    });

    const showContactPanel = page.getByRole('button', {
      name: /Mostrar panel de contacto|Show contact panel/i,
    });
    if (await showContactPanel.isVisible()) await showContactPanel.click();

    await page.getByRole('button', { name: /^(Abierta|Open)$/ }).click();
    await page.getByRole('menuitem', { name: /^(Cerrada|Closed)$/ }).click();
    await expect.poll(async () => {
      const { data, error } = await fixture.admin.from('conversations')
        .select('status')
        .eq('id', fixture.id)
        .single();
      if (error) throw error;
      return data.status;
    }).toBe('closed');

    expect((await request.get('/api/ai/summary/cron')).status()).toBe(401);
    expect((await cron()).ok()).toBe(true);
    const stored = await summary();
    expect(stored.error).toBeNull();
    expect(stored.data).toMatchObject({
      note_text: 'Historial antiguo: sí. PDF: sí.',
      unreadable_attachments: ['archivo-antiguo.pdf'],
    });
    expect(await usageCount()).toBe(1);
    const note = page.getByRole('article').filter({ hasText: 'Historial antiguo: sí. PDF: sí.' });
    await expect(note).toContainText(/solo lectura|read[ -]only/i);
    await expect(note).toContainText('archivo-antiguo.pdf');

    const { client: seller, user } = await signedClient();
    const overwrite = await seller.from('ai_conversation_summaries')
      .update({ note_text: 'Alteración no autorizada' })
      .eq('conversation_id', fixture.id)
      .select('note_text');
    expect(overwrite.data ?? []).toHaveLength(0);
    const manualNote = await seller.from('contact_notes').insert({
      account_id: fixture.accountId, contact_id: fixture.contactId,
      user_id: user.id, note_text: 'Nota manual',
    }).select('id').single();
    expect(manualNote.error).toBeNull();
    const edited = await seller.from('contact_notes').update({ note_text: 'Nota manual editada' })
      .eq('id', manualNote.data!.id)
      .select('note_text').single();
    expect(edited.data?.note_text).toBe('Nota manual editada');

    expect((await summary(inactive.id)).data).toBeNull();
    const daily = await fixture.admin.from('ai_configs').update({ summary_daily_enabled: true })
      .eq('account_id', fixture.accountId);
    if (daily.error) throw daily.error;
    // Make the first local-midnight run due without waiting for the clock.
    const deadline = await fixture.admin.from('ai_summary_daily_state')
      .update({ next_run_at: new Date(Date.now() - 1_000).toISOString() })
      .eq('account_id', fixture.accountId)
      .select('account_id').single();
    if (deadline.error) throw deadline.error;
    await expect.poll(async () => {
      expect((await cron()).ok()).toBe(true);
      const { data, error } = await summary(inactive.id);
      if (error) throw error;
      return data?.note_text;
    }).toBe('Historial antiguo: sí. PDF: no.');
    expect((await cron()).ok()).toBe(true);
    expect(await usageCount()).toBe(1);
    expect((await summary()).data).toEqual(stored.data);
  } finally {
    await provider.cleanup();
    await fixture.cleanup();
    await inactive.cleanup();
  }
});
