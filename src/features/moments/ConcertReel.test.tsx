import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimelineMoment } from './concertTimeline';
import type { ReelItem } from './reelItems';

const openMomentViewer = vi.fn();
vi.mock('./viewer', () => ({
  openMomentViewer: (options: unknown) => openMomentViewer(options),
  fromTimelineMoment: (moment: TimelineMoment) => ({ id: moment.id }),
}));
const likes = vi.hoisted(() => ({ liked: new Set<string>(), ready: true }));
vi.mock('../photos/usePostLikes', () => ({
  usePostLikes: () => ({ likedIds: likes.liked, ready: likes.ready, signedIn: true, setLiked: () => true }),
}));
vi.mock('../community', () => ({ ReportMomentButton: () => null }));
vi.mock('../socialImport', () => ({ ExternalMomentCard: () => null }));

import ConcertReel from './ConcertReel';

const item = (id: string, kind: 'video' | 'photo', song: { ordinal: number; title: string } | null, minute: number): ReelItem => ({
  id,
  kind,
  at: Date.UTC(2026, 9, 24, 20, minute),
  placement: 'captured',
  song: song ? { ...song, songId: `s${song.ordinal}`, estimated: false } : null,
  moment: {
    id,
    userId: `user-${id}`,
    userName: `fan${id}`,
    mediaType: kind === 'photo' ? 'image' : 'video',
    mediaUrl: kind === 'photo' ? `https://cdn.example.test/${id}.jpg` : `https://cdn.example.test/${id}.mp4`,
    thumbnailUrl: `https://cdn.example.test/${id}-thumb.jpg`,
    capturedAt: null,
    createdAt: '2026-10-25T10:00:00.000Z',
    songId: null,
    likes: 2,
  },
});

const ITEMS = [
  item('a', 'photo', { ordinal: 1, title: 'Lobo' }, 1),
  item('b', 'video', { ordinal: 1, title: 'Lobo' }, 2),
  item('c', 'video', { ordinal: 2, title: 'Ruido' }, 9),
  item('d', 'video', { ordinal: 2, title: 'Ruido' }, 10),
  item('e', 'photo', null, 30),
];

const renderReel = (props: Partial<React.ComponentProps<typeof ConcertReel>> = {}) =>
  render(
    <MemoryRouter>
      <ConcertReel items={ITEMS} inView setlistCount={8} onOpenSetlist={() => undefined} onView={() => undefined} {...props} />
    </MemoryRouter>,
  );

const thumb = (n: number) => screen.getByRole('button', { name: new RegExp(`^Momento ${n} de ${ITEMS.length}`) });

describe('ConcertReel', () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    openMomentViewer.mockClear();
    likes.liked = new Set();
    likes.ready = true;
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('opens on the first moment with its song, who recorded it and where we are', () => {
    renderReel();
    expect(screen.getByRole('button', { name: 'Suena Lobo. Ver el setlist' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ver el perfil de @fana' })).toBeTruthy();
    expect(screen.getByLabelText('Momento 1 de 5')).toBeTruthy();
    expect(thumb(1).getAttribute('aria-current')).toBe('true');
    // A photo has no sound to turn on.
    expect(screen.queryByRole('button', { name: 'Activar sonido' })).toBeNull();
  });

  it('adds your ♥ to the count only when the count did not have it', () => {
    // Liked somewhere else (the viewer) after the concert loaded 2 without it.
    likes.liked = new Set(['a']);
    const view = renderReel();
    expect(screen.getByRole('button', { name: 'Quitar me gusta (3)' })).toBeTruthy();
    view.unmount();
    // The 2 already had yours: still 2, and 1 once you take it back.
    const mine = ITEMS.map(entry => (entry.id === 'a' ? { ...entry, moment: { ...entry.moment, likedByMe: true } } : entry));
    const again = renderReel({ items: mine });
    expect(screen.getByRole('button', { name: 'Quitar me gusta (2)' })).toBeTruthy();
    likes.liked = new Set();
    again.rerender(
      <MemoryRouter>
        <ConcertReel items={mine} inView setlistCount={8} onOpenSetlist={() => undefined} onView={() => undefined} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: 'Me gusta (1)' })).toBeTruthy();
  });

  it('shows the count as it came while your likes are still loading', () => {
    likes.ready = false;
    renderReel({ items: ITEMS.map(entry => ({ ...entry, moment: { ...entry.moment, likedByMe: true } })) });
    expect(screen.getByRole('button', { name: 'Me gusta (2)' })).toBeTruthy();
  });

  it('goes to the moment tapped in the film strip', () => {
    renderReel();
    fireEvent.click(thumb(3));
    expect(screen.getByRole('button', { name: 'Suena Ruido. Ver el setlist' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ver el perfil de @fanc' })).toBeTruthy();
    expect(thumb(3).getAttribute('aria-current')).toBe('true');
    expect(screen.getByRole('button', { name: 'Activar sonido' })).toBeTruthy();
  });

  it('offers the setlist when the moment has no song', () => {
    const onOpenSetlist = vi.fn();
    renderReel({ onOpenSetlist });
    fireEvent.click(thumb(5));
    const setlist = screen.getByRole('button', { name: 'Ver el setlist' });
    expect(within(setlist).getByText('8')).toBeTruthy();
    fireEvent.click(setlist);
    expect(onOpenSetlist).toHaveBeenCalledTimes(1);
  });

  it('never holds more than the video on screen until it plays by itself', () => {
    const { container } = renderReel();
    // On a photo: nothing to play, nothing mounted.
    expect(container.querySelectorAll('video')).toHaveLength(0);
    fireEvent.click(thumb(2));
    const videos = container.querySelectorAll('video');
    expect(videos).toHaveLength(1);
    expect(videos[0].getAttribute('src')).toBe('https://cdn.example.test/b.mp4');
    expect(videos[0].getAttribute('preload')).toBe('auto');
    // It can play through: the next clip may fetch its first bytes.
    fireEvent.canPlayThrough(videos[0]);
    const both = container.querySelectorAll('video');
    expect(both).toHaveLength(2);
    expect(both[1].getAttribute('src')).toBe('https://cdn.example.test/c.mp4');
    expect(both[1].getAttribute('preload')).toBe('metadata');
  });

  it('downloads nothing of a video while the stage is off screen', () => {
    const { container, rerender } = render(
      <MemoryRouter>
        <ConcertReel items={ITEMS.slice(1)} inView={false} near={false} setlistCount={0} onOpenSetlist={() => undefined} />
      </MemoryRouter>,
    );
    const video = container.querySelector('video') as HTMLVideoElement;
    expect(video.getAttribute('preload')).toBe('none');
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
    rerender(
      <MemoryRouter>
        <ConcertReel items={ITEMS.slice(1)} inView near setlistCount={0} onOpenSetlist={() => undefined} />
      </MemoryRouter>,
    );
    expect((container.querySelector('video') as HTMLVideoElement).getAttribute('preload')).toBe('auto');
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
  });

  it('moves on when a video ends and offers the start again after the last one', () => {
    const { container } = renderReel({ items: ITEMS.slice(2, 4) });
    fireEvent.ended(container.querySelector('video') as HTMLVideoElement);
    expect(screen.getByLabelText('Momento 2 de 2')).toBeTruthy();
    fireEvent.ended(container.querySelector('video[src$="d.mp4"]') as HTMLVideoElement);
    fireEvent.click(screen.getByRole('button', { name: 'Volver al principio' }));
    expect(screen.getByLabelText('Momento 1 de 2')).toBeTruthy();
  });

  it('opens a tapped photo in the moment viewer, with the whole reel behind it', () => {
    vi.useFakeTimers();
    renderReel();
    fireEvent.click(screen.getByRole('group', { name: 'Vídeos y fotos, en orden' }));
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(openMomentViewer).toHaveBeenCalledTimes(1);
    expect(openMomentViewer.mock.calls[0][0]).toMatchObject({ index: 0 });
    expect(openMomentViewer.mock.calls[0][0].moments).toHaveLength(5);
  });

  it('goes to the moment a setlist song asks for and stays on it when the list is filtered', () => {
    const { rerender } = renderReel({ seek: { id: 'd', nonce: 1 } });
    expect(screen.getByLabelText('Momento 4 de 5')).toBeTruthy();
    // «Vídeos»: the same moment, now the third of three.
    rerender(
      <MemoryRouter>
        <ConcertReel items={ITEMS.filter(entry => entry.kind === 'video')} inView setlistCount={8} onOpenSetlist={() => undefined} seek={{ id: 'd', nonce: 1 }} />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText('Momento 3 de 3')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ver el perfil de @fand' })).toBeTruthy();
  });

  it('moves on from a photo after a few seconds of watching, not while the stage is away', () => {
    vi.useFakeTimers();
    const { rerender } = renderReel();
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByLabelText('Momento 1 de 5')).toBeTruthy();
    // Scrolled away for a long while: the photo waits.
    rerender(
      <MemoryRouter>
        <ConcertReel items={ITEMS} inView={false} setlistCount={8} onOpenSetlist={() => undefined} onView={() => undefined} />
      </MemoryRouter>,
    );
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(screen.getByLabelText('Momento 1 de 5')).toBeTruthy();
    rerender(
      <MemoryRouter>
        <ConcertReel items={ITEMS} inView setlistCount={8} onOpenSetlist={() => undefined} onView={() => undefined} />
      </MemoryRouter>,
    );
    act(() => {
      vi.advanceTimersByTime(2100);
    });
    expect(screen.getByLabelText('Momento 2 de 5')).toBeTruthy();
  });

  it('counts a photo as seen only after it has been on screen for a while', () => {
    vi.useFakeTimers();
    const onView = vi.fn();
    renderReel({ onView });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onView).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(onView).toHaveBeenCalledWith('a');
  });
});
