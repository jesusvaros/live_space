import React, { useEffect, useMemo, useRef, useState } from 'react';
import AppShell from '../components/AppShell';
import { useLastKnownLocation } from '../shared/hooks/useLastKnownLocation';
import { readStoredLocation } from '../shared/hooks/useStoredLocation';
import { useFollowedSubjects } from '../hooks/useFollowedSubjects';
import { useFollowedEntities } from '../hooks/useFollowedEntities';
import { calculateDistanceKm, getEventCoverImage, toNumber } from '../features/events/utils';
import { NearbyEventListItem } from '../features/events/types';
import CityListingSection from '../features/events/sections/CityListingSection';
import FollowingSection from '../features/events/sections/FollowingSection';
import FestivalsSection from '../features/events/sections/FestivalsSection';
import { useAuth } from '../contexts/AuthContext';
import { useEventsList, useInicioPersonal, useUpcomingCities } from '../features/events/hooks/useEventsList';
import { followsPending, forYouPending, personalPending, type FollowsLoad } from '../features/events/homeLoading';
import { Skeleton } from '../components/ui/Skeleton';
import { useFollowedEvents } from '../features/events/hooks/useFollowedEvents';
import { useNearbyEvents } from '../features/events/hooks/useNearbyEvents';
import { useUserConcertHero } from '../features/events/hooks/useUserConcertHero';
import TimelineHeroSection from '../features/events/sections/TimelineHeroSection';
import GoingSection from '../features/events/sections/GoingSection';
import FriendsSection from '../features/friends/FriendsSection';
import ScanConcertFab from '../features/events/ScanConcertFab';
import WrappedCard from '../features/wrapped/WrappedCard';
import { HomeCustomizer, HomeSectionKey, useHomeLayout } from '../features/events/homeLayout';
import ForYouSection from '../features/events/sections/ForYouSection';
import { nearestCity as nearestOf, readTastes, sameCity } from '../features/agenda/agendaPrefs';
import { resolveHomeCity } from '../features/agenda/homeCity';
import { useHomeCity } from '../features/agenda/useHomeCity';
import { CityButton, CityPickerSheet } from '../features/agenda/CityPicker';
import { useConcertHistory } from '../features/agenda/useConcertHistory';
import { inicioWindow } from '../features/events/inicioWindow';
import { useFirstContent } from '../lib/perfTiming';
import { requestAppRefresh } from '../shared/hooks/useAppResume';
import { usePullToRefresh } from '../shared/pullToRefresh/usePullToRefresh';
import PullToRefreshIndicator from '../shared/pullToRefresh/PullToRefreshIndicator';

const NEARBY_RADIUS_KM = 50;
// How far a city's venues can sit from its representative point.
const CITY_SPREAD_KM = 30;
const Events: React.FC = () => {
  const { user, loading: authLoading } = useAuth();

  // No set-up screen forced after the account: «Según tus gustos» offers it.
  // The chosen city is one for the whole app (device + profile, see
  // features/agenda/homeCity.ts): Ajustes and the set-up change the same one.
  const { chosen: pickedCity, followingLocation, setCity, followLocation } = useHomeCity();
  const [pickerOpen, setPickerOpen] = useState(false);

  const [{ startOfToday, endOfNearbyWindow, startIso, endIso }] = useState(() => inicioWindow());

  const { location, requestLocation } = useLastKnownLocation();

  // The only place Inicio asks for the position: the visitor chose it.
  const followMyLocation = () => {
    followLocation();
    requestLocation();
  };

  // Nothing picked and no saved position: refresh it only when the visitor
  // already allowed it. Opening the app never pops the permission dialog; the
  // city picker and "Personalizar inicio" ask when the visitor wants it.
  useEffect(() => {
    if (pickedCity || readStoredLocation()) return;
    let cancelled = false;
    navigator.permissions
      ?.query({ name: 'geolocation' })
      .then(status => {
        if (!cancelled && status.state === 'granted') requestLocation();
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [pickedCity, requestLocation]);

  // The city picker and "where am I" only need the list of cities; the
  // listings below are downloaded for the chosen city alone.
  const { cities, ready: citiesReady } = useUpcomingCities({ startIso, endIso });
  const { hero, dismissPendingMoments } = useUserConcertHero();

  // The city of the closest concerts, when it is within reach.
  const nearestCity = useMemo(() => {
    const best = location ? nearestOf(cities, location) : null;
    return best && best.distanceKm <= NEARBY_RADIUS_KM + CITY_SPREAD_KM ? best.city : null;
  }, [cities, location]);

  // Chosen city, else where the visitor is, else Madrid.
  const city = useMemo(
    () => resolveHomeCity({ cities, chosen: pickedCity, nearest: nearestCity }),
    [cities, nearestCity, pickedCity],
  );
  // Nothing chosen yet: Inicio shows a guess, and says so.
  const guessing = !pickedCity && !followingLocation && citiesReady;

  // A picked city is known before the cities arrive; a position needs them
  // to tell which city it is in, so wait rather than load the wrong one.
  const listEnabled = citiesReady || Boolean(pickedCity) || !location;
  const { events, loading: listLoading, error: loadError } = useEventsList({ startIso, endIso, city, enabled: listEnabled });
  const loading = listLoading || !listEnabled;
  useFirstContent('inicio', events.length > 0);

  // "Cerca de ti" reaches 50 km: the city's listings cover it unless another
  // city with concerts is that close.
  const nearbyNeedsOtherCities = useMemo(() => {
    if (!location) return false;
    return cities.some(
      option =>
        !sameCity(option.name, city) &&
        option.latitude !== null &&
        option.longitude !== null &&
        calculateDistanceKm(location.lat, location.lng, option.latitude, option.longitude) <= NEARBY_RADIUS_KM + CITY_SPREAD_KM,
    );
  }, [cities, city, location]);
  const nearbyEvents = useNearbyEvents({
    location: nearbyNeedsOtherCities ? location : null,
    radiusKm: NEARBY_RADIUS_KM,
    startIso: startOfToday.toISOString(),
    endIso: endOfNearbyWindow.toISOString(),
  });

  const nearbyUpcoming = useMemo(() => {
    if (!location) return [] as NearbyEventListItem[];
    const items: NearbyEventListItem[] = [];
    for (const event of nearbyNeedsOtherCities ? nearbyEvents : events) {
      const startsAt = new Date(event.starts_at);
      if (startsAt < startOfToday || startsAt > endOfNearbyWindow) continue;

      const eventLat = toNumber(event.latitude ?? event.venue_place?.latitude ?? null);
      const eventLng = toNumber(event.longitude ?? event.venue_place?.longitude ?? null);
      if (eventLat === null || eventLng === null) continue;

      const distanceKm = calculateDistanceKm(location.lat, location.lng, eventLat, eventLng);
      if (distanceKm > NEARBY_RADIUS_KM) continue;
      items.push({ ...event, distanceKm });
    }
    items.sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime() || a.distanceKm - b.distanceKm);
    return items;
  }, [endOfNearbyWindow, events, location, nearbyEvents, nearbyNeedsOtherCities, startOfToday]);

  // Hero photos: nearby first, then anything upcoming that has a cover.
  const featured = useMemo(() => {
    const upcoming = events.filter(event => {
      const startsAt = new Date(event.starts_at);
      return startsAt >= startOfToday && startsAt <= endOfNearbyWindow && getEventCoverImage(event);
    });
    const nearbyIds = new Set(nearbyUpcoming.map(event => event.id));
    const ordered = [
      ...nearbyUpcoming.filter(event => getEventCoverImage(event)),
      ...upcoming.filter(event => !nearbyIds.has(event.id)),
    ];
    return ordered.slice(0, 6);
  }, [endOfNearbyWindow, events, nearbyUpcoming, startOfToday]);

  const { layout, setLayout, reset: resetLayout } = useHomeLayout();
  const [customizing, setCustomizing] = useState(false);

  const { followedSubjectIds } = useFollowedSubjects();
  const { entities: followedEntities } = useFollowedEntities(followedSubjectIds);
  const { history } = useConcertHistory(user?.id ?? null);
  // Followed artists and venues play in any city, not just the listings'.
  const followedEvents = useFollowedEvents(followedEntities, { startIso, endIso });
  const tastes = useMemo(() => readTastes(), []);

  // Loading with nothing saved: each section keeps its place with a skeleton
  // instead of showing its empty state (or nothing) and filling in later.
  const { personal, status: personalStatus } = useInicioPersonal();
  const load: FollowsLoad = {
    authLoading,
    signedIn: Boolean(user),
    personalStatus,
    hasPersonal: personal !== undefined,
    entitiesShown: followedEntities.length,
    entitiesExpected: personal?.entities.length ?? 0,
  };
  const personalLoading = personalPending(load);
  const followingLoading = followsPending(load);
  const forYouLoading = forYouPending({ ...load, listingsLoading: loading });

  const sections: Record<HomeSectionKey, React.ReactNode> = {
    going: <GoingSection userId={user?.id ?? null} loading={personalLoading} />,
    friends: <FriendsSection userId={user?.id ?? null} loading={personalLoading} />,
    forYou: (
      <ForYouSection
        events={events}
        city={city}
        entities={followedEntities}
        tastes={tastes}
        frequentVenues={history.venues}
        signedIn={Boolean(user)}
        loading={forYouLoading}
      />
    ),
    following: (
      <FollowingSection events={followedEvents} entities={followedEntities} signedIn={Boolean(user)} loading={followingLoading} />
    ),
    festivals: <FestivalsSection />,
    listings: (
      <div className="px-4 pt-8">
        <CityListingSection
          events={events}
          city={city}
          onOpenCityPicker={() => setPickerOpen(true)}
          loading={loading}
          error={loadError}
        />
      </div>
    ),
  };

  // Pull down from the top: every list of Inicio reloads.
  const contentRef = useRef<HTMLElement | null>(null);
  const pull = usePullToRefresh(contentRef, requestAppRefresh);

  return (
    <AppShell contentWrapperClassName={false} contentRef={contentRef}>
      <PullToRefreshIndicator {...pull} />
      {/* The city on top, where it is seen: the whole Inicio follows it. */}
      <div className="flex items-center gap-2 px-4 pb-3">
        <span className="shrink-0 font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-white/50">Conciertos en</span>
        <CityButton label={city} size="lg" onClick={() => setPickerOpen(true)} />
      </div>
      {guessing ? (
        <div className="mx-4 mb-3 flex items-center gap-2 rounded-2xl border border-dashed border-app-line p-3">
          <p className="min-w-0 flex-1 text-[13px] leading-snug text-white/75">¿Es {city} tu ciudad?</p>
          <button
            type="button"
            onClick={() => setCity(city)}
            className="min-h-10 shrink-0 rounded-full bg-app-accent px-4 text-[13px] font-semibold text-[#14151a]"
          >
            Sí
          </button>
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            className="min-h-10 shrink-0 rounded-full border border-app-line px-4 text-[13px] font-semibold text-app-ink"
          >
            Cambiar
          </button>
        </div>
      ) : !pickedCity && !followingLocation ? (
        // The cities are on their way: the question will be here, keep its place.
        <Skeleton className="mx-4 mb-3 h-[66px] border border-dashed border-app-line" />
      ) : null}

      <TimelineHeroSection
        state={hero}
        featured={featured}
        onDismissPendingMoments={hero.kind === 'just_attended' ? dismissPendingMoments : undefined}
      />

      <WrappedCard className="mx-4 mt-[22px]" />

      {layout.order
        .filter(key => !layout.hidden.includes(key))
        .map(key => (
          <React.Fragment key={key}>{sections[key]}</React.Fragment>
        ))}

      {/* Clears the tab bar and the floating «Tu entrada» + «Escanear QR» stack (96 + 56 + 12 + 56 + gap). */}
      <div className="flex justify-center px-4 pb-[calc(236px+env(safe-area-inset-bottom,0px))] pt-8">
        <button
          type="button"
          onClick={() => setCustomizing(true)}
          className="inline-flex min-h-11 items-center rounded-full border border-app-line px-4 text-sm font-semibold text-white/70"
        >
          Personalizar inicio
        </button>
      </div>

      <ScanConcertFab />

      <CityPickerSheet
        isOpen={pickerOpen}
        onDismiss={() => setPickerOpen(false)}
        cities={cities}
        current={city}
        followingLocation={followingLocation}
        loading={!citiesReady}
        onPick={setCity}
        onUseLocation={followMyLocation}
      />

      <HomeCustomizer
        isOpen={customizing}
        onDismiss={() => setCustomizing(false)}
        layout={layout}
        onChange={setLayout}
        onReset={resetLayout}
      />
    </AppShell>
  );
};

export default Events;
