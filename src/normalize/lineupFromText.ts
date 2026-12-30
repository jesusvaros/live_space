// The line-up of a festival night, read from the text of its page when the
// title only names the night («HypeMe! Fest nº7»). Prose is full of commas
// and capital letters, so only one very plain shape is accepted:
//
//   «Este 2027 con Teo Lucadamo, Los Vinagres, Las dianas, Perfecto Miserable
//    y Helicóptero Boom.»
//
// a cue («con», «cartel:», «line-up:», «actúan»…) right before a list of at
// least three short names, each starting with a capital letter or a digit,
// that runs to the end of the sentence. A list that mentions a genre («Punk
// Rock, Rock Alternativo y Post-Grunge») or reads like a sentence is left
// alone: better no artist than a wrong one. Pure and dependency-free.

const MIN_ACTS = 3;
const MAX_ACTS = 30;
const MAX_WORDS = 5;
const MAX_NAME_LENGTH = 40;

const CUE_RE =
  /(?<![\p{L}\d])(?:con|amb|cartel|line-?up|act[uú]an|actuar[aá]n|tocan|tocar[aá]n|artistas|bandas|grupos)(?:\s+(?:confirmad[oa]s|formado\s+por))?\s*:?\s+(?=[\p{Lu}\d])/giu;
const SENTENCE_END_RE = /[.!?…\n]|$/u;
const GENRE_RE =
  /(?<![\p{L}\d])(?:rock|punk|pop|emo|grunge|metal|jazz|indie|folk|blues|soul|funk|reggae|hip[- ]?hop|rap|trap|techno|house|electr[oó]nica|flamenco|garage|noise|hardcore|ska|swing|country|rumba|cumbia|salsa|reggaeton)(?![\p{L}\d])/iu;
// Lowercase words that belong to a sentence, not to a name. Case-sensitive on
// purpose: «Y La Bamba», «Por Ejemplo» are names.
const PROSE_WORD_RE =
  /(?<![\p{L}\d])(?:que|para|por|en|con|sin|su|sus|un|una|unos|unas|al|lo|se|es|son|más|muy|como|desde|hasta|este|esta|estos|estas|nos|nuestro|nuestra|entre|sobre|también|donde|cuando|será|serán|han|hay|ya)(?![\p{L}\d])/u;
const LAST_CONJUNCTION_RE = /\s+(?:y|e|i|and|&)\s+(?=[\p{Lu}\d])/u;

const collapse = (value: string): string => value.replace(/\s+/g, ' ').trim();

const isName = (value: string): boolean =>
  value.length > 0 &&
  value.length <= MAX_NAME_LENGTH &&
  value.split(' ').length <= MAX_WORDS &&
  /^[\p{Lu}\d]/u.test(value) &&
  !GENRE_RE.test(value) &&
  !PROSE_WORD_RE.test(value);

const namesOfList = (list: string): string[] => {
  const pieces = list.split(/,\s+/).map(collapse);
  if (pieces.length < MIN_ACTS - 1) return [];
  // «…, Perfecto Miserable y Helicóptero Boom»: the last piece holds the
  // final conjunction. Split on the last one, so «Viva Suecia y Carolina
  // Durante» as a last piece gives two names and «Ciro y los Persas» one.
  const last = pieces[pieces.length - 1];
  const conjunctions = Array.from(last.matchAll(new RegExp(LAST_CONJUNCTION_RE, 'gu')));
  const cut = conjunctions.at(-1);
  const names =
    cut && cut.index !== undefined
      ? [...pieces.slice(0, -1), collapse(last.slice(0, cut.index)), collapse(last.slice(cut.index + cut[0].length))]
      : pieces;
  if (names.length < MIN_ACTS || names.length > MAX_ACTS || !names.every(isName)) return [];
  const seen = new Set<string>();
  return names.filter((name) => {
    const key = name.toLocaleLowerCase('es');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/** Performer names in the order the text gives them (headliner first), or none. */
export const lineupFromDescription = (text: string | null | undefined): string[] => {
  const value = (text || '').replace(/[ \t\r]+/g, ' ');
  for (const cue of value.matchAll(CUE_RE)) {
    const start = (cue.index ?? 0) + cue[0].length;
    const rest = value.slice(start);
    const end = rest.search(SENTENCE_END_RE);
    const names = namesOfList(rest.slice(0, end < 0 ? rest.length : end));
    if (names.length >= MIN_ACTS) return names;
  }
  return [];
};
