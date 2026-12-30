// Status words a venue writes into the title of a concert on its agenda:
// «Las Rodes CANCELADO», «Metrika sold out», «The Cat Empire próximamente».
// They are not part of the concert's name: the pipeline takes them off and
// keeps what they say as a status. Pure and dependency-free, like the other
// title rules, so the normalizer and the tests share them.
//
// Rules:
//  1. Only at the edges of the title. At the end after a space, a separator
//     or in brackets («X CANCELADO», «X - Sold Out», «X (aplazado)»); at the
//     start only with a separator or brackets («CANCELADO: X», «[SOLD OUT] X»),
//     because a name can begin with one of these words.
//  2. Phrases nobody uses as a name are read in any case: «sold out»,
//     «entradas agotadas», «nueva fecha», «próximamente», «coming soon».
//  3. Bare adjectives («cancelado», «aplazada», «agotado»…) only count after a
//     plain space when written in capitals, the way a venue stamps them;
//     «Vuelo cancelado» keeps its name. With a separator or brackets, any case.
//  4. Something must be left: «Sold Out» alone, or «Los Suspendidos», is a name.
//  5. Several stamps come off together («X - NUEVA FECHA - SOLD OUT», «Haze
//     Sold Out - 2ª fecha») and the strongest wins: cancelled > postponed >
//     sold-out > rescheduled > last-tickets > venue-change > extra-date >
//     coming-soon.
//
// A venue that stamps a title usually renames the page too, so the capture
// arrives with another URL: a stamp left in the name is a second concert on
// the same night (Sala Pandora's «Haze 2ª fecha» and «Haze Sold Out - 2ª
// fecha»). src/dedupe/eventIdentity.ts matches on the name without stamps.

export type TitleStatus =
  | 'cancelled'
  | 'postponed'
  | 'sold-out'
  | 'rescheduled'
  | 'last-tickets'
  | 'venue-change'
  | 'extra-date'
  | 'coming-soon';

type Rule = { status: TitleStatus; words: string; phrase: boolean };

const RULES: Rule[] = [
  { status: 'cancelled', words: 'cancelad[oa]|cancel·?lat|cancel·?lada|suspendid[oa]|anulad[oa]|cancell?ed', phrase: false },
  { status: 'postponed', words: 'aplazad[oa]|pos(?:t)?puest[oa]|ajornat|ajornada|postponed', phrase: false },
  {
    status: 'sold-out',
    words: '(?:entradas|localidades)\\s+agotadas|entrades\\s+exhaurides|sarrerak\\s+agortuta|sold[\\s-]?out',
    phrase: true,
  },
  { status: 'sold-out', words: 'agotad[oa]|exhaurit|exhaurides', phrase: false },
  { status: 'rescheduled', words: 'nueva\\s+fecha|nova\\s+data|cambio\\s+de\\s+fecha|new\\s+date', phrase: true },
  { status: 'last-tickets', words: '[uú]ltimas\\s+(?:entradas|localidades)|last\\s+tickets', phrase: true },
  { status: 'venue-change', words: 'cambio\\s+de\\s+(?:sala|recinto)|canvi\\s+de\\s+sala', phrase: true },
  // «2ª fecha», «Segunda fecha», «bigarren eguna»: the night added when the
  // first one sold out. The date already tells them apart.
  {
    status: 'extra-date',
    words:
      '\\d{1,2}\\s?[ªºa]\\s+fecha|(?:segunda|tercera|cuarta)\\s+fecha|segona\\s+data|(?:2nd|second)\\s+date|bigarren\\s+(?:eguna|data)',
    phrase: true,
  },
  { status: 'coming-soon', words: 'pr[oó]ximamente|properament|coming\\s+soon', phrase: true },
];

const PRIORITY: TitleStatus[] = [
  'cancelled',
  'postponed',
  'sold-out',
  'rescheduled',
  'last-tickets',
  'venue-change',
  'extra-date',
  'coming-soon',
];

// Every stamp, for the matching key of eventIdentity.ts: there a stamp is
// dropped wherever it stands, capitals or not, because the key only compares
// concerts of the same venue and night.
export const TITLE_STATUS_WORDS = RULES.map(rule => rule.words).join('|');

const SEPARATOR = '[-–—|·:,/]';
const CLOSING = '[\\s!¡.*\\])]*';

// A status word after one of these is the end of a sentence, not a stamp
// («Todo Cancelado», «Nada está agotado»).
const DANGLING = new Set([
  'el', 'la', 'los', 'las', 'lo', 'un', 'una', 'the', 'els', 'les', 'de', 'del', 'y', 'e', 'o', 'en', 'a', 'por', 'para',
  'con', 'sin', 'of', 'and', 'is', 'esta', 'está', 'fue', 'ha', 'sido', 'no', 'muy', 'todo', 'nada', 'casi',
]);

const isUpper = (value: string) => value === value.toUpperCase() && value !== value.toLowerCase();

const usable = (rest: string) => {
  const words = rest.split(/\s+/).filter(Boolean);
  if (words.length === 0 || !/[\p{L}\p{N}]{2,}/u.test(rest)) return false;
  return !DANGLING.has(words[words.length - 1].toLowerCase());
};

const stripOnce = (title: string): { title: string; status: TitleStatus } | null => {
  for (const rule of RULES) {
    // «X - CANCELADO», «X (sold out)»: a separator or brackets, any case.
    const marked = new RegExp(`^(.+?)\\s*(?:${SEPARATOR}\\s*[(\\[]?|[(\\[])\\s*(?:${rule.words})${CLOSING}$`, 'iu').exec(title);
    if (marked && usable(marked[1])) return { title: marked[1].trim(), status: rule.status };

    // «X CANCELADO», «X sold out»: only a space before it.
    const bare = new RegExp(`^(.+?)\\s+(${rule.words})${CLOSING}$`, 'iu').exec(title);
    if (bare && (rule.phrase || isUpper(bare[2])) && usable(bare[1])) return { title: bare[1].trim(), status: rule.status };

    // «CANCELADO: X», «[SOLD OUT] X».
    const leading =
      new RegExp(`^[\\s¡!*]*[(\\[]\\s*(?:${rule.words})\\s*[)\\]]\\s*${SEPARATOR}?\\s*(.+)$`, 'iu').exec(title) ??
      new RegExp(`^[\\s¡!*]*(?:${rule.words})[!.*]*\\s*${SEPARATOR}\\s*(.+)$`, 'iu').exec(title);
    if (leading && /[\p{L}\p{N}]{2,}/u.test(leading[1])) return { title: leading[1].trim(), status: rule.status };
  }
  return null;
};

/**
 * The title without the status its source stamped on it, and that status.
 * `status` is null (and the title untouched) when there is none.
 */
export const splitTitleStatus = (input: string | undefined | null): { title: string; status: TitleStatus | null } => {
  let title = (input ?? '').trim();
  let status: TitleStatus | null = null;
  for (let round = 0; round < 4; round += 1) {
    const step = stripOnce(title);
    if (!step) break;
    title = step.title;
    if (status === null || PRIORITY.indexOf(step.status) < PRIORITY.indexOf(status)) status = step.status;
  }
  return { title, status };
};
