// «Actividad» (/actividad): what happened around you since you last looked.
// Rows come from get_activity() already grouped (docs/producto.md); this file
// only turns them into what the list shows. Pure, no Supabase.

export type ActivityKind = 'follow' | 'like' | 'going' | 'moment' | 'crowd';

export type ActivityActor = {
  id: string;
  subjectId: string | null;
  name: string;
  username: string | null;
  avatarUrl: string | null;
};

export type ActivityItem = {
  key: string;
  kind: ActivityKind;
  at: string;
  /** Likes, moments or people, depending on the kind. */
  count: number;
  actorCount: number;
  /** Up to three, the most recent first. */
  actors: ActivityActor[];
  eventId: string | null;
  postId: string | null;
  thumb: string | null;
  /** follow: you already follow them back. */
  iFollow: boolean;
  /** going: you are going too. */
  iGo: boolean;
};

export type ActivityEvent = {
  id: string;
  /** Who plays (the headliner), else the concert's name. */
  title: string;
  startsAt: string;
  timeTbc: boolean;
  venueName: string | null;
  poster: string | null;
};

export type Activity = {
  seenAt: string | null;
  items: ActivityItem[];
  events: Map<string, ActivityEvent>;
};

export const EMPTY_ACTIVITY: Activity = { seenAt: null, items: [], events: new Map() };

const KINDS: ActivityKind[] = ['follow', 'like', 'going', 'moment', 'crowd'];

type Row = Record<string, any>;

const actorName = (row: Row) => String(row.display_name || '').trim() || (row.username ? `@${row.username}` : 'Alguien');

export const mapActivity = (payload: unknown): Activity => {
  const data = (payload && typeof payload === 'object' ? payload : {}) as Row;
  const events = new Map<string, ActivityEvent>();
  for (const row of Array.isArray(data.events) ? (data.events as Row[]) : []) {
    if (!row?.id) continue;
    const artists = Array.isArray(row.event_artists) ? (row.event_artists as Row[]) : [];
    const headliner = artists.find(entry => entry?.artist?.name)?.artist?.name;
    events.set(String(row.id), {
      id: String(row.id),
      title: String(headliner || row.name || 'Concierto'),
      startsAt: String(row.starts_at || ''),
      timeTbc: row.time_tbc === true,
      venueName: row.venue_place?.name ?? null,
      poster: row.poster_thumb_url || row.poster_url || row.image_url || null,
    });
  }
  const items: ActivityItem[] = [];
  for (const row of Array.isArray(data.items) ? (data.items as Row[]) : []) {
    // A kind this build does not know (a newer server) is skipped, not shown wrong.
    if (!row || !KINDS.includes(row.kind) || !row.at) continue;
    const actors: ActivityActor[] = (Array.isArray(row.actors) ? (row.actors as Row[]) : [])
      .filter(actor => actor?.id)
      .map(actor => ({
        id: String(actor.id),
        subjectId: actor.subject_id ? String(actor.subject_id) : null,
        name: actorName(actor),
        username: actor.username ?? null,
        avatarUrl: actor.avatar_url ?? null,
      }));
    // Everything but «crowd» is about someone: without them there is no line.
    if (row.kind !== 'crowd' && actors.length === 0) continue;
    const eventId = row.event_id ? String(row.event_id) : null;
    if (row.kind !== 'follow' && (!eventId || !events.has(eventId))) continue;
    items.push({
      key: String(row.key || `${row.kind}:${row.at}`),
      kind: row.kind,
      at: String(row.at),
      count: Math.max(1, Number(row.count) || 1),
      actorCount: Math.max(actors.length, Number(row.actor_count) || 0),
      actors,
      eventId,
      postId: row.post_id ? String(row.post_id) : null,
      thumb: row.thumb || null,
      iFollow: row.i_follow === true,
      iGo: row.i_go === true,
    });
  }
  return { seenAt: typeof data.seen_at === 'string' ? data.seen_at : null, items, events };
};

/** Newer than the last visit (everything, the first time). */
export const isUnread = (item: Pick<ActivityItem, 'at'>, seenAt: string | null) =>
  !seenAt || Date.parse(item.at) > Date.parse(seenAt);

export const unreadCount = (activity: Activity) => activity.items.filter(item => isUnread(item, activity.seenAt)).length;

/** «3», «9+»: what fits in the bell's marker. */
export const unreadBadge = (count: number) => (count <= 0 ? '' : count > 9 ? '9+' : String(count));

const firstName = (name: string) => name.split(' ')[0] || name;

/** «Ana», «Ana y Luis», «Ana y 3 más». */
export const actorsLabel = (item: Pick<ActivityItem, 'actors' | 'actorCount'>) => {
  const first = firstName(item.actors[0]?.name ?? 'Alguien');
  if (item.actorCount <= 1) return first;
  if (item.actorCount === 2 && item.actors[1]) return `${first} y ${firstName(item.actors[1].name)}`;
  return `${first} y ${item.actorCount - 1} más`;
};

export type ActivityLine = {
  /** The bold start of the line (who). Empty for «crowd». */
  who: string;
  /** The rest of the sentence. */
  text: string;
  /** Where a tap goes. */
  href: string;
};

/** The sentence of one row and where it leads. */
export const activityLine = (item: ActivityItem, events: Map<string, ActivityEvent>): ActivityLine => {
  const concert = item.eventId ? events.get(item.eventId)?.title ?? 'un concierto' : '';
  const many = item.actorCount > 1;
  const who = actorsLabel(item);
  switch (item.kind) {
    case 'follow':
      return { who, text: 'ha empezado a seguirte', href: `/profile/${item.actors[0].id}` };
    case 'like':
      return {
        who: `A ${who}`,
        text: `${many ? 'les' : 'le'} ha gustado tu momento de ${concert}`,
        href: item.postId ? `/tabs/post/${item.postId}` : `/event/${item.eventId}`,
      };
    case 'going':
      return {
        who,
        text: `${item.iGo ? 'también ' : ''}${many ? 'van' : 'va'} a ${concert}`,
        href: `/event/${item.eventId}`,
      };
    case 'moment':
      return {
        who,
        text: item.count > 1 ? `ha subido ${item.count} momentos de ${concert}` : `ha subido un momento de ${concert}`,
        href: item.count === 1 && item.postId ? `/tabs/post/${item.postId}` : `/event/${item.eventId}`,
      };
    default:
      return {
        who: '',
        text: item.count > 1 ? `${item.count} momentos nuevos de ${concert}` : `Un momento nuevo de ${concert}`,
        href: `/event/${item.eventId}`,
      };
  }
};

/** A plan you can still join: someone you follow goes, you do not (yet), and it has not started. */
export const canJoin = (item: Pick<ActivityItem, 'kind' | 'iGo' | 'eventId'>, events: Map<string, ActivityEvent>, now: Date = new Date()) => {
  if (item.kind !== 'going' || item.iGo || !item.eventId) return false;
  const startsAt = Date.parse(events.get(item.eventId)?.startsAt ?? '');
  return Number.isFinite(startsAt) && startsAt > now.getTime();
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** «ahora», «hace 5 min», «hace 3 h», «ayer», «hace 4 días», «12 nov». */
export const agoLabel = (iso: string, now: Date = new Date()) => {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return '';
  const diff = Math.max(0, now.getTime() - then);
  if (diff < MINUTE) return 'ahora';
  if (diff < HOUR) return `hace ${Math.floor(diff / MINUTE)} min`;
  if (diff < DAY) return `hace ${Math.floor(diff / HOUR)} h`;
  if (diff < 2 * DAY) return 'ayer';
  if (diff < 7 * DAY) return `hace ${Math.floor(diff / DAY)} días`;
  return new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' }).format(new Date(then));
};

/** «sáb 12 dic · La Riviera» under a concert's line. */
export const concertWhen = (event: ActivityEvent | undefined) => {
  if (!event?.startsAt) return '';
  const day = new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Madrid' })
    .format(new Date(event.startsAt))
    .replace(/[.,]/g, '');
  return event.venueName ? `${day} · ${event.venueName}` : day;
};
