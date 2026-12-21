'use client';

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
} from 'react';
import { ChevronDown, ChevronUp, ExternalLink, Loader2, X } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { SnapSheet, type SnapHeight } from '@/components/layout/snap-sheet';
import { useAuth } from '@/hooks/use-auth';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useProducts } from '@/hooks/use-products';
import { useQuoteSettings } from '@/hooks/use-quote-settings';
import { hasMinRole } from '@/lib/auth/roles';
import {
  MAX_IMAGE_LINES,
  MAX_NOTE,
  MAX_QUOTE_LINES,
} from '@/lib/quotes/limits';
import { quoteNumberLabel } from '@/lib/quotes/status';
import { parseDecimalInput, toCents } from '@/lib/quotes/money';
import { computeTotals } from '@/lib/quotes/totals';
import type {
  DiscountType,
  Product,
  Quote,
  QuoteLine,
} from '@/lib/quotes/types';
import { createClient } from '@/lib/supabase/client';
import {
  customLine,
  lineFromProduct,
  lineFromSaved,
  lineIsValid,
  normalizedPrice,
  normalizedQuantity,
  quoteIsLocked,
  type BuilderLine,
} from './line-model';
import { QuoteFooter } from './quote-footer';
import { QuoteLines } from './quote-lines';
import { QuoteProductPicker } from './quote-product-picker';
import { QuoteStepper } from './quote-stepper';
import {
  QuoteValidityField,
  isValidValidity,
  type ValidityUnit,
} from './quote-validity-field';

export interface QuoteBuilderProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversationId: string;
  contact: { id: string; name?: string | null; phone?: string | null };
  /** Cotización que se reabre; null: buscar un borrador propio de este chat o empezar una nueva. */
  quoteId: string | null;
  /** Algo cambió (guardado, borrado): quien lista cotizaciones recarga. */
  onChanged?: () => void;
  /** Móvil: alto en px que la hoja tapa por abajo (0 cerrada o completa). */
  onCoverChange?: (px: number) => void;
}

function PdfLoading() {
  const t = useTranslations('Inbox.bubble');
  return (
    <p role="status" className="flex items-center justify-center gap-2 p-4">
      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      {t('pdfLoading')}
    </p>
  );
}

const PdfPages = dynamic(
  () => import('@/components/inbox/pdf-pages').then(({ PdfPages }) => PdfPages),
  { ssr: false, loading: PdfLoading }
);

type Step = 1 | 2 | 3;

const MOBILE_QUERY = '(max-width: 63.99rem)';

interface Fetched {
  quote: Quote | null;
  lines: QuoteLine[];
}

function isTextField(target: EventTarget): boolean {
  if (target instanceof HTMLTextAreaElement) return true;
  if (!(target instanceof HTMLInputElement)) return false;
  return !['checkbox', 'radio', 'button', 'submit', 'range'].includes(
    target.type
  );
}

function failureCode(response: Response, body: { code?: string } | null) {
  return response.status === 429 ? 'rate_limited' : body?.code;
}

function sameCents(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return false;
  try {
    return toCents(a) === toCents(b);
  } catch {
    return false;
  }
}

export function QuoteBuilderDialog({
  open,
  onOpenChange,
  conversationId,
  contact,
  quoteId,
  onChanged,
  onCoverChange,
}: QuoteBuilderProps) {
  const t = useTranslations('Quotes.builder');
  const tErrors = useTranslations('Quotes.errors');
  const tUi = useTranslations('Ui');
  const tStatus = useTranslations('Quotes.status');
  const { user, accountRole, defaultCurrency, canEditSettings } = useAuth();
  const mobile = useMediaQuery(MOBILE_QUERY);
  const { products, loading: productsLoading } = useProducts({
    enabled: open,
  });
  const { settings, loading: settingsLoading } = useQuoteSettings({
    enabled: open,
  });
  const titleId = useId();
  const bodyId = useId();
  const unitId = useId();

  const canEditPrices =
    accountRole !== null &&
    hasMinRole(accountRole, settings.price_edit_min_role);
  const showDiscount = canEditPrices || settings.max_discount_percent > 0;

  const [fetched, setFetched] = useState<Fetched | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const applied = useRef(false);
  const [ready, setReady] = useState(false);

  const [step, setStep] = useState<Step>(1);
  const [maxStep, setMaxStep] = useState<Step>(1);
  const [lines, setLines] = useState<BuilderLine[]>([]);
  const [discountType, setDiscountType] = useState<DiscountType>('none');
  const [discountValue, setDiscountValue] = useState('');
  const [note, setNote] = useState('');
  const [validityUnit, setValidityUnit] = useState<ValidityUnit>('days');
  const [validityAmount, setValidityAmount] = useState('7');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [continuing, setContinuing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [fileFormat, setFileFormat] = useState<'image' | 'pdf'>('image');
  const [generatedRevision, setGeneratedRevision] = useState<number | null>(
    null
  );
  const [staleFile, setStaleFile] = useState(false);
  const [replacedChars, setReplacedChars] = useState(0);
  const reviewTitleRef = useRef<HTMLHeadingElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [sheet, setSheet] = useState<SnapHeight>('half');

  // Lo guardado: el borrador pedido o el propio de este chat.
  useEffect(() => {
    if (!open || fetched) return;
    if (quoteId === null && !user?.id) return;
    let cancelled = false;
    (async () => {
      try {
        const supabase = createClient();
        let found: Quote | null = null;
        if (quoteId) {
          const { data, error: failure } = await supabase
            .from('quotes')
            .select('*')
            .eq('id', quoteId)
            .maybeSingle();
          if (failure) throw failure;
          found = ((Array.isArray(data) ? data[0] : data) ??
            null) as Quote | null;
        } else {
          const { data, error: failure } = await supabase
            .from('quotes')
            .select('*')
            .eq('conversation_id', conversationId)
            .eq('created_by', user!.id)
            .in('status', ['draft', 'issued'])
            .order('updated_at', { ascending: false })
            .limit(1);
          if (failure) throw failure;
          found = ((data ?? [])[0] ?? null) as Quote | null;
        }
        let saved: QuoteLine[] = [];
        if (found) {
          const { data, error: failure } = await supabase
            .from('quote_lines')
            .select('*')
            .eq('quote_id', found.id)
            .order('position');
          if (failure) throw failure;
          saved = (data ?? []) as QuoteLine[];
        }
        if (!cancelled) setFetched({ quote: found, lines: saved });
      } catch {
        if (!cancelled) setLoadFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, fetched, quoteId, conversationId, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyQuote = useCallback(
    (found: Quote, saved: QuoteLine[], catalog: Product[]) => {
      setQuote(found);
      setLines(saved.map((line) => lineFromSaved(line, catalog)));
      setNote(found.note ?? '');
      setDiscountType(found.discount_type ?? 'none');
      setDiscountValue(
        found.discount_type && found.discount_type !== 'none'
          ? String(found.discount_value)
          : ''
      );
      setValidityUnit(found.validity_unit ?? 'days');
      setValidityAmount(String(found.validity_amount ?? 7));
    },
    []
  );

  useEffect(() => {
    if (!fetched || applied.current || productsLoading || settingsLoading)
      return;
    applied.current = true;
    if (fetched.quote) {
      applyQuote(fetched.quote, fetched.lines, products);
      setContinuing(quoteId === null);
    } else {
      setValidityUnit(settings.validity_unit);
      setValidityAmount(String(settings.validity_amount));
    }
    setReady(true);
  }, [
    fetched,
    productsLoading,
    settingsLoading,
    products,
    settings,
    quoteId,
    applyQuote,
  ]);

  const currency = quote?.currency ?? defaultCurrency;
  const locked = quoteIsLocked(quote);

  const discountInvalid = useMemo(() => {
    if (discountType === 'none') return false;
    const text = discountValue.trim() === '' ? '0' : discountValue;
    const value = parseDecimalInput(text, 2);
    if (value === null) return true;
    const cents = toCents(value);
    if (discountType === 'percent' && cents > 10000n) return true;
    if (!canEditPrices) {
      if (discountType !== 'percent') return true;
      if (cents > BigInt(Math.round(settings.max_discount_percent * 100)))
        return true;
    }
    return false;
  }, [
    discountType,
    discountValue,
    canEditPrices,
    settings.max_discount_percent,
  ]);

  const validityInvalid = !isValidValidity(validityUnit, validityAmount);
  const invalid =
    discountInvalid ||
    validityInvalid ||
    lines.some((line) => !lineIsValid(line));

  const totals = useMemo(
    () =>
      computeTotals({
        currency,
        lines: lines.map((line) => ({
          quantity: normalizedQuantity(line) ?? 'x',
          unitPrice: normalizedPrice(line) ?? 'x',
        })),
        discountType,
        discountValue:
          discountType === 'none'
            ? '0'
            : (parseDecimalInput(discountValue.trim() || '0', 2) ?? '0'),
        taxMode: settings.tax_mode,
        taxRate: String(settings.tax_rate),
      }),
    [
      currency,
      lines,
      discountType,
      discountValue,
      settings.tax_mode,
      settings.tax_rate,
    ]
  );

  const edit = () => {
    setDirty(true);
    setError(null);
  };

  const pick = (product: Product) => {
    edit();
    setLines((current) => {
      const existing = current.find((line) => line.product_id === product.id);
      if (!existing) return [...current, lineFromProduct(product)];
      return current.map((line) =>
        line === existing
          ? {
              ...line,
              quantity: String(Number(normalizedQuantity(line) ?? '0') + 1),
              proposed: false,
            }
          : line
      );
    });
  };

  const changeLine = (key: string, patch: Partial<BuilderLine>) => {
    edit();
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line))
    );
  };

  const removeLine = (key: string) => {
    edit();
    setLines((current) => current.filter((line) => line.key !== key));
  };

  const startOver = () => {
    setQuote(null);
    setLines([]);
    setNote('');
    setDiscountType('none');
    setDiscountValue('');
    setValidityUnit(settings.validity_unit);
    setValidityAmount(String(settings.validity_amount));
    setContinuing(false);
    setDirty(false);
    setError(null);
    setFileUrl(null);
    setFileFormat('image');
    setGeneratedRevision(null);
    setStaleFile(false);
    setReplacedChars(0);
    setStep(1);
  };

  const goTo = (target: number) => {
    if (target === 3) {
      void preview();
      return;
    }
    const next = target === 2 ? 2 : 1;
    setStep(next);
    setMaxStep((current) => (next > current ? next : current));
  };

  const requestClose = () => {
    if (busy) return;
    if (dirty) setConfirmDiscard(true);
    else onOpenChange(false);
  };

  const errorText = (code: string | null | undefined) =>
    code && tErrors.has(code as never)
      ? tErrors(code as never)
      : tErrors('generic');

  /** Guarda (POST o PUT). Devuelve la cotización del servidor, o null si falló. */
  async function persist(): Promise<Quote | null> {
    const body = {
      contact_id: contact.id,
      conversation_id: conversationId,
      note: note.trim() ? note.trim() : null,
      discount_type: discountType,
      discount_value:
        discountType === 'none'
          ? '0'
          : (parseDecimalInput(discountValue.trim() || '0', 2) ?? '0'),
      validity_unit: validityUnit,
      validity_amount: Number(validityAmount),
      lines: lines.map((line) => {
        const quantity = normalizedQuantity(line) as string;
        const price = normalizedPrice(line);
        if (line.custom || line.product_id === null) {
          return {
            product_id: null,
            quantity,
            unit_price: price,
            name: line.name.trim(),
          };
        }
        const follows =
          line.unit_price === null ||
          sameCents(price, parseDecimalInput(line.catalog_price ?? '', 2));
        return {
          product_id: line.product_id,
          quantity,
          unit_price: follows ? null : price,
        };
      }),
    };
    try {
      const response = await fetch(
        quote ? `/api/quotes/${quote.id}` : '/api/quotes',
        {
          method: quote ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      );
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        setError(errorText(failureCode(response, result)));
        return null;
      }
      applyQuote(
        result.quote as Quote,
        (result.lines ?? []) as QuoteLine[],
        products
      );
      setDirty(false);
      onChanged?.();
      return result.quote as Quote;
    } catch {
      setError(errorText(null));
      return null;
    }
  }

  async function saveDraft() {
    if (busy || invalid || locked) return;
    setBusy(true);
    setError(null);
    try {
      if (await persist()) toast.success(t('draftSaved'));
    } finally {
      setBusy(false);
    }
  }

  /** Guarda lo que haga falta y pide el archivo; solo entonces pasa al paso 3. */
  async function preview() {
    if (busy || invalid || locked || lines.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      let current = quote;
      const mustSave = dirty || !current || current.status === 'draft';
      if (mustSave) {
        current = await persist();
        if (!current) return;
      }
      const upToDate =
        fileUrl !== null &&
        current!.revision === generatedRevision &&
        !(mustSave && dirty);
      if (!upToDate) {
        setIssuing(true);
        const response = await fetch(`/api/quotes/${current!.id}/issue`, {
          method: 'POST',
        });
        const result = await response.json().catch(() => null);
        if (!response.ok) {
          setError(errorText(failureCode(response, result)));
          return;
        }
        const issued = result.quote as Quote;
        if (Array.isArray(result.lines))
          applyQuote(issued, result.lines as QuoteLine[], products);
        else setQuote(issued);
        setFileUrl(result.file_url as string);
        setFileFormat(issued.file_format === 'pdf' ? 'pdf' : 'image');
        setGeneratedRevision(issued.revision);
        setReplacedChars(Number(result.replaced_chars) || 0);
        setStaleFile(false);
        onChanged?.();
      }
      setStep(3);
      setMaxStep(3);
    } catch {
      setError(errorText(null));
    } finally {
      setIssuing(false);
      setBusy(false);
    }
  }

  const steps = [
    { id: 1, label: t('stepProducts') },
    { id: 2, label: t('stepAdjust') },
    { id: 3, label: t('stepReview') },
  ];
  const reachable =
    lines.length > 0 && !invalid
      ? [1, 2, 3]
      : steps.map((s) => s.id).filter((id) => id <= maxStep);

  const height: SnapHeight = step === 1 && !locked ? sheet : 'full';
  const compact = mobile && height === 'half';
  const sheetLocked = step !== 1 || locked;

  const onFocusCapture = (event: FocusEvent<HTMLElement>) => {
    if (mobile && !sheetLocked && sheet === 'half' && isTextField(event.target))
      setSheet('full');
  };

  const previewButton = {
    label: t('preview'),
    disabled: invalid || lines.length === 0,
    onClick: () => void preview(),
  };
  const primary =
    step === 1 && showDiscount
      ? {
          label: t('next'),
          disabled: invalid,
          onClick: () => goTo(2),
        }
      : step === 3
        ? undefined
        : previewButton;
  const secondary =
    step === 3 &&
    quote &&
    (quote.status === 'draft' || quote.status === 'issued')
      ? { label: t('edit'), onClick: () => goTo(1) }
      : undefined;
  const atLineLimit = lines.length >= MAX_QUOTE_LINES;
  useEffect(() => {
    if (step === 3) reviewTitleRef.current?.focus();
  }, [step]);
  const reviewTitle = t('previewTitle', {
    number: quote ? quoteNumberLabel(quote) : '',
  });

  const header = (
    <div className="flex items-start gap-2 pr-8 lg:pr-8">
      <div className="min-w-0 flex-1 space-y-2">
        {mobile ? (
          <h2
            id={titleId}
            ref={reviewTitleRef}
            tabIndex={-1}
            className="font-heading text-base leading-none font-medium outline-none"
          >
            {step === 3 ? reviewTitle : t('title')}
          </h2>
        ) : (
          <DialogTitle id={titleId} ref={reviewTitleRef} tabIndex={-1}>
            {step === 3 ? reviewTitle : t('title')}
          </DialogTitle>
        )}
        {compact ? (
          <p className="text-muted-foreground text-xs">
            {t('stepOf', { current: step, total: steps.length })}
          </p>
        ) : (
          !locked && (
            <QuoteStepper
              steps={steps}
              current={step}
              reachable={reachable}
              onSelect={goTo}
            />
          )
        )}
      </div>
      {mobile && step === 1 && !locked && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-expanded={sheet === 'full'}
          aria-controls={bodyId}
          aria-label={sheet === 'full' ? t('sheetCollapse') : t('sheetExpand')}
          onClick={() => setSheet(sheet === 'full' ? 'half' : 'full')}
          className="pointer-coarse:size-11"
        >
          {sheet === 'full' ? (
            <ChevronDown className="size-4" aria-hidden />
          ) : (
            <ChevronUp className="size-4" aria-hidden />
          )}
        </Button>
      )}
      {mobile && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={tUi('close')}
          onClick={requestClose}
          className="pointer-coarse:size-11"
        >
          <X className="size-4" aria-hidden />
        </Button>
      )}
    </div>
  );

  const productsBlock = (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="min-w-0 space-y-3">
        {continuing && (
          <div
            role="status"
            className="bg-muted/60 flex flex-wrap items-center justify-between gap-2 rounded-lg p-2 text-sm"
          >
            <span>{t('continuing')}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={startOver}
            >
              {t('startOver')}
            </Button>
          </div>
        )}
        <QuoteProductPicker
          products={products}
          currency={currency}
          lines={lines}
          disabled={busy || locked || atLineLimit}
          loading={productsLoading}
          autoFocus={!mobile}
          canAddCustom={canEditPrices}
          canEditSettings={canEditSettings}
          onPick={pick}
          onAddCustom={() => {
            edit();
            setLines((current) => [...current, customLine()]);
          }}
        />
      </div>
      <div className="min-w-0 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">{t('lines')}</h3>
          {!showDiscount && (
            <button
              type="button"
              onClick={() => goTo(2)}
              className="text-primary text-sm underline underline-offset-2 pointer-coarse:min-h-11"
            >
              {t('adjustLink')}
            </button>
          )}
        </div>
        {settings.format === 'image' && lines.length > MAX_IMAGE_LINES && (
          <p role="status" className="text-warning text-sm">
            {t('tooManyForImage')}
          </p>
        )}
        <QuoteLines
          lines={lines}
          canEditPrices={canEditPrices}
          currency={currency}
          lineTotals={totals.lineTotals}
          onChange={changeLine}
          onRemove={removeLine}
        />
      </div>
    </div>
  );

  const discountMaxText = String(settings.max_discount_percent);
  const adjustBlock = (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_16rem]">
      <div className="space-y-4">
        {showDiscount && (
          <div className="space-y-1.5">
            <Label
              htmlFor={`${unitId}-discount`}
              className="text-muted-foreground"
            >
              {t('discount')}
            </Label>
            <div className="flex gap-2">
              <select
                id={`${unitId}-discount`}
                value={discountType}
                autoFocus
                onChange={(event) => {
                  edit();
                  setDiscountType(event.target.value as DiscountType);
                }}
                className="border-border bg-muted text-foreground focus:border-primary focus:ring-primary h-8 rounded-lg border px-2.5 text-sm outline-none focus:ring-1 pointer-coarse:h-11"
              >
                <option value="none">{t('discountNone')}</option>
                <option value="percent">{t('discountPercent')}</option>
                {canEditPrices && (
                  <option value="amount">{t('discountAmount')}</option>
                )}
              </select>
              {discountType !== 'none' && (
                <input
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label={t('discountValue')}
                  aria-invalid={discountInvalid}
                  value={discountValue}
                  onChange={(event) => {
                    edit();
                    setDiscountValue(event.target.value);
                  }}
                  className="border-input aria-invalid:border-destructive h-8 w-28 rounded-lg border bg-transparent px-2.5 text-base outline-none md:text-sm pointer-coarse:h-11"
                />
              )}
            </div>
            {!canEditPrices && (
              <p className="text-muted-foreground text-xs">
                {t('discountMax', { percent: discountMaxText })}
              </p>
            )}
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor={`${unitId}-note`} className="text-muted-foreground">
            {t('note')}
          </Label>
          <Textarea
            id={`${unitId}-note`}
            rows={3}
            maxLength={MAX_NOTE}
            autoFocus={!showDiscount}
            placeholder={t('notePlaceholder')}
            value={note}
            onChange={(event) => {
              edit();
              setNote(event.target.value);
            }}
          />
          <p className="text-muted-foreground text-right text-xs tabular-nums">
            {note.length}/{MAX_NOTE}
          </p>
        </div>
        <QuoteValidityField
          id={`${unitId}-validity`}
          unit={validityUnit}
          amount={validityAmount}
          disabled={busy || locked}
          onChange={(next) => {
            edit();
            setValidityUnit(next.unit);
            setValidityAmount(next.amount);
          }}
        />
      </div>
      <aside className="border-border hidden space-y-2 rounded-lg border p-3 text-sm lg:block">
        <p className="font-medium">
          {t('linesSummary', { count: lines.length })}
        </p>
        <ul className="text-muted-foreground space-y-0.5 text-xs">
          {lines.map((line) => (
            <li key={line.key} className="truncate">
              {line.quantity} × {line.name || t('customName')}
            </li>
          ))}
        </ul>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => goTo(1)}
        >
          {t('editProducts')}
        </Button>
      </aside>
    </div>
  );

  const editableValidity =
    quote !== null && (quote.status === 'draft' || quote.status === 'issued');
  const reviewBlock = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {quote && <Badge variant="secondary">{tStatus(quote.status)}</Badge>}
        {fileUrl && (
          <a
            href={fileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary inline-flex items-center gap-1 text-sm underline underline-offset-2 pointer-coarse:min-h-11"
          >
            <ExternalLink className="size-3.5" aria-hidden />
            {t('openFile')}
          </a>
        )}
      </div>
      {fileUrl && (
        <div className="bg-muted/40 max-h-[60vh] overflow-y-auto rounded-lg border">
          {fileFormat === 'pdf' ? (
            <div className={cn(staleFile && 'opacity-50')}>
              <PdfPages url={fileUrl} />
            </div>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={fileUrl}
              alt={reviewTitle}
              className={cn('w-full', staleFile && 'opacity-50')}
            />
          )}
        </div>
      )}
      {replacedChars > 0 && (
        <p role="status" className="text-warning text-sm">
          {t('replacedChars', { count: replacedChars })}
        </p>
      )}
      {editableValidity && (
        <div className="space-y-2">
          <QuoteValidityField
            id={`${unitId}-review-validity`}
            unit={validityUnit}
            amount={validityAmount}
            disabled={busy}
            onChange={(next) => {
              edit();
              setStaleFile(true);
              setValidityUnit(next.unit);
              setValidityAmount(next.amount);
            }}
          />
          {staleFile && (
            <div className="flex flex-wrap items-center gap-2">
              <p role="status" className="text-warning text-sm">
                {t('validityChanged')}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || validityInvalid}
                onClick={() => void preview()}
                className="pointer-coarse:min-h-11"
              >
                {issuing && (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                )}
                {t('regenerate')}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );

  const body = !ready ? (
    <div className="text-muted-foreground flex items-center justify-center gap-2 py-10 text-sm">
      {loadFailed ? (
        <span role="alert">{t('loadFailed')}</span>
      ) : (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      )}
    </div>
  ) : (
    <>
      {error && (
        <p role="alert" className="text-destructive mb-3 text-sm">
          {error}
        </p>
      )}
      {locked && (
        <p role="alert" className="text-destructive mb-3 text-sm">
          {errorText('quote_locked')}
        </p>
      )}
      {step === 1 ? productsBlock : step === 2 ? adjustBlock : reviewBlock}
    </>
  );

  const discardBlock = confirmDiscard ? (
    <div
      role="alertdialog"
      aria-label={t('discardTitle')}
      className="space-y-2"
    >
      <p className="font-medium">{t('discardTitle')}</p>
      <p className="text-muted-foreground text-sm">{t('discardBody')}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          autoFocus
          onClick={() => setConfirmDiscard(false)}
        >
          {t('keepEditing')}
        </Button>
        <Button
          type="button"
          variant="destructive"
          onClick={() => {
            setConfirmDiscard(false);
            onOpenChange(false);
          }}
        >
          {t('discard')}
        </Button>
      </div>
    </div>
  ) : undefined;

  const announce = mobile
    ? height === 'half'
      ? t('sheetHalfAnnounce')
      : t('sheetFullAnnounce')
    : '';

  const content = (
    <div
      onFocusCapture={onFocusCapture}
      className="flex min-h-0 flex-1 flex-col gap-3"
    >
      {header}
      <div id={bodyId} className="min-h-0 flex-1 overflow-y-auto">
        {body}
      </div>
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
      <p
        aria-live="polite"
        className="text-muted-foreground flex items-center gap-2 text-sm empty:hidden"
      >
        {issuing && (
          <>
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {t('generating')}
          </>
        )}
      </p>
      <QuoteFooter
        currency={currency}
        subtotal={totals.subtotal}
        discountTotal={totals.discountTotal}
        total={totals.total}
        tax={
          settings.tax_mode === 'included'
            ? {
                label: settings.tax_label,
                rate: String(settings.tax_rate),
                amount: totals.taxAmount,
              }
            : null
        }
        compact={compact}
        iconSave={mobile}
        busy={busy}
        saveDisabled={invalid || locked || !ready || step === 3}
        onSaveDraft={() => void saveDraft()}
        primary={primary}
        secondary={secondary}
        replacement={discardBlock}
      />
    </div>
  );

  if (mobile) {
    return (
      <SnapSheet
        open={open}
        height={height}
        locked={sheetLocked}
        onHeightChange={setSheet}
        labelledBy={titleId}
        labels={{
          expand: t('sheetExpand'),
          collapse: t('sheetCollapse'),
          dragHint: t('sheetDragHint'),
        }}
        onCoverChange={onCoverChange}
        onRequestClose={requestClose}
      >
        {content}
      </SnapSheet>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) requestClose();
      }}
    >
      <DialogContent
        aria-labelledby={titleId}
        className="flex max-h-[90dvh] flex-col sm:max-w-4xl"
      >
        {content}
      </DialogContent>
    </Dialog>
  );
}
