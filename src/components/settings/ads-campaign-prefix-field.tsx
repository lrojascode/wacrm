'use client';

import { useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

/** El inicio de nombre con el que se filtran las campañas de una cuenta. */
export function AdsCampaignPrefixField({
  accountId,
  accountName,
  prefix,
  isOwner,
  onSaved,
}: {
  accountId: string;
  accountName: string;
  prefix: string | null;
  isOwner: boolean;
  onSaved: (prefix: string | null) => void;
}) {
  const t = useTranslations('Settings.ads');
  const [draft, setDraft] = useState(prefix ?? '');
  const [saving, setSaving] = useState(false);
  const changed = draft.trim() !== (prefix ?? '');

  if (!isOwner) {
    return prefix ? (
      <p className="text-muted-foreground text-xs break-words">
        {t('prefixReadOnly', { prefix })}
      </p>
    ) : null;
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!changed || saving) return;
    const sent = draft;
    setSaving(true);
    try {
      const res = await fetch(`/api/ads/accounts/${accountId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campaignNamePrefix: sent.trim() ? sent : null }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      const saved: string | null = data.adAccount.campaign_name_prefix;
      onSaved(saved);
      // Si se siguió escribiendo mientras guardaba, eso se conserva.
      setDraft((current) => (current === sent ? (saved ?? '') : current));
      toast.success(t('prefixSaved'));
    } catch {
      toast.error(t('prefixSaveFailed'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <Field
        label={
          <>
            {t('prefixLabel')} <span className="sr-only">({accountName})</span>
          </>
        }
        hint={t('prefixHint')}
        labelClassName="text-muted-foreground"
      >
        {(control) => (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              {...control}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={60}
              placeholder={t('prefixPlaceholder')}
              autoComplete="off"
              className="border-border bg-muted text-foreground"
            />
            <Button
              type="submit"
              variant="outline"
              disabled={!changed || saving}
              aria-label={t('prefixSaveNamed', { name: accountName })}
              className="border-border text-foreground"
            >
              {saving && <Loader2 className="size-4 animate-spin" />}
              {t('prefixSave')}
            </Button>
          </div>
        )}
      </Field>
    </form>
  );
}
