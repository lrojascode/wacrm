'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  matchPreset,
  presetPeriod,
  readPeriod,
  type Period,
  type PeriodPreset,
} from '@/lib/reports/loss-period';
import { cn } from '@/lib/utils';

interface PeriodPickerProps {
  period: Period;
  today: string;
  onChange: (period: Period) => void;
}

const PRESETS: PeriodPreset[] = ['7', '30', '90', 'month', 'last_month'];

const button =
  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors pointer-coarse:min-h-11';
const input =
  'h-8 rounded-lg border border-input bg-transparent px-2 text-sm text-foreground pointer-coarse:min-h-11';

export function PeriodPicker({ period, today, onChange }: PeriodPickerProps) {
  const t = useTranslations('Pipelines.losses');
  const matched = matchPreset(period, today);
  const [custom, setCustom] = useState(false);
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
  const [invalid, setInvalid] = useState(false);
  const customPressed = matched === null || custom;

  const label = (preset: PeriodPreset) =>
    preset === 'month'
      ? t('period.month')
      : preset === 'last_month'
        ? t('period.lastMonth')
        : t('period.days', { count: Number(preset) });

  const apply = () => {
    const next = readPeriod(from, to, today);
    setInvalid(next === null);
    if (next) {
      setCustom(false);
      onChange(next);
    }
  };

  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label={t('period.label')}
        className="bg-muted/60 flex flex-wrap items-center gap-1 rounded-lg p-1"
      >
        {PRESETS.map((preset) => {
          const pressed = !custom && matched === preset;
          return (
            <button
              key={preset}
              type="button"
              aria-pressed={pressed}
              onClick={() => {
                setCustom(false);
                setInvalid(false);
                onChange(presetPeriod(preset, today));
              }}
              className={cn(
                button,
                pressed
                  ? 'bg-secondary text-secondary-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {label(preset)}
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={customPressed}
          onClick={() => {
            setCustom(true);
            setFrom(period.from);
            setTo(period.to);
          }}
          className={cn(
            button,
            customPressed
              ? 'bg-secondary text-secondary-foreground'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {t('period.custom')}
        </button>
      </div>
      {customPressed && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-muted-foreground flex flex-col gap-1 text-xs">
            {t('period.from')}
            <input
              type="date"
              max={today}
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              className={input}
            />
          </label>
          <label className="text-muted-foreground flex flex-col gap-1 text-xs">
            {t('period.to')}
            <input
              type="date"
              max={today}
              value={to}
              onChange={(event) => setTo(event.target.value)}
              className={input}
            />
          </label>
          <Button type="button" size="sm" onClick={apply}>
            {t('period.apply')}
          </Button>
        </div>
      )}
      {invalid && (
        <p role="alert" className="text-destructive text-xs">
          {t('period.invalid')}
        </p>
      )}
    </div>
  );
}
