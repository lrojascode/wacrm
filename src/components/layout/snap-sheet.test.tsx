import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest';

import { SnapSheet, type SnapHeight } from './snap-sheet';

const LABELS = {
  expand: 'Ver completa',
  collapse: 'Bajar',
  dragHint: 'Arrastra o usa las flechas.',
};

let onRequestClose: Mock<() => void>;
let onHeightChange: Mock<(height: SnapHeight) => void>;
let onCoverChange: Mock<(px: number) => void>;
let observed: ((entries: unknown[]) => void) | null = null;

beforeEach(() => {
  onRequestClose = vi.fn();
  onHeightChange = vi.fn();
  onCoverChange = vi.fn();
  observed = null;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: (entries: unknown[]) => void) {
        observed = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Harness({
  start = 'half',
  locked = false,
}: {
  start?: SnapHeight;
  locked?: boolean;
}) {
  const [height, setHeight] = useState<SnapHeight>(start);
  return (
    <>
      <button>Fuera</button>
      <SnapSheet
        open
        height={height}
        locked={locked}
        onHeightChange={(next) => {
          onHeightChange(next);
          setHeight(next);
        }}
        labelledBy="titulo"
        labels={LABELS}
        onCoverChange={onCoverChange}
        onRequestClose={onRequestClose}
      >
        <h2 id="titulo">Cotización</h2>
        <input aria-label="Campo" />
        <button>Guardar</button>
      </SnapSheet>
    </>
  );
}

test('a media altura no es modal: un botón de fuera recibe el foco con Tab', async () => {
  render(<Harness />);
  const dialog = await screen.findByRole('dialog');
  // Un cuadro modal esconde y desactiva lo de fuera; este no.
  const outside = screen.getByRole('button', { name: 'Fuera' });
  expect(outside.closest("[inert],[aria-hidden='true']")).toBeNull();
  // Los guardias de foco no encierran: el siguiente tabulable de fuera recibe el foco.
  outside.focus();
  expect(document.activeElement).toBe(outside);
  expect(dialog.getAttribute('aria-modal')).not.toBe('true');
});

test('completa atrapa el foco', async () => {
  render(<Harness start="full" />);
  const dialog = await screen.findByRole('dialog');
  await waitFor(() =>
    expect(dialog.contains(document.activeElement)).toBe(true)
  );
  // Con el foco atrapado, quien intenta salir queda dentro: los guardias de foco rodean la hoja.
  expect(
    document.querySelectorAll('[data-base-ui-focus-guard]').length
  ).toBeGreaterThan(0);
});

test('el asa alterna la altura y responde a flecha arriba y abajo', async () => {
  render(<Harness />);
  const handle = await screen.findByRole('button', { name: LABELS.expand });
  expect(handle).toHaveAttribute('aria-expanded', 'false');
  expect(handle).toHaveAccessibleDescription(LABELS.dragHint);

  fireEvent.click(handle);
  expect(onHeightChange).toHaveBeenLastCalledWith('full');
  const lowered = await screen.findByRole('button', { name: LABELS.collapse });
  expect(lowered).toHaveAttribute('aria-expanded', 'true');

  fireEvent.click(lowered);
  expect(onHeightChange).toHaveBeenLastCalledWith('half');

  const again = await screen.findByRole('button', { name: LABELS.expand });
  fireEvent.keyDown(again, { key: 'ArrowUp' });
  expect(onHeightChange).toHaveBeenLastCalledWith('full');
  const up = await screen.findByRole('button', { name: LABELS.collapse });
  fireEvent.keyDown(up, { key: 'ArrowDown' });
  expect(onHeightChange).toHaveBeenLastCalledWith('half');
});

test('locked quita el asa', async () => {
  render(<Harness start="full" locked />);
  await screen.findByRole('dialog');
  expect(screen.queryByRole('button', { name: LABELS.expand })).toBeNull();
  expect(screen.queryByRole('button', { name: LABELS.collapse })).toBeNull();
});

test('Escape llama a onRequestClose y no cierra solo', async () => {
  render(<Harness start="full" />);
  await screen.findByRole('dialog');
  screen.getByRole('textbox', { name: 'Campo' }).focus();
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  await waitFor(() => expect(onRequestClose).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
});

test('onCoverChange informa el alto a media altura y 0 en completa', async () => {
  render(<Harness />);
  await screen.findByRole('dialog');
  await waitFor(() => expect(observed).not.toBeNull());
  const dialog = screen.getByRole('dialog');
  dialog.getBoundingClientRect = () => ({ height: 412 }) as DOMRect;
  act(() => observed!([]));
  await waitFor(() => expect(onCoverChange).toHaveBeenLastCalledWith(412));

  fireEvent.click(screen.getByRole('button', { name: LABELS.expand }));
  await waitFor(() => expect(onCoverChange).toHaveBeenLastCalledWith(0));
});
