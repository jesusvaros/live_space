import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AppShell from '../components/AppShell';
import { IconCalendar, IconCamera, IconCheckCircle, IconHeartFilled, IconImage, IconUser } from '../components/icons';
import Avatar from '../components/ui/Avatar';
import Button from '../components/ui/Button';
import DetailHeader from '../components/ui/DetailHeader';
import LazyImage from '../components/ui/LazyImage';
import { Skeleton, SkeletonRegion } from '../components/ui/Skeleton';
import { useAuth } from '../contexts/AuthContext';
import {
  activityLine,
  agoLabel,
  canJoin,
  concertWhen,
  isUnread,
  unreadCount,
  type ActivityEvent,
  type ActivityItem,
  type ActivityKind,
} from '../features/activity/activity';
import { activityService } from '../features/activity/activity.service';
import { useActivity } from '../features/activity/useActivity';
import { track } from '../features/analytics/analytics';
import { localAttendance, setAttendance } from '../features/events/attendanceSync';
import FollowPersonButton from '../features/friends/FollowPersonButton';
import { sizedImage, devicePixels } from '../media/imageSize';

// «Actividad» (/actividad, the bell of the top bar): who started following
// you, who liked your moments, which concerts the people you follow are going
// to and what they uploaded. Read-only: every row leads somewhere.

const KIND_ICONS: Record<ActivityKind, React.ReactNode> = {
  follow: <IconUser size={12} />,
  like: <IconHeartFilled size={12} />,
  going: <IconCalendar size={12} />,
  moment: <IconCamera size={12} />,
  crowd: <IconImage size={12} />,
};

// What kind of news it is, said by the glyph in the corner of the face.
const Who: React.FC<{ item: ActivityItem }> = ({ item }) => {
  const actor = item.actors[0];
  return (
    <span className="relative shrink-0">
      {item.kind !== 'crowd' && actor ? (
        <Avatar name={actor.name} src={actor.avatarUrl} className="h-11 w-11 text-[15px]" />
      ) : (
        <span className="flex h-11 w-11 items-center justify-center border border-app-line bg-app-surface text-white/70">
          <IconImage size={20} />
        </span>
      )}
      {item.kind !== 'crowd' ? (
        <span
          aria-hidden
          className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center border border-app-bg bg-app-ink text-app-bg"
        >
          {KIND_ICONS[item.kind]}
        </span>
      ) : null}
    </span>
  );
};

const Thumb: React.FC<{ src: string | null; alt: string }> = ({ src, alt }) =>
  src ? (
    <LazyImage
      src={sizedImage(src, devicePixels(48))}
      alt={alt}
      className="h-12 w-12 shrink-0 border border-app-line object-cover"
    />
  ) : null;

// «Yo también» on a plan of someone you follow: your own «Voy», from the list.
// Once marked it is a line («Vas»), not a button: undoing it lives on the concert.
const JoinButton: React.FC<{ eventId: string; userId: string; onJoined: () => void }> = ({ eventId, userId, onJoined }) => {
  const [busy, setBusy] = useState(false);
  const join = async () => {
    setBusy(true);
    track('activity_join_tapped');
    const result = await setAttendance(eventId, userId, 'going', { source: 'activity' });
    setBusy(false);
    if (!result.ok) return;
    activityService.markGoing(userId, eventId).catch(() => undefined);
    onJoined();
  };
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => void join()}
      className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-full bg-app-ink px-4 text-[13px] font-semibold text-app-bg disabled:opacity-60"
    >
      Yo también
    </button>
  );
};

const Row: React.FC<{
  item: ActivityItem;
  events: Map<string, ActivityEvent>;
  unread: boolean;
  mySubjectId: string | null;
  userId: string | null;
  onOpen: (href: string) => void;
}> = ({ item: loaded, events, unread, mySubjectId, userId, onOpen }) => {
  // Marked here, or on the concert a moment ago: the row says «también».
  const [joined, setJoined] = useState(
    () => loaded.kind === 'going' && Boolean(loaded.eventId) && localAttendance(loaded.eventId as string)?.status === 'going',
  );
  const item = joined && !loaded.iGo ? { ...loaded, iGo: true } : loaded;
  const joinable = Boolean(userId) && canJoin(item, events);
  const line = activityLine(item, events);
  const event = item.eventId ? events.get(item.eventId) : undefined;
  const [relation, setRelation] = useState({ iFollow: item.iFollow, followsMe: true });
  const actor = item.actors[0];
  // A moment's own picture; for a plan, the concert's poster (never a fan photo).
  const picture = item.kind === 'going' ? event?.poster ?? null : item.thumb;
  const detail = [agoLabel(item.at), item.kind === 'going' ? concertWhen(event) : ''].filter(Boolean).join(' · ');
  return (
    <li className="flex items-center gap-3 py-2.5" data-kind={item.kind}>
      <button type="button" onClick={() => onOpen(line.href)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <Who item={item} />
        <span className="min-w-0 flex-1">
          <span className={`block text-[15px] leading-snug ${unread ? 'text-app-ink' : 'text-white/75'}`}>
            {line.who ? <strong className="font-semibold text-app-ink">{line.who} </strong> : null}
            {line.text}
          </span>
          <span className="mt-0.5 block truncate text-[12.5px] text-white/50">{detail}</span>
        </span>
        {item.kind !== 'follow' && !joinable && !joined ? <Thumb src={picture} alt="" /> : null}
      </button>
      {joinable && userId && item.eventId ? <JoinButton eventId={item.eventId} userId={userId} onJoined={() => setJoined(true)} /> : null}
      {joined ? (
        <span className="inline-flex shrink-0 items-center gap-1.5 text-[13px] font-semibold text-white/70">
          <IconCheckCircle size={16} /> Vas
        </span>
      ) : null}
      {item.kind === 'follow' && mySubjectId && actor?.subjectId && !item.iFollow ? (
        <FollowPersonButton mySubjectId={mySubjectId} theirSubjectId={actor.subjectId} relation={relation} onChange={setRelation} />
      ) : null}
    </li>
  );
};

const Group: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="flex flex-col">
    <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-white/45">{title}</h2>
    <ul className="m-0 flex list-none flex-col p-0 [&>li+li]:border-t [&>li+li]:border-app-line">{children}</ul>
  </section>
);

const Activity: React.FC = () => {
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const contentRef = useRef<HTMLElement | null>(null);
  const userId = user?.id ?? null;
  const { activity, status, reload } = useActivity(userId);

  // What was new when the page opened stays under «Nuevo» while you read it.
  const seenAtOpen = useRef<string | null | undefined>(undefined);
  if (activity && seenAtOpen.current === undefined) seenAtOpen.current = activity.seenAt;
  const groups = useMemo(() => {
    const items = activity?.items ?? [];
    const seen = seenAtOpen.current ?? null;
    return { fresh: items.filter(item => isUnread(item, seen)), earlier: items.filter(item => !isUnread(item, seen)) };
  }, [activity]);

  const marked = useRef(false);
  useEffect(() => {
    if (!activity || !userId || marked.current) return undefined;
    marked.current = true;
    const unread = unreadCount(activity);
    track('activity_opened', { items: activity.items.length, unread });
    if (unread === 0) return undefined;
    // Read once it has been on screen for a moment, not on a bounce.
    const timer = window.setTimeout(() => {
      activityService.markSeen(userId, activity).catch(() => undefined);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [activity, userId]);

  const open = (item: ActivityItem, unread: boolean) => (href: string) => {
    track('activity_item_opened', { kind: item.kind, unread });
    navigate(href);
  };

  const rows = (items: ActivityItem[], unread: boolean) =>
    items.map(item => (
      <Row
        key={item.key}
        item={item}
        events={activity?.events ?? new Map()}
        unread={unread}
        mySubjectId={profile?.subject_id ?? null}
        userId={userId}
        onOpen={open(item, unread)}
      />
    ));

  const empty = status === 'ready' && activity?.items.length === 0;

  return (
    <AppShell headerProps={null} contentRef={contentRef}>
      <DetailHeader title="Actividad" scrollRef={contentRef} fallbackHref="/tabs/events" />
      <div className="mx-auto flex max-w-lg flex-col gap-6 px-4 pb-[calc(40px+env(safe-area-inset-bottom,0px))] pt-[calc(72px+env(safe-area-inset-top,0px))]">
        <h1 className="font-display text-2xl font-bold text-app-ink">Actividad</h1>

        {status === 'loading' && !activity ? (
          <SkeletonRegion label="Cargando actividad" className="flex flex-col gap-4">
            {[0, 1, 2, 3, 4].map(index => (
              <div key={index} className="flex items-center gap-3">
                <Skeleton className="h-11 w-11 rounded-full" />
                <div className="flex flex-1 flex-col gap-2">
                  <Skeleton className="h-3.5 w-4/5" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
              </div>
            ))}
          </SkeletonRegion>
        ) : null}

        {status === 'error' && !activity ? (
          <div className="flex flex-col items-start gap-3">
            <p className="m-0 text-sm text-white/60">No se ha podido cargar la actividad.</p>
            <Button variant="secondary" size="sm" onClick={reload}>
              Reintentar
            </Button>
          </div>
        ) : null}

        {empty ? (
          <div className="flex flex-col items-start gap-3">
            <p className="m-0 text-[15px] leading-snug text-white/60">
              Aquí verás quién te sigue, a quién le gustan tus momentos y a qué conciertos va la gente que sigues.
            </p>
            <Button size="sm" onClick={() => navigate('/amigos')}>
              Buscar gente
            </Button>
          </div>
        ) : null}

        {groups.fresh.length ? <Group title="Nuevo">{rows(groups.fresh, true)}</Group> : null}
        {groups.earlier.length ? (
          <Group title={groups.fresh.length ? 'Antes' : 'Últimos 30 días'}>{rows(groups.earlier, false)}</Group>
        ) : null}
      </div>
    </AppShell>
  );
};

export default Activity;
