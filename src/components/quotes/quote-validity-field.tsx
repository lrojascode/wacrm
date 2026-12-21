'use client';

import { useTranslations } from 'next-intl';
import { MAX_VALIDITY_DAYS, MAX_VALIDITY_HOURS } from '@/lib/quotes/limits';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export type ValidityUnit = 'days' | 'hours';

/** `amount` is the text as typed: the field never holds a half-typed number as NaN. */
export interface ValidityValue {
  unit: ValidityUnit;
  amount: string;
}

const MAX: Record<ValidityUnit, number> = {
  days: MAX_VALIDITY_DAYS,
  hours: MAX_VALIDITY_HOURS,
};

/** True when the amount is a whole number inside the range of its unit. */
export function isValidValidity(
  unit: ValidityUnit,
  amount: string | number
): boolean {
  const text = String(amount);
  return (
    /^\d{1,4}$/.test(text) && Number(text) >= 1 && Number(text) <= MAX[unit]
  );
}

interface QuoteValidityFieldProps {
  unit: ValidityUnit;
  amount: string | number;
  onChange: (next: ValidityValue) => void;
  disabled?: boolean;
  id?: string;
}

export function QuoteValidityField({
  unit,
  amount,
  onChange,
  disabled,
  id,
}: QuoteValidityFieldProps) {
  const t = useTranslations('Quotes.builder');
  const tErrors = useTranslations('Quotes.errors');
  const text = String(amount);
  const invalid = !isValidValidity(unit, text);
  const base = id ?? 'quote-validity';
  const errorId = `${base}-error`;

  const changeUnit = (next: ValidityUnit) => {
    const number = Number(text);
    // Keep the number when it fits the range of both units (an out-of-range
    // number is not carried over); otherwise take the new unit's maximum.
    const keep =
      !/^\d+$/.test(text) || (number <= MAX[unit] && number <= MAX[next]);
    onChange({ unit: next, amount: keep ? text : String(MAX[next]) });
  };

  return (
    <div className="space-y-1.5">
      <Label htmlFor={`${base}-amount`} className="text-muted-foreground">
        {t('validity')}
      </Label>
      <div className="flex gap-2">
        <Input
          id={`${base}-amount`}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          maxLength={4}
          aria-label={t('validityAmount')}
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          disabled={disabled}
          value={text}
          onChange={(event) =>
            onChange({ unit, amount: event.target.value.replace(/\D/g, '') })
          }
          className="w-24"
        />
        <select
          aria-label={t('validityUnit')}
          disabled={disabled}
          value={unit}
          onChange={(event) => changeUnit(event.target.value as ValidityUnit)}
          className="border-border bg-muted text-foreground focus:border-primary focus:ring-primary h-8 rounded-lg border px-2.5 text-sm outline-none focus:ring-1 disabled:cursor-not-allowed disabled:opacity-60 pointer-coarse:h-11"
        >
          <option value="days">{t('validityDays')}</option>
          <option value="hours">{t('validityHours')}</option>
        </select>
      </div>
      {invalid && (
        <p id={errorId} className="text-destructive text-sm">
          {tErrors('quote_invalid_validity')}
        </p>
      )}
    </div>
  );
}
