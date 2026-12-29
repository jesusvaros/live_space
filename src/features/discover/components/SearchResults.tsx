import React from 'react';
import SearchResultRow, { SearchRowItem } from './SearchResultRow';
import { SearchHit, SearchKind, groupHits } from '../services/discoverSearch.service';

export const KIND_TITLE: Record<SearchKind, string> = {
  artist: 'Artistas',
  venue: 'Salas',
  event: 'Conciertos',
  profile: 'Personas',
};

type SearchSectionProps = {
  title: string;
  items: SearchRowItem[];
  onOpen: (item: SearchRowItem) => void;
  /** The button at the end of the heading («Ver más», «Borrar»). */
  action?: { label: string; onPress: () => void };
};

export const SearchSection: React.FC<SearchSectionProps> = ({ title, items, onOpen, action }) => (
  <section aria-label={title}>
    <div className="mb-1 flex min-h-10 items-center justify-between gap-3">
      <h2 className="font-display text-xl font-bold text-app-ink">{title}</h2>
      {action ? (
        <button type="button" onClick={action.onPress} className="min-h-10 shrink-0 text-sm font-semibold text-[#c9c5bd]">
          {action.label}
        </button>
      ) : null}
    </div>
    <ul className="divide-y divide-app-line">
      {items.map(item => (
        <SearchResultRow key={`${item.kind}:${item.id}`} item={item} onOpen={() => onOpen(item)} />
      ))}
    </ul>
  </section>
);

type SearchResultsProps = {
  hits: SearchHit[];
  /** Null = «Todo»: a block per kind; a kind: its whole list. */
  kind: SearchKind | null;
  onOpen: (item: SearchRowItem) => void;
  onSeeMore: (kind: SearchKind) => void;
};

const SearchResults: React.FC<SearchResultsProps> = ({ hits, kind, onOpen, onSeeMore }) => {
  if (kind) {
    return (
      <ul aria-label={KIND_TITLE[kind]} className="divide-y divide-app-line">
        {hits.map(hit => (
          <SearchResultRow key={`${hit.kind}:${hit.id}`} item={hit} onOpen={() => onOpen(hit)} />
        ))}
      </ul>
    );
  }
  return (
    <>
      {groupHits(hits).map(group => (
        <SearchSection
          key={group.kind}
          title={KIND_TITLE[group.kind]}
          items={group.items}
          onOpen={onOpen}
          action={group.hasMore ? { label: 'Ver más', onPress: () => onSeeMore(group.kind) } : undefined}
        />
      ))}
    </>
  );
};

export default SearchResults;
