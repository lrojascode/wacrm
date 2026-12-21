import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';

import es from '../../../messages/es.json';
import { QuoteValidityField, type ValidityValue } from './quote-validity-field';

afterEach(cleanup);

function Harness({
  start,
  onChange,
}: {
  start: ValidityValue;
  onChange?: (v: ValidityValue) => void;
}) {
  const [value, setValue] = useState(start);
  return (
    <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">
      <QuoteValidityField
        id="vig"
        unit={value.unit}
        amount={value.amount}
        onChange={(next) => {
          onChange?.(next);
          setValue(next);
        }}
      />
    </NextIntlClientProvider>
  );
}

const amountField = () =>
  screen.getByRole('textbox', { name: es.Quotes.builder.validityAmount });
const unitField = () =>
  screen.getByRole('combobox', { name: es.Quotes.builder.validityUnit });

test('muestra el número y la unidad', () => {
  render(<Harness start={{ unit: 'hours', amount: '24' }} />);
  expect(amountField()).toHaveValue('24');
  expect(unitField()).toHaveValue('hours');
  expect(screen.getByText(es.Quotes.builder.validity)).toBeInTheDocument();
  expect(amountField()).not.toHaveAttribute('aria-invalid', 'true');
});

test('fuera de rango marca aria-invalid y enseña el error', () => {
  render(<Harness start={{ unit: 'days', amount: '7' }} />);
  fireEvent.change(amountField(), { target: { value: '366' } });
  expect(amountField()).toHaveAttribute('aria-invalid', 'true');
  expect(
    screen.getByText(es.Quotes.errors.quote_invalid_validity)
  ).toBeInTheDocument();
  expect(amountField()).toHaveAccessibleDescription(
    es.Quotes.errors.quote_invalid_validity
  );
  fireEvent.change(amountField(), { target: { value: '365' } });
  expect(amountField()).not.toHaveAttribute('aria-invalid', 'true');
});

test('vacío o cero también es inválido y las letras no entran', () => {
  render(<Harness start={{ unit: 'days', amount: '7' }} />);
  fireEvent.change(amountField(), { target: { value: '0' } });
  expect(amountField()).toHaveAttribute('aria-invalid', 'true');
  fireEvent.change(amountField(), { target: { value: '' } });
  expect(amountField()).toHaveAttribute('aria-invalid', 'true');
  fireEvent.change(amountField(), { target: { value: '1a.5' } });
  expect(amountField()).toHaveValue('15');
});

test('al pasar de 400 días a horas pone 720; si cabe conserva el número', () => {
  const onChange = vi.fn();
  render(
    <Harness start={{ unit: 'days', amount: '400' }} onChange={onChange} />
  );
  fireEvent.change(unitField(), { target: { value: 'hours' } });
  expect(onChange).toHaveBeenLastCalledWith({ unit: 'hours', amount: '720' });
  fireEvent.change(amountField(), { target: { value: '48' } });
  fireEvent.change(unitField(), { target: { value: 'days' } });
  expect(onChange).toHaveBeenLastCalledWith({ unit: 'days', amount: '48' });
});

test('no usa type=number', () => {
  render(<Harness start={{ unit: 'days', amount: '7' }} />);
  expect(amountField()).toHaveAttribute('type', 'text');
  expect(amountField()).toHaveAttribute('inputmode', 'numeric');
  expect(document.querySelector('input[type="number"]')).toBeNull();
});
