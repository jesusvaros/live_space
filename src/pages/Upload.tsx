import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Content, Modal, Spinner } from '../components/ui/AppPrimitives';
import { useLocation, useNavigate } from 'react-router-dom';
import { EventSetlistEntry } from '../lib/types';
import { useAuth } from '../contexts/AuthContext';
import SetlistProposalAction from '../features/setlist/SetlistProposalAction';
import QrScanner from '../components/QrScanner';
import { buildMomentItems, momentItemFromGallery, momentItemFromNativePick, releasePreview, MomentItem } from '../lib/moments';
import AppShell from '../components/AppShell';
import GeneratedPoster from '../components/ui/GeneratedPoster';
import { IconCamera, IconChevronDown, IconMic, IconPlay, IconPlus, IconQrCode } from '../components/icons';
import ConcertSlider from '../features/upload/ConcertSlider';
import {
  NOW_WINDOW_MS,
  buildConcertSlides,
  isDetectionReason,
  referenceTime,
  searchConcertSlides,
  type ConcertSlide,
} from '../features/upload/concertSlides';
import { fetchPlanIds } from '../features/upload/plans';
import { takeUploadLaunch } from '../features/upload/uploadLaunch';
import VideoThumb from '../components/ui/VideoThumb';
import { fetchEventCardById, fetchUploadCandidates, searchPastConcerts } from '../data/eventQueries';
import { eventService } from '../services/event.service';
import { enqueueMomentUploads, isNativeMediaAvailable, pickMomentMedia } from '../media';
import { deleteNativeFile } from '../media/native';
import { distanceToConcert, songAtTime } from '../lib/songAssignment';
import { hasReliableTime, rankConcerts, type DetectionReason } from '../lib/concertDetection';
import { SuggestConcertSheet } from '../features/suggestions/SuggestConcert';
import { EventListItem } from '../features/events/types';
import { ReuseNotice } from '../features/community';
import { getEventCoverImage, getPrimaryArtistName } from '../features/events/utils';
import { parseScannedUploadValue } from '../lib/uploadQr';
import { eventManagementService } from '../services/eventManagement.service';
import { canGoBack } from '../app/useGoBack';
import AuthPanel from '../auth/AuthPanel';
import { clearReturnTo, rememberReturnTo } from '../auth/returnTo';
import { getUploadDraftStore, hasUploadDraft } from '../features/upload/uploadDraft';
import { markOnboardingSeen } from '../app/onboarding';
import { readStoredCity, sameCity } from '../features/agenda/agendaPrefs';
import AttendanceSuggestion from '../features/events/AttendanceSuggestion';
import { attendanceTargetFor, markAttendance } from '../features/events/attendance';
import GalleryRangeSheet from '../features/moments/GalleryRangeSheet';
import {
  canReadGallery,
  checkGalleryPermission,
  galleryUploadItem,
  isGalleryScanAvailable,
  type GalleryAsset,
  type GalleryPermission,
} from '../media/native/gallery';
import type { MomentUploadItem } from '../media';
import { PHOTOS_PER_CONCERT } from '../media/limits';
import { track } from '../features/analytics/analytics';

const DAY_MS = 24 * 60 * 60 * 1000;

const pad = (value: number) => value.toString().padStart(2, '0');
const clock = (date: Date | null) =>
  date ? date.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : '—';
const duration = (seconds: number | undefined) =>
  seconds && Number.isFinite(seconds) ? `${Math.floor(seconds / 60)}:${pad(Math.round(seconds % 60))}` : null;

/** «Hoy, 21:30»; just the day when the concert's time was never announced (time_tbc). */
const eventWhen = (event: Pick<EventListItem, 'starts_at' | 'time_tbc'>) => {
  const date = new Date(event.starts_at);
  const today = new Date();
  const yesterday = new Date(today.getTime() - DAY_MS);
  const time = event.time_tbc ? '' : `, ${date.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`;
  if (date.toDateString() === today.toDateString()) return `Hoy${time}`;
  if (date.toDateString() === yesterday.toDateString()) return `Ayer${time}`;
  return `${date.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '')}${time}`;
};

const eventTitle = (event: EventListItem) =>
  `${getPrimaryArtistName(event)}${event.venue_place?.name ? ` · ${event.venue_place.name}` : ''}`;

const CloseIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

const inCity = (event: EventListItem, city: string | null) =>
  Boolean(city && sameCity((event.city || event.venue_place?.city || '').trim(), city));

const venueOf = (event: EventListItem) => {
  const lat = event.venue_place?.latitude ?? event.latitude;
  const lng = event.venue_place?.longitude ?? event.longitude;
  return typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : null;
};

// The concert that fits the media's capture times and, when the files carry
// it, where they were taken (lib/concertDetection.ts). The locations are only
// compared in memory here; they are never uploaded or stored.
// Every concert that fits, best first (several when two gigs share the night
// and the place).
const rankEvents = (items: MomentItem[], events: EventListItem[], city: string | null) =>
  rankConcerts(
    items,
    events.map(event => ({
      event,
      startsAt: event.starts_at,
      endsAt: event.ends_at,
      venue: venueOf(event),
      local: inCity(event, city),
    })),
  );

// A picked item that will not be published: its preview and, for the app's
// system picker, the native copy (iOS) or read grant (Android) and thumbnail.
const discardItem = (item: MomentItem) => {
  releasePreview(item);
  void deleteNativeFile(item.nativePath);
  void deleteNativeFile(item.nativeThumbnailPath);
};

// The picks not published yet, kept on the device (features/upload/uploadDraft.ts).
// A draft that expired without being published frees its native files.
const draftStore = () =>
  getUploadDraftStore(expired =>
    expired.forEach(item => {
      void deleteNativeFile(item.nativePath);
      void deleteNativeFile(item.nativeThumbnailPath);
    }),
  );

const SEARCH_DEBOUNCE_MS = 250;

const byCaptureTime = (left: MomentItem, right: MomentItem) =>
  (left.captureAt?.getTime() ?? 0) - (right.captureAt?.getTime() ?? 0);

const searchText = (event: EventListItem) => [
  event.name,
  getPrimaryArtistName(event),
  event.venue_place?.name,
  event.venue_place?.city,
  event.city,
];

const SearchIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <circle cx="11" cy="11" r="6.5" />
    <path d="M16 16l4.5 4.5" />
  </svg>
);

const QrWelcome: React.FC<{
  event: EventListItem | null;
  error: string;
  onPick: () => void;
  onChooseOther: () => void;
  onClose: () => void;
}> = ({ event, error, onPick, onChooseOther, onClose }) => {
  const cover = event ? getEventCoverImage(event) : null;
  const venue = event?.venue_place;
  return (
    <div className="relative flex min-h-full flex-col bg-app-bg">
      <div className="relative h-[46dvh] min-h-[280px] w-full overflow-hidden">
        {event ? (
          cover ? (
            <img src={cover} alt="" className="h-full w-full object-cover" />
          ) : (
            <GeneratedPoster title={getPrimaryArtistName(event)} variant="hero" />
          )
        ) : (
          <div className="h-full w-full bg-app-surface" />
        )}
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(13,14,18,0.2)_0%,rgba(13,14,18,0.55)_55%,#0d0e12_100%)]" aria-hidden />
        <button
          type="button"
          aria-label="Cerrar"
          onClick={onClose}
          className="absolute left-3 top-[calc(10px+env(safe-area-inset-top,0px))] flex h-11 w-11 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur"
        >
          <CloseIcon />
        </button>
      </div>

      <div className="-mt-24 relative flex flex-1 flex-col gap-5 px-5 pb-[calc(28px+env(safe-area-inset-bottom,0px))]">
        <div>
          <p className="m-0 font-mono text-xs font-semibold uppercase tracking-wide text-app-accent">Enhorabuena, estás aquí</p>
          {event ? (
            <>
              <h1 className="m-0 mt-2 font-display text-[40px] font-bold uppercase leading-[0.95] tracking-tight text-app-ink">
                {getPrimaryArtistName(event)}
              </h1>
              <p className="m-0 mt-2 text-base font-semibold text-app-ink">
                {[venue?.name, venue?.city].filter(Boolean).join(' · ')}
              </p>
              <p className="m-0 mt-0.5 text-sm text-[#c9c5bd]">{eventWhen(event)}</p>
            </>
          ) : error ? null : (
            <p className="mt-3 flex items-center gap-2 text-sm text-white/70">
              <Spinner className="h-4 w-4" /> Buscando el concierto…
            </p>
          )}
        </div>

        {error ? <p role="alert" className="m-0 text-sm text-rose-400">{error}</p> : null}

        <div className="mt-auto flex flex-col gap-3">
          <button
            type="button"
            onClick={onPick}
            className="flex h-14 w-full items-center justify-center gap-2 rounded-full bg-app-accent text-lg font-bold text-[#14151a]"
          >
            <IconPlus size={22} />
            Sube tus fotos y vídeos
          </button>
          <p className="m-0 text-center text-[13px] text-white/55">
            Cada uno irá a su canción. Sin registrarte para empezar.
          </p>
          <button
            type="button"
            onClick={onChooseOther}
            className="min-h-11 text-sm font-semibold text-white/70"
          >
            {event ? '¿No es este concierto?' : 'Elegir el concierto a mano'}
          </button>
        </div>
      </div>
    </div>
  );
};

const Upload: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, profile } = useAuth();
  // Where the user goes to concerts, when known: their concerts go first.
  const userCity = readStoredCity() || profile?.primary_city || null;
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  // A concert QR carries ?qr=<upload token> (resolved below) instead of the id.
  const presetToken = params.get('qr');
  // Scanned at the venue: welcome them to the concert and go straight to the
  // picker. The account is only asked for when they press «Publicar».
  // ?via=qr: scanned with the button on Inicio, whose QR only carried the id.
  const fromQr = Boolean(presetToken) || params.get('via') === 'qr';
  // Scanned with the button on Inicio: qr_scan was counted there.
  const qrCounted = Boolean((location.state as { qrCounted?: boolean } | null)?.qrCounted);
  const [tokenEventId, setTokenEventId] = useState<string | null>(null);
  const presetEventId = params.get('event') || tokenEventId;
  const presetSong = Number(params.get('song')) || null;

  // Picked from another screen's «Subir»: the gallery opened there and what
  // was chosen arrives with the navigation (features/upload/uploadLaunch.ts).
  const [launch] = useState(takeUploadLaunch);
  const [event, setEvent] = useState<EventListItem | null>(null);
  // Nobody chose yet: the best guess of the slider is the concert. A swipe, a
  // tap, a search or a QR turns it off and the choice stays.
  const [auto, setAuto] = useState(true);
  // The concert was recognised from the media (how), whoever confirmed it.
  const [detectedBy, setDetectedBy] = useState<DetectionReason | null>(null);
  // The concerts that fit the media, best first: the first cards of the slider.
  const [matches, setMatches] = useState<{ event: EventListItem; reason: DetectionReason }[]>([]);
  // Chosen by hand (search, QR, the concert page): first in the slider.
  const [pinned, setPinned] = useState<EventListItem | null>(null);
  // The user's «Voy»/«Fui»: offered right after what the media says.
  const [planIds, setPlanIds] = useState<ReadonlySet<string>>(() => new Set());
  // Opened for one concert (its page, a QR): the slider only shows on «Cambiar».
  const [changing, setChanging] = useState(false);
  // The files picked elsewhere are being read (dates, place).
  const [preparing, setPreparing] = useState(() => Boolean(launch) || hasUploadDraft());
  // The draft was read: from here on, what is on screen is what is saved.
  const [hydrated, setHydrated] = useState(false);
  // Picks of an earlier visit were put back: say so, and offer to drop them.
  const [restored, setRestored] = useState(false);
  // Concerts found by name on the server, whenever they were, and for which text.
  const [found, setFound] = useState<{ query: string; events: EventListItem[] } | null>(null);
  const [finding, setFinding] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  const questionId = useId();
  const missingConcertId = useId();
  const [suggestOpen, setSuggestOpen] = useState(false);
  // Signed in when the concert was recognised: «¿Marcamos que fuiste?» is
  // offered here. Otherwise it is offered on the concert page after publishing.
  const [detectedSignedIn, setDetectedSignedIn] = useState(false);
  const [setlist, setSetlist] = useState<EventSetlistEntry[]>([]);
  // Bumped when a setlist is saved from here (a manager's proposal applies at once).
  const [setlistVersion, setSetlistVersion] = useState(0);
  const [items, setItems] = useState<MomentItem[]>([]);
  const [durations, setDurations] = useState<Record<string, number>>({});
  const [songOverrides, setSongOverrides] = useState<Record<string, number | null>>({});
  const [candidates, setCandidates] = useState<EventListItem[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [songPickerFor, setSongPickerFor] = useState<string | null>(null);
  const [showScanner, setShowScanner] = useState(false);
  const [query, setQuery] = useState('');
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [error, setError] = useState('');
  const [authOpen, setAuthOpen] = useState(false);
  const [publishAfterAuth, setPublishAfterAuth] = useState(false);
  // Camera-roll access, checked (never requested) once there is a concert.
  const [galleryPermission, setGalleryPermission] = useState<GalleryPermission | null>(null);
  const [galleryChecked, setGalleryChecked] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const itemsRef = useRef<MomentItem[]>([]);
  // The newest request for concerts wins; whether it covers a search.
  const loadSeq = useRef(0);
  const widePool = useRef(false);
  // One concert was asked for and it has not been changed: no slider, no detection.
  const locked = Boolean(presetEventId) && !changing;

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  // Leaving without publishing: only the previews are freed. The picks stay
  // in the draft (with the picker's native files) for when they come back;
  // they go when published, removed, discarded or after a week.
  useEffect(() => () => itemsRef.current.forEach(releasePreview), []);

  // Someone who opens the app through a QR has already found out what it is for.
  useEffect(() => {
    if (fromQr) markOnboardingSeen();
  }, [fromQr]);

  useEffect(() => {
    if (!presetToken) return;
    let cancelled = false;
    eventManagementService
      .resolveUploadToken(presetToken)
      .then(eventId => {
        if (cancelled) return;
        if (!qrCounted) track('qr_scan', { source: 'link', valid: Boolean(eventId) });
        if (eventId) setTokenEventId(eventId);
        else setError('Este QR ya no es válido. Elige el concierto a mano.');
      })
      .catch(() => {
        if (!cancelled) setError('No hemos podido leer el QR. Elige el concierto a mano.');
      });
    return () => {
      cancelled = true;
    };
  }, [presetToken]);

  // A scanned QR means they are at (or were at) that concert: mark «Voy» or
  // «Fui» as soon as there is an account. Without one it waits for the login
  // asked for at «Publicar».
  const markedFromQr = useRef<string | null>(null);
  useEffect(() => {
    if (!fromQr || !user || !event || markedFromQr.current === event.id) return;
    markedFromQr.current = event.id;
    markAttendance(event.id, user.id, attendanceTargetFor(event.starts_at, event.ends_at ?? null), 'qr').catch(error =>
      console.warn('[upload] could not mark attendance from QR', error),
    );
  }, [fromQr, user, event]);

  // Coming from a concert page ("¿La grabaste?", "Sube lo que grabaste").
  useEffect(() => {
    if (!presetEventId) return;
    let cancelled = false;
    fetchEventCardById(presetEventId)
      .then(found => {
        if (cancelled || !found) return;
        setEvent(found);
        setPinned(found);
        setAuto(false);
      })
      .catch(() => setError('No encontramos ese concierto.'));
    return () => {
      cancelled = true;
    };
  }, [presetEventId]);

  useEffect(() => {
    if (!event) {
      setSetlist([]);
      return;
    }
    let cancelled = false;
    eventService
      .getEventSetlist(event.id)
      .then(entries => {
        if (!cancelled) setSetlist(entries);
      })
      .catch(() => {
        if (!cancelled) setSetlist([]);
      });
    return () => {
      cancelled = true;
    };
  }, [event?.id, setlistVersion]);

  // Concerts to choose from, every city: around the capture times; with no
  // media, around now (the slider) or the last two weeks (a search). Slim
  // rows: just what the slider and detection need. With only file dates, a
  // day either side (detection by place allows ±1 day).
  const loadCandidates = async (forItems: MomentItem[], wide = false) => {
    const seq = (loadSeq.current += 1);
    const times = forItems.map(item => item.captureAt?.getTime()).filter((time): time is number => Boolean(time));
    const now = Date.now();
    const after = hasReliableTime(forItems) ? DAY_MS / 2 : DAY_MS;
    const from = times.length ? Math.min(...times) - DAY_MS : now - (wide ? 14 : 1) * DAY_MS;
    const to = times.length ? Math.max(...times) + after : now + DAY_MS;
    const list = await fetchUploadCandidates({ startIso: new Date(from).toISOString(), endIso: new Date(to).toISOString() });
    if (seq === loadSeq.current) {
      widePool.current = wide || times.length > 0;
      setCandidates(list);
    }
    return list;
  };

  // The slider's concerts, in the background: the screen is usable meanwhile.
  const refreshCandidates = (wide = false) => {
    setCandidatesLoading(true);
    return loadCandidates(itemsRef.current, wide)
      .catch(() => [] as EventListItem[])
      .finally(() => setCandidatesLoading(false));
  };

  // A picked or detected concert comes as a slim row; the full card fills in
  // behind it (and opens the concert page instantly after publishing).
  const completeEvent = (picked: EventListItem) => {
    fetchEventCardById(picked.id)
      .then(full => {
        if (full) setEvent(current => (current?.id === full.id ? full : current));
      })
      .catch(() => undefined);
  };

  // No concert asked for: the slider starts with tonight's plans and the
  // concerts of the user's city, before anything is picked.
  useEffect(() => {
    if (launch || fromQr || params.get('event')) return;
    void refreshCandidates();
  }, []);

  // What was picked and not published on an earlier visit (they went to read
  // the terms, to sign in, or Android restarted the app) comes back first;
  // then whatever was just picked on another screen joins it.
  useEffect(() => {
    let cancelled = false;
    const hydrate = async () => {
      const draft = await draftStore().read().catch(() => null);
      if (cancelled) {
        draft?.items.forEach(releasePreview);
        return;
      }
      let detect = true;
      if (draft) {
        setSongOverrides(draft.songOverrides);
        if (draft.publishAfterAuth) setPublishAfterAuth(true);
        else setRestored(true);
        // The concert they had; one asked for by this link wins.
        if (draft.eventId && !params.get('event') && !presetToken) {
          const event = await fetchEventCardById(draft.eventId).catch(() => null);
          if (cancelled) {
            draft.items.forEach(releasePreview);
            return;
          }
          if (event) {
            detect = false;
            setEvent(event);
            setPinned(event);
            setAuto(false);
            setDetectedBy(draft.detectedBy);
            setDetectedSignedIn(false);
          }
        }
      }
      let picked: MomentItem[] = [];
      if (launch) {
        try {
          picked = 'files' in launch ? await buildMomentItems(launch.files) : launch.picked.map(momentItemFromNativePick);
        } catch {
          if (!cancelled) setError('No hemos podido leer lo que has elegido. Inténtalo de nuevo.');
        }
      }
      if (cancelled) {
        draft?.items.forEach(releasePreview);
        picked.forEach(discardItem);
        return;
      }
      const all = [...(draft?.items ?? []), ...picked];
      if (all.length) await addItems(all, detect);
    };
    hydrate()
      .catch(() => undefined)
      .finally(() => {
        if (cancelled) return;
        setPreparing(false);
        setHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Every change on screen goes to the draft; an empty screen clears it.
  useEffect(() => {
    if (!hydrated || uploading) return;
    void draftStore()
      .save({ items, eventId: event?.id ?? null, detectedBy, chosen: !auto, songOverrides, publishAfterAuth })
      .catch(error => console.warn('[upload] could not save the draft', error));
  }, [hydrated, items, event?.id, detectedBy, auto, songOverrides, publishAfterAuth]);

  useEffect(() => {
    if (!user) {
      setPlanIds(new Set());
      return undefined;
    }
    let cancelled = false;
    fetchPlanIds(user.id)
      .then(ids => {
        if (!cancelled) setPlanIds(ids);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const searching = query.trim().length > 0;

  // A search with nothing picked looks further back than the slider does.
  useEffect(() => {
    if (searching && !widePool.current) void refreshCandidates(true);
  }, [searching]);

  // And by name on the server, whenever the concert was: the window above
  // follows the media's dates, which a screenshot, a video that came through
  // a chat or a concert of weeks ago do not fit.
  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) {
      setFound(null);
      setFinding(false);
      return undefined;
    }
    let cancelled = false;
    setFinding(true);
    const timer = window.setTimeout(() => {
      searchPastConcerts(text)
        .then(events => {
          if (!cancelled) setFound({ query: text, events });
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setFinding(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  // With a concert, the app and gallery access already granted (full or
  // limited), «Elegir fotos y vídeos» opens the in-app gallery around the
  // concert's dates. Re-checked when the app comes back, in case it changed
  // in Ajustes. Never shows the system permission dialog from here.
  useEffect(() => {
    if (!event || !isGalleryScanAvailable()) {
      setGalleryPermission(null);
      return;
    }
    let cancelled = false;
    const check = () => {
      checkGalleryPermission()
        .then(permission => {
          if (!cancelled) setGalleryPermission(permission);
        })
        .catch(() => {
          if (!cancelled) setGalleryPermission(null);
        })
        .finally(() => {
          if (!cancelled) setGalleryChecked(true);
        });
    };
    check();
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [event?.id]);

  const inAppGallery = Boolean(event && galleryPermission && canReadGallery(galleryPermission));

  // In the app, the system photo picker through the plugin: it hands over
  // native paths, so videos are compressed on the device before the 75 MB
  // check (an <input type="file"> only gives Files, uploaded as they are).
  const pickNative = async () => {
    try {
      const picked = await pickMomentMedia();
      if (picked.length) await addItems(picked.map(momentItemFromNativePick));
    } catch (pickError) {
      console.warn('[upload] native picker failed', pickError);
      setError('No hemos podido abrir tu galería. Inténtalo de nuevo.');
    }
  };

  // Web: the file input. Synchronous on purpose: the WebView only opens it
  // from a tap.
  const openSystemPicker = () => {
    if (isNativeMediaAvailable()) void pickNative();
    else fileInputRef.current?.click();
  };

  const openPicker = () => {
    if (inAppGallery) setGalleryOpen(true);
    else openSystemPicker();
  };

  // In the app, opened for one concert (its page, a reminder): straight to
  // the gallery, once. The plugin's picker needs no tap; a browser's does,
  // so the web keeps its button.
  const autoOpened = useRef(false);
  useEffect(() => {
    if (autoOpened.current || !hydrated || !isNativeMediaAvailable() || fromQr || launch) return;
    if (!params.get('event') || event?.id !== params.get('event') || itemsRef.current.length > 0) return;
    if (isGalleryScanAvailable() && !galleryChecked) return;
    autoOpened.current = true;
    openPicker();
  }, [event?.id, galleryChecked, hydrated]);

  const openFullGallery = () => {
    openSystemPicker();
    setGalleryOpen(false);
  };

  // What was ticked in the in-app gallery replaces the earlier gallery picks;
  // files from the system picker stay.
  const addFromGallery = (assets: GalleryAsset[]) => {
    setGalleryOpen(false);
    setError('');
    setItems(current => {
      const kept = current.filter(item => !item.galleryAssetId);
      const room = Math.max(0, PHOTOS_PER_CONCERT - kept.length);
      if (assets.length > room) setError(`Como mucho ${PHOTOS_PER_CONCERT} a la vez: hemos dejado las primeras.`);
      return [...kept, ...assets.slice(0, room).map(momentItemFromGallery)].sort(byCaptureTime);
    });
  };

  const handleFiles = async (input: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(input.target.files || []);
    input.target.value = '';
    if (!files.length) return;
    await addItems(await buildMomentItems(files));
  };

  // New picks join the list and, unless the concert was chosen, detect it:
  // the concerts that fit go first in the slider and the best one is taken.
  const addItems = async (built: MomentItem[], detect = true) => {
    setError('');
    const room = Math.max(0, PHOTOS_PER_CONCERT - itemsRef.current.length);
    if (built.length > room) {
      built.slice(room).forEach(discardItem);
      built = built.slice(0, room);
      setError(`Como mucho ${PHOTOS_PER_CONCERT} a la vez: hemos dejado las primeras.`);
    }
    const next = [...itemsRef.current, ...built].sort(byCaptureTime);
    itemsRef.current = next;
    setItems(next);
    if (!detect || locked || !auto) return;
    setDetecting(true);
    try {
      const list = await loadCandidates(next);
      const ranked = rankEvents(next, list, userCity);
      setMatches(ranked.map(match => ({ event: match.event, reason: match.reason })));
    } catch {
      // The user can still pick the concert by hand.
    } finally {
      setDetecting(false);
    }
  };

  const removeItem = (id: string) => {
    const target = items.find(item => item.id === id);
    if (target) discardItem(target);
    setItems(prev => prev.filter(item => item.id !== id));
  };

  // «Descartar» on picks that came back from an earlier visit.
  const discardAll = () => {
    itemsRef.current.forEach(discardItem);
    itemsRef.current = [];
    setItems([]);
    setSongOverrides({});
    setPublishAfterAuth(false);
    setRestored(false);
  };

  // Song per item: the user's pick, else the preset song, else by time.
  const songFor = (item: MomentItem): EventSetlistEntry | null => {
    if (item.id in songOverrides) {
      const ordinal = songOverrides[item.id];
      return ordinal ? setlist.find(entry => entry.ordinal === ordinal) || null : null;
    }
    if (presetSong && event?.id === presetEventId) {
      return setlist.find(entry => entry.ordinal === presetSong) || null;
    }
    return event ? songAtTime(setlist, item.captureAt, event.starts_at, event.ends_at) : null;
  };

  const isLocal = (candidate: EventListItem) => inCity(candidate, userCity);
  // When the media is from (now, with nothing picked): what «around then» means.
  const reference = useMemo(() => referenceTime(items.map(item => item.captureAt)), [items]);
  const baseSlides = useMemo(
    () => buildConcertSlides({ pinned, matches, candidates, planIds, isLocal, reference }),
    [pinned, matches, candidates, planIds, userCity, reference],
  );
  // While searching: the concerts of the window and the ones found by name.
  const searchPool = useMemo(() => {
    if (!found) return candidates;
    const seen = new Set(candidates.map(candidate => candidate.id));
    return [...candidates, ...found.events.filter(candidate => !seen.has(candidate.id))];
  }, [candidates, found]);
  const slides = useMemo(
    () => (searching ? searchConcertSlides({ candidates: searchPool, query, textOf: searchText, isLocal }) : baseSlides),
    [searching, searchPool, query, userCity, baseSlides],
  );

  // Until the user chooses, the concert is the slider's best guess when it is
  // a sure one (it fits the media, or it is tonight's plan). A concert that
  // is only in their city waits for a tap: nothing is published to a guess.
  const top = baseSlides[0] ?? null;
  const topKey = top ? `${top.event.id}:${top.why}:${top.sure}` : '';
  useEffect(() => {
    if (!auto || locked || detecting) return;
    if (top?.sure) {
      if (event?.id !== top.event.id) {
        setEvent(top.event);
        setSongOverrides({});
        completeEvent(top.event);
      }
      setDetectedBy(isDetectionReason(top.why) ? top.why : null);
      setDetectedSignedIn(Boolean(user));
    } else if (event) {
      setEvent(null);
      setDetectedBy(null);
    }
  }, [topKey, auto, locked, detecting]);

  // Swiped to, or tapped, in the slider.
  const selectSlide = (slide: ConcertSlide<EventListItem>) => {
    setEvent(slide.event);
    setAuto(false);
    setDetectedBy(isDetectionReason(slide.why) ? slide.why : null);
    setSongOverrides({});
    // Found by name: it stays first once the search is cleared.
    if (slide.why === 'search') setPinned(slide.event);
    completeEvent(slide.event);
  };

  // «No encuentro mi concierto»: it is not in Live Space yet; ask for its link.
  const openNotListed = () => {
    setSuggestOpen(true);
    track('concert_not_listed', { from: 'upload', matches: matches.length });
  };

  const selectEvent = (selected: EventListItem) => {
    setEvent(selected);
    setPinned(selected);
    setAuto(false);
    setDetectedBy(null);
    setSongOverrides({});
    setQuery('');
    setChanging(true);
  };

  // «Cambiar» on a concert that came with the link: the slider, with that
  // concert first and whatever fits the media after it.
  const startChanging = () => {
    setChanging(true);
    if (event) {
      setPinned(event);
      setAuto(false);
    }
    const picked = itemsRef.current;
    setCandidatesLoading(true);
    loadCandidates(picked)
      .then(list => {
        if (picked.length === 0) return;
        setMatches(rankEvents(picked, list, userCity).map(match => ({ event: match.event, reason: match.reason })));
      })
      .catch(() => undefined)
      .finally(() => setCandidatesLoading(false));
  };

  const handleQrDetected = async (value: string) => {
    const target = parseScannedUploadValue(value);
    setShowScanner(false);
    track('qr_scan', { source: 'upload_button', valid: Boolean(target) });
    if (!target) {
      setError('Este QR no es de Live Space. El de tu entrada no vale: busca el concierto por su nombre.');
      return;
    }
    try {
      const eventId = 'token' in target ? await eventManagementService.resolveUploadToken(target.token) : target.eventId;
      if (!eventId) throw new Error('not found');
      const found = await fetchEventCardById(eventId);
      if (!found) throw new Error('not found');
      selectEvent(found);
    } catch {
      setError('No hay ningún concierto para ese código QR.');
    }
  };

  const publish = async () => {
    if (items.length === 0) return;
    if (!event) {
      // Nothing is published to a guess: say what is missing and take them
      // to where the concert is chosen, instead of a button that does nothing.
      setError('Elige el concierto: búscalo por su nombre arriba, aunque fuera hace tiempo.');
      setChanging(true);
      window.setTimeout(() => {
        searchInputRef.current?.scrollIntoView({ block: 'center' });
        searchInputRef.current?.focus({ preventScroll: true });
      }, 0);
      return;
    }
    if (!user) {
      // Nothing reaches the database without an account. Ask for one here,
      // keep the selection on screen and carry on once they are in. The
      // return path brings an email-confirmation or Google/Apple deep link
      // back to this same screen.
      rememberReturnTo(`${location.pathname}${location.search}`);
      setPublishAfterAuth(true);
      setAuthOpen(true);
      return;
    }
    setError('');
    setUploading(true);
    setProgress({ current: 0, total: items.length });
    try {
      // The background queue uploads, retries and creates the posts; progress
      // shows in the upload pill, so the screen can close right away.
      const uploads: MomentUploadItem[] = [];
      for (const item of items) {
        // Only setlist songs that exist in the catalogue can be linked.
        const songId = songFor(item)?.song_id ?? null;
        if (item.galleryAssetId) {
          // From the in-app gallery: the native original, one at a time (on
          // iOS each path is an export, maybe from iCloud).
          uploads.push(
            await galleryUploadItem(
              { id: item.galleryAssetId, kind: item.mediaType === 'video' ? 'video' : 'photo', createdAt: (item.captureAt ?? new Date()).toISOString() },
              { eventId: event.id, songId },
            ),
          );
        } else if (item.nativePath) {
          // From the app's system picker: the queue compresses videos and
          // reads photos from the native path.
          uploads.push({
            nativePath: item.nativePath,
            kind: item.mediaType,
            eventId: event.id,
            capturedAt: item.captureAt ? item.captureAt.toISOString() : null,
            songId,
          });
        } else {
          uploads.push({
            file: item.file,
            kind: item.mediaType,
            eventId: event.id,
            capturedAt: item.captureAt ? item.captureAt.toISOString() : null,
            songId,
          });
        }
        setProgress({ current: uploads.length, total: items.length });
      }
      await enqueueMomentUploads(uploads);
      // The queue owns the native files now: only previews are freed.
      itemsRef.current.forEach(item => {
        releasePreview(item);
        void deleteNativeFile(item.nativeThumbnailPath);
      });
      itemsRef.current = [];
      setItems([]);
      await draftStore().clear().catch(() => undefined);
      clearReturnTo();
      // Recognised from the media but they could not be asked here (they
      // signed in to publish): the concert page offers «¿Marcamos que fuiste?».
      const suggestAttendance = Boolean(detectedBy) && !detectedSignedIn;
      navigate(`/event/${event.id}`, { replace: true, state: suggestAttendance ? { suggestAttendance: true } : undefined });
    } catch (err: any) {
      setError(err?.message || 'No se pudo subir. Inténtalo de nuevo.');
    } finally {
      setUploading(false);
    }
  };

  // Signed in from the sheet (email here, Google/Apple or an email link from
  // outside): publish what was waiting.
  useEffect(() => {
    if (!user || !publishAfterAuth || !event || items.length === 0 || uploading) return;
    setPublishAfterAuth(false);
    setAuthOpen(false);
    void publish();
  }, [user, publishAfterAuth, event, items.length]);

  const close = () => {
    if (canGoBack()) navigate(-1);
    else navigate('/tabs/feed', { replace: true });
  };

  const cover = event ? getEventCoverImage(event) : null;
  const pickingSongFor = items.find(item => item.id === songPickerFor) || null;
  const showQrWelcome = fromQr && items.length === 0 && !changing;
  const looking = detecting || preparing;
  // «estás» while it is happening; «estabas» for media of another day.
  const question =
    Math.abs(Date.now() - reference) <= NOW_WINDOW_MS ? '¿En qué concierto estás?' : '¿En qué concierto estabas?';
  // One line under the question, always there: what to do next.
  const hint = looking
    ? 'Buscando el concierto…'
    : searching
      ? slides.length
        ? 'Desliza hasta el tuyo.'
        : candidatesLoading || finding || (query.trim().length >= 2 && found?.query !== query.trim())
          ? 'Buscando…'
          : 'Ninguno con ese nombre.'
      : event
        ? slides.length > 1
          ? 'Desliza si no es este.'
          : ''
        : slides.length
          ? 'Desliza hasta el tuyo y tócalo.'
          : candidatesLoading
            ? 'Buscando conciertos…'
            : items.length
              ? 'No lo reconocemos: búscalo por su nombre.'
              : 'Lo detectamos por la hora y el lugar de tus fotos.';

  return (
    <AppShell headerProps={null} contentWrapperClassName={false}>
      {showQrWelcome ? (
        <QrWelcome
          event={event}
          error={error}
          onPick={openPicker}
          onChooseOther={startChanging}
          onClose={close}
        />
      ) : (
      <div className="flex min-h-full flex-col pb-[calc(240px+env(safe-area-inset-bottom,0px))]">
        <header className="flex items-center gap-2 px-3 pt-[calc(10px+env(safe-area-inset-top,0px))]">
          <button
            type="button"
            aria-label="Cerrar"
            onClick={close}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-app-line bg-app-surface text-app-ink"
          >
            <CloseIcon />
          </button>
          <h1 id={questionId} className="flex-1 font-display text-lg font-bold text-app-ink">
            {locked ? 'Subir momentos' : question}
          </h1>
        </header>

        {locked ? (
          <section className="mx-4 mt-3.5 flex items-center gap-3 rounded-2xl border border-app-line bg-app-surface p-3">
            {/* The concert's poster once there is a concert: no empty frame. */}
            {event ? (
              <div className="relative h-[60px] w-12 shrink-0 overflow-hidden rounded-lg bg-app-bg">
                {cover ? (
                  <img src={cover} alt="" className="h-full w-full object-cover" />
                ) : (
                  <GeneratedPoster title={getPrimaryArtistName(event)} variant="thumb" />
                )}
              </div>
            ) : null}
            <div className="min-w-0 flex-1">
              {event ? (
                <>
                  <p className="font-mono text-[11px] font-semibold uppercase text-app-accent">Concierto</p>
                  <p className="mt-0.5 truncate font-display text-base font-bold text-app-ink">{eventTitle(event)}</p>
                  <p className="mt-0.5 text-[13px] text-[#c9c5bd]">{eventWhen(event)}</p>
                </>
              ) : (
                <p className="flex min-h-[60px] items-center gap-2 text-sm text-white/70">
                  <Spinner className="h-4 w-4" /> Buscando el concierto…
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={startChanging}
              className="min-h-9 shrink-0 rounded-full border border-app-line px-3 text-xs font-semibold text-app-ink"
            >
              Cambiar
            </button>
          </section>
        ) : (
          <section className="mt-1">
            {/* One line, always its height: the slider never moves. */}
            <p aria-live="polite" className="m-0 mt-1.5 flex h-5 items-center gap-2 px-4 text-[13px] leading-5 text-[#c9c5bd]">
              {looking ? <Spinner className="h-3.5 w-3.5 shrink-0" /> : null}
              <span className="truncate">{hint}</span>
            </p>
            <div className="mt-3">
              <ConcertSlider
                slides={slides}
                selectedId={event?.id ?? null}
                loading={looking || candidatesLoading || (searching && finding)}
                when={eventWhen}
                onSelect={selectSlide}
                onNotFound={openNotListed}
                labelledBy={questionId}
              />
            </div>
            {/* Not in the row: look for it by name here (the row becomes the
                results) or scan the QR at the venue. */}
            <div className="mx-4 mt-3 flex items-center gap-2">
              <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-full border border-app-line bg-app-surface px-4 text-[#c9c5bd]">
                <SearchIcon />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={query}
                  onChange={input => setQuery(input.target.value)}
                  aria-label="Buscar otro concierto"
                  placeholder="Buscar otro concierto"
                  enterKeyHint="search"
                  className="min-w-0 flex-1 bg-transparent text-sm text-app-ink placeholder:text-white/40 focus:outline-none"
                />
              </label>
              <button
                type="button"
                aria-label="Escanear el QR del cartel de la sala"
                onClick={() => setShowScanner(true)}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-app-line bg-app-surface text-app-ink"
              >
                <IconQrCode size={20} />
              </button>
            </div>
          </section>
        )}

        {event && detectedBy && detectedSignedIn && !detecting ? (
          <AttendanceSuggestion
            key={event.id}
            eventId={event.id}
            startsAt={event.starts_at}
            endsAt={event.ends_at}
            className="mx-4 mt-2.5"
          />
        ) : null}

        {items.length === 0 && preparing ? (
          // What was picked on the other screen is on its way: its place, not a jump.
          <div className="px-4 pt-5">
            <div aria-hidden className="grid grid-cols-2 gap-2">
              <div className="aspect-[3/4] animate-pulse rounded-2xl bg-app-surface" />
            </div>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col gap-3 px-4 pt-5">
            <button
              type="button"
              onClick={openPicker}
              className="flex min-h-[160px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-app-line text-app-ink"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-app-accent text-[#14151a]">
                <IconPlus size={24} />
              </span>
              <span className="font-display text-base font-bold">Elegir fotos y vídeos</span>
              <span className="max-w-[260px] text-center text-[13px] text-[#c9c5bd]">
                Cada uno irá a su canción según la hora a la que lo grabaste.
              </span>
            </button>
          </div>
        ) : (
          <>
            {event && setlist.length === 0 ? (
              <div className="mx-4 mt-[18px] flex gap-3 rounded-2xl border border-app-accent/40 bg-app-accent/10 p-3.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-app-accent text-[#14151a]">
                  <IconMic size={18} />
                </span>
                <div className="min-w-0">
                  <span className="block font-display text-[15px] font-bold text-app-ink">Aún no hay setlist</span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-[#c9c5bd]">
                    Colocamos tus momentos por la hora a la que los grabaste. Cuando llegue el setlist, cada vídeo irá
                    solo a su canción.
                  </span>
                  <SetlistProposalAction
                    eventId={event.id}
                    startsAt={event.starts_at}
                    setlist={setlist}
                    variant="upload"
                    onApplied={() => setSetlistVersion(version => version + 1)}
                  />
                </div>
              </div>
            ) : null}
            {restored ? (
              <p className="mx-4 mb-0 mt-[18px] flex items-center gap-3 rounded-2xl border border-app-line bg-app-surface px-3.5 py-2.5 text-[13px] leading-snug text-[#c9c5bd]">
                <span className="min-w-0 flex-1">Aquí sigue lo que habías elegido.</span>
                <button
                  type="button"
                  onClick={discardAll}
                  className="min-h-9 shrink-0 rounded-full border border-app-line px-3 text-xs font-semibold text-app-ink"
                >
                  Descartar
                </button>
              </p>
            ) : null}
            <h2 className="mx-4 mb-2 mt-[18px] font-display text-base font-bold text-app-ink">
              {setlist.length ? 'Cada vídeo va a su canción' : 'Tus momentos'}
            </h2>
            {/* Big cards, two per row: the photo or video itself, a tag with
                what it is and when, the song (videos) along the bottom. */}
            <ul className="grid grid-cols-2 gap-2 px-4">
              {items.map(item => {
                const isVideo = item.mediaType === 'video';
                // Photos are not tied to a song on this screen; videos are, when there is a setlist.
                const song = isVideo ? songFor(item) : null;
                const length = duration(durations[item.id] ?? item.durationSec ?? undefined);
                const offNight = Boolean(
                  event && item.captureAt && distanceToConcert(item.captureAt, event.starts_at, event.ends_at ?? null) > 0,
                );
                const label = `${isVideo ? 'Vídeo' : 'Foto'} de las ${clock(item.captureAt)}`;
                const songLabel = song
                  ? `${pad(song.ordinal)} · ${song.song_title || 'Canción'}`
                  : isVideo && setlist.length
                    ? 'Elige la canción'
                    : null;
                return (
                  <li key={item.id} className="relative aspect-[3/4] overflow-hidden rounded-2xl bg-app-surface">
                    {!item.file ? (
                      // From the in-app gallery: the plugin's thumbnail (a frame, for videos).
                      item.previewUrl ? (
                        <img src={item.previewUrl} alt={label} className="h-full w-full object-cover" />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-[#8f8b84]">
                          <IconPlay size={28} />
                        </span>
                      )
                    ) : isVideo ? (
                      <VideoThumb
                        src={item.previewUrl}
                        label={label}
                        onDuration={seconds => setDurations(prev => ({ ...prev, [item.id]: seconds }))}
                      />
                    ) : (
                      <img src={item.previewUrl} alt={label} className="h-full w-full object-cover" />
                    )}
                    <span
                      className={`absolute left-2 top-2 inline-flex items-center gap-1 rounded-full px-2 py-1 font-mono text-[11px] font-semibold ${
                        offNight ? 'bg-amber-300 text-[#14151a]' : 'bg-black/65 text-white'
                      }`}
                    >
                      {isVideo ? <IconPlay size={12} /> : <IconCamera size={12} />}
                      {offNight ? 'Sin hora' : clock(item.captureAt)}
                      {length ? <span className="opacity-70">· {length}</span> : null}
                    </span>
                    <button
                      type="button"
                      aria-label="Quitar"
                      onClick={() => removeItem(item.id)}
                      className="absolute right-1.5 top-1.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white"
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                        <path d="M6 6l12 12M18 6L6 18" />
                      </svg>
                    </button>
                    {songLabel ? (
                      <button
                        type="button"
                        aria-label={`Cambiar canción: ${songLabel}`}
                        onClick={() => setSongPickerFor(item.id)}
                        className="absolute inset-x-0 bottom-0 flex min-h-11 items-end gap-1 bg-gradient-to-t from-black/85 to-transparent px-2.5 pb-2 pt-6 text-left"
                      >
                        <span className="min-w-0 flex-1 font-display text-[13px] font-bold leading-tight text-white line-clamp-2">
                          {songLabel}
                        </span>
                        <IconChevronDown size={16} />
                      </button>
                    ) : null}
                  </li>
                );
              })}
              <li className="aspect-[3/4]">
                <button
                  type="button"
                  onClick={openPicker}
                  className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-app-line text-sm font-semibold text-[#c9c5bd]"
                >
                  <IconPlus size={22} />
                  Añadir más
                </button>
              </li>
            </ul>
          </>
        )}

        {error ? <p className="mx-4 mt-3 text-sm text-rose-400">{error}</p> : null}
      </div>
      )}

      {/* Nothing chosen yet: «Elegir fotos y vídeos» is the only action, no
          «Publicar» that cannot be pressed. */}
      {showQrWelcome || (items.length === 0 && !uploading) ? null : (
      <div className="fixed inset-x-0 bottom-0 z-[1300] border-t border-app-line bg-app-bg/95 px-4 pb-[calc(10px+env(safe-area-inset-bottom,0px))] pt-2.5 backdrop-blur-xl">
        {/* Where it is going, next to the button: the slider may be scrolled away. */}
        <p className="m-0 mb-1.5 flex min-h-5 items-center justify-center gap-1.5 text-[13px] font-semibold text-app-ink">
          {event ? (
            <>
              <IconMic size={14} className="shrink-0" />
              <span className="truncate">{eventTitle(event)}</span>
            </>
          ) : (
            <span id={missingConcertId} className="font-normal text-[#c9c5bd]">Elige el concierto para publicar</span>
          )}
        </p>
        <ReuseNotice className="mb-2" />
        <button
          type="button"
          onClick={publish}
          disabled={uploading || items.length === 0}
          aria-describedby={event ? undefined : missingConcertId}
          className={`flex h-[52px] w-full items-center justify-center gap-2 rounded-full bg-app-accent text-base font-bold text-[#14151a] disabled:opacity-50 ${
            event ? '' : 'opacity-60'
          }`}
        >
          {uploading ? (
            <>
              <Spinner className="h-4 w-4" />
              Subiendo {progress.current}/{progress.total}
            </>
          ) : (
            `Publicar ${items.length} ${items.length === 1 ? 'momento' : 'momentos'}`
          )}
        </button>
      </div>
      )}

      <input ref={fileInputRef} type="file" accept="image/*,video/*" multiple onChange={handleFiles} className="hidden" data-testid="upload-input" />

      {event && inAppGallery ? (
        <GalleryRangeSheet
          isOpen={galleryOpen}
          concert={{ startsAt: event.starts_at, endsAt: event.ends_at ?? null, timeZone: event.timezone }}
          alreadyAdded={items.flatMap(item => (item.galleryAssetId ? [item.galleryAssetId] : []))}
          limited={galleryPermission === 'limited'}
          onClose={() => setGalleryOpen(false)}
          onConfirm={addFromGallery}
          onOpenFullGallery={openFullGallery}
        />
      ) : null}

      <SuggestConcertSheet isOpen={suggestOpen} onOpen={() => setSuggestOpen(true)} onClose={() => setSuggestOpen(false)} />

      <Modal isOpen={Boolean(pickingSongFor)} onDidDismiss={() => setSongPickerFor(null)} initialBreakpoint={0.7} title="Elegir canción">
        <div className="flex max-h-[80dvh] flex-col px-4 pb-[calc(16px+env(safe-area-inset-bottom,0px))] pt-3">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" aria-hidden />
          <h3 className="font-display text-lg font-bold text-app-ink">¿Qué canción sonaba?</h3>
          <ul className="mt-2 min-h-0 flex-1 overflow-y-auto">
            {[...setlist, null].map(entry => {
              const current = pickingSongFor ? songFor(pickingSongFor) : null;
              const active = entry ? current?.ordinal === entry.ordinal : !current;
              return (
                <li key={entry ? entry.ordinal : 'none'}>
                  <button
                    type="button"
                    onClick={() => {
                      if (pickingSongFor) setSongOverrides(prev => ({ ...prev, [pickingSongFor.id]: entry ? entry.ordinal : null }));
                      setSongPickerFor(null);
                    }}
                    className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-2 text-left ${active ? 'bg-app-accent/[0.12] text-app-accent' : 'text-app-ink'}`}
                  >
                    <span className="w-6 font-mono text-xs font-semibold text-[#8f8b84]">{entry ? pad(entry.ordinal) : '—'}</span>
                    <span className="flex-1 text-[15px] font-semibold">{entry ? entry.song_title || 'Canción' : 'Sin canción'}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </Modal>

      <Modal
        isOpen={authOpen}
        onDidDismiss={() => {
          setAuthOpen(false);
          setPublishAfterAuth(false);
        }}
        initialBreakpoint={0.95}
        title="Crea tu cuenta para publicar"
      >
        <div className="max-h-[90dvh] overflow-y-auto px-5 pb-[calc(24px+env(safe-area-inset-bottom,0px))] pt-3">
          <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20" aria-hidden />
          <h3 className="m-0 font-display text-2xl font-bold text-app-ink">Último paso</h3>
          <p className="m-0 mt-1.5 text-sm text-[#c9c5bd]">
            Crea tu cuenta y {items.length === 1 ? 'tu momento se publica' : `tus ${items.length} momentos se publican`} con tu nombre.
            No pierdes nada de lo que has elegido.
          </p>
          <div className="mt-5">
            <AuthPanel
              confirmationNotice="Te hemos enviado un email. Pulsa el enlace en este móvil y publicamos solos lo que has elegido. Si lo abres en otro dispositivo, vuelve aquí y pulsa «Continuar»."
              providerReturnPath={`${location.pathname}${location.search}`}
              legalInSheet
              // Web: the page is about to leave for Google/Apple. The draft
              // brings the picks back and the publish they asked for.
              beforeProviderRedirect={() =>
                draftStore()
                  .save({ items, eventId: event?.id ?? null, detectedBy, chosen: !auto, songOverrides, publishAfterAuth: true })
                  .catch(() => undefined)
              }
            />
          </div>
        </div>
      </Modal>

      <Modal isOpen={showScanner} onDidDismiss={() => setShowScanner(false)} title="Escanear QR del concierto">
        <Content fullscreen>
          <div className="flex flex-col gap-4 bg-app-bg p-5">
            <div className="flex items-center justify-between gap-4">
              <h2 className="font-display text-lg font-bold text-white">Escanear QR</h2>
              <button
                type="button"
                className="min-h-9 rounded-full border border-app-line px-3 text-xs font-semibold text-white"
                onClick={() => setShowScanner(false)}
              >
                Cerrar
              </button>
            </div>
            <p className="m-0 text-sm text-white/60">
              Es el QR del cartel de Live Space que hay en la sala, no el de tu entrada. Sin cartel, busca el concierto por su nombre.
            </p>
            <QrScanner onDetected={handleQrDetected} />
          </div>
        </Content>
      </Modal>
    </AppShell>
  );
};

export default Upload;
