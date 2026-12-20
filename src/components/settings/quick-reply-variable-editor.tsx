'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  buildVariableValues,
  getVariableFallback,
  QUICK_REPLY_VARIABLES,
  resolveVariables,
  setVariableFallback,
  unknownVariables,
  usedVariables,
  type QuickReplyVariable,
} from '@/lib/quick-replies/variables';

interface Props {
  value: string;
  onChange: (value: string) => void;
  /** With a file, the text is its caption. */
  caption?: { placeholder: string; maxLength: number };
}

export function QuickReplyVariableEditor({ value, onChange, caption }: Props) {
  const t = useTranslations('Settings.quickReplies');
  const labels = useTranslations('Inbox.quickReplyVariables');
  const composer = useTranslations('Inbox.composer');
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [withData, setWithData] = useState(true);
  const [editingFallback, setEditingFallback] = useState<{
    variable: QuickReplyVariable;
    raw: string;
  }>();
  const variables = usedVariables(value);
  const invalid = unknownVariables(value);
  const sample = buildVariableValues({
    contact: {
      name: t('sampleName'),
      phone: t('samplePhone'),
      email: t('sampleEmail'),
      company: t('sampleCompany'),
    },
    agentName: t('sampleAgent'),
    accountName: t('sampleAccount'),
    greeting: composer('greetingMorning'),
  });

  function insert(variable: QuickReplyVariable) {
    const input = textarea.current;
    const start = input?.selectionStart ?? value.length;
    const end = input?.selectionEnd ?? start;
    const token = `{{${variable}}}`;
    onChange(value.slice(0, start) + token + value.slice(end));
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  return (
    <div className="space-y-3">
      <Textarea
        ref={textarea}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={caption?.placeholder ?? t('textPlaceholder')}
        aria-label={caption?.placeholder ?? t('textPlaceholder')}
        maxLength={caption?.maxLength}
        aria-invalid={invalid.length ? true : undefined}
        className="bg-muted text-foreground min-h-28"
      />
      <fieldset>
        <legend className="mb-1 text-sm font-medium">
          {t('insertVariable')}
        </legend>
        <div className="flex flex-wrap gap-1">
          {QUICK_REPLY_VARIABLES.map((variable) => (
            <Button
              key={variable}
              type="button"
              size="sm"
              variant="outline"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => insert(variable)}
            >
              {labels(variable)}
            </Button>
          ))}
        </div>
      </fieldset>
      {invalid.length > 0 && (
        <p role="alert" className="text-destructive text-sm">
          {t('unknownVariables', {
            list: invalid.map((name) => `{{${name}}}`).join(', '),
          })}
        </p>
      )}
      {variables.length > 0 && (
        <>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">
              {t('usedVariables')}
            </legend>
            {variables.map((variable) => (
              <label key={variable} className="block space-y-1 text-sm">
                <span>
                  {t('fallbackLabel', { variable: labels(variable) })}
                </span>
                <Input
                  placeholder={t('fallbackPlaceholder')}
                  value={
                    editingFallback?.variable === variable
                      ? editingFallback.raw
                      : getVariableFallback(value, variable)
                  }
                  onChange={(event) => {
                    const raw = event.target.value;
                    setEditingFallback({ variable, raw });
                    onChange(setVariableFallback(value, variable, raw));
                  }}
                  onBlur={() => setEditingFallback(undefined)}
                />
              </label>
            ))}
          </fieldset>
          <section
            aria-label={t('preview')}
            className="bg-muted rounded p-2 text-sm"
          >
            <div className="mb-2 flex flex-wrap items-center gap-1">
              <span className="mr-1 font-medium">{t('preview')}</span>
              <Button
                type="button"
                size="sm"
                variant={withData ? 'secondary' : 'ghost'}
                aria-pressed={withData}
                onClick={() => setWithData(true)}
              >
                {t('previewWithData')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={!withData ? 'secondary' : 'ghost'}
                aria-pressed={!withData}
                onClick={() => setWithData(false)}
              >
                {t('previewWithoutData')}
              </Button>
            </div>
            <p className="break-words whitespace-pre-wrap">
              {resolveVariables(value, withData ? sample : {}).text}
            </p>
          </section>
        </>
      )}
    </div>
  );
}
