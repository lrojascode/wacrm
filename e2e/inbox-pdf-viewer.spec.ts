import { randomUUID } from 'node:crypto';
import { expect, test, type Locator } from '@playwright/test';
import { loginAs } from './support/auth';
import { inboxFixture, providerFixture } from './support/inbox';
import { makeViewerTestPdf } from './support/pdf-fixture.mjs';

async function pageColor(canvas: Locator) {
  return canvas.evaluate((element: HTMLCanvasElement) => {
    const context = element.getContext('2d');
    if (!context) return [];
    return Array.from(
      context.getImageData(
        Math.floor(element.width / 2),
        Math.floor(element.height / 2),
        1,
        1
      ).data
    );
  });
}

test('opens historical inbound and outbound PDFs in the chat without AI', async ({
  page,
}) => {
  const fixture = await inboxFixture();
  const provider = await providerFixture(fixture);
  const mediaPath = `/api/whatsapp/media/e2e-viewer-pdf-${randomUUID()}`;
  const unavailableMediaPath = `${mediaPath}-missing`;
  const storage = fixture.admin.storage.from('chat-media');
  const storagePath = `account-${fixture.accountId}/${randomUUID()}.pdf`;
  const storageUrl = storage.getPublicUrl(storagePath).data.publicUrl;

  try {
    const upload = await storage.upload(storagePath, makeViewerTestPdf(), {
      contentType: 'application/pdf',
    });
    if (upload.error) throw upload.error;
    await fixture.message({
      content_type: 'document',
      content_text: 'Cotización que envió el cliente',
      media_url: mediaPath,
    });
    await fixture.message({
      sender_type: 'agent',
      content_type: 'document',
      content_text: 'cotizacion-enviada.pdf',
      media_url: storageUrl,
    });
    await fixture.message({
      content_type: 'document',
      content_text: 'archivo-ilegible.pdf',
      media_url: unavailableMediaPath,
    });
    await fixture.message({
      content_type: 'document',
      content_text: 'documento-externo.txt',
      media_url: 'https://example.invalid/documento-externo.txt',
    });

    await loginAs(page, 'acmeAgent');
    const aiRequests: string[] = [];
    page.on('request', (request) => {
      const url = request.url();
      if (url.includes('/api/ai/')) aiRequests.push(url);
    });
    await page.goto(`/inbox/${fixture.id}`);

    const incoming = page.getByRole('button', {
      name: /abrir Cotización que envió el cliente en el visor de PDF|open Cotización que envió el cliente in the PDF viewer/i,
    });
    await incoming.click();
    const dialog = page.getByRole('dialog');
    await expect(
      dialog.getByRole('heading', { name: 'Cotización que envió el cliente' })
    ).toBeVisible();
    const canvas = dialog.getByRole('img', {
      name: /página 1 de 2|page 1 of 2/i,
    });
    await expect(canvas).toBeVisible();
    expect(await pageColor(canvas)).toEqual([255, 0, 0, 255]);
    const scrollPane = canvas.locator('..');
    await expect(scrollPane).toHaveCSS('overflow-y', 'scroll');
    await expect(scrollPane).toHaveCSS('scrollbar-gutter', 'stable');
    const staysVisible = await canvas.evaluate(
      async (element: HTMLCanvasElement) => {
        const width = element.width;
        for (let frame = 0; frame < 24; frame++) {
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve())
          );
          if (
            element.width !== width ||
            getComputedStyle(element).display === 'none'
          )
            return false;
        }
        return true;
      }
    );
    expect(staysVisible).toBe(true);

    await dialog
      .getByRole('button', { name: /página siguiente|next page/i })
      .click();
    const second = dialog.getByRole('img', {
      name: /página 2 de 2|page 2 of 2/i,
    });
    await expect(second).toBeVisible();
    expect(await pageColor(second)).toEqual([0, 0, 255, 255]);
    await dialog.getByRole('button', { name: /cerrar|close/i }).click();
    await expect(dialog).not.toBeVisible();

    await page.getByRole('button', { name: /cotizacion-enviada.pdf/i }).click();
    await expect(
      dialog.getByRole('img', { name: /página 1 de 2|page 1 of 2/i })
    ).toBeVisible();
    // Se pide con sesión, no por la dirección pública que se guardó.
    await expect(
      dialog.getByRole('link', { name: /descargar|download/i })
    ).toHaveAttribute(
      'href',
      `/api/media/chat-media/${storagePath}?download=cotizacion-enviada.pdf`
    );
    await dialog.getByRole('button', { name: /cerrar|close/i }).click();

    await page.getByRole('button', { name: /archivo-ilegible.pdf/i }).click();
    await expect(dialog.getByRole('alert')).toContainText(
      /no se pudo mostrar|could not be displayed/i
    );
    await dialog.getByRole('button', { name: /cerrar|close/i }).click();

    const otherFile = page.getByRole('link', { name: 'documento-externo.txt' });
    await expect(otherFile).toHaveAttribute('target', '_blank');
    expect(
      aiRequests.filter((url) => /\/api\/ai\/(draft|test)(?:[/?]|$)/.test(url))
    ).toEqual([]);
    await expect(page).toHaveURL(new RegExp(`/inbox/${fixture.id}$`));
  } finally {
    await storage.remove([storagePath]);
    await provider.cleanup();
    await fixture.cleanup();
  }
});

test('the media proxy denies unauthenticated sessions and another account', async ({
  page,
  request,
}, info) => {
  test.skip(info.project.name !== 'desktop-chromium');
  const fixture = await inboxFixture();
  const mediaPath = `/api/whatsapp/media/e2e-viewer-pdf-${randomUUID()}`;

  try {
    await fixture.message({ content_type: 'document', media_url: mediaPath });
    expect((await request.head(mediaPath, { maxRedirects: 0 })).status()).toBe(
      401
    );
    await loginAs(page, 'globexOwner');
    expect((await page.request.head(mediaPath)).status()).toBe(404);
    expect((await page.request.get(mediaPath)).status()).toBe(404);
  } finally {
    await fixture.cleanup();
  }
});
