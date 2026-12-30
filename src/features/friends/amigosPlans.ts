import type { EventListItem } from '../events/types';
import { madridDay, mondayOf, STILL_ON_MS } from '../events/upcomingListing';
import { groupByEvent, type AmigosPage, type FriendGoing, type Suggestion } from '../../services/friends.service';

// /amigos, the part that is not a list of people: the upcoming concerts the
// people you follow are going to, by when («Hoy», «Este finde»…), and where
// several of them (or they and you) coincide. Pure.

export type AmigosPlan = {
  event: EventListItem;
  friends: FriendGoing[];
  /** You said «Voy» too. */
  mine: boolean;
};

export type PlanGroupKey = 'today' | 'tomorrow' | 'weekend' | 'week' | 'next-week' | 'later';

export type PlanGroup = { key: PlanGroupKey; title: string; plans: AmigosPlan[] };

const TITLES: Record<PlanGroupKey, string> = {
  today: 'Hoy',
  tomorrow: 'Mañana',
  weekend: 'Este finde',
  week: 'Esta semana',
  'next-week': 'La semana que viene',
  later: 'Más adelante',
};

const ORDER: PlanGroupKey[] = ['today', 'tomorrow', 'weekend', 'week', 'next-week', 'later'];

/** The concerts of the page with who goes, soonest first; tonight's stays a few hours after doors. */
export const buildPlans = (page: Pick<AmigosPage, 'going' | 'events' | 'myGoing'>, now: Date): AmigosPlan[] => {
  const cards = new Map(page.events.map(event => [event.id, event]));
  const mine = new Set(page.myGoing);
  const from = now.getTime() - STILL_ON_MS;
  return groupByEvent(page.going.filter(row => Date.parse(row.startsAt) >= from))
    .map(group => ({ event: cards.get(group.eventId), friends: group.friends, mine: mine.has(group.eventId) }))
    .filter((plan): plan is AmigosPlan => Boolean(plan.event));
};

/** Which block a concert belongs to, in Madrid days. Friday to Sunday of this week is «Este finde». */
export const planGroupKey = (startsAt: string, now: Date): PlanGroupKey => {
  const today = madridDay(now);
  const day = Math.max(madridDay(new Date(startsAt)), today);
  if (day === today) return 'today';
  if (day === today + 1) return 'tomorrow';
  const monday = mondayOf(today);
  if (day <= monday + 6) return day >= monday + 4 ? 'weekend' : 'week';
  if (day <= monday + 13) return 'next-week';
  return 'later';
};

export const groupPlansByDate = (plans: AmigosPlan[], now: Date): PlanGroup[] => {
  const groups = new Map<PlanGroupKey, AmigosPlan[]>();
  for (const plan of plans) {
    const key = planGroupKey(plan.event.starts_at, now);
    groups.set(key, [...(groups.get(key) || []), plan]);
  }
  return ORDER.filter(key => groups.has(key)).map(key => ({ key, title: TITLES[key], plans: groups.get(key)! }));
};

/** How many of your people (and you) meet at a concert. */
const crowd = (plan: AmigosPlan) => plan.friends.length + (plan.mine ? 1 : 0);

/** Concerts where at least two of you meet (two friends, or a friend and you): most people first, then soonest. */
export const coincidences = (plans: AmigosPlan[], max = 6): AmigosPlan[] =>
  plans
    .filter(plan => crowd(plan) >= 2)
    .map((plan, index) => ({ plan, index }))
    .sort((left, right) => crowd(right.plan) - crowd(left.plan) || left.index - right.index)
    .slice(0, max)
    .map(({ plan }) => plan);

/** Why someone is suggested: «Te sigue · Le siguen 2 amigos». */
export const suggestionReason = (suggestion: Pick<Suggestion, 'followsMe' | 'mutual' | 'sharedEvents'>): string => {
  const reasons: string[] = [];
  if (suggestion.followsMe) reasons.push('Te sigue');
  if (suggestion.mutual > 0) reasons.push(suggestion.mutual === 1 ? 'Le sigue 1 amigo' : `Le siguen ${suggestion.mutual} amigos`);
  if (suggestion.sharedEvents > 0) {
    reasons.push(
      suggestion.sharedEvents === 1
        ? 'Subió momentos de un concierto donde estuviste'
        : `Subió momentos de ${suggestion.sharedEvents} conciertos donde estuviste`,
    );
  }
  return reasons.slice(0, 2).join(' · ');
};
