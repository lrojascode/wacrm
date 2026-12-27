'use client';

import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { Package, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MAX_QUOTE_LINES } from '@/lib/quotes/limits';
import {
  formatDocMoney,
  formatQuantity,
  parseDecimalInput,
} from '@/lib/quotes/money';
import { matchesProduct } from '@/lib/quotes/search';
import type { Product } from '@/lib/quotes/types';
import { mediaSrc } from '@/lib/storage/media-ref';
import { cn } from '@/lib/utils';
import type { BuilderLine } from './line-model';

const MAX_RESULTS = 50;

interface QuoteProductPickerProps {
  products: Product[];
  currency: string;
  lines: BuilderLine[];
  disabled?: boolean;
  loading?: boolean;
  autoFocus?: boolean;
  /** Quien puede cambiar precios puede añadir líneas libres. */
  canAddCustom?: boolean;
  /** Quien puede editar Ajustes ve el enlace al catálogo vacío. */
  canEditSettings?: boolean;
  onPick: (product: Product) => void;
  onAddCustom?: () => void;
}

function money(product: Product): string {
  try {
    return formatDocMoney(String(product.unit_price), product.currency);
  } catch {
    return `${product.unit_price} ${product.currency}`;
  }
}

/** Buscador con lista: ↑/↓ mueven, Intro añade, Escape limpia la búsqueda. */
export function QuoteProductPicker({
  products,
  currency,
  lines,
  disabled,
  loading,
  autoFocus,
  canAddCustom,
  canEditSettings,
  onPick,
  onAddCustom,
}: QuoteProductPickerProps) {
  const t = useTranslations('Quotes.builder');
  const listId = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const full = lines.length >= MAX_QUOTE_LINES;
  const off = disabled || full;
  const results = useMemo(
    () =>
      products.filter((p) => matchesProduct(p, query)).slice(0, MAX_RESULTS),
    [products, query]
  );
  const current = Math.min(active, Math.max(results.length - 1, 0));
  const optionId = (index: number) => `${listId}-opt-${index}`;

  const qtyOf = (product: Product): string | null => {
    const line = lines.find((l) => l.product_id === product.id);
    if (!line) return null;
    const value = parseDecimalInput(line.quantity, 3);
    try {
      return value ? formatQuantity(value) : line.quantity;
    } catch {
      return line.quantity;
    }
  };

  const pick = (product: Product) => {
    if (off || product.currency !== currency) return;
    onPick(product);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (results.length === 0) return;
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current + step + results.length) % results.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const product = results[current];
      if (product) pick(product);
    } else if (event.key === 'Escape' && query) {
      // Con texto, Escape solo limpia: no cierra el diálogo.
      event.preventDefault();
      event.stopPropagation();
      setQuery('');
      setActive(0);
    }
  };

  const empty = products.length === 0 && !loading;

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <Input
        type="text"
        role="combobox"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-expanded={results.length > 0}
        aria-activedescendant={
          results.length > 0 ? optionId(current) : undefined
        }
        aria-label={t('searchPlaceholder')}
        placeholder={t('searchPlaceholder')}
        autoComplete="off"
        autoFocus={autoFocus}
        disabled={off}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      {full && (
        <p role="status" className="text-warning text-sm">
          {t('maxLines')}
        </p>
      )}
      {empty ? (
        <div className="text-muted-foreground rounded-lg border border-dashed p-4 text-center text-sm">
          <p>{t('noProducts')}</p>
          <p>
            {canEditSettings ? (
              <Link
                href="/settings?tab=catalog"
                className="text-primary underline underline-offset-2"
              >
                {t('noProductsHint')}
              </Link>
            ) : (
              t('noProductsHint')
            )}
          </p>
        </div>
      ) : (
        <ul
          id={listId}
          role="listbox"
          aria-label={t('searchPlaceholder')}
          className="divide-border border-border max-h-72 min-h-0 divide-y overflow-y-auto rounded-lg border lg:max-h-[45dvh]"
        >
          {results.map((product, index) => {
            const otherCurrency = product.currency !== currency;
            const qty = qtyOf(product);
            return (
              <li
                key={product.id}
                id={optionId(index)}
                role="option"
                aria-selected={index === current}
                aria-disabled={otherCurrency || off ? 'true' : undefined}
                onClick={() => pick(product)}
                className={cn(
                  'flex min-h-12 cursor-pointer items-center gap-3 p-2 text-sm pointer-coarse:min-h-14',
                  index === current && 'bg-muted/60',
                  (otherCurrency || off) && 'cursor-not-allowed opacity-50'
                )}
              >
                <span className="bg-muted flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md">
                  {product.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={mediaSrc(product.image_url)}
                      alt=""
                      loading="lazy"
                      className="size-full object-cover"
                    />
                  ) : (
                    <Package
                      aria-hidden
                      className="text-muted-foreground size-4"
                    />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {product.name}
                  </span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {[product.sku, qty !== null ? t('inCart', { qty }) : null]
                      .filter(Boolean)
                      .join(' · ')}
                    {otherCurrency && (
                      <span className="text-warning">
                        {' '}
                        {t('otherCurrency')}
                      </span>
                    )}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums">{money(product)}</span>
              </li>
            );
          })}
          {results.length === 0 && (
            <li
              role="presentation"
              className="text-muted-foreground p-4 text-center text-sm"
            >
              {t('noResults')}
            </li>
          )}
        </ul>
      )}
      {canAddCustom && onAddCustom && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={off}
          onClick={onAddCustom}
          className="self-start pointer-coarse:min-h-11"
        >
          <Plus className="size-4" aria-hidden />
          {t('addCustomLine')}
        </Button>
      )}
    </div>
  );
}
