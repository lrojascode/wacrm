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
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { SnapSheet, type SnapHeight } from '@/components/layout/snap-sheet';
import { useAuth } from '@/hooks/use-auth';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useProducts } from '@/hooks/use-products';
import { useQuoteSettings } from '@/hooks/use-quote-settings';
import { useSellerName } from '@/hooks/use-seller-name';
import { hasMinRole } from '@/lib/auth/roles';
import {
  MAX_CUSTOMER_NAME,
  MAX_IMAGE_LINES,
  MAX_NOTE,
  MAX_QUOTE_LINES,
  MAX_SELLER_NAME,
} from '@/lib/quotes/limits';
import {
  captionVars,
  fallbackCaption,
  renderCaption,
} from '@/lib/quotes/caption';
import { defaultCaptionTemplate } from '@/lib/quotes/labels';
import { formatLocalStamp, quoteNumberLabel } from '@/lib/quotes/status';
import { parseDecimalInput, toCents } from '@/lib/quotes/money';
import { computeTotals } from '@/lib/quotes/totals';
import type {
  DiscountType,
  Product,
  Quote,
  QuoteFormat,
  QuoteLine,
} from '@/lib/quotes/types';
import { CLOCK } from '@/lib/i18n/date-locale';
import { customerRun } from '@/lib/quotes/customer-run';
import { matchProductsFromText } from '@/lib/quotes/match-products';
import { createClient } from '@/lib/supabase/client';
import { mediaPath, mediaSrc } from '@/lib/storage/media-ref';
import type { Message } from '@/types';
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
import { QuoteSourceStrip, type QuoteProposal } from './quote-source-strip';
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
  /** 'review': abrir en el paso 3 (cotización `issued`, `sent` o `accepted`). Por defecto, 'products'. */
  startAt?: 'products' | 'review';
  /** Ventana de 24 h cerrada, si quien abre ya lo sabe. Sin definir: el diálogo lo averigua. */
  sessionExpired?: boolean;
  /** «Enviar plantilla»: el diálogo se cierra y quien lo abrió muestra las plantillas. */
  onOpenTemplates?: () => void;
  /** El mensaje ya guardado, para pintarlo sin esperar al tiempo real. */
  onSent?: (message: Message) => void;
  /** Algo cambió (guardado, enviado, borrado): quien lista cotizaciones recarga. */
  onChanged?: () => void;
  /** Móvil: alto en px que la hoja tapa por abajo (0 cerrada o completa). */
  onCoverChange?: (px: number) => void;
  /** Mensajes ya cargados en el hilo, para la franja y la propuesta. Sin ellos no hay franja. */
  sourceMessages?: Message[];
  /** «Cotizar desde este mensaje»: id del mensaje del cliente. */
  fromMessageId?: string | null;
  /** Ids de los mensajes que aportaron la propuesta, para resaltarlos; [] al quitarla o cerrar. */
  onSourceChange?: (messageIds: string[]) => void;
}

/** Lo que se propuso desde un mensaje y todavía espera la respuesta sobre el borrador. */
interface PendingProposal {
  lines: BuilderLine[];
  proposal: QuoteProposal;
  /** Hora del mensaje elegido. */
  time: string;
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
  startAt = 'products',
  sessionExpired,
  onOpenTemplates,
  onSent,
  onChanged,
  onCoverChange,
  sourceMessages,
  fromMessageId,
  onSourceChange,
}: QuoteBuilderProps) {
  const t = useTranslations('Quotes.builder');
  const tErrors = useTranslations('Quotes.errors');
  const tUi = useTranslations('Ui');
  const tStatus = useTranslations('Quotes.status');
  const tList = useTranslations('Quotes.list');
  const locale = useLocale();
  const format = useFormatter();
  const { user, accountRole, defaultCurrency, canEditSettings, profile } =
    useAuth();
  const mobile = useMediaQuery(MOBILE_QUERY);
  const { products, loading: productsLoading } = useProducts({
    enabled: open,
  });
  const { settings, loading: settingsLoading } = useQuoteSettings({
    enabled: open,
  });
  const { saved: savedSeller } = useSellerName({ enabled: open });
  const titleId = useId();
  const bodyId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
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
  // Cliente y asesor del documento. null: sin tocar, valen los de por defecto.
  const [customerInput, setCustomerInput] = useState<string | null>(null);
  const [sellerInput, setSellerInput] = useState<string | null>(null);
  // Formato elegido en Ajustes del cotizador. null: el de la cotización o el de la empresa.
  const [formatInput, setFormatInput] = useState<QuoteFormat | null>(null);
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
  const [proposal, setProposal] = useState<QuoteProposal | null>(null);
  const [proposalNone, setProposalNone] = useState(false);
  const [proposalCleared, setProposalCleared] = useState(false);
  const [asking, setAsking] = useState<PendingProposal | null>(null);
  const [stripExpanded, setStripExpanded] = useState(false);
  const [caption, setCaption] = useState('');
  const captionTouched = useRef(false);
  const idempotencyKey = useRef('');
  const sendingRef = useRef(false);
  const [sending, setSending] = useState(false);
  const [retry, setRetry] = useState(false);
  // Ventana de 24 h: lo que dijo quien abre, o lo que se lee del último mensaje.
  const [windowLookup, setWindowLookup] = useState<boolean | null>(null);
  const [serverClosed, setServerClosed] = useState(false);
  const windowClosed =
    serverClosed || (sessionExpired ?? windowLookup ?? false) === true;
  const windowKnown = sessionExpired !== undefined || windowLookup !== null;

  // Mensaje de la cotización: el de la empresa o el estándar, con sus variables.
  const buildCaption = useCallback(
    (target: Quote) => {
      const lang = target.doc_settings?.locale ?? locale;
      const custom = settings.caption_template?.trim();
      try {
        return (
          renderCaption(
            custom ? custom : defaultCaptionTemplate(lang),
            captionVars(target, lang)
          ).trim() || fallbackCaption(target, lang)
        );
      } catch {
        return fallbackCaption(target, lang);
      }
    },
    [locale, settings.caption_template]
  );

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

  useEffect(() => {
    if (!open || sessionExpired !== undefined) return;
    let cancelled = false;
    (async () => {
      try {
        const { data, error: failure } = await createClient()
          .from('messages')
          .select('created_at')
          .eq('conversation_id', conversationId)
          .eq('sender_type', 'customer')
          .order('created_at', { ascending: false })
          .limit(1);
        if (failure) throw failure;
        if (cancelled) return;
        const last = ((data ?? [])[0] as { created_at?: string } | undefined)
          ?.created_at;
        setWindowLookup(
          !last || Date.now() - Date.parse(last) >= 24 * 3600 * 1000
        );
      } catch {
        // Sin saber, se deja intentar: el servidor es quien decide.
        if (!cancelled) setWindowLookup(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, sessionExpired, conversationId]);

  // La racha del cliente: sale solo de los mensajes que el hilo ya tiene.
  const run = useMemo(
    () => customerRun(sourceMessages ?? [], fromMessageId ?? undefined),
    [sourceMessages, fromMessageId]
  );

  const closeDialog = () => {
    onSourceChange?.([]);
    onOpenChange(false);
  };

  const applyQuote = useCallback(
    (found: Quote, saved: QuoteLine[], catalog: Product[]) => {
      setQuote(found);
      setLines(saved.map((line) => lineFromSaved(line, catalog)));
      setNote(found.note ?? '');
      setCustomerInput(null);
      setSellerInput(null);
      setFormatInput(null);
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
    // «Cotizar desde este mensaje»: solo al abrir sin una cotización pedida.
    let proposed: PendingProposal | null = null;
    if (quoteId === null && fromMessageId && run.length > 0) {
      const currencyOfQuote = fetched.quote?.currency ?? defaultCurrency;
      const matches = matchProductsFromText(
        run.map((m) => ({ id: m.id, text: m.content_text ?? '' })),
        products.filter((p) => p.is_active && p.currency === currencyOfQuote)
      );
      const proposedLines = matches.flatMap((match) => {
        const product = products.find((p) => p.id === match.productId);
        return product
          ? [
              {
                ...lineFromProduct(product),
                quantity: String(match.quantity),
                proposed: true,
              },
            ]
          : [];
      });
      if (proposedLines.length === 0) setProposalNone(true);
      else {
        const used = new Set(matches.flatMap((match) => match.messageIds));
        const sources = run.filter((m) => used.has(m.id));
        const anchor =
          run.find((m) => m.id === fromMessageId) ?? run[run.length - 1];
        proposed = {
          lines: proposedLines,
          proposal: {
            messageIds: sources.map((m) => m.id),
            count: sources.length,
            from: sources[0].created_at,
            to: sources[sources.length - 1].created_at,
          },
          time: format.dateTime(new Date(anchor.created_at), CLOCK),
        };
      }
    }
    if (fetched.quote) {
      applyQuote(fetched.quote, fetched.lines, products);
      setContinuing(quoteId === null);
      if (proposed) setAsking(proposed);
      // Una enviada, aceptada o anulada solo tiene el paso 3; una emitida,
      // si quien abre lo pide. El archivo que ya hay se ve sin llamar al servidor.
      const found = fetched.quote;
      if (
        quoteIsLocked(found) ||
        (startAt === 'review' && found.status !== 'draft' && found.file_path)
      ) {
        if (found.file_path) {
          setFileUrl(mediaPath('chat-media', found.file_path));
          setFileFormat(found.file_format === 'pdf' ? 'pdf' : 'image');
          setGeneratedRevision(found.revision);
        }
        setCaption(buildCaption(found));
        idempotencyKey.current = crypto.randomUUID();
        setStep(3);
        setMaxStep(3);
      }
    } else {
      setValidityUnit(settings.validity_unit);
      setValidityAmount(String(settings.validity_amount));
      if (proposed) {
        setLines(proposed.lines);
        setProposal(proposed.proposal);
        setDirty(true);
        onSourceChange?.(proposed.proposal.messageIds);
      }
    }
    setReady(true);
  }, [
    fetched,
    productsLoading,
    settingsLoading,
    products,
    settings,
    quoteId,
    startAt,
    applyQuote,
    buildCaption,
    run,
    fromMessageId,
    defaultCurrency,
    format,
    onSourceChange,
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
    setProposalCleared(false);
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
    // Tocar una línea la quita de lo propuesto.
    setLines((current) =>
      current.map((line) =>
        line.key === key ? { ...line, ...patch, proposed: false } : line
      )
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
    setCustomerInput(null);
    setSellerInput(null);
    setFormatInput(null);
    setDiscountType('none');
    setDiscountValue('');
    setValidityUnit(settings.validity_unit);
    setValidityAmount(String(settings.validity_amount));
    setContinuing(false);
    setProposal(null);
    setProposalNone(false);
    onSourceChange?.([]);
    setDirty(false);
    setError(null);
    setFileUrl(null);
    setFileFormat('image');
    setGeneratedRevision(null);
    setStaleFile(false);
    setReplacedChars(0);
    setStep(1);
  };

  const keepDraft = () => setAsking(null);

  const replaceDraft = () => {
    if (!asking) return;
    // El borrador conserva su id: el próximo guardado es un PUT sobre él.
    setLines(asking.lines);
    setProposal(asking.proposal);
    setContinuing(false);
    setDirty(true);
    setAsking(null);
    onSourceChange?.(asking.proposal.messageIds);
  };

  const clearProposal = () => {
    setLines((current) => current.filter((line) => !line.proposed));
    setProposal(null);
    setProposalCleared(true);
    onSourceChange?.([]);
    bodyRef.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus();
  };

  const goTo = (target: number) => {
    if (asking) return;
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
    else closeDialog();
  };

  const errorText = (code: string | null | undefined, detail = '') =>
    code && tErrors.has(code as never)
      ? (tErrors as (key: string, values?: object) => string)(code, { detail })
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
        const names = {
          format: chosenFormat,
          ...(customerInput !== null
            ? { customer_name: customerInput.trim() }
            : {}),
          ...(sellerInput !== null ? { seller_name: sellerInput.trim() } : {}),
        };
        const response = await fetch(`/api/quotes/${current!.id}/issue`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(names),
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
        // Ya quedaron en la cotización: lo que se ve sale de ella.
        setCustomerInput(null);
        setSellerInput(null);
        setReplacedChars(Number(result.replaced_chars) || 0);
        setStaleFile(false);
        if (!captionTouched.current) setCaption(buildCaption(issued));
        idempotencyKey.current = crypto.randomUUID();
        setRetry(false);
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

  async function send() {
    if (sendingRef.current || !quote || busy || staleFile || windowClosed)
      return;
    sendingRef.current = true;
    setBusy(true);
    setSending(true);
    setError(null);
    try {
      let response: Response;
      try {
        response = await fetch(`/api/quotes/${quote.id}/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            caption,
            idempotency_key: idempotencyKey.current,
          }),
        });
      } catch {
        // Puede que haya llegado: se reintenta con la misma clave.
        setError(tErrors('send_unconfirmed'));
        setRetry(true);
        return;
      }
      const result = await response.json().catch(() => null);
      if (response.ok) {
        toast.success(t('sent'));
        if (result?.message) onSent?.(result.message as Message);
        onChanged?.();
        closeDialog();
        return;
      }
      const code = failureCode(response, result);
      if (response.status === 504) {
        setError(tErrors('send_unconfirmed'));
        setRetry(true);
        return;
      }
      if (code === 'quote_window_closed') {
        setServerClosed(true);
        return;
      }
      idempotencyKey.current = crypto.randomUUID();
      setRetry(true);
      // Para `meta_error`, el motivo de Meta tal cual, como en `failure-reason`.
      setError(errorText(code, String(result?.error ?? '')));
    } finally {
      sendingRef.current = false;
      setSending(false);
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
        ? quote && quote.status !== 'voided'
          ? {
              label: sending ? t('sending') : retry ? t('retry') : t('send'),
              disabled:
                staleFile ||
                windowClosed ||
                !windowKnown ||
                !fileUrl ||
                caption.length > 1024,
              onClick: () => void send(),
            }
          : undefined
        : previewButton;
  const asked = <T extends { disabled: boolean }>(button: T): T =>
    asking ? { ...button, disabled: true } : button;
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

  const contactName =
    (contact.name ?? '').trim().split(/\s+/)[0] || t('customer');
  // A media altura solo queda el aviso de propuesta.
  const showStrip = !compact || proposal !== null;

  const productsBlock = (
    <div className="space-y-3">
      {showStrip && (
        <QuoteSourceStrip
          run={run}
          contactName={contactName}
          proposal={proposal}
          expanded={stripExpanded}
          onToggle={() => setStripExpanded((open) => !open)}
          onClear={clearProposal}
        />
      )}
      {proposalNone && lines.length === 0 && (
        <p role="status" className="bg-muted/60 rounded-lg p-2 text-sm">
          {t('proposalNone')}
        </p>
      )}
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
          {(formatInput ?? quote?.file_format ?? settings.format) === 'image' &&
            lines.length > MAX_IMAGE_LINES && (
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
    </div>
  );

  const discountMaxText = String(settings.max_discount_percent);
  const imageAllowed = lines.length <= MAX_IMAGE_LINES;
  const chosenFormat: QuoteFormat = imageAllowed
    ? (formatInput ?? quote?.file_format ?? settings.format)
    : 'pdf';
  const customerShown =
    customerInput ??
    quote?.customer_name_input ??
    quote?.customer_name ??
    (contact.name ?? '').trim();
  const sellerShown =
    sellerInput ??
    quote?.seller_name ??
    quote?.doc_settings?.seller_name ??
    savedSeller ??
    (profile?.full_name ?? '').trim().slice(0, MAX_SELLER_NAME);

  const adjustBlock = (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_16rem]">
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label
              htmlFor={`${unitId}-customer`}
              className="text-muted-foreground"
            >
              {t('customerName')}
            </Label>
            <Input
              id={`${unitId}-customer`}
              autoComplete="off"
              maxLength={MAX_CUSTOMER_NAME}
              disabled={busy || locked}
              value={customerShown}
              onChange={(event) => {
                edit();
                setCustomerInput(event.target.value);
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label
              htmlFor={`${unitId}-seller`}
              className="text-muted-foreground"
            >
              {t('sellerName')}
            </Label>
            <Input
              id={`${unitId}-seller`}
              autoComplete="off"
              maxLength={MAX_SELLER_NAME}
              disabled={busy || locked}
              aria-describedby={`${unitId}-seller-hint`}
              value={sellerShown}
              onChange={(event) => {
                edit();
                setSellerInput(event.target.value);
              }}
            />
            <p
              id={`${unitId}-seller-hint`}
              className="text-muted-foreground text-xs"
            >
              {t('sellerNameHint')}
            </p>
          </div>
        </div>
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
                className="border-input bg-muted text-foreground focus:border-primary focus:ring-primary h-8 rounded-lg border px-2.5 text-sm outline-none focus:ring-1 pointer-coarse:h-11"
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
                  className="border-input aria-invalid:border-destructive focus-visible:border-ring focus-visible:ring-ring/50 h-8 w-28 rounded-lg border bg-transparent px-2.5 text-base outline-none focus-visible:ring-3 md:text-sm pointer-coarse:h-11"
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
        <div className="space-y-1.5">
          <p id={`${unitId}-format`} className="text-muted-foreground text-sm">
            {t('format')}
          </p>
          <div
            role="radiogroup"
            aria-labelledby={`${unitId}-format`}
            className="flex flex-wrap gap-4"
          >
            {(['image', 'pdf'] as const).map((value) => (
              <label
                key={value}
                className="flex items-center gap-2 text-sm pointer-coarse:min-h-11"
              >
                <input
                  type="radio"
                  name={`${unitId}-format`}
                  value={value}
                  checked={chosenFormat === value}
                  disabled={
                    busy || locked || (value === 'image' && !imageAllowed)
                  }
                  onChange={() => {
                    edit();
                    setFormatInput(value);
                  }}
                  className="accent-primary size-4"
                />
                {t(value === 'pdf' ? 'formatPdf' : 'formatImage')}
              </label>
            ))}
          </div>
          {!imageAllowed && (
            <p className="text-muted-foreground text-xs">
              {t('tooManyForImage')}
            </p>
          )}
        </div>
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
            href={mediaSrc(fileUrl)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary inline-flex items-center gap-1 text-sm underline underline-offset-2 pointer-coarse:min-h-11"
          >
            <ExternalLink className="size-3.5" aria-hidden />
            {t('openFile')}
          </a>
        )}
      </div>
      {fileUrl &&
        (fileFormat === 'pdf' ? (
          // Alto fijo y sin barra propia: el visor se desplaza por dentro. Si
          // este marco se desplazara, su barra aparecería al dibujar la
          // página, cambiaría el ancho y el PDF se volvería a dibujar sin fin.
          <div
            data-pdf-frame
            className={cn(
              'bg-muted/40 grid h-[60svh] min-h-72 overflow-hidden rounded-lg border',
              staleFile && 'opacity-50'
            )}
          >
            <PdfPages url={mediaSrc(fileUrl)} />
          </div>
        ) : (
          <div className="bg-muted/40 max-h-[60svh] overflow-y-auto rounded-lg border">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={mediaSrc(fileUrl)}
              alt={reviewTitle}
              className={cn('w-full', staleFile && 'opacity-50')}
            />
          </div>
        ))}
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
      {quote && !editableValidity && quote.status !== 'voided' && (
        <p className="text-muted-foreground text-sm">
          {tList('validUntil', {
            date: formatLocalStamp(
              quote.doc_settings?.valid_until_local,
              locale,
              quote.doc_settings?.validity_unit ?? quote.validity_unit
            ),
          })}
        </p>
      )}
      {quote && quote.status !== 'voided' && (
        <div className="space-y-1.5">
          <Label
            htmlFor={`${unitId}-caption`}
            className="text-muted-foreground"
          >
            {t('caption')}
          </Label>
          <Textarea
            id={`${unitId}-caption`}
            rows={3}
            maxLength={1024}
            disabled={busy}
            value={caption}
            onChange={(event) => {
              captionTouched.current = true;
              setCaption(event.target.value);
            }}
          />
          <p className="text-muted-foreground text-right text-xs tabular-nums">
            {t('captionCount', { count: caption.length })}
          </p>
        </div>
      )}
      {windowClosed && (
        <div
          role="status"
          className="border-warning/40 bg-warning/10 space-y-2 rounded-lg border p-3 text-sm"
        >
          <p>{t('windowClosed')}</p>
          {onOpenTemplates && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                closeDialog();
                onOpenTemplates();
              }}
              className="pointer-coarse:min-h-11"
            >
              {t('sendTemplate')}
            </Button>
          )}
        </div>
      )}
    </div>
  );

  const askingBlock = asking && (
    <div className="space-y-3">
      <p className="font-medium">{t('replaceDraftTitle')}</p>
      <p className="text-muted-foreground text-sm">
        {t('replaceDraftBody', { time: asking.time })}
      </p>
      <div
        className={cn(
          'flex gap-2',
          mobile ? 'flex-col' : 'flex-row flex-wrap justify-end'
        )}
      >
        <Button
          type="button"
          variant="outline"
          onClick={closeDialog}
          className="pointer-coarse:min-h-11"
        >
          {t('cancel')}
        </Button>
        <Button
          type="button"
          variant="outline"
          autoFocus
          onClick={keepDraft}
          className="pointer-coarse:min-h-11"
        >
          {t('keepDraft')}
        </Button>
        <Button
          type="button"
          onClick={replaceDraft}
          className="pointer-coarse:min-h-11"
        >
          {t('replaceDraft')}
        </Button>
      </div>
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
      {asking
        ? askingBlock
        : step === 1
          ? productsBlock
          : step === 2
            ? adjustBlock
            : reviewBlock}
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
            closeDialog();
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
      <div id={bodyId} ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto">
        {body}
      </div>
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
      <p aria-live="polite" className="sr-only">
        {proposalCleared ? t('proposalCleared') : ''}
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
        saveDisabled={invalid || locked || !ready || step === 3 || !!asking}
        onSaveDraft={() => void saveDraft()}
        primary={primary && asked(primary)}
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
