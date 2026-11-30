import { describe, expect, it } from 'vitest';
import { heroSlidesToMount } from './heroSlides';

describe('heroSlidesToMount', () => {
  it('mounts the previous, current and next slide, wrapping around', () => {
    expect([...heroSlidesToMount(0, 6)].sort()).toEqual([0, 1, 5]);
    expect([...heroSlidesToMount(3, 6)].sort()).toEqual([2, 3, 4]);
    expect([...heroSlidesToMount(5, 6)].sort()).toEqual([0, 4, 5]);
  });

  it('copes with one or two slides and none', () => {
    expect([...heroSlidesToMount(0, 1)]).toEqual([0]);
    expect([...heroSlidesToMount(1, 2)].sort()).toEqual([0, 1]);
    expect(heroSlidesToMount(0, 0).size).toBe(0);
  });
});
