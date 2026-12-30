import { describe, expect, it } from 'vitest';
import { stageIsMostlyVisible } from './stageParallax';

describe('stageIsMostlyVisible', () => {
  it('needs most of the stage on screen', () => {
    expect(stageIsMostlyVisible(0.3)).toBe(false);
    expect(stageIsMostlyVisible(0.6)).toBe(true);
    expect(stageIsMostlyVisible(1)).toBe(true);
  });
});
