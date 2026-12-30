// The words of every «people you follow» signal inside a page, in one place:
// «Van Ana y 2 amigos más», «La siguen Ana y Luis», «Le gusta a Ana». Pure
// (no React, no Supabase).

export type ProofKind = 'going' | 'went' | 'follows-venue' | 'follows-artist' | 'likes';

const VERBS: Record<ProofKind, [one: string, many: string]> = {
  going: ['Va', 'Van'],
  went: ['Fue', 'Fueron'],
  'follows-venue': ['La sigue', 'La siguen'],
  'follows-artist': ['Le sigue', 'Le siguen'],
  likes: ['Le gusta a', 'Les gusta a'],
};

const SHEET_TITLES: Record<ProofKind, string> = {
  going: 'Amigos que van',
  went: 'Amigos que fueron',
  'follows-venue': 'Amigos que la siguen',
  'follows-artist': 'Amigos que le siguen',
  likes: 'Amigos a los que les gusta',
};

export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/**
 * `names` in the order to show them; `total` when there are more people than
 * names (the list was cut). Empty when there is nobody.
 */
export const proofLabel = (kind: ProofKind, names: string[], total = names.length): string => {
  const count = Math.max(total, names.length);
  if (count === 0 || names.length === 0) return '';
  const [one, many] = VERBS[kind];
  const first = firstName(names[0]);
  if (count === 1) return `${one} ${first}`;
  if (count === 2 && names[1]) return `${many} ${first} y ${firstName(names[1])}`;
  const rest = count - 1;
  return `${many} ${first} y ${rest} ${rest === 1 ? 'amigo' : 'amigos'} más`;
};

export const proofSheetTitle = (kind: ProofKind) => SHEET_TITLES[kind];

/** A concert's friends row: «Van…» before and during it, «Fueron…» once it is over. */
export const attendanceProofKind = (isPast: boolean): ProofKind => (isPast ? 'went' : 'going');
