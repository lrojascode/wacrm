import { toast } from 'sonner';
import { downloadBlob } from '@/lib/export/csv';

/** Baja un CSV del informe. Los textos vienen de la pantalla que lo pide. */
export async function downloadLossCsv(
  url: string,
  filename: string,
  texts: { failed: string; truncated: string }
): Promise<void> {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      toast.error(texts.failed);
      return;
    }
    downloadBlob(filename, await response.blob());
    if (response.headers.get('X-Wacrm-Truncated')) toast.info(texts.truncated);
  } catch {
    toast.error(texts.failed);
  }
}
