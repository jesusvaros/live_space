import { describe, expect, it, vi } from 'vitest';

vi.mock('../api', () => ({ supabase: {} }));

import { mapEventPage } from './event.service';

describe('mapEventPage', () => {
  it('maps the get_event_page payload like the separate reads did', () => {
    const page = mapEventPage({
      setlist: [
        {
          id: 'b',
          event_id: 'e1',
          position: 2,
          artist_id: 'a1',
          song_id: null,
          title_override: 'Bis',
          performed_at_offset_seconds: 90,
          created_at: '2026-11-25T14:11:44Z',
          source: 'manual',
          source_url: null,
          created_by: 'u1',
          performer: { id: 'a1', name: 'Frisbi' },
          song: null,
        },
        {
          id: 'a',
          event_id: 'e1',
          position: 1,
          artist_id: 'a1',
          song_id: 's1',
          title_override: null,
          performed_at_offset_seconds: null,
          created_at: '2026-11-25T14:11:44Z',
          source: 'audience',
          performer: { id: 'a1', name: 'Frisbi' },
          song: { id: 's1', title: 'piso coqueto' },
        },
      ],
      schedule: { cancelled_at: null, cancel_reason: null, postponed_from: '2026-12-01T20:00:00Z', date_tbc: false },
      can_manage: true,
      my_save: true,
      my_attendance: 'going',
      moment_count: 19,
    });

    expect(page.setlist.map(entry => entry.ordinal)).toEqual([1, 2]);
    expect(page.setlist[0]).toMatchObject({ song_id: 's1', song_title: 'piso coqueto', performer_artist_id: 'a1', starts_offset_ms: null });
    expect(page.setlist[1]).toMatchObject({ song_title: 'Bis', starts_offset_ms: 90_000, source: 'manual' });
    expect(page.schedule).toEqual({ cancelledAt: null, cancelReason: null, postponedFrom: '2026-12-01T20:00:00Z', dateTbc: false });
    expect(page).toMatchObject({ canManage: true, saved: true, attendance: 'going', momentCount: 19 });
  });

  it('leaves personal fields empty for an anonymous viewer', () => {
    const page = mapEventPage({ setlist: [], schedule: null, can_manage: false, my_save: null, my_attendance: null, moment_count: 0 });
    expect(page).toEqual({ setlist: [], schedule: null, canManage: false, saved: null, attendance: null, engagementKnown: false, momentCount: 0, friends: [] });
    // Signed in, the answer is theirs even when it is «no».
    expect(mapEventPage({ my_save: false, my_attendance: null })).toMatchObject({ saved: false, attendance: null, engagementKnown: true });
  });

  it('carries the people you follow who are going, with what the list needs', () => {
    const page = mapEventPage({
      friends: [
        { id: 'p1', subject_id: 's1', display_name: 'Ana García', username: 'ana', avatar_url: null, follows_me: true, status: 'going' },
        { id: 'p2', subject_id: 's2', display_name: null, username: 'luis', avatar_url: 'https://img.test/l.jpg', follows_me: false, status: 'attended' },
        { subject_id: 'broken' },
      ],
    });
    expect(page.friends).toEqual([
      { id: 'p1', subjectId: 's1', name: 'Ana García', username: 'ana', avatarUrl: null, followsMe: true, status: 'going' },
      { id: 'p2', subjectId: 's2', name: '@luis', username: 'luis', avatarUrl: 'https://img.test/l.jpg', followsMe: false, status: 'attended' },
    ]);
  });

  it('survives an empty or odd payload', () => {
    expect(mapEventPage(null)).toEqual({ setlist: [], schedule: null, canManage: false, saved: null, attendance: null, engagementKnown: false, momentCount: null, friends: [] });
    expect(mapEventPage({ my_attendance: 'maybe' }).attendance).toBeNull();
  });
});
