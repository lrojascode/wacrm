'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ThumbsDown } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import { LoadError } from '@/components/dashboard/load-error';

interface Reason {
  id: string;
  label: string;
  allows_note: boolean;
  archived_at: string | null;
}

const PATH = '/api/deals/loss-reasons';

/**
 * Motivos de pérdida de la empresa (Ajustes → Negocios y moneda). Todo pasa
 * por las rutas de `/api/deals/loss-reasons`; solo un administrador escribe.
 */
export function LossReasonsSettings() {
  const t = useTranslations('Settings.deals');
  const { canEditSettings } = useAuth();
  const [reasons, setReasons] = useState<Reason[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  // Lo que se está escribiendo en cada fila, hasta que se guarda.
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const response = await fetch(`${PATH}?all=1`);
      const data = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(data?.reasons)) throw new Error();
      setReasons(data.reasons);
      setFailed(false);
      setDrafts({});
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
     
    void load();
  }, [load]);

  /** Escribe y vuelve a leer; devuelve si salió bien. */
  async function write(path: string, method: 'POST' | 'PATCH', body: unknown) {
    try {
      const response = await fetch(path, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (response.ok) {
        await load();
        return true;
      }
      const data = await response.json().catch(() => null);
      toast.error(
        data?.code === 'duplicate'
          ? t('lossDuplicate')
          : data?.code === 'too_many'
            ? t('lossTooMany')
            : t('lossSaveFailed')
      );
    } catch {
      toast.error(t('lossSaveFailed'));
    }
    return false;
  }

  async function add() {
    const label = newLabel.trim();
    if (!label) return;
    if (await write(PATH, 'POST', { label })) setNewLabel('');
  }

  async function rename(reason: Reason) {
    const label = (drafts[reason.id] ?? reason.label).trim();
    if (!label) {
      setDrafts((prev) => ({ ...prev, [reason.id]: reason.label }));
      return;
    }
    if (label === reason.label) return;
    await write(`${PATH}/${reason.id}`, 'PATCH', { label });
  }

  const active = reasons?.filter((reason) => !reason.archived_at) ?? [];
  const archived = reasons?.filter((reason) => reason.archived_at) ?? [];

  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle className="text-foreground flex items-center gap-2">
          <ThumbsDown className="text-primary size-4" />
          {t('lossTitle')}
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          {t('lossDesc')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {failed && !reasons ? (
          <LoadError
            message={t('lossLoadFailed')}
            retry={t('lossRetry')}
            onRetry={() => void load()}
          />
        ) : !reasons ? null : (
          <>
            <ul className="space-y-2">
              {active.map((reason) =>
                canEditSettings ? (
                  <li key={reason.id} className="flex items-center gap-2">
                    <Input
                      aria-label={t('lossNameLabel')}
                      maxLength={60}
                      value={drafts[reason.id] ?? reason.label}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [reason.id]: e.target.value,
                        }))
                      }
                      onBlur={() => void rename(reason)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                    />
                    <label className="text-muted-foreground flex shrink-0 items-center gap-2 text-xs">
                      <Switch
                        checked={reason.allows_note}
                        onCheckedChange={(checked) =>
                          void write(`${PATH}/${reason.id}`, 'PATCH', {
                            allows_note: checked,
                          })
                        }
                      />
                      {t('lossAllowsNote')}
                    </label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        void write(`${PATH}/${reason.id}`, 'PATCH', {
                          archived: true,
                        })
                      }
                      aria-label={t('lossArchive', { name: reason.label })}
                    >
                      {t('lossArchive', { name: reason.label })}
                    </Button>
                  </li>
                ) : (
                  <li key={reason.id} className="text-foreground text-sm">
                    {reason.label}
                  </li>
                )
              )}
            </ul>

            {canEditSettings ? (
              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void add();
                }}
              >
                <Input
                  aria-label={t('lossNamePlaceholder')}
                  placeholder={t('lossNamePlaceholder')}
                  maxLength={60}
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                />
                <Button type="submit" disabled={!newLabel.trim()}>
                  {t('lossAdd')}
                </Button>
              </form>
            ) : (
              <p className="text-muted-foreground text-xs">
                {t('lossAdminOnly')}
              </p>
            )}

            {archived.length > 0 && (
              <details>
                <summary className="text-muted-foreground cursor-pointer text-sm">
                  {t('lossArchivedTitle', { count: archived.length })}
                </summary>
                <ul className="mt-2 space-y-2">
                  {archived.map((reason) => (
                    <li
                      key={reason.id}
                      className="text-muted-foreground flex items-center justify-between gap-2 text-sm"
                    >
                      <span>{reason.label}</span>
                      {canEditSettings && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            void write(`${PATH}/${reason.id}`, 'PATCH', {
                              archived: false,
                            })
                          }
                        >
                          {t('lossRestore', { name: reason.label })}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
