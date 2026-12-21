import { fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';
import { presetPeriod } from '@/lib/reports/loss-period';
import { PeriodPicker } from './period-picker';

const today = '2026-12-20';

const show = (period = presetPeriod('30', today)) => {
  const onChange = vi.fn();
  renderEs(<PeriodPicker period={period} today={today} onChange={onChange} />);
  return onChange;
};

it('marca el periodo fijo que coincide', () => {
  show();
  expect(
    screen
      .getByRole('button', { name: 'Últimos 30 días' })
      .getAttribute('aria-pressed')
  ).toBe('true');
  expect(
    screen
      .getByRole('button', { name: 'Últimos 7 días' })
      .getAttribute('aria-pressed')
  ).toBe('false');
  expect(
    screen
      .getByRole('button', { name: 'Personalizado' })
      .getAttribute('aria-pressed')
  ).toBe('false');
});

it('elegir un periodo fijo lo comunica', () => {
  const onChange = show();
  fireEvent.click(screen.getByRole('button', { name: 'Últimos 7 días' }));
  expect(onChange).toHaveBeenCalledWith({ from: '2026-12-14', to: today });
});

it('un periodo a mano que no vale no se aplica', () => {
  const onChange = show();
  fireEvent.click(screen.getByRole('button', { name: 'Personalizado' }));
  fireEvent.change(screen.getByLabelText('Desde'), {
    target: { value: '2026-12-10' },
  });
  fireEvent.change(screen.getByLabelText('Hasta'), {
    target: { value: '2026-12-01' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
  expect(screen.getByRole('alert').textContent).toContain(
    'Elige un periodo de hasta 366 días'
  );
  expect(onChange).not.toHaveBeenCalled();
});

it('un periodo a mano válido se aplica', () => {
  const onChange = show();
  fireEvent.click(screen.getByRole('button', { name: 'Personalizado' }));
  fireEvent.change(screen.getByLabelText('Desde'), {
    target: { value: '2026-12-01' },
  });
  fireEvent.change(screen.getByLabelText('Hasta'), {
    target: { value: '2026-12-07' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(onChange).toHaveBeenCalledWith({
    from: '2026-12-01',
    to: '2026-12-07',
  });
});
