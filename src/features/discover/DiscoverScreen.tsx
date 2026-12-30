import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useToast } from '../../components/ui/AppPrimitives';
import { NAV_CLEARANCE } from '../../components/BottomNav';
import DiscoverSearchBar from './components/DiscoverSearchBar';
import DiscoverSegmentedControl from './components/DiscoverSegmentedControl';
import DiscoverEmptyState from './components/DiscoverEmptyState';
import DiscoverSkeletonList from './components/DiscoverSkeletonList';
import DiscoverRetry from './components/DiscoverRetry';
import ArtistRow from './components/ArtistRow';
import VenueRow from './components/VenueRow';
import { DiscoverArtist, DiscoverTabKey, DiscoverVenue } from './types';
import { useDebouncedValue } from './hooks/useDebouncedValue';
import { useDiscoverResults } from './hooks/useDiscoverResults';
import { useNearMatches, useSearch } from './hooks/useSearch';
import SearchResults, { SearchSection } from './components/SearchResults';
import type { SearchRowItem } from './components/SearchResultRow';
import type { SearchKind } from './services/discoverSearch.service';
import { forgetSearches, readRecentSearches, rememberSearch } from './services/recentSearches';
import { useStoredLocation } from '../../shared/hooks/useStoredLocation';
import { useFollowedSubjects } from '../../hooks/useFollowedSubjects';
import { SuggestConcertCard, SuggestConcertSheet } from '../suggestions/SuggestConcert';
import { askForAccount } from '../../auth/askForAccount';
import { FilterSheet } from '../../components/ui/FilterPills';
import { SuggestNameSheet, type NameRequest } from '../suggestions/SuggestName';
import SearchEmptyState, { AddMissing } from './components/SearchEmptyState';
import { addOptionsFor, shownQuery, type AddKind } from './addOptions';
import { track } from '../analytics/analytics';
import { useAuth } from '../../contexts/AuthContext';

type RouteState = { initialTab?: DiscoverTabKey } | undefined;

const KIND_OF_TAB: Record<DiscoverTabKey, SearchKind | null> = {
  all: null,
  artists: 'artist',
  venues: 'venue',
  events: 'event',
  people: 'profile',
};

const TAB_OF_KIND: Record<SearchKind, DiscoverTabKey> = {
  artist: 'artists',
  venue: 'venues',
  event: 'events',
  profile: 'people',
};

const PLACEHOLDER: Record<DiscoverTabKey, string> = {
  all: 'Artista, sala, concierto o persona',
  artists: 'Busca un artista',
  venues: 'Busca una sala',
  events: 'Busca un concierto',
  people: 'Busca a alguien',
};

const hrefOf = (item: SearchRowItem) => {
  if (item.kind === 'artist') return `/tabs/artist/${item.id}`;
  if (item.kind === 'venue') return `/tabs/venue/${item.id}`;
  if (item.kind === 'event') return `/event/${item.id}`;
  return `/profile/${item.id}`;
};

// One box searches everything: «Todo» shows the best of each kind (artists,
// venues, concerts, people) and each pill its whole list. With the box empty:
// what you opened last and the suggestions.
// Styles are secondary: one «Estilo ▾» dropdown next to Artistas / Salas;
// choosing one shows that style's artists. No style rows on the home view.

const DiscoverScreen: React.FC = () => {
  const navigate = useNavigate();
  const locationState = useLocation().state as RouteState;
  const storedLocation = useStoredLocation();
  const { presentToast } = useToast();

  const [tab, setTab] = useState<DiscoverTabKey>('all');
  const [query, setQuery] = useState('');
  const [style, setStyle] = useState<string | null>(null);
  const [suggestOpen, setSuggestOpen] = useState(false);
  // The search the link sheet was opened from, sent along as its note.
  const [suggestHint, setSuggestHint] = useState<string | undefined>(undefined);
  const [nameRequest, setNameRequest] = useState<NameRequest | null>(null);
  const { user } = useAuth();
  const [stylesOpen, setStylesOpen] = useState(false);
  // Short, so results follow the typing; emptying the box does not wait.
  const debouncedQuery = useDebouncedValue(query, 200);
  const kind = KIND_OF_TAB[tab];
  const search = useSearch(query.trim() ? debouncedQuery : '', kind);
  const [recents, setRecents] = useState(readRecentSearches);

  const { canFollow, isFollowing, isToggling, toggleFollowSubject } = useFollowedSubjects();

  const {
    loading,
    failed,
    refreshFailed,
    retry,
    suggestedArtistSections,
    suggestedVenueSections,
    styleShelves,
  } = useDiscoverResults({ tab, searching: search.active, location: storedLocation });

  const openResult = useCallback(
    (item: SearchRowItem) => {
      setRecents(rememberSearch(item));
      navigate(hrefOf(item));
    },
    [navigate],
  );

  useEffect(() => {
    if (locationState?.initialTab) {
      setTab(locationState.initialTab);
    }
  }, []);

  const selectedShelf = style ? styleShelves.find(shelf => shelf.style === style) ?? null : null;

  const onToggleFollow = async (subjectId: string, kind: 'artist' | 'venue') => {
    if (!canFollow) {
      askForAccount(navigate, `Crea tu cuenta para seguir ${kind === 'artist' ? 'artistas' : 'salas'} y ver cuándo tocan en Inicio.`);
      return;
    }
    const result = await toggleFollowSubject(subjectId, kind);
    if (!result.ok && result.reason === 'network') {
      presentToast({
        message: 'No se pudo seguir. Inténtalo de nuevo.',
        duration: 2000,
        position: 'top',
      });
    }
  };

  const artistGrid = (list: DiscoverArtist[]) => (
    <div className="grid grid-cols-3 gap-x-1.5 gap-y-2.5">
      {list.map(artist => (
        <ArtistRow
          key={artist.id}
          artist={artist}
          canFollow={canFollow}
          isFollowing={isFollowing(artist.subject_id)}
          followLoading={isToggling(artist.subject_id)}
          onToggleFollow={() => onToggleFollow(artist.subject_id, 'artist')}
          onOpenProfile={() => navigate(`/tabs/artist/${artist.id}`)}
        />
      ))}
    </div>
  );

  const venueList = (list: DiscoverVenue[]) => (
    <ul className="divide-y divide-app-line overflow-hidden rounded-2xl border border-app-line bg-app-surface">
      {list.map(venue => (
        <VenueRow
          key={venue.id}
          venue={venue}
          canFollow={canFollow}
          isFollowing={isFollowing(venue.subject_id)}
          followLoading={isToggling(venue.subject_id)}
          onToggleFollow={() => onToggleFollow(venue.subject_id, 'venue')}
          onOpenProfile={() => navigate(`/tabs/venue/${venue.id}`)}
        />
      ))}
    </ul>
  );

  const shelfHeading = (title: string, more: DiscoverTabKey) => (
    <div className="mb-3 flex min-h-10 items-center justify-between gap-3">
      <h2 className="font-display text-xl font-bold text-app-ink">{title}</h2>
      <button type="button" onClick={() => setTab(more)} className="min-h-10 shrink-0 text-sm font-semibold text-[#c9c5bd]">
        Ver más
      </button>
    </div>
  );

  // «¿No encuentras un concierto?»: where there is no search to start from.
  const suggestCard = (
    <SuggestConcertCard
      onOpen={() => {
        setSuggestHint(undefined);
        setSuggestOpen(true);
      }}
    />
  );

  // A search without what they wanted: add it from here. A concert opens the
  // ticket-link sheet (the search goes along as a note); a venue or an artist
  // the name sheet, already written. Both ask for the account at «Enviar».
  const searchedName = shownQuery(query);
  const addOptions = addOptionsFor(tab, searchedName);
  const isEmpty = search.active && !search.loading && !search.failed && search.hits.length === 0;
  const nearMatches = useNearMatches(search.query, kind, isEmpty);

  const openAdd = (added: AddKind, source: 'empty' | 'results') => {
    track('search_add_open', { kind: added, tab, source, signed_in: Boolean(user) });
    if (added === 'event') {
      setSuggestHint(searchedName);
      setSuggestOpen(true);
      return;
    }
    setNameRequest({ kind: added, name: searchedName });
  };

  // Counted once the empty state has stayed (not for every letter on the way).
  const emptyKey = isEmpty ? `${tab}:${search.query}` : null;
  const nearCount = nearMatches.length;
  useEffect(() => {
    if (!emptyKey) return;
    const timer = window.setTimeout(() => track('search_empty', { tab, near_matches: nearCount, length: emptyKey.length - tab.length - 1 }), 1500);
    return () => window.clearTimeout(timer);
  }, [emptyKey, nearCount]);

  const noResults = (
    <SearchEmptyState
      tab={tab}
      name={searchedName}
      options={addOptions}
      nearMatches={nearMatches}
      onAdd={added => openAdd(added, 'empty')}
      onOpen={openResult}
      onClear={() => setQuery('')}
      onSearchAll={tab === 'all' ? undefined : () => setTab('all')}
    />
  );

  // «Recientes»: what you opened from the search, of the tab's kind.
  const shownRecents = kind ? recents.filter(item => item.kind === kind) : recents;
  const recentSection = shownRecents.length > 0 ? (
    <SearchSection
      title="Recientes"
      items={shownRecents}
      onOpen={openResult}
      action={{ label: 'Borrar', onPress: () => setRecents(forgetSearches()) }}
    />
  ) : null;

  return (
    <div className={`flex flex-col gap-3.5 px-4 pt-[calc(18px+env(safe-area-inset-top,0px))] ${NAV_CLEARANCE}`}>
      <h1 className="font-poster text-[44px] leading-[0.9] text-app-ink">Explorar</h1>

      <DiscoverSearchBar
        value={query}
        placeholder={PLACEHOLDER[tab]}
        onChange={setQuery}
        onClear={() => setQuery('')}
      />

      <DiscoverSegmentedControl
        value={tab}
        onChange={setTab}
        trailing={
          tab === 'artists' && !query.trim() && styleShelves.length > 0 ? (
            <span className={`inline-flex min-h-10 items-center rounded-full text-sm font-semibold ${style ? 'bg-app-ink text-app-bg' : 'border border-app-line text-[#c9c5bd]'}`}>
              <button type="button" onClick={() => setStylesOpen(true)} className="inline-flex min-h-10 items-center gap-1 pl-4 pr-3">
                {style ?? 'Estilo'}
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
              {style ? (
                <button type="button" aria-label="Quitar estilo" onClick={() => setStyle(null)} className="-ml-1 inline-flex min-h-10 items-center pr-3.5">
                  ×
                </button>
              ) : null}
            </span>
          ) : null
        }
      />
      <FilterSheet
        isOpen={stylesOpen}
        title="Estilo"
        onClose={() => setStylesOpen(false)}
        options={styleShelves.map(shelf => ({ value: shelf.style, label: shelf.style }))}
        selected={style}
        onSelect={setStyle}
      />

      <div className="flex flex-col gap-[22px] pt-2">
        {/* Search bar, tabs and style picker never wait for the network:
            only this block shows a skeleton, keeps the last results on
            screen and offers «Reintentar» when the connection fails. */}
        {search.active && (
          search.loading ? (
            <DiscoverSkeletonList rows={5} variant="list" label="Buscando" />
          ) : search.failed ? (
            <DiscoverRetry empty onRetry={search.retry} />
          ) : search.hits.length === 0 ? (
            noResults
          ) : (
            <>
              <SearchResults hits={search.hits} kind={kind} onOpen={openResult} onSeeMore={next => setTab(TAB_OF_KIND[next])} />
              <AddMissing options={addOptions} onAdd={added => openAdd(added, 'results')} />
            </>
          )
        )}

        {!search.active && (tab === 'all' || tab === 'events' || tab === 'people') && recentSection}

        {!search.active && tab === 'events' && (
          <>
            {recentSection ? null : (
              <DiscoverEmptyState title="Busca un concierto" description="Por artista, sala o ciudad: «rosalía madrid» también vale." />
            )}
            {suggestCard}
          </>
        )}

        {!search.active && tab === 'people' && !recentSection && (
          <DiscoverEmptyState title="Busca a alguien" description="Por su nombre o su usuario." />
        )}

        {loading && <DiscoverSkeletonList rows={tab === 'venues' ? 6 : 9} variant={tab === 'venues' ? 'list' : 'grid'} />}

        {!loading && failed && <DiscoverRetry empty onRetry={() => void retry()} />}
        {!loading && !failed && refreshFailed && <DiscoverRetry empty={false} onRetry={() => void retry()} />}

        {!search.active && !loading && !failed && tab === 'all' && (
          <>
            {!recentSection && suggestedArtistSections.length === 0 && suggestedVenueSections.length === 0 ? (
              <>
                <DiscoverEmptyState title="Busca lo que quieras" description="Un artista, una sala, un concierto o una persona." />
                {suggestCard}
              </>
            ) : null}
            {/* A taste of each: the first shelf of artists and of venues. */}
            {suggestedArtistSections.slice(0, 1).map(section => (
              <section key={section.key}>
                {shelfHeading(section.title, 'artists')}
                {artistGrid(section.items.slice(0, 6))}
              </section>
            ))}
            {suggestedVenueSections.slice(0, 1).map(section => (
              <section key={section.key}>
                {shelfHeading(section.title, 'venues')}
                {venueList(section.items.slice(0, 4))}
              </section>
            ))}
          </>
        )}

        {!search.active && !loading && !failed && tab === 'artists' && (
          selectedShelf ? (
            <section>
              <h2 className="mb-3 font-display text-xl font-bold text-app-ink">{selectedShelf.style}</h2>
              {artistGrid(selectedShelf.items)}
            </section>
          ) : suggestedArtistSections.length === 0 ? (
            <DiscoverEmptyState
              title="Aún no hay artistas sugeridos"
              description="Busca por nombre para encontrar un artista."
            />
          ) : (
            <>
              {suggestedArtistSections.map(section => (
                <section key={section.key}>
                  <h2 className="mb-3 font-display text-xl font-bold text-app-ink">{section.title}</h2>
                  {artistGrid(section.items)}
                </section>
              ))}
            </>
          )
        )}

        {!search.active && !loading && !failed && tab === 'venues' && (
          suggestedVenueSections.length === 0 ? (
            <DiscoverEmptyState
              title="Aún no hay salas sugeridas"
              description="Busca por nombre para encontrar una sala."
            />
          ) : (
            suggestedVenueSections.map(section => (
              <section key={section.key}>
                <h2 className="mb-3 font-display text-xl font-bold text-app-ink">{section.title}</h2>
                {venueList(section.items)}
              </section>
            ))
          )
        )}
      </div>

      <SuggestConcertSheet isOpen={suggestOpen} hint={suggestHint} onOpen={() => setSuggestOpen(true)} onClose={() => setSuggestOpen(false)} />
      <SuggestNameSheet request={nameRequest} onRestore={setNameRequest} onClose={() => setNameRequest(null)} />
    </div>
  );
};

export default DiscoverScreen;
