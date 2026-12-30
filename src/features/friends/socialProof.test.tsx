import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock('../../api', () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock('../../lib/supabase', () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' }, profile: { subject_id: 'subject-me' } }) }));
vi.mock('../analytics/analytics', () => ({ track: vi.fn() }));

import type { EventListItem } from '../events/types';
import {
  mapAmigosPage,
  mapFriendLikes,
  mapSubjectSocial,
  type Friend,
  type FriendGoing,
} from '../../services/friends.service';
import { buildPlans, coincidences, groupPlansByDate, planGroupKey, suggestionReason } from './amigosPlans';
import FriendLikesLine from './FriendLikesLine';
import FriendsProof from './FriendsProof';
import { attendanceProofKind, proofLabel } from './socialProof';
import { othersLiked, resetFriendLikes, useFriendLikes } from './useFriendLikes';

afterEach(cleanup);

describe('proofLabel', () => {
  it('names one, two, then «y N amigos más», with first names', () => {
    expect(proofLabel('going', ['Ana García'])).toBe('Va Ana');
    expect(proofLabel('going', ['Ana', 'Luis Pérez'])).toBe('Van Ana y Luis');
    expect(proofLabel('going', ['Ana', 'Luis', 'Marta'])).toBe('Van Ana y 2 amigos más');
    expect(proofLabel('going', [])).toBe('');
  });

  it('speaks of the past once the concert is over', () => {
    expect(attendanceProofKind(false)).toBe('going');
    expect(proofLabel(attendanceProofKind(true), ['Ana'])).toBe('Fue Ana');
    expect(proofLabel(attendanceProofKind(true), ['Ana', 'Luis', 'Marta', 'Pablo'])).toBe('Fueron Ana y 3 amigos más');
  });

  it('follows a venue (la) or an artist (le)', () => {
    expect(proofLabel('follows-venue', ['Ana'])).toBe('La sigue Ana');
    expect(proofLabel('follows-venue', ['Ana', 'Luis'])).toBe('La siguen Ana y Luis');
    expect(proofLabel('follows-artist', ['Ana', 'Luis', 'Marta'])).toBe('Le siguen Ana y 2 amigos más');
  });

  it('counts likes beyond the names it was given', () => {
    expect(proofLabel('likes', ['Ana'])).toBe('Le gusta a Ana');
    expect(proofLabel('likes', ['Ana', 'Luis'])).toBe('Les gusta a Ana y Luis');
    expect(proofLabel('likes', ['Ana', 'Luis'], 4)).toBe('Les gusta a Ana y 3 amigos más');
    expect(proofLabel('likes', ['Ana'], 2)).toBe('Les gusta a Ana y 1 amigo más');
  });
});

describe('mappers', () => {
  it('reads a subject_social answer and refuses anything else', () => {
    expect(mapSubjectSocial(null)).toBeNull();
    expect(
      mapSubjectSocial({ followers: 6, i_follow: true, friends: [{ id: 'p1', subject_id: 's1', display_name: 'Ana', username: null, avatar_url: null, follows_me: false }] }),
    ).toEqual({
      followers: 6,
      iFollow: true,
      friends: [{ id: 'p1', subjectId: 's1', name: 'Ana', username: null, avatarUrl: null, followsMe: false }],
    });
    expect(mapSubjectSocial({ followers: 'x' })).toEqual({ followers: 0, iFollow: false, friends: [] });
  });

  it('reads friend likes by moment', () => {
    const map = mapFriendLikes([
      { post_id: 'm1', friend_count: 3, friends: [{ id: 'p1', display_name: 'Ana', username: 'ana', avatar_url: null }] },
      { post_id: 'm2', friend_count: 0, friends: [] },
      null,
    ]);
    expect([...map.keys()]).toEqual(['m1']);
    expect(map.get('m1')).toEqual({ count: 3, friends: [{ id: 'p1', name: 'Ana', avatarUrl: null }] });
  });

  it('reads get_amigos_page: closest people first, suggestions with their reasons', () => {
    const page = mapAmigosPage({
      people: [
        { id: 'c', subject_id: 'sc', display_name: 'Carla', username: null, avatar_url: null, i_follow: false, follows_me: true },
        { id: 'b', subject_id: 'sb', display_name: 'Bea', username: null, avatar_url: null, i_follow: true, follows_me: false },
        { id: 'a', subject_id: 'sa', display_name: 'Ana', username: null, avatar_url: null, i_follow: true, follows_me: true },
      ],
      going: [{ event_id: 'e1', starts_at: '2026-12-31T21:00:00Z', friend_id: 'a', display_name: 'Ana', username: null, avatar_url: null }],
      my_going: ['e1'],
      events: [],
      suggestions: [{ profile_id: 'g', subject_id: 'sg', display_name: 'Gus', username: 'gus', avatar_url: null, follows_me: false, mutual: 2, shared_events: 1 }],
    });
    expect(page.people.map(person => person.name)).toEqual(['Ana', 'Bea', 'Carla']);
    expect(page.going[0]).toMatchObject({ eventId: 'e1', friendId: 'a', name: 'Ana' });
    expect(page.myGoing).toEqual(['e1']);
    expect(page.suggestions[0]).toMatchObject({ id: 'g', subjectId: 'sg', mutual: 2, sharedEvents: 1, followsMe: false });
    expect(mapAmigosPage(null)).toEqual({ people: [], going: [], myGoing: [], events: [], suggestions: [] });
  });
});

describe('amigos plans', () => {
  // Wednesday 2 Dec 2026, 12:00 in Madrid.
  const now = new Date('2026-12-02T11:00:00Z');
  const card = (id: string, startsAt: string) => ({ id, name: id, starts_at: startsAt, event_artists: [] }) as unknown as EventListItem;
  const row = (eventId: string, startsAt: string, friendId: string): FriendGoing => ({ eventId, startsAt, friendId, name: friendId, username: null, avatarUrl: null });

  it('puts each concert in its block: today, tomorrow, this weekend, this week, next week, later', () => {
    expect(planGroupKey('2026-12-02T20:00:00Z', now)).toBe('today');
    expect(planGroupKey('2026-12-03T20:00:00Z', now)).toBe('tomorrow');
    expect(planGroupKey('2026-12-04T20:00:00Z', now)).toBe('weekend');
    expect(planGroupKey('2026-12-06T20:00:00Z', now)).toBe('weekend');
    expect(planGroupKey('2026-12-08T20:00:00Z', now)).toBe('next-week');
    expect(planGroupKey('2026-12-20T20:00:00Z', now)).toBe('later');
    // Monday: Tuesday is tomorrow, Wednesday «esta semana».
    const monday = new Date('2026-11-30T11:00:00Z');
    expect(planGroupKey('2026-12-02T20:00:00Z', monday)).toBe('week');
    // A concert that started an hour ago is still today's.
    expect(planGroupKey('2026-12-02T10:00:00Z', now)).toBe('today');
  });

  it('builds the agenda soonest first, drops what is over and concerts without a card, and marks yours', () => {
    const plans = buildPlans(
      {
        going: [
          row('late', '2026-12-20T20:00:00Z', 'ana'),
          row('soon', '2026-12-04T20:00:00Z', 'ana'),
          row('soon', '2026-12-04T20:00:00Z', 'luis'),
          row('over', '2026-12-01T20:00:00Z', 'ana'),
          row('nocard', '2026-12-05T20:00:00Z', 'ana'),
        ],
        events: [card('late', '2026-12-20T20:00:00Z'), card('soon', '2026-12-04T20:00:00Z'), card('over', '2026-12-01T20:00:00Z')],
        myGoing: ['late'],
      },
      now,
    );
    expect(plans.map(plan => plan.event.id)).toEqual(['soon', 'late']);
    expect(plans[0].friends.map(friend => friend.friendId)).toEqual(['ana', 'luis']);
    expect(plans.map(plan => plan.mine)).toEqual([false, true]);

    const groups = groupPlansByDate(plans, now);
    expect(groups.map(group => [group.title, group.plans.length])).toEqual([['Este finde', 1], ['Más adelante', 1]]);
  });

  it('finds where you coincide: two friends, or a friend and you; most people first', () => {
    const plan = (id: string, friends: number, mine: boolean) => ({
      event: card(id, '2026-12-04T20:00:00Z'),
      friends: Array.from({ length: friends }, (_, index) => row(id, '2026-12-04T20:00:00Z', `f${index}`)),
      mine,
    });
    const found = coincidences([plan('one', 1, false), plan('me-too', 1, true), plan('three', 3, false), plan('two', 2, false)]);
    expect(found.map(item => item.event.id)).toEqual(['three', 'me-too', 'two']);
  });

  it('explains a suggestion in at most two reasons', () => {
    expect(suggestionReason({ followsMe: true, mutual: 0, sharedEvents: 0 })).toBe('Te sigue');
    expect(suggestionReason({ followsMe: false, mutual: 1, sharedEvents: 0 })).toBe('Le sigue 1 amigo');
    expect(suggestionReason({ followsMe: true, mutual: 3, sharedEvents: 2 })).toBe('Te sigue · Le siguen 3 amigos');
    expect(suggestionReason({ followsMe: false, mutual: 0, sharedEvents: 1 })).toBe('Subió momentos de un concierto donde estuviste');
  });
});

describe('FriendsProof', () => {
  const friends: Friend[] = [
    { id: 'p1', subjectId: 's1', name: 'Ana García', username: 'ana', avatarUrl: null, followsMe: true },
    { id: 'p2', subjectId: 's2', name: 'Luis', username: 'luis', avatarUrl: null, followsMe: false },
    { id: 'p3', subjectId: 's3', name: 'Marta', username: null, avatarUrl: null, followsMe: false },
  ];

  it('renders nothing without friends', () => {
    const { container } = render(<MemoryRouter><FriendsProof kind="going" friends={[]} /></MemoryRouter>);
    expect(container).toBeEmptyDOMElement();
  });

  it('says who goes and lists them on a tap, each with their follow state', () => {
    render(<MemoryRouter><FriendsProof kind="going" friends={friends} /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: /Van Ana y 2 amigos más/ }));
    const sheet = screen.getByRole('dialog');
    expect(sheet).toHaveTextContent('Amigos que van');
    expect(sheet).toHaveTextContent('@luis');
    // Ana follows back; the others are one-way follows.
    expect(screen.getByRole('button', { name: 'Amigos' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('button', { name: 'Siguiendo' })).toHaveLength(2);
  });
});

describe('friend likes', () => {
  beforeEach(() => {
    mocks.rpc.mockReset();
    resetFriendLikes();
  });

  it('knows when somebody else liked a moment', () => {
    expect(othersLiked({ id: 'a', likes: 1, likedByMe: true })).toBe(false);
    expect(othersLiked({ id: 'a', likes: 2, likedByMe: true })).toBe(true);
    expect(othersLiked({ id: 'a', likes: null, likedByMe: false })).toBe(false);
  });

  it('asks nothing signed out, and nothing when only you liked', () => {
    renderHook(() => useFriendLikes(null, [{ id: 'm1', likes: 4, likedByMe: false }]));
    renderHook(() => useFriendLikes('me', [{ id: 'm1', likes: 1, likedByMe: true }, { id: 'm2', likes: 0, likedByMe: false }]));
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('asks once for the moments others liked and keeps the answer', async () => {
    mocks.rpc.mockResolvedValue({
      data: [{ post_id: 'm1', friend_count: 2, friends: [{ id: 'p1', display_name: 'Ana', username: null, avatar_url: null }, { id: 'p2', display_name: 'Luis', username: null, avatar_url: null }] }],
      error: null,
    });
    const moments = [
      { id: 'm1', likes: 3, likedByMe: true },
      { id: 'm2', likes: 1, likedByMe: false },
      { id: 'm3', likes: 0, likedByMe: false },
    ];
    const first = renderHook(() => useFriendLikes('me', moments));
    await waitFor(() => expect(first.result.current.get('m1')?.count).toBe(2));
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('post_friend_likes', { p_post_ids: ['m1', 'm2'] });
    expect(first.result.current.has('m2')).toBe(false);

    // The viewer opening the same moments does not ask again.
    const second = renderHook(() => useFriendLikes('me', moments));
    await act(async () => undefined);
    expect(second.result.current.get('m1')?.count).toBe(2);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it('writes the line under a moment', () => {
    render(<FriendLikesLine likes={{ count: 4, friends: [{ id: 'p1', name: 'Ana García', avatarUrl: null }, { id: 'p2', name: 'Luis', avatarUrl: null }] }} />);
    expect(screen.getByText('Les gusta a Ana y 3 amigos más')).toBeInTheDocument();
    cleanup();
    const { container } = render(<FriendLikesLine likes={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});
