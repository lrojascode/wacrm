'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { decodeCsv } from '@/lib/contacts/parse-contact-csv';
import { downloadBlob } from '@/lib/export/csv';
import {
  parseProductCsv,
  type ParsedProductRow,
  type RejectedProductRow,
} from '@/lib/products/parse-product-csv';
import {
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS_PER_FILE,
  MAX_IMPORT_ROWS_PER_REQUEST,
} from '@/lib/quotes/limits';

const SAMPLE =
  '\uFEFF' +
  'sku,name,description,price,currency,unit,repurchase_days\nPOL-M,Polo básico M,Algodón,39.90,PEN,,90\n';

interface Totals {
  created: number;
  updated: number;
  skipped: number;
  failed: number;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}

export function ProductImportDialog({ open, onOpenChange, onDone }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <ImportBody onClose={() => onOpenChange(false)} onDone={onDone} />
      </DialogContent>
    </Dialog>
  );
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function ImportBody({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations('Settings.catalog');
  const [rows, setRows] = useState<ParsedProductRow[]>([]);
  const [rejected, setRejected] = useState<RejectedProductRow[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [mode, setMode] = useState<'skip' | 'update'>('skip');
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [failedMessage, setFailedMessage] = useState(false);

  async function pick(file: File | undefined) {
    if (!file) return;
    setRows([]);
    setRejected([]);
    setProblem(null);
    setTotals(null);
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setProblem(t('importTooLarge'));
      return;
    }
    const parsed = parseProductCsv(decodeCsv(await file.arrayBuffer()));
    if (!parsed.hasName || !parsed.hasPrice) {
      setProblem(t('importColumnsMissing'));
      return;
    }
    if (
      parsed.rows.length + parsed.rejected.length >
      MAX_IMPORT_ROWS_PER_FILE
    ) {
      setProblem(t('importTooMany'));
      return;
    }
    setRows(parsed.rows);
    setRejected(parsed.rejected);
  }

  async function send(batch: ParsedProductRow[]): Promise<Response> {
    const body = JSON.stringify({
      mode,
      rows: batch.map(({ line: _line, ...row }) => {
        void _line;
        return row;
      }),
    });
    const post = () =>
      fetch('/api/products/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
    let response = await post();
    if (response.status === 429) {
      const data = await response.json().catch(() => null);
      await wait(Math.max(1, Number(data?.retry_after_seconds) || 1) * 1000);
      response = await post();
    }
    return response;
  }

  async function run() {
    setFailedMessage(false);
    const sum: Totals = { created: 0, updated: 0, skipped: 0, failed: 0 };
    setProgress({ done: 0, total: rows.length });
    let done = 0;
    for (let i = 0; i < rows.length; i += MAX_IMPORT_ROWS_PER_REQUEST) {
      const batch = rows.slice(i, i + MAX_IMPORT_ROWS_PER_REQUEST);
      let response: Response | null = null;
      try {
        response = await send(batch);
      } catch {
        response = null;
      }
      if (!response?.ok) {
        setFailedMessage(true);
        setTotals(sum);
        setProgress(null);
        onDone();
        return;
      }
      const data = await response.json();
      sum.created += data.created ?? 0;
      sum.updated += data.updated ?? 0;
      sum.skipped += data.skipped ?? 0;
      sum.failed += Array.isArray(data.failed) ? data.failed.length : 0;
      done += batch.length;
      setProgress({ done, total: rows.length });
    }
    setProgress(null);
    setTotals(sum);
    onDone();
  }

  const reason = (r: RejectedProductRow['reason']) =>
    r === 'name'
      ? t('importReasonName')
      : r === 'price'
        ? t('importReasonPrice')
        : t('importReasonOther');

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('importTitle')}</DialogTitle>
      </DialogHeader>
      <div className="grid gap-4 text-sm">
        <p className="text-muted-foreground">{t('importIntro')}</p>
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => downloadBlob('productos-ejemplo.csv', SAMPLE)}
          >
            {t('importSample')}
          </Button>
        </div>
        <input
          type="file"
          aria-label={t('importPick')}
          accept=".csv,text/csv"
          disabled={progress !== null}
          onChange={(e) => void pick(e.target.files?.[0])}
          className="text-muted-foreground text-xs"
        />
        {problem ? (
          <p role="alert" className="text-destructive">
            {problem}
          </p>
        ) : null}
        {rows.length + rejected.length > 0 ? (
          <div className="grid gap-3">
            <p>{t('importValid', { count: rows.length })}</p>
            {rejected.length > 0 ? (
              <div>
                <p className="text-destructive">
                  {t('importRejected', { count: rejected.length })}
                </p>
                <ul className="text-muted-foreground mt-1 max-h-32 overflow-y-auto text-xs">
                  {rejected.slice(0, 50).map((item) => (
                    <li key={item.line}>
                      {t('lineLabel', { line: item.line })}:{' '}
                      {reason(item.reason)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <fieldset className="grid gap-1.5" disabled={progress !== null}>
              {(['skip', 'update'] as const).map((value) => (
                <label key={value} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="import-mode"
                    checked={mode === value}
                    onChange={() => setMode(value)}
                  />
                  {value === 'skip'
                    ? t('importModeSkip')
                    : t('importModeUpdate')}
                </label>
              ))}
            </fieldset>
          </div>
        ) : null}
        {progress ? (
          <p aria-live="polite">{t('importProgress', progress)}</p>
        ) : null}
        {totals ? (
          <p aria-live="polite">{t('importDone', { ...totals })}</p>
        ) : null}
        {failedMessage ? (
          <p role="alert" className="text-destructive">
            {t('errorGeneric')}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t('cancel')}
        </Button>
        {rows.length > 0 && !totals ? (
          <Button
            type="button"
            onClick={() => void run()}
            disabled={progress !== null}
          >
            {progress ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : null}
            {t('importRun', { count: rows.length })}
          </Button>
        ) : null}
      </DialogFooter>
    </>
  );
}
