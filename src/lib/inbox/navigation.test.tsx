import { afterEach, expect, it, vi } from 'vitest';
import {
  NOTE_LINK_EVENT,
  clearNoteFromLocation,
  noteFromLocation,
  noteLink,
  openNote,
} from './navigation';

const NOTE = '3F2A9C10-1B2C-4D3E-8F40-5A6B7C8D9E0F';

afterEach(() => window.history.replaceState(null, '', '/'));

function events() {
  const listener = vi.fn();
  window.addEventListener(NOTE_LINK_EVENT, listener);
  return {
    listener,
    stop: () => window.removeEventListener(NOTE_LINK_EVENT, listener),
  };
}

it('noteFromLocation lee un uuid válido en minúsculas y descarta lo demás', () => {
  window.history.replaceState(null, '', `/inbox/c?note=${NOTE}`);
  expect(noteFromLocation()).toBe(NOTE.toLowerCase());
  window.history.replaceState(null, '', '/inbox/c?note=abc');
  expect(noteFromLocation()).toBeNull();
  window.history.replaceState(null, '', '/inbox/c');
  expect(noteFromLocation()).toBeNull();
});

it('clearNoteFromLocation quita solo el parámetro, conserva el estado y avisa', () => {
  const state = { marca: 1 };
  window.history.replaceState(state, '', `/inbox/c?note=${NOTE}&x=1`);
  const { listener, stop } = events();
  clearNoteFromLocation();
  expect(window.location.pathname + window.location.search).toBe(
    '/inbox/c?x=1'
  );
  expect(window.history.state).toEqual(state);
  expect(listener).toHaveBeenCalledTimes(1);
  clearNoteFromLocation();
  expect(listener).toHaveBeenCalledTimes(1);
  stop();
});

it('openNote lleva a la nota y lanza el evento', () => {
  window.history.replaceState(null, '', '/inbox/c');
  const { listener, stop } = events();
  openNote('c', NOTE);
  expect(window.location.pathname + window.location.search).toBe(
    `/inbox/c?note=${NOTE}`
  );
  expect(listener).toHaveBeenCalledTimes(1);
  stop();
});

it('noteLink arma la dirección de la nota', () => {
  expect(noteLink('c', 'n')).toBe('/inbox/c?note=n');
});
