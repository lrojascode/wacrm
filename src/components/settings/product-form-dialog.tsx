'use client';

import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Package } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CURRENCIES } from '@/lib/currency';
import { shrinkImage } from '@/lib/media/shrink-image';
import {
  deleteAccountMedia,
  MEDIA_MAX_BYTES_BY_KIND,
  uploadAccountMedia,
} from '@/lib/storage/upload-media';
import { currencyDecimals, parseDecimalInput } from '@/lib/quotes/money';
import {
  MAX_DESCRIPTION,
  MAX_NAME,
  MAX_SKU,
  MAX_UNIT,
} from '@/lib/quotes/limits';
import type { Product } from '@/lib/quotes/types';
import { mediaSrc } from '@/lib/storage/media-ref';

const BUCKET = 'chat-media';
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;

interface Props {
  /** Nulo: alta. */
  product: Product | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}

export function ProductFormDialog({
  product,
  open,
  onOpenChange,
  onSaved,
}: Props) {
  // Rutas subidas desde este diálogo: lo único que se borra si se cierra sin guardar.
  const uploaded = useRef<string[]>([]);

  function close() {
    for (const path of uploaded.current)
      void deleteAccountMedia(BUCKET, path).catch(() => {});
    uploaded.current = [];
    onOpenChange(false);
  }

  function saved() {
    uploaded.current = [];
    onSaved();
    onOpenChange(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
    >
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <ProductForm
          key={product?.id ?? 'new'}
          product={product}
          onUploaded={(path) => uploaded.current.push(path)}
          onCancel={close}
          onSaved={saved}
        />
      </DialogContent>
    </Dialog>
  );
}

function ProductForm({
  product,
  onUploaded,
  onCancel,
  onSaved,
}: {
  product: Product | null;
  onUploaded: (path: string) => void;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations('Settings.catalog');
  const { defaultCurrency } = useAuth();
  const [name, setName] = useState(product?.name ?? '');
  const [sku, setSku] = useState(product?.sku ?? '');
  const [description, setDescription] = useState(product?.description ?? '');
  const [price, setPrice] = useState(product ? String(product.unit_price) : '');
  const [currency, setCurrency] = useState(
    product?.currency ?? defaultCurrency
  );
  const [unit, setUnit] = useState(product?.unit ?? '');
  const [imageUrl, setImageUrl] = useState<string | null>(
    product?.image_url ?? null
  );
  const [repurchase, setRepurchase] = useState(
    product?.repurchase_days?.toString() ?? ''
  );
  const [sortOrder, setSortOrder] = useState(String(product?.sort_order ?? 0));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const ready =
        file.size > PHOTO_MAX_BYTES
          ? await shrinkImage(file, MEDIA_MAX_BYTES_BY_KIND.image)
          : file;
      if (ready.size > PHOTO_MAX_BYTES) {
        setErrors((prev) => ({ ...prev, photo: t('errorPhotoTooLarge') }));
        return;
      }
      const { publicUrl, path } = await uploadAccountMedia(BUCKET, ready);
      onUploaded(path);
      setImageUrl(publicUrl);
      setErrors((prev) => ({ ...prev, photo: '' }));
    } catch {
      setErrors((prev) => ({ ...prev, photo: t('errorGeneric') }));
    } finally {
      setUploading(false);
    }
  }

  async function submit() {
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = t('errorName');
    const parsedPrice = parseDecimalInput(price, 2);
    if (
      parsedPrice === null ||
      (currencyDecimals(currency) === 0 && /\.\d*[1-9]/.test(parsedPrice))
    ) {
      next.price = t('errorPrice');
    }
    const days = repurchase.trim() === '' ? null : Number(repurchase);
    if (
      days !== null &&
      !(Number.isInteger(days) && days >= 1 && days <= 730)
    ) {
      next.repurchase = t('repurchaseHint');
    }
    const order = Number(sortOrder.trim() === '' ? 0 : sortOrder);
    if (!Number.isInteger(order)) next.sort = t('sortHint');
    setErrors(next);
    if (Object.keys(next).length > 0 || parsedPrice === null) return;

    setSaving(true);
    try {
      const response = await fetch(
        product ? `/api/products/${product.id}` : '/api/products',
        {
          method: product ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: name.trim(),
            sku: sku.trim() || null,
            description: description.trim() || null,
            unit_price: parsedPrice,
            currency,
            unit: unit.trim(),
            image_url: imageUrl,
            repurchase_days: days,
            sort_order: order,
          }),
        }
      );
      if (response.ok) {
        toast.success(t('saved'));
        onSaved();
        return;
      }
      const data = await response.json().catch(() => null);
      if (data?.code === 'product_sku_taken')
        setErrors({ sku: t('errorSkuTaken') });
      else if (data?.code === 'catalog_full')
        setErrors({ form: t('errorFull') });
      else setErrors({ form: t('errorGeneric') });
    } catch {
      setErrors({ form: t('errorGeneric') });
    } finally {
      setSaving(false);
    }
  }

  const field = 'grid gap-1.5';
  const error = (key: string) =>
    errors[key] ? (
      <p role="alert" className="text-destructive text-xs">
        {errors[key]}
      </p>
    ) : null;

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {product ? t('formEditTitle') : t('formNewTitle')}
        </DialogTitle>
      </DialogHeader>
      <div className="grid gap-4">
        <div className={field}>
          <Label htmlFor="product-name">{t('name')} *</Label>
          <Input
            id="product-name"
            maxLength={MAX_NAME}
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={Boolean(errors.name)}
          />
          {error('name')}
        </div>
        <div className={field}>
          <Label htmlFor="product-sku">{t('sku')}</Label>
          <Input
            id="product-sku"
            maxLength={MAX_SKU}
            value={sku}
            onChange={(e) => setSku(e.target.value)}
            aria-invalid={Boolean(errors.sku)}
          />
          <p className="text-muted-foreground text-xs">{t('skuHint')}</p>
          {error('sku')}
        </div>
        <div className={field}>
          <Label htmlFor="product-description">{t('descriptionField')}</Label>
          <Input
            id="product-description"
            maxLength={MAX_DESCRIPTION}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className={field}>
            <Label htmlFor="product-price">{t('price')} *</Label>
            <Input
              id="product-price"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              aria-invalid={Boolean(errors.price)}
            />
            {error('price')}
          </div>
          <div className={field}>
            <Label htmlFor="product-currency">{t('currency')}</Label>
            <select
              id="product-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="border-input bg-muted text-foreground focus:border-primary focus:ring-primary h-9 w-full rounded-lg border px-2.5 text-sm outline-none focus:ring-1"
            >
              {CURRENCIES.some((c) => c.code === currency) ? null : (
                <option value={currency}>{currency}</option>
              )}
              {CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className={field}>
          <Label htmlFor="product-unit">{t('unit')}</Label>
          <Input
            id="product-unit"
            maxLength={MAX_UNIT}
            placeholder={t('unitPlaceholder')}
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
          />
        </div>
        <div className={field}>
          <Label htmlFor="product-photo">{t('photo')}</Label>
          <div className="flex items-center gap-3">
            <div className="bg-muted flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-md">
              {imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={mediaSrc(imageUrl)}
                  alt=""
                  className="size-full object-cover"
                />
              ) : (
                <Package className="text-muted-foreground size-5" aria-hidden />
              )}
            </div>
            <input
              id="product-photo"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={uploading}
              onChange={(e) => {
                void pickPhoto(e.target.files?.[0]);
                e.target.value = '';
              }}
              className="text-muted-foreground min-w-0 text-xs"
            />
            {imageUrl ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setImageUrl(null)}
              >
                {t('removePhoto')}
              </Button>
            ) : null}
          </div>
          <p className="text-muted-foreground text-xs">{t('photoHint')}</p>
          {error('photo')}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className={field}>
            <Label htmlFor="product-repurchase">{t('repurchaseDays')}</Label>
            <Input
              id="product-repurchase"
              inputMode="numeric"
              value={repurchase}
              onChange={(e) => setRepurchase(e.target.value)}
              aria-invalid={Boolean(errors.repurchase)}
            />
            <p className="text-muted-foreground text-xs">
              {t('repurchaseHint')}
            </p>
          </div>
          <div className={field}>
            <Label htmlFor="product-sort">{t('sortOrder')}</Label>
            <Input
              id="product-sort"
              inputMode="numeric"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              aria-invalid={Boolean(errors.sort)}
            />
            <p className="text-muted-foreground text-xs">{t('sortHint')}</p>
          </div>
        </div>
        {error('form')}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button
          type="button"
          onClick={() => void submit()}
          disabled={saving || uploading}
        >
          {saving ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : null}
          {saving ? t('saving') : t('save')}
        </Button>
      </DialogFooter>
    </>
  );
}
