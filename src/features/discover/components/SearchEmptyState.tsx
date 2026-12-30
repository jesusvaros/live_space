import React from 'react';
import { IconMap, IconMic, IconPlus, IconTicket } from '../../../components/icons';
import type { AddKind } from '../addOptions';
import type { DiscoverTabKey } from '../types';
import type { SearchHit } from '../services/discoverSearch.service';
import { SearchSection } from './SearchResults';
import type { SearchRowItem } from './SearchResultRow';

// A search without results is where people tell us what is missing: the
// options to add it take the screen (one per kind, each with its own shape:
// ticket, pin, mic), the most likely one first and filled. Above them, what
// the same text finds in the other tabs («Quizá quisiste decir»).

const ICON: Record<AddKind, React.FC<{ size?: number }>> = {
  event: IconTicket,
  venue: IconMap,
  artist: IconMic,
};

/** The row's two lines; `name` is what was searched. */
export const addCopy = (kind: AddKind, name: string): { title: string; detail: string } => {
  if (kind === 'event') return { title: 'Añadir este concierto', detail: 'Pega el link de las entradas y lo traemos' };
  if (kind === 'venue') return { title: `Sugerir la sala «${name}»`, detail: 'Nos basta con el nombre; la ciudad ayuda' };
  return { title: `Sugerir el artista «${name}»`, detail: 'Nos basta con el nombre' };
};

const HEADLINE: Record<DiscoverTabKey, (name: string) => { title: string; detail: string }> = {
  all: name => ({ title: `No tenemos «${name}»`, detail: '¿Falta en Live Space? Dinos qué es y lo añadimos.' }),
  events: name => ({ title: `Ningún concierto para «${name}»`, detail: '¿Sabes dónde se venden las entradas? Con el link lo añadimos.' }),
  venues: name => ({ title: `Ninguna sala para «${name}»`, detail: 'Si falta, dínoslo: la revisamos y la añadimos.' }),
  artists: name => ({ title: `Ningún artista para «${name}»`, detail: 'Si falta, dínoslo: lo revisamos y lo añadimos.' }),
  people: name => ({ title: `Nadie para «${name}»`, detail: 'Prueba con su nombre de usuario.' }),
};

type AddRowProps = {
  kind: AddKind;
  name: string;
  primary: boolean;
  onPress: () => void;
};

const AddRow: React.FC<AddRowProps> = ({ kind, name, primary, onPress }) => {
  const Icon = ICON[kind];
  const copy = addCopy(kind, name);
  return (
    <li>
      <button
        type="button"
        onClick={onPress}
        className={`flex min-h-[68px] w-full items-center gap-3 border px-3 py-2.5 text-left ${
          primary ? 'border-app-accent bg-app-accent text-[#14151a]' : 'border-app-line bg-app-surface text-app-ink'
        }`}
      >
        <span
          aria-hidden="true"
          className={`grid h-11 w-11 shrink-0 place-items-center border ${primary ? 'border-[#14151a]/25' : 'border-app-line'}`}
        >
          <Icon size={22} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 break-words text-[15px] font-bold leading-snug">{copy.title}</span>
          <span className={`block text-xs ${primary ? 'text-[#14151a]/70' : 'text-white/55'}`}>{copy.detail}</span>
        </span>
        <span aria-hidden="true" className="shrink-0">
          <IconPlus size={20} />
        </span>
      </button>
    </li>
  );
};

type SearchEmptyStateProps = {
  tab: DiscoverTabKey;
  /** What was searched, as typed. */
  name: string;
  /** What can be added from here, the most likely first. */
  options: AddKind[];
  /** The same text in the other tabs. */
  nearMatches: SearchHit[];
  onAdd: (kind: AddKind) => void;
  onOpen: (item: SearchRowItem) => void;
  onClear: () => void;
  /** Kind tabs only: look in «Todo». */
  onSearchAll?: () => void;
};

const SearchEmptyState: React.FC<SearchEmptyStateProps> = ({ tab, name, options, nearMatches, onAdd, onOpen, onClear, onSearchAll }) => {
  const headline = HEADLINE[tab](name);
  return (
    <div className="flex flex-col gap-5" data-testid="search-empty">
      <div>
        <h2 className="break-words font-display text-2xl font-bold leading-tight text-app-ink">{headline.title}</h2>
        <p className="mt-1.5 text-sm text-[#c9c5bd]">{headline.detail}</p>
      </div>

      {nearMatches.length > 0 ? (
        <SearchSection title="Quizá quisiste decir" items={nearMatches} onOpen={onOpen} />
      ) : null}

      {options.length > 0 ? (
        <section aria-label="Añadir lo que falta">
          {options.length > 1 || nearMatches.length > 0 ? (
            <h2 className="mb-2 font-display text-xl font-bold text-app-ink">{nearMatches.length > 0 ? '¿No es ninguno?' : '¿Qué es?'}</h2>
          ) : null}
          <ul className="flex flex-col gap-2">
            {options.map((kind, index) => (
              <AddRow key={kind} kind={kind} name={name} primary={index === 0} onPress={() => onAdd(kind)} />
            ))}
          </ul>
        </section>
      ) : null}

      <div className="flex flex-wrap gap-x-5">
        {onSearchAll ? (
          <button type="button" onClick={onSearchAll} className="min-h-11 text-sm font-semibold text-app-ink underline underline-offset-4">
            Buscar en todo
          </button>
        ) : null}
        <button type="button" onClick={onClear} className="min-h-11 text-sm font-semibold text-[#c9c5bd] underline underline-offset-4">
          Borrar búsqueda
        </button>
      </div>
    </div>
  );
};

export default SearchEmptyState;

const SHORT: Record<AddKind, string> = { event: 'Concierto', venue: 'Sala', artist: 'Artista' };

type AddMissingProps = {
  options: AddKind[];
  onAdd: (kind: AddKind) => void;
};

/** The small version, at the end of a list of results. */
export const AddMissing: React.FC<AddMissingProps> = ({ options, onAdd }) => {
  if (options.length === 0) return null;
  return (
    <section aria-label="¿No está lo que buscas?" className="border-t border-app-line pt-4">
      <h2 className="text-sm font-semibold text-app-ink">¿No está lo que buscas?</h2>
      <p className="mt-0.5 text-xs text-white/55">Añádelo tú: lo revisamos y lo publicamos.</p>
      <div className="mt-3 flex gap-2">
        {options.map(kind => {
          const Icon = ICON[kind];
          return (
            <button
              key={kind}
              type="button"
              onClick={() => onAdd(kind)}
              aria-label={`Añadir ${SHORT[kind].toLocaleLowerCase('es')}`}
              className="flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 border border-app-line bg-app-surface px-2 text-sm font-semibold text-app-ink"
            >
              <Icon size={16} />
              <span className="truncate">{SHORT[kind]}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
};
