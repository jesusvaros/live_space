/** Slides of the rotating hero worth mounting: the previous (fading out), the current and the next. */
export const heroSlidesToMount = (slide: number, slides: number): Set<number> => {
  if (slides <= 0) return new Set();
  const current = ((slide % slides) + slides) % slides;
  return new Set([(current + slides - 1) % slides, current, (current + 1) % slides]);
};
