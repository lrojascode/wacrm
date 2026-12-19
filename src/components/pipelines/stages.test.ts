import { expect, it } from 'vitest';
import { isClosingStage, isFinalStage } from './stages';
import type { PipelineStage } from '@/types';
it('reconoce ganados por el papel aunque perdidos quede al final', () => {
  const stages = [
    { id: 'ganado', position: 0, role: 'won' },
    { id: 'perdido', position: 1, role: 'lost' },
  ] as PipelineStage[];
  expect(isFinalStage('ganado', stages)).toBe(true);
  expect(isFinalStage('perdido', stages)).toBe(false);
  expect(isClosingStage('perdido', stages)).toBe(true);
});
