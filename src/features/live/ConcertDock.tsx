import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { IconBell, IconCamera, IconQrCode, IconTicket } from '../../components/icons';
import { useAuth } from '../../contexts/AuthContext';
import type { MerchOrder } from '../../services/merch.service';
import type { TicketEvent, TicketFile } from '../../services/tickets.service';
import { eventNoticesService, noticeBody, noticeTitle, type EventNotice } from '../../services/eventNotices.service';
import { useAppResume } from '../../shared/hooks/useAppResume';
import { scheduleOpenNotification } from '../alerts/concertAlerts';
import { useUserConcertHero } from '../events/hooks/useUserConcertHero';
import {
  hasUsedFeature,
  isDue,
  lastCheckedAt,
  markFeatureUsed,
  readSavedNotices,
  rememberChecked,
  saveNotices,
  type DockFeature,
} from './dockSchedule';

// Tickets and merch code load only when the dock reads them (most people
// never use either): they stay out of the main chunk.
const loadTickets = () => import('../../services/tickets.service').then(module => module.ticketsService);
const loadMerch = () => import('../../services/merch.service').then(module => module.merchService);
const TicketViewer = React.lazy(() => import('../tickets/TicketSlot').then(module => ({ default: module.TicketViewer })));

// What the dock already read since the app started (`<kind>:<user>`).
const readThisLaunch = new Set<string>();

/** Whether `kind` is due for `userId` now; marks it read when it is. */
const takeTurn = (kind: 'notices' | DockFeature, userId: string, now = Date.now()) => {
  const launchKey = `${kind}:${userId}`;
  const due = isDue({
    used: kind === 'notices' || hasUsedFeature(kind),
    firstThisLaunch: !readThisLaunch.has(launchKey),
    lastAt: lastCheckedAt(kind, userId),
    now,
  });
  if (!due) return false;
  readThisLaunch.add(launchKey);
  rememberChecked(kind, userId, now);
  return true;
};

// Floating over every tab, just above the tab bar:
// - the merch pickup code, for the whole concert (from a few hours before
//   doors until the reservation is released), so it is one tap away at the
//   stand; plus a notification with the code when the concert starts;
// - «Tu entrada», the ticket the fan saved, over the same concert window,
//   plus a notification half an hour before doors;
// - a concert you were going to was cancelled or postponed (one notice at a
//   time until you close it, plus a phone notification the first time);
// - «Sube lo de anoche» after a concert you went to, until you close it
//   (the morning-after notification is momentNudge.ts).

const HOUR = 60 * 60 * 1000;
const SHOW_BEFORE_MS = 3 * HOUR;
const FALLBACK_AFTER_START_MS = 10 * HOUR;
const NOTIFY_BEFORE_MS = 30 * 60 * 1000;

const activeStatuses = new Set(['reserved', 'paid']);

type Start = { startsAt: string; timeTbc?: boolean };

/** Noon of the concert's day, on this phone's clock. */
const noonOf = (start: number) => {
  const noon = new Date(start);
  noon.setHours(12, 0, 0, 0);
  return noon.getTime();
};

/**
 * From when the ticket or the merch code floats: a few hours before doors.
 * A concert without an announced time (time_tbc) only has its day (its start
 * is anchored at 20:00): there, from noon, so it is at hand whenever it is.
 */
const showFrom = (event: Start) => {
  const start = Date.parse(event.startsAt);
  return event.timeTbc ? Math.min(noonOf(start), start - SHOW_BEFORE_MS) : start - SHOW_BEFORE_MS;
};

/**
 * When the phone reminds of a ticket or a merch code: half an hour before the
 * concert. Without an announced time there is no «half an hour before»: the
 * reminder goes out at noon that day instead of at a made-up 19:30.
 */
export const reminderAt = (event: Start) => {
  const start = Date.parse(event.startsAt);
  return new Date(event.timeTbc ? noonOf(start) : start - NOTIFY_BEFORE_MS);
};

export const orderWindow = (order: Pick<MerchOrder, 'event' | 'expiresAt'>) => {
  if (!order.event) return null;
  const start = Date.parse(order.event.startsAt);
  const end = order.expiresAt ? Date.parse(order.expiresAt) : start + FALLBACK_AFTER_START_MS;
  return { start, from: showFrom(order.event), to: end };
};

/** A saved ticket floats from a few hours before doors until 6 h after. */
export const ticketIsLive = (event: Pick<TicketEvent, 'startsAt' | 'timeTbc'>, now: number) => {
  const start = Date.parse(event.startsAt);
  return now >= showFrom(event) && now <= start + 6 * HOUR;
};

/** The code floats from a few hours before the concert until the reservation is released. */
export const isLive = (order: Pick<MerchOrder, 'event' | 'expiresAt'>, now: number) => {
  const span = orderWindow(order);
  return span ? now >= span.from && now <= span.to : false;
};

const NOTIFIED_KEY = 'live_space.notices_notified';

const readNotified = (): string[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(NOTIFIED_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
};

const rememberNotified = (ids: string[]) => {
  try {
    localStorage.setItem(NOTIFIED_KEY, JSON.stringify(ids.slice(-50)));
  } catch {
    // Without storage the notification may repeat; the pill still works.
  }
};

// Full-screen flows, and pages that already show the same thing.
const hiddenOn = (pathname: string) =>
  ['/tabs/upload', '/subir', '/pedidos/', '/welcome', '/bienvenida'].some(prefix => pathname.startsWith(prefix));

const pill =
  'pointer-events-auto flex min-h-12 w-full max-w-md items-center gap-3 rounded-full border border-app-line bg-app-surface/95 py-1.5 pl-1.5 pr-2 text-left shadow-[0_10px_28px_rgba(0,0,0,0.55)] backdrop-blur-md';

/** «Cancelado» / «Nueva fecha» of a concert you were going to, until you close it. */
export const NoticePill: React.FC<{ notice: EventNotice; onOpen: () => void; onClose: () => void }> = ({ notice, onOpen, onClose }) => (
  <div className={pill}>
    <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-left">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-app-ink text-app-ink">
        <IconBell size={18} />
      </span>
      <span className="min-w-0">
        <span className="block text-[15px] font-bold text-app-ink">{noticeTitle(notice)}</span>
        <span className="block truncate text-[12px] text-white/60">{noticeBody(notice)}</span>
      </span>
    </button>
    <button
      type="button"
      aria-label="Cerrar aviso"
      onClick={onClose}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/60"
    >
      ✕
    </button>
  </div>
);

const ConcertDock: React.FC = () => {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const resumeTick = useAppResume();
  // By id: the user object changes (stored session → real one, token
  // refreshes) without being a reason to ask again.
  const userId = user?.id ?? null;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const { hero, dismissPendingMoments } = useUserConcertHero();
  const [orders, setOrders] = useState<MerchOrder[]>([]);
  const [notices, setNotices] = useState<EventNotice[]>([]);

  useEffect(() => {
    if (!userId) {
      setNotices([]);
      return undefined;
    }
    // The last list first: the pill does not wait for the network.
    setNotices(readSavedNotices<EventNotice>(userId));
    if (!takeTurn('notices', userId)) return undefined;
    eventNoticesService.mine().then(list => {
      // Signed out or someone else meanwhile: not theirs. (A resume
      // meanwhile does not throw the answer away: it would not ask again.)
      if (userIdRef.current !== userId) return;
      setNotices(list);
      saveNotices(userId, list);
      const notified = readNotified();
      const fresh = list.filter(notice => !notified.includes(notice.id));
      fresh.forEach(notice => {
        void scheduleOpenNotification({
          key: `notice:${notice.id}`,
          title: noticeTitle(notice),
          body: noticeBody(notice),
          at: new Date(Date.now() + 2000),
          path: `/event/${notice.eventId}`,
        }).catch(() => undefined);
      });
      if (fresh.length) rememberNotified([...notified, ...fresh.map(notice => notice.id)]);
    }).catch(() => undefined);
    return undefined;
  }, [userId, resumeTick]);
  const [now, setNow] = useState(() => Date.now());
  const [tickets, setTickets] = useState<TicketEvent[]>([]);
  const [ticketFiles, setTicketFiles] = useState<TicketFile[] | null>(null);

  useEffect(() => {
    if (!userId) {
      setTickets([]);
      return undefined;
    }
    if (!takeTurn('tickets', userId)) return undefined;
    loadTickets()
      .then(service => service.upcoming(userId))
      .then(list => {
        // Signed out or someone else meanwhile: not theirs. (A resume
        // meanwhile does not throw the answer away: it would not ask again.)
        if (userIdRef.current !== userId) return;
        setTickets(list);
        if (list.length) markFeatureUsed('tickets');
        list.forEach(event => {
          void scheduleOpenNotification({
            key: `ticket:${event.id}`,
            title: 'Tu entrada, a mano',
            body: event.name,
            at: reminderAt(event),
            path: `/event/${event.id}`,
          }).catch(() => undefined);
        });
      })
      .catch(() => undefined);
    return undefined;
  }, [userId, resumeTick]);

  useEffect(() => {
    if (!userId) {
      setOrders([]);
      return undefined;
    }
    if (!takeTurn('merch', userId)) return undefined;
    loadMerch()
      .then(service => service.myOrders())
      .then(list => {
        // Signed out or someone else meanwhile: not theirs. (A resume
        // meanwhile does not throw the answer away: it would not ask again.)
        if (userIdRef.current !== userId) return;
        const active = list.filter(order => activeStatuses.has(order.status) && order.event);
        setOrders(active);
        // The code arrives as a notification half an hour before the concert.
        active.forEach(order => {
          const span = orderWindow(order);
          if (!span) return;
          void scheduleOpenNotification({
            key: `merch:${order.id}`,
            title: `Tu merch de ${order.event!.name}`,
            body: `Código ${order.pickupCode} · ${order.pickupPoint}`,
            at: reminderAt(order.event!),
            path: `/pedidos/${order.id}`,
          }).catch(() => undefined);
        });
      })
      .catch(() => undefined);
    return undefined;
  }, [userId, resumeTick]);

  // The window opens and closes on its own while the app stays open.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (hiddenOn(pathname)) return null;

  const liveOrder = orders.find(order => isLive(order, now));
  // On Inicio the ticket already floats above «Escanear QR» (HomeTicketFab).
  const liveTicket = pathname === '/tabs/events' ? undefined : tickets.find(event => ticketIsLive(event, now));
  const openTicket = async (event: TicketEvent) => {
    if (!user) return;
    const files = await loadTickets()
      .then(service => service.list(user.id, event.id))
      .catch((): TicketFile[] => []);
    if (files.length) setTicketFiles(files);
    else navigate(`/event/${event.id}`);
  };
  // On Inicio the big hero already asks for last night's videos.
  const pending = hero.kind === 'just_attended' && pathname !== '/tabs/events' ? hero.event : null;

  const notice = notices[0] ?? null;
  const dismissNotice = (item: EventNotice) => {
    setNotices(current => current.filter(entry => entry.id !== item.id));
    if (user) saveNotices(user.id, readSavedNotices<EventNotice>(user.id).filter(entry => entry.id !== item.id));
    if (user) void eventNoticesService.dismiss(item.id, user.id).catch(() => undefined);
  };

  if (!liveOrder && !pending && !liveTicket && !notice) return null;

  return (
    <>
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(84px+env(safe-area-inset-bottom,0px))] z-40 flex flex-col items-center gap-2 px-4">
      {liveOrder ? (
        <button type="button" onClick={() => navigate(`/pedidos/${liveOrder.id}`)} className={pill} aria-label={`Código de tu merch: ${liveOrder.pickupCode}`}>
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-app-accent text-[#14151a]">
            <IconQrCode size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-mono text-[17px] font-bold tracking-[0.18em] text-app-ink">{liveOrder.pickupCode}</span>
            <span className="block truncate text-[12px] text-white/60">{liveOrder.pickupPoint}</span>
          </span>
        </button>
      ) : null}

      {notice ? <NoticePill notice={notice} onOpen={() => navigate(`/event/${notice.eventId}`)} onClose={() => dismissNotice(notice)} /> : null}

      {liveTicket ? (
        <button type="button" onClick={() => void openTicket(liveTicket)} className={pill} aria-label={`Tu entrada de ${liveTicket.name}`}>
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-app-accent text-[#14151a]">
            <IconTicket size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-bold text-app-ink">Tu entrada</span>
            <span className="block truncate text-[12px] text-white/60">{liveTicket.name}</span>
          </span>
        </button>
      ) : null}

      {pending ? (
        <div className={pill}>
          <button
            type="button"
            onClick={() => navigate(`/tabs/upload?event=${pending.id}`)}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-app-ink text-app-bg">
              <IconCamera size={20} />
            </span>
            <span className="min-w-0">
              <span className="block text-[15px] font-bold text-app-ink">Sube lo de anoche</span>
              <span className="block truncate text-[12px] text-white/60">{pending.name}</span>
            </span>
          </button>
          <button
            type="button"
            aria-label="Cerrar"
            onClick={() => dismissPendingMoments(pending.id)}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/60"
          >
            ✕
          </button>
        </div>
      ) : null}
    </div>
    {ticketFiles !== null ? (
      <React.Suspense fallback={null}>
        <TicketViewer files={ticketFiles} isOpen onClose={() => setTicketFiles(null)} />
      </React.Suspense>
    ) : null}
    </>
  );
};

export default ConcertDock;
