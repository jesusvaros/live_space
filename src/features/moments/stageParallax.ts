// When the full-screen stage of the concert page counts as on screen. Pure, so
// the rule is tested apart from the DOM.

/** The stage counts as "in view" (autoplay, overlay header) from this share on. */
export const STAGE_VISIBLE_RATIO = 0.6;

export const stageIsMostlyVisible = (ratio: number) => ratio >= STAGE_VISIBLE_RATIO;
