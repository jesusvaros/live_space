import React, { useEffect, useRef } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import {
  BrowserRouter,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import BottomNav, { hidesBottomNav } from './components/BottomNav';
import ConcertDock from './features/live/ConcertDock';
import { Spinner } from './components/ui/AppPrimitives';
import { useAuth } from './contexts/AuthContext';
import { useWorkspace } from './contexts/WorkspaceContext';
import AppBackHandler from './app/AppBackHandler';
import MomentViewerHost from './features/moments/viewer/MomentViewerHost';
import AuthDeepLinks from './app/AuthDeepLinks';
import { hasSeenOnboarding } from './app/onboarding';
import { clearReturnTo, readReturnTo, rememberReturnTo, readLeavingTo } from './auth/returnTo';
import MomentNudges from './features/moments/MomentNudges';
import UploadLauncher from './features/upload/UploadLauncher';
import ConcertAlertsListener from './features/alerts/ConcertAlertsListener';
import PushNotifications from './features/notifications/PushNotifications';
import ShareTargetListener from './features/socialImport/ShareTargetListener';
import ShareArrival from './features/share/ShareArrival';
import { installShareForLaunch } from './features/share/installReferrer';
import { parseShareUrl, shareAppPath } from './shared/shareLinks';
import { useAppAnalytics } from './features/analytics/useAppAnalytics';
import { useHomeCitySync } from './features/agenda/useHomeCity';
import Welcome from './pages/Welcome';
import Events from './pages/Events';
import { lazyPage, registerRoutePreload } from './app/lazyPage';
import { rememberMapOpened } from './app/mapVisits';
import { whenRequestsSettle } from './lib/requestCache';
import { whenIdle } from './lib/whenIdle';

// The account sheet (and the sign-in form in it) is its own chunk, fetched
// as soon as the shell renders; until it is there openAuthSheet falls back
// to /welcome.
const AuthSheetHost = React.lazy(() => import('./auth/AuthSheetHost'));

// Screens load as separate chunks (app/lazyPage). The ones reachable from
// the tabs are fetched in the background once the first screen is up, so
// moving between screens never waits on a chunk (and never shows a loader for
// one); the one the app opens on loads before the first render (main.tsx).
const preloaders: Array<() => Promise<unknown>> = [];
const page = <T extends React.ComponentType<any>>(load: () => Promise<{ default: T }>, preload = true) => {
  const lazy = lazyPage(load);
  if (preload) preloaders.push(lazy.preload);
  return lazy;
};

const preloadPages = () => {
  for (const load of preloaders) void load().catch(() => undefined);
};

const Feed = page(() => import('./pages/Feed'));
// Dev-only playground for the concert player (mock moments); not in builds.
const TimelinePlayground = import.meta.env.DEV ? page(() => import('./pages/dev/TimelinePlayground'), false) : null;
const MerchPlayground = import.meta.env.DEV ? page(() => import('./pages/dev/MerchPlayground'), false) : null;
const ProfilePlayground = import.meta.env.DEV ? page(() => import('./pages/dev/ProfilePlayground'), false) : null;
const FriendsPlayground = import.meta.env.DEV ? page(() => import('./pages/dev/FriendsPlayground'), false) : null;
const TeamPlayground = import.meta.env.DEV ? page(() => import('./pages/dev/TeamPlayground'), false) : null;
const SchedulePlayground = import.meta.env.DEV ? page(() => import('./pages/dev/SchedulePlayground'), false) : null;
const MerchOrder = page(() => import('./pages/MerchOrder'), false);
const MerchOrders = page(() => import('./pages/MerchOrders'), false);
const SavedPhotos = page(() => import('./pages/SavedPhotos'), false);
const Friends = page(() => import('./pages/Friends'), false);
const Activity = page(() => import('./pages/Activity'), false);
const MerchManage = page(() => import('./pages/MerchManage'), false);
const Profile = page(() => import('./pages/Profile'));
const Discover = page(() => import('./pages/Discover'));
const ResetPassword = page(() => import('./pages/ResetPassword'), false);
const ProfileDetail = page(() => import('./pages/ProfileDetail'));
const ArtistProfile = page(() => import('./pages/ArtistProfile'));
const PostDetail = page(() => import('./pages/PostDetail'));
const VenueDetail = page(() => import('./pages/VenueDetail'));
const Admin = page(() => import('./pages/Admin'), false);
const CreateEventPage = page(() => import('./pages/CreateEvent'), false);
const EventDetail = page(() => import('./pages/EventDetail'));
// Not preloaded: MapLibre (~300 kB gzip plus its worker) only loads on the Map tab.
const Map = page(() => import('./pages/Map'), false);
const Upload = page(() => import('./pages/Upload'));
const Onboarding = page(() => import('./pages/Onboarding'));
const SuggestedUpload = page(() => import('./pages/SuggestedUpload'));
const Import = page(() => import('./pages/Import'));
const Wrapped = page(() => import('./pages/Wrapped'), false);
const GestionEstadisticas = page(() => import('./pages/GestionEstadisticas'), false);
const LegalPage = page(() => import('./pages/LegalPage'), false);
const SettingsScreen = page(() => import('./features/settings/SettingsScreen'));
const ClaimProfile = page(() => import('./pages/ClaimProfile'), false);
const Management = page(() => import('./pages/Management'), false);
const FestivalDetail = page(() => import('./pages/FestivalDetail'));
const FestivalTimetable = page(() => import('./pages/FestivalTimetable'), false);
const EventQr = page(() => import('./pages/EventQr'), false);
const GestionPerfil = page(() => import('./pages/GestionPerfil'), false);
const GestionEquipo = page(() => import('./pages/GestionEquipo'), false);
const JoinByLink = page(() => import('./pages/JoinByLink'), false);
const AgendaSetup = page(() => import('./pages/AgendaSetup'));

// The screen the app opens on, by path: its chunk loads with the cache.
registerRoutePreload(/^\/(event\/|concierto\/)/, EventDetail);
registerRoutePreload(/^\/(tabs\/venue\/|sala\/)/, VenueDetail);
registerRoutePreload(/^\/(tabs\/artist\/|artista\/)/, ArtistProfile);
registerRoutePreload(/^\/tabs\/map/, Map);
registerRoutePreload(/^\/tabs\/profile/, Profile);
registerRoutePreload(/^\/tabs\/discover/, Discover);
registerRoutePreload(/^\/tabs\/(feed|mySpace)/, Feed);
registerRoutePreload(/^\/tabs\/festival\//, FestivalDetail);

const deferredPage = (page: React.ReactNode) => (
  <React.Suspense fallback={<div className="h-full min-h-48 bg-app-bg" />}>
    {page}
  </React.Suspense>
);

const LegacyEntityRedirect: React.FC<{ type: 'artist' | 'venue' }> = ({ type }) => {
  const location = useLocation();
  const id = location.pathname.split('/').filter(Boolean).at(-1);
  return <Navigate to={id ? `/tabs/${type}/${id}` : '/tabs/events'} replace />;
};

const UploadRedirect = () => {
  const location = useLocation();
  return <Navigate to={`/tabs/upload${location.search}`} replace />;
};

// /c/<id>?de=<username>: the public share link, when it is opened inside the
// app's own router (the installed app gets it through AuthDeepLinks).
const SharedLinkRedirect = () => {
  const location = useLocation();
  const target = parseShareUrl(`https://app${location.pathname}${location.search}`);
  return <Navigate to={target ? shareAppPath(target) : '/tabs/events'} replace />;
};

const CreateEventRedirect = () => {
  const location = useLocation();
  return <Navigate to="/tabs/create-event" replace state={location.state} />;
};

const RequireAuth: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, loading } = useAuth();
  const location = useLocation();
  useEffect(() => {
    if (user) clearReturnTo();
  }, [user]);
  if (loading) {
    return (
      <div className="flex h-full min-h-48 items-center justify-center bg-app-bg text-white">
        <Spinner />
      </div>
    );
  }
  if (!user) {
    const leavingTo = readLeavingTo();
    if (leavingTo) return <Navigate to={leavingTo} replace />;
    // Back here after signing in (e.g. a concert QR scanned without an account).
    rememberReturnTo(`${location.pathname}${location.search}`);
    return <Navigate to="/welcome" replace />;
  }
  return <>{children}</>;
};

// First open without an account goes to the onboarding, once. Not when the
// app was opened by a link (a concert QR, a shared concert) or was just
// installed from one (Play install referrer): that person came for
// something specific.
const FirstRunGate = () => {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const checked = useRef(false);
  useEffect(() => {
    if (checked.current || loading) return;
    checked.current = true;
    if (user || hasSeenOnboarding()) return;
    const onHome = () => ['/', '/tabs/events'].includes(window.location.pathname);
    const go = () => {
      if (onHome()) navigate('/bienvenida', { replace: true });
    };
    if (!Capacitor.isNativePlatform()) {
      go();
      return;
    }
    CapacitorApp.getLaunchUrl()
      .then(async launch => {
        if (launch?.url) return;
        // Just installed from a shared concert: ShareArrival opens it.
        if (await installShareForLaunch()) return;
        go();
      })
      .catch(go);
  }, [loading, user, navigate]);
  return null;
};

const WelcomeRoute = () => {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-app-bg text-white">
        <Spinner />
      </div>
    );
  }
  return user ? <Navigate to={readReturnTo()} replace /> : <Welcome />;
};

const ProfileRoute: React.FC<{
  activeArtistId: string | null;
  activeVenueId: string | null;
  workspaceType?: string;
}> = ({ activeArtistId, activeVenueId, workspaceType }) => {
  const location = useLocation();
  // Old «Editar perfil» links: the form now lives in Ajustes.
  if (new URLSearchParams(location.search).has('edit')) return <Navigate to="/ajustes/perfil" replace />;
  if (workspaceType === 'artist' && activeArtistId) {
    return <Navigate to={`/tabs/artist/${activeArtistId}`} replace />;
  }
  if (workspaceType === 'venue' && activeVenueId) {
    return <Navigate to={`/tabs/venue/${activeVenueId}`} replace />;
  }
  return <Profile />;
};

type TabsLayoutProps = {
  mainTabHref: string;
  profileTabHref: string;
  isArtistWorkspace: boolean;
};

const TabsLayout: React.FC<TabsLayoutProps> = ({
  mainTabHref,
  profileTabHref,
  isArtistWorkspace,
}) => {
  const { pathname } = useLocation();
  void isArtistWorkspace;
  // Always there except in full-screen flows (upload, management, onboarding).
  const showNav = !hidesBottomNav(pathname) || pathname === profileTabHref;

  return (
    <div className="flex h-dvh min-h-0 flex-col bg-app-bg text-white">
      <div className="min-h-0 flex-1 overflow-hidden">
        {deferredPage(<Outlet />)}
      </div>
      {showNav ? <ConcertDock /> : null}
      {showNav ? <BottomNav mainTabHref={mainTabHref} profileTabHref={profileTabHref} /> : null}
    </div>
  );
};

const AppRoutes = () => {
  const { activeWorkspace } = useWorkspace();
  const activeArtistId = activeWorkspace?.type === 'artist'
    ? (activeWorkspace.artist as any)?.id || (activeWorkspace.artist as any)?.artist_id || null
    : null;
  const activeVenueId = activeWorkspace?.type === 'venue'
    ? (activeWorkspace.venue as any)?.id || (activeWorkspace.venue as any)?.venue_place_id || null
    : null;
  const profileTabHref = activeWorkspace?.type === 'artist' && activeArtistId
    ? `/tabs/artist/${activeArtistId}`
    : activeWorkspace?.type === 'venue' && activeVenueId
      ? `/tabs/venue/${activeVenueId}`
      : '/tabs/profile';
  const isArtistWorkspace = activeWorkspace?.type === 'artist';
  const mainTabHref = '/tabs/events';
  const { pathname } = useLocation();
  useAppAnalytics();
  // The home city: device copy and profile kept equal (Inicio, Ajustes).
  useHomeCitySync();
  const { profile } = useAuth();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const profileCityRef = useRef(profile?.primary_city ?? null);
  profileCityRef.current = profile?.primary_city ?? null;

  useEffect(() => {
    if (pathname.startsWith('/tabs/map')) rememberMapOpened();
  }, [pathname]);

  useEffect(() => {
    // Once the first screen's own requests have answered (not on a fixed
    // timer: on a slow link that overlapped them) and the browser is idle:
    // the other screens' code, then the other tabs' data.
    let cancelled = false;
    let cancelIdle: (() => void) | undefined;
    const start = async () => {
      // Let the first screen start its requests (effects, cache hydration).
      await new Promise(resolve => window.setTimeout(resolve, 300));
      await whenRequestsSettle();
      if (cancelled) return;
      cancelIdle = whenIdle(() => {
        if (cancelled) return;
        preloadPages();
        void import('./app/prefetchTabs').then(async ({ prefetchTabs, shouldSkipPrefetch }) => {
          if (cancelled || shouldSkipPrefetch(navigator)) return;
          // Whatever the screen asked for meanwhile goes first.
          await whenRequestsSettle();
          if (cancelled) return;
          void prefetchTabs({ pathname: pathnameRef.current, profileCity: profileCityRef.current });
        });
      });
    };
    void start();
    return () => {
      cancelled = true;
      cancelIdle?.();
    };
  }, []);

  return (
    <>
      <AppBackHandler mainTabPath={mainTabHref} />
      <AuthDeepLinks />
      <React.Suspense fallback={null}>
        <AuthSheetHost />
      </React.Suspense>
      <FirstRunGate />
      <MomentNudges />
      <UploadLauncher />
      <ConcertAlertsListener />
      <PushNotifications />
      <ShareTargetListener />
      <ShareArrival />
      <MomentViewerHost />
      <React.Suspense fallback={<div className="h-dvh bg-app-bg" />}>
        <Routes>
          <Route path="/welcome" element={<WelcomeRoute />} />
          <Route path="/bienvenida" element={deferredPage(<Onboarding />)} />
          <Route path="/profile/:id" element={<ProfileDetail />} />
          <Route path="/discover" element={<Navigate to="/tabs/discover" replace />} />
          <Route path="/artist/:id" element={<LegacyEntityRedirect type="artist" />} />
          <Route path="/venue/:id" element={<LegacyEntityRedirect type="venue" />} />
          <Route path="/admin" element={<RequireAuth>{deferredPage(<Admin />)}</RequireAuth>} />
          <Route path="/admin/grants" element={<Navigate to="/admin" replace />} />
          <Route path="/admin/create-artist" element={<Navigate to="/admin" replace />} />
          <Route path="/admin/create-venue" element={<Navigate to="/admin" replace />} />
          <Route path="/admin/access-grants" element={<Navigate to="/admin" replace />} />
          <Route path="/reset" element={<ResetPassword />} />
          <Route path="/gestion/merch" element={<RequireAuth>{deferredPage(<MerchManage />)}</RequireAuth>} />
          <Route path="/pedidos" element={<RequireAuth>{deferredPage(<MerchOrders />)}</RequireAuth>} />
          <Route path="/guardadas" element={<RequireAuth>{deferredPage(<SavedPhotos />)}</RequireAuth>} />
          <Route path="/amigos" element={<RequireAuth>{deferredPage(<Friends />)}</RequireAuth>} />
          <Route path="/actividad" element={<RequireAuth>{deferredPage(<Activity />)}</RequireAuth>} />
          <Route path="/pedidos/:id" element={<RequireAuth>{deferredPage(<MerchOrder />)}</RequireAuth>} />
          <Route path="/gestion/estadisticas" element={<RequireAuth>{deferredPage(<GestionEstadisticas />)}</RequireAuth>} />
          {/* Privacy policy, terms, account deletion, moments licence: bundled, no account needed. */}
          <Route path="/legal/:doc" element={deferredPage(<LegalPage />)} />
          <Route path="/ajustes" element={<RequireAuth>{deferredPage(<SettingsScreen />)}</RequireAuth>} />
          <Route path="/ajustes/:section" element={<RequireAuth>{deferredPage(<SettingsScreen />)}</RequireAuth>} />
          <Route path="/create-event" element={<RequireAuth><CreateEventRedirect /></RequireAuth>} />
          <Route path="/upload" element={<UploadRedirect />} />
          <Route path="/c/:id" element={<SharedLinkRedirect />} />
          {/* Morning-after nudge: clips found in the gallery, ready to publish */}
          <Route path="/subir/sugerido" element={<RequireAuth>{deferredPage(<SuggestedUpload />)}</RequireAuth>} />
          <Route path="/reclamar/enlace/:token" element={<RequireAuth>{deferredPage(<JoinByLink mode="claim" />)}</RequireAuth>} />
          <Route path="/reclamar/:type/:id" element={<RequireAuth>{deferredPage(<ClaimProfile />)}</RequireAuth>} />
          <Route path="/equipo/unirse/:token" element={<RequireAuth>{deferredPage(<JoinByLink mode="team" />)}</RequireAuth>} />
          <Route path="/gestion" element={<RequireAuth>{deferredPage(<Management />)}</RequireAuth>} />
          <Route path="/gestion/perfil" element={<RequireAuth>{deferredPage(<GestionPerfil />)}</RequireAuth>} />
          <Route path="/gestion/equipo" element={<RequireAuth>{deferredPage(<GestionEquipo />)}</RequireAuth>} />
          <Route path="/gestion/festival/:id" element={<RequireAuth>{deferredPage(<FestivalTimetable />)}</RequireAuth>} />
          <Route path="/gestion/evento/:id/qr" element={<RequireAuth>{deferredPage(<EventQr />)}</RequireAuth>} />
          <Route path="/gestion/sala/:id/qr" element={<RequireAuth>{deferredPage(<EventQr />)}</RequireAuth>} />
          <Route path="/empezar" element={<RequireAuth>{deferredPage(<AgendaSetup />)}</RequireAuth>} />
          <Route path="/importar" element={deferredPage(<Import />)} />
          <Route path="/wrapped" element={deferredPage(<Wrapped />)} />
          {TimelinePlayground ? <Route path="/dev/linea-de-tiempo" element={deferredPage(<TimelinePlayground />)} /> : null}
          {MerchPlayground ? <Route path="/dev/merch" element={deferredPage(<MerchPlayground />)} /> : null}
          {ProfilePlayground ? <Route path="/dev/perfil" element={deferredPage(<ProfilePlayground />)} /> : null}
          {FriendsPlayground ? <Route path="/dev/amigos" element={deferredPage(<FriendsPlayground />)} /> : null}
          {TeamPlayground ? <Route path="/dev/gestion" element={deferredPage(<TeamPlayground />)} /> : null}
          {SchedulePlayground ? <Route path="/dev/conciertos" element={deferredPage(<SchedulePlayground />)} /> : null}
          <Route
            path="/tabs"
            element={(
              <TabsLayout
                mainTabHref={mainTabHref}
                profileTabHref={profileTabHref}
                isArtistWorkspace={isArtistWorkspace}
              />
            )}
          >
            <Route path="feed" element={<Feed />} />
            <Route path="mySpace" element={<Feed />} />
            <Route path="create-event" element={<RequireAuth>{deferredPage(<CreateEventPage />)}</RequireAuth>} />
            <Route path="upload" element={deferredPage(<Upload />)} />
            <Route path="map" element={deferredPage(<Map />)} />
            <Route path="discover" element={<Discover />} />
            <Route path="events" element={<Events />} />
            <Route
              path="profile"
              element={<RequireAuth><ProfileRoute
                activeArtistId={activeArtistId}
                activeVenueId={activeVenueId}
                workspaceType={activeWorkspace?.type}
              /></RequireAuth>}
            />
            <Route path="artist/:id" element={<ArtistProfile />} />
            <Route path="venue/:id" element={<VenueDetail />} />
            <Route path="festival/:id" element={deferredPage(<FestivalDetail />)} />
            <Route index element={<Navigate to={mainTabHref} replace />} />
          </Route>
          <Route
            element={(
              <TabsLayout
                mainTabHref={mainTabHref}
                profileTabHref={profileTabHref}
                isArtistWorkspace={isArtistWorkspace}
              />
            )}
          >
            {/* Concert and moment pages keep the bottom bar too. */}
            <Route path="event/:id" element={<EventDetail />} />
            <Route path="concierto/:slug" element={<EventDetail />} />
            <Route path="post/:id" element={<PostDetail />} />
            <Route path="sala/:slug" element={<VenueDetail />} />
            <Route path="artista/:slug" element={<ArtistProfile />} />
            <Route path="madrid/conciertos/*" element={<Events />} />
            <Route path="barcelona/conciertos/*" element={<Events />} />
          </Route>
          <Route path="/" element={<Navigate to={mainTabHref} replace />} />
          <Route path="*" element={<Navigate to={mainTabHref} replace />} />
        </Routes>
      </React.Suspense>

    </>
  );
};

const App: React.FC = () => (
  <BrowserRouter>
    <AppRoutes />
  </BrowserRouter>
);

export default App;
