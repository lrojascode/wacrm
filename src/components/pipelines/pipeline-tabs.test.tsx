import { screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';

const mocks = vi.hoisted(() => ({
  denied: null as string | null,
}));
vi.mock('@/hooks/use-workspace-permissions', () => ({
  useWorkspacePermissions: () => ({
    can: (permission: string) => permission !== mocks.denied,
  }),
}));
const { PipelineTabs } = await import('./pipeline-tabs');

beforeEach(() => {
  mocks.denied = null;
});

it('con permiso de informes hay dos pestañas y la actual está marcada', () => {
  renderEs(<PipelineTabs current="losses" />);
  expect(
    screen.getByRole('navigation', { name: 'Vistas de embudos' })
  ).toBeTruthy();
  const board = screen.getByRole('link', { name: 'Tablero' });
  const losses = screen.getByRole('link', { name: 'Pérdidas' });
  expect(board.getAttribute('href')).toBe('/pipelines');
  expect(losses.getAttribute('href')).toBe('/pipelines/losses');
  expect(losses.getAttribute('aria-current')).toBe('page');
  expect(board.getAttribute('aria-current')).toBeNull();
  expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
});

it('sin permiso de informes no hay pestañas', () => {
  mocks.denied = 'reports.read';
  renderEs(<PipelineTabs current="board" />);
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
});
