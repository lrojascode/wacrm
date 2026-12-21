'use client';

import { useRef, useState, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import {
  QuoteValidityField,
  isValidValidity,
  type ValidityUnit,
} from '@/components/quotes/quote-validity-field';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/use-auth';
import { useQuoteSettings } from '@/hooks/use-quote-settings';
import { MAX_SELLER_LABEL } from '@/lib/quotes/limits';
import { parseDecimalInput, toCents } from '@/lib/quotes/money';
import { quoteNumberLabel } from '@/lib/quotes/status';
import type { QuoteSettings } from '@/lib/quotes/types';
import { SettingsPanelHead } from './settings-panel-head';

type Role = QuoteSettings['price_edit_min_role'];

const VARIABLES = ['nombre', 'numero', 'total', 'vigencia', 'asesor'] as const;

/** Solo el alfabeto latino y los signos comunes: lo demás no sale en el documento. */
function hasUnsupportedChars(text: string): boolean {
  return /\p{Extended_Pictographic}|[^\p{Script=Latin}\p{Script=Common}\p{M}]/u.test(
    text
  );
}

function percentValue(text: string): number | null {
  const value = parseDecimalInput(text.trim(), 2);
  if (value === null) return null;
  return toCents(value) <= 10000n ? Number(value) : null;
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-border space-y-3 rounded-xl border p-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Hint({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <p id={id} className="text-muted-foreground text-xs">
      {children}
    </p>
  );
}

const SELECT =
  'border-border bg-muted text-foreground focus:border-primary focus:ring-primary h-8 rounded-lg border px-2.5 text-sm outline-none focus:ring-1 disabled:cursor-not-allowed disabled:opacity-60 pointer-coarse:h-11';

export function QuoteSettingsPanel() {
  const { settings, loading } = useQuoteSettings();
  // El formulario se rehace con lo que llegue de la base.
  return (
    <QuoteSettingsForm key={loading ? 'loading' : 'ready'} initial={settings} />
  );
}

function QuoteSettingsForm({ initial }: { initial: QuoteSettings }) {
  const t = useTranslations('Settings.quotes');
  const { canEditSettings } = useAuth();
  const readOnly = !canEditSettings;

  const [format, setFormat] = useState<QuoteSettings['format']>(initial.format);
  const [unit, setUnit] = useState<ValidityUnit>(initial.validity_unit);
  const [amount, setAmount] = useState(String(initial.validity_amount));
  const [prefix, setPrefix] = useState(initial.number_prefix);
  const [businessName, setBusinessName] = useState(initial.business_name ?? '');
  const [businessDetails, setBusinessDetails] = useState(
    initial.business_details ?? ''
  );
  const [showLogo, setShowLogo] = useState(initial.show_logo);
  const [sellerLabel, setSellerLabel] = useState(initial.seller_label ?? '');
  const [footer, setFooter] = useState(initial.footer_text ?? '');
  const [taxShow, setTaxShow] = useState(initial.tax_mode === 'included');
  const [taxLabel, setTaxLabel] = useState(initial.tax_label);
  const [taxRate, setTaxRate] = useState(String(initial.tax_rate));
  const [priceRole, setPriceRole] = useState<Role>(initial.price_edit_min_role);
  const [maxDiscount, setMaxDiscount] = useState(
    String(initial.max_discount_percent)
  );
  const [caption, setCaption] = useState(initial.caption_template ?? '');
  const [saving, setSaving] = useState(false);
  const [serverField, setServerField] = useState<string | null>(null);
  const captionRef = useRef<HTMLTextAreaElement>(null);

  const validityBad = !isValidValidity(unit, amount);
  const prefixBad = !/^[A-Za-z0-9-]{0,8}$/.test(prefix);
  const taxLabelBad = taxShow && taxLabel.trim().length < 1;
  const rate = percentValue(taxRate);
  const taxRateBad = taxShow ? rate === null || rate <= 0 : rate === null;
  const discount = percentValue(maxDiscount);
  const discountBad = discount === null;
  const sellerBad = sellerLabel.trim().length > MAX_SELLER_LABEL;
  const invalid =
    validityBad ||
    prefixBad ||
    taxLabelBad ||
    taxRateBad ||
    discountBad ||
    sellerBad;
  const flagged = (field: string, bad: boolean) => bad || serverField === field;

  const sellerReplaced = hasUnsupportedChars(sellerLabel);
  const example = quoteNumberLabel({
    number: 1,
    doc_settings: { number_prefix: prefix },
  });
  const defaultSeller = t('sellerPlaceholder');

  function insertVariable(name: string) {
    const area = captionRef.current;
    const token = `{{${name}}}`;
    const start = area?.selectionStart ?? caption.length;
    const end = area?.selectionEnd ?? caption.length;
    const next = caption.slice(0, start) + token + caption.slice(end);
    setCaption(next.slice(0, 600));
    requestAnimationFrame(() => {
      area?.focus();
      area?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  async function save() {
    if (invalid || saving || readOnly) return;
    setSaving(true);
    setServerField(null);
    const body: QuoteSettings = {
      format,
      validity_unit: unit,
      validity_amount: Number(amount),
      number_prefix: prefix,
      business_name: businessName.trim() || null,
      business_details: businessDetails.trim() || null,
      footer_text: footer.trim() || null,
      show_logo: showLogo,
      tax_mode: taxShow ? 'included' : 'hidden',
      tax_label: taxShow ? taxLabel.trim() : '',
      tax_rate: taxShow ? (rate as number) : 0,
      price_edit_min_role: priceRole,
      max_discount_percent: discount as number,
      caption_template: caption.trim() || null,
      seller_label: sellerLabel.trim() || null,
    };
    try {
      const response = await fetch('/api/quotes/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        if (response.status === 400 && result?.field) {
          setServerField(String(result.field));
          toast.error(t('invalidField'));
        } else {
          toast.error(t('saveFailed'));
        }
        return;
      }
      toast.success(t('saved'));
    } catch {
      toast.error(t('saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="animate-in fade-in-50 max-w-3xl space-y-4 duration-200">
      <SettingsPanelHead title={t('title')} description={t('description')} />
      {readOnly && <Hint>{t('adminOnlyHint')}</Hint>}

      <Card title={t('format')}>
        <div
          role="radiogroup"
          aria-label={t('format')}
          className="flex flex-wrap gap-4"
        >
          {(['image', 'pdf'] as const).map((value) => (
            <label
              key={value}
              className="flex items-center gap-2 text-sm pointer-coarse:min-h-11"
            >
              <input
                type="radio"
                name="quote-format"
                value={value}
                checked={format === value}
                disabled={readOnly}
                onChange={() => setFormat(value)}
                className="accent-primary size-4"
              />
              {t(value === 'pdf' ? 'formatPdf' : 'formatImage')}
            </label>
          ))}
        </div>
        <Hint>{t('formatHint')}</Hint>
      </Card>

      <Card title={t('validity')}>
        <QuoteValidityField
          id="quote-settings-validity"
          unit={unit}
          amount={amount}
          disabled={readOnly}
          onChange={(next) => {
            setUnit(next.unit);
            setAmount(next.amount);
          }}
        />
        <Hint>{t('validityHint')}</Hint>
      </Card>

      <Card title={t('numbering')}>
        <div className="space-y-1.5">
          <Label htmlFor="quote-prefix">{t('prefix')}</Label>
          <Input
            id="quote-prefix"
            maxLength={8}
            autoComplete="off"
            disabled={readOnly}
            aria-invalid={flagged('number_prefix', prefixBad)}
            value={prefix}
            onChange={(event) => setPrefix(event.target.value)}
            className="w-40"
          />
          <Hint>{t('prefixHint')}</Hint>
        </div>
        <p className="text-sm">{t('numberPreview', { example })}</p>
        <Hint>{t('numberingNote')}</Hint>
      </Card>

      <Card title={t('business')}>
        <div className="space-y-1.5">
          <Label htmlFor="quote-business-name">{t('businessName')}</Label>
          <Input
            id="quote-business-name"
            maxLength={80}
            disabled={readOnly}
            aria-invalid={flagged('business_name', false)}
            value={businessName}
            onChange={(event) => setBusinessName(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="quote-business-details">{t('businessDetails')}</Label>
          <Textarea
            id="quote-business-details"
            rows={4}
            maxLength={300}
            disabled={readOnly}
            aria-invalid={flagged('business_details', false)}
            value={businessDetails}
            onChange={(event) => setBusinessDetails(event.target.value)}
          />
          <Hint>{t('businessDetailsHint')}</Hint>
        </div>
        <div className="flex items-center justify-between gap-3">
          <div>
            <Label htmlFor="quote-show-logo">{t('showLogo')}</Label>
            <Hint>{t('showLogoHint')}</Hint>
          </div>
          <Switch
            id="quote-show-logo"
            aria-label={t('showLogo')}
            checked={showLogo}
            disabled={readOnly}
            onCheckedChange={setShowLogo}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="quote-seller-label">{t('sellerLabel')}</Label>
          <Input
            id="quote-seller-label"
            maxLength={MAX_SELLER_LABEL}
            autoComplete="off"
            disabled={readOnly}
            placeholder={defaultSeller}
            aria-invalid={flagged('seller_label', sellerBad)}
            value={sellerLabel}
            onChange={(event) => setSellerLabel(event.target.value)}
            className="w-56"
          />
          <Hint>{t('sellerLabelHint')}</Hint>
          {sellerReplaced && (
            <p role="status" className="text-warning text-xs">
              {t('sellerLabelReplaced')}
            </p>
          )}
        </div>
      </Card>

      <Card title={t('footer')}>
        <Textarea
          aria-label={t('footer')}
          rows={4}
          maxLength={400}
          disabled={readOnly}
          value={footer}
          onChange={(event) => setFooter(event.target.value)}
        />
        <Hint>{t('footerHint')}</Hint>
      </Card>

      <Card title={t('tax')}>
        <div className="flex items-center gap-2">
          <Checkbox
            aria-label={t('taxShow')}
            checked={taxShow}
            disabled={readOnly}
            onCheckedChange={(checked) => setTaxShow(Boolean(checked))}
          />
          <span
            className="text-sm"
            onClick={() => !readOnly && setTaxShow((value) => !value)}
          >
            {t('taxShow')}
          </span>
        </div>
        {taxShow && (
          <div className="flex flex-wrap gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="quote-tax-label">{t('taxLabel')}</Label>
              <Input
                id="quote-tax-label"
                maxLength={12}
                autoComplete="off"
                disabled={readOnly}
                aria-invalid={flagged('tax_label', taxLabelBad)}
                value={taxLabel}
                onChange={(event) => setTaxLabel(event.target.value)}
                className="w-32"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="quote-tax-rate">{t('taxRate')}</Label>
              <Input
                id="quote-tax-rate"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                disabled={readOnly}
                aria-invalid={flagged('tax_rate', taxRateBad)}
                value={taxRate}
                onChange={(event) => setTaxRate(event.target.value)}
                className="w-24"
              />
            </div>
          </div>
        )}
      </Card>

      <Card title={t('pricing')}>
        <div className="space-y-1.5">
          <Label htmlFor="quote-price-role">{t('priceEditRole')}</Label>
          <select
            id="quote-price-role"
            disabled={readOnly}
            value={priceRole}
            onChange={(event) => setPriceRole(event.target.value as Role)}
            className={SELECT}
          >
            <option value="agent">{t('roleAgent')}</option>
            <option value="supervisor">{t('roleSupervisor')}</option>
            <option value="admin">{t('roleAdmin')}</option>
            <option value="owner">{t('roleOwner')}</option>
          </select>
          <Hint>{t('priceEditRoleHint')}</Hint>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="quote-max-discount">{t('maxDiscount')}</Label>
          <Input
            id="quote-max-discount"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            disabled={readOnly}
            aria-invalid={flagged('max_discount_percent', discountBad)}
            value={maxDiscount}
            onChange={(event) => setMaxDiscount(event.target.value)}
            className="w-24"
          />
          <Hint>{t('maxDiscountHint')}</Hint>
        </div>
      </Card>

      <Card title={t('caption')}>
        <Textarea
          ref={captionRef}
          aria-label={t('caption')}
          rows={4}
          maxLength={600}
          disabled={readOnly}
          aria-invalid={flagged('caption_template', false)}
          value={caption}
          onChange={(event) => setCaption(event.target.value)}
        />
        <Hint>{t('captionHint')}</Hint>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground text-xs">
            {t('captionVariables')}
          </span>
          {VARIABLES.map((name) => (
            <Button
              key={name}
              type="button"
              variant="outline"
              size="sm"
              disabled={readOnly}
              onClick={() => insertVariable(name)}
            >
              {`{{${name}}}`}
            </Button>
          ))}
        </div>
      </Card>

      {invalid && !readOnly && (
        <p role="alert" className="text-destructive text-sm">
          {t('invalidField')}
        </p>
      )}
      <Button
        type="button"
        disabled={readOnly || invalid || saving}
        onClick={() => void save()}
      >
        {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
        {saving ? t('saving') : t('save')}
      </Button>
    </section>
  );
}
