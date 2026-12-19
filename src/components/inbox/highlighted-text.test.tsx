import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { HighlightedText } from './highlighted-text';
it('marca coincidencias como texto y conserva lo demás', () => {
  const { container } = render(
    <HighlightedText text="<b>CAMIÓN</b> y camion" query="camion" />
  );
  expect(container.textContent).toBe('<b>CAMIÓN</b> y camion');
  expect(
    Array.from(container.querySelectorAll('mark')).map((x) => x.textContent)
  ).toEqual(['CAMIÓN', 'camion']);
  expect(container.querySelector('b')).toBeNull();
});
