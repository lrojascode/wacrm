'use client';

import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { MoreHorizontal, Package } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { useAuth } from '@/hooks/use-auth';
import { useProducts } from '@/hooks/use-products';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { LoadError } from '@/components/dashboard/load-error';
import { downloadBlob, toCsv } from '@/lib/export/csv';
import { MAX_PRODUCTS_PER_ACCOUNT } from '@/lib/quotes/limits';
import { centsToString, formatDocMoney, toCents } from '@/lib/quotes/money';
import { matchesProduct } from '@/lib/quotes/search';
import type { Product } from '@/lib/quotes/types';
import { mediaSrc } from '@/lib/storage/media-ref';
import { SettingsPanelHead } from './settings-panel-head';
import { ProductFormDialog } from './product-form-dialog';
import { ProductImportDialog } from './product-import-dialog';

type Filter = 'active' | 'archived' | 'all';

function price(product: Product): string {
  try {
    return formatDocMoney(String(product.unit_price), product.currency);
  } catch {
    return `${product.unit_price} ${product.currency}`;
  }
}

export function CatalogSettings() {
  const t = useTranslations('Settings.catalog');
  const tUi = useTranslations('Ui');
  const { canEditSettings } = useAuth();
  const { products, loading, failed, reload } = useProducts({
    includeArchived: true,
  });
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('active');
  const [editing, setEditing] = useState<Product | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [deleting, setDeleting] = useState<Product | null>(null);

  const visible = useMemo(
    () =>
      products.filter(
        (p) =>
          (filter === 'all' || (filter === 'active') === p.is_active) &&
          matchesProduct(p, query)
      ),
    [products, filter, query]
  );

  async function call(url: string, init: RequestInit, success: string) {
    try {
      const response = await fetch(url, init);
      if (!response.ok) throw new Error();
      toast.success(success);
    } catch {
      toast.error(t('errorGeneric'));
    }
    reload();
  }

  function setActive(product: Product, isActive: boolean) {
    void call(
      `/api/products/${product.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: isActive }),
      },
      isActive ? t('restored') : t('archived')
    );
  }

  function confirmDelete() {
    if (!deleting) return;
    const target = deleting;
    setDeleting(null);
    void call(`/api/products/${target.id}`, { method: 'DELETE' }, t('deleted'));
  }

  function exportCsv() {
    const rows = [
      [
        'sku',
        'name',
        'description',
        'price',
        'currency',
        'unit',
        'repurchase_days',
        'active',
      ],
      ...visible.map((p) => [
        p.sku ?? '',
        p.name,
        p.description ?? '',
        centsToString(toCents(String(p.unit_price))),
        p.currency,
        p.unit,
        p.repurchase_days?.toString() ?? '',
        p.is_active ? 'yes' : 'no',
      ]),
    ];
    downloadBlob('catalogo.csv', '\uFEFF' + toCsv(rows));
  }

  const filters: { id: Filter; label: string }[] = [
    { id: 'active', label: t('filterActive') },
    { id: 'archived', label: t('filterArchived') },
    { id: 'all', label: t('filterAll') },
  ];

  return (
    <section className="animate-in fade-in-50 max-w-3xl duration-200">
      <SettingsPanelHead title={t('title')} description={t('description')} />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input
          className="min-w-0 flex-1 sm:max-w-xs"
          placeholder={t('search')}
          aria-label={t('search')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          aria-label={t('filterAll')}
          value={filter}
          onChange={(e) => setFilter(e.target.value as Filter)}
          className="border-input bg-muted text-foreground focus-visible:border-ring focus-visible:ring-ring/50 h-9 rounded-lg border px-2.5 text-sm outline-none focus-visible:ring-3"
        >
          {filters.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={exportCsv}
            disabled={visible.length === 0}
          >
            {t('exportCsv')}
          </Button>
          {canEditSettings ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setImportOpen(true)}
              >
                {t('importCsv')}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
              >
                {t('newProduct')}
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <p className="text-muted-foreground mb-1 text-xs">
        {t('count', { count: products.length, max: MAX_PRODUCTS_PER_ACCOUNT })}
      </p>
      {canEditSettings ? null : (
        <p className="text-muted-foreground mb-3 text-xs">
          {t('adminOnlyHint')}
        </p>
      )}
      <div className="mb-2" />

      {loading ? (
        <p className="text-muted-foreground py-8 text-center text-sm">
          {tUi('loading')}
        </p>
      ) : failed ? (
        <LoadError
          message={t('loadFailed')}
          retry={t('retry')}
          onRetry={reload}
        />
      ) : products.length === 0 ? (
        <div className="text-muted-foreground flex flex-col items-center gap-3 py-10 text-sm">
          <p>{t('empty')}</p>
          {canEditSettings ? (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              {t('newProduct')}
            </Button>
          ) : null}
        </div>
      ) : visible.length === 0 ? (
        <p className="text-muted-foreground py-8 text-center text-sm">
          {t('emptySearch')}
        </p>
      ) : (
        <ul className="divide-border border-border divide-y rounded-lg border">
          {visible.map((product) => (
            <li key={product.id} className="flex items-center gap-3 p-3">
              <div className="bg-muted flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md">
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
                    className="text-muted-foreground size-4"
                    aria-hidden
                  />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-foreground truncate text-sm font-medium">
                  {product.name}
                </p>
                {product.sku ? (
                  <p className="text-muted-foreground truncate text-xs">
                    {product.sku}
                  </p>
                ) : null}
              </div>
              {!product.is_active ? (
                <span className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-xs">
                  {t('archivedBadge')}
                </span>
              ) : null}
              <span className="text-foreground shrink-0 text-sm tabular-nums">
                {price(product)}
                {product.unit ? ` / ${product.unit}` : ''}
              </span>
              {canEditSettings ? (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button type="button" variant="ghost" size="icon-sm" />
                    }
                    aria-label={t('actions', { name: product.name })}
                  >
                    <MoreHorizontal className="size-4" aria-hidden />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onClick={() => {
                        setEditing(product);
                        setFormOpen(true);
                      }}
                    >
                      {t('edit')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => setActive(product, !product.is_active)}
                    >
                      {product.is_active ? t('archive') : t('restore')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => setDeleting(product)}
                    >
                      {t('delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {formOpen ? (
        <ProductFormDialog
          product={editing}
          open
          onOpenChange={setFormOpen}
          onSaved={reload}
        />
      ) : null}
      {importOpen ? (
        <ProductImportDialog
          open
          onOpenChange={setImportOpen}
          onDone={reload}
        />
      ) : null}

      <Dialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('deleteConfirmTitle')}</DialogTitle>
            <DialogDescription>{t('deleteConfirmBody')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleting(null)}
            >
              {t('cancel')}
            </Button>
            <Button type="button" variant="destructive" onClick={confirmDelete}>
              {t('delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
