import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ViewerMoment } from './viewerMoments';

const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  blocked: new Set<string>(),
  liked: new Set<string>(),
  setLiked: vi.fn(),
  deleteMyPost: vi.fn(async (_id: string) => undefined),
}));

vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('../../blocks/useBlockedUsers', () => ({ useBlockedUserIds: () => mocks.blocked }));
vi.mock('../../photos/usePostLikes', () => ({ usePostLikes: () => ({ likedIds: mocks.liked, setLiked: mocks.setLiked }) }));
vi.mock('../../photos/postCollections', () => ({ deleteMyPost: (id: string) => mocks.deleteMyPost(id) }));
vi.mock('../../community', () => ({ MomentReuseControls: () => null, ReportMomentButton: () => null }));
vi.mock('../../socialImport', () => ({ ExternalMomentCard: () => <div>clip importado</div> }));
vi.mock('../../../components/ShareSheet', () => ({
  default: ({ isOpen, link }: { isOpen: boolean; link: string }) => (isOpen ? <div data-testid="share">{link}</div> : null),
}));
vi.mock('../../../components/ui/AppPrimitives', () => ({
  Modal: ({ isOpen, children }: { isOpen: boolean; children: React.ReactNode }) => (isOpen ? <div>{children}</div> : null),
  useToast: () => ({ presentToast: vi.fn() }),
}));
vi.mock('../postViews', () => ({ recordPostView: vi.fn() }));

import MomentViewer from './MomentViewer';

const moment = (id: string, over: Partial<ViewerMoment> = {}): ViewerMoment => ({
  id,
  mediaType: 'image',
  mediaUrl: `https://cdn.test/${id}.jpg`,
  thumbUrl: `https://cdn.test/${id}-thumb.jpg`,
  caption: null,
  userId: 'lucia',
  author: '@lucia',
  avatarUrl: null,
  capturedAt: '2026-10-03T21:39:00Z',
  songTitle: null,
  external: null,
  event: {
    id: 'e1',
    title: 'Frisbi en Fun Club',
    startsAt: '2026-10-03T19:00:00Z',
    artists: [{ id: 'a1', name: 'Frisbi' }],
    venue: { id: 'v1', name: 'Fun Club' },
  },
  ...over,
});

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

const open = (moments: ViewerMoment[], options: { at?: string; startIndex?: number; onClose?: () => void; onRemoved?: (id: string) => void } = {}) =>
  render(
    <MemoryRouter initialEntries={[options.at ?? '/profile/lucia-page']}>
      <Routes>
        <Route
          path="*"
          element={(
            <>
              <Where />
              <MomentViewer
                moments={moments}
                startIndex={options.startIndex ?? 0}
                onClose={options.onClose ?? (() => undefined)}
                onRemoved={options.onRemoved}
              />
            </>
          )}
        />
      </Routes>
    </MemoryRouter>,
  );

describe('MomentViewer', () => {
  beforeEach(() => {
    mocks.user = null;
    mocks.blocked = new Set();
    mocks.liked = new Set();
    mocks.setLiked.mockClear();
    mocks.deleteMyPost.mockClear();
    HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
    HTMLMediaElement.prototype.pause = vi.fn();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('says who posted it, where we are in the list and links the concert, artist and venue', () => {
    open([moment('a'), moment('b'), moment('c')], { startIndex: 1 });
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Perfil de @lucia' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Concierto: Frisbi en Fun Club/ }));
    expect(screen.getByTestId('where')).toHaveTextContent('/event/e1');
  });

  it('opens the artist and the venue', () => {
    open([moment('a')]);
    fireEvent.click(screen.getByRole('button', { name: 'Artista: Frisbi' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/tabs/artist/a1');
    fireEvent.click(screen.getByRole('button', { name: 'Sala: Fun Club' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/tabs/venue/v1');
  });

  it('leaves out the link to the page already underneath', () => {
    open([moment('a')], { at: '/event/e1' });
    expect(screen.queryByRole('button', { name: /^Concierto:/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Artista: Frisbi' })).toBeInTheDocument();
    cleanup();
    open([moment('a')], { at: '/profile/lucia' });
    expect(screen.queryByRole('button', { name: 'Perfil de @lucia' })).toBeNull();
    expect(screen.getByText('@lucia')).toBeInTheDocument();
  });

  it('shows only the buttons that do something', () => {
    open([moment('a')]);
    // One photo, signed out: no counter, no sound, no «Más».
    expect(screen.queryByText('1 / 1')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Más opciones' })).toBeNull();
    expect(screen.queryByRole('button', { name: /sonido|Silenciar/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Me gusta' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Compartir' })).toBeInTheDocument();
  });

  it('adds sound to a video and remembers it turned off', () => {
    open([moment('v', { mediaType: 'video', mediaUrl: 'https://cdn.test/v.mp4' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Silenciar' }));
    expect(screen.getByRole('button', { name: 'Activar sonido' })).toHaveAttribute('aria-pressed', 'false');
    cleanup();
    open([moment('w', { mediaType: 'video', mediaUrl: 'https://cdn.test/w.mp4' })]);
    fireEvent.click(screen.getByRole('button', { name: 'Activar sonido' }));
    expect(screen.getByRole('button', { name: 'Silenciar' })).toBeInTheDocument();
  });

  it('likes and shares the moment on screen', () => {
    open([moment('a')]);
    fireEvent.click(screen.getByRole('button', { name: 'Me gusta' }));
    expect(mocks.setLiked).toHaveBeenCalledWith('a', true);
    fireEvent.click(screen.getByRole('button', { name: 'Compartir' }));
    expect(screen.getByTestId('share')).toHaveTextContent('/post/a');
  });

  it('lets its author delete it, asking twice', async () => {
    mocks.user = { id: 'lucia' };
    const onRemoved = vi.fn();
    open([moment('a'), moment('b')], { onRemoved });
    fireEvent.click(screen.getByRole('button', { name: 'Más opciones' }));
    expect(screen.queryByText('Reportar o bloquear')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }));
    expect(mocks.deleteMyPost).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Toca otra vez para eliminarlo' }));
    });
    expect(mocks.deleteMyPost).toHaveBeenCalledWith('a');
    expect(onRemoved).toHaveBeenCalledWith('a');
  });

  it('offers reporting on someone else’s, never deleting', () => {
    mocks.user = { id: 'pepe' };
    open([moment('a')]);
    fireEvent.click(screen.getByRole('button', { name: 'Más opciones' }));
    expect(screen.getByText('Reportar o bloquear')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eliminar' })).toBeNull();
  });

  it('hides everything but the picture on a tap, and brings it back', () => {
    vi.useFakeTimers();
    open([moment('a')]);
    const photo = screen.getByAltText('Foto de @lucia');
    const close = screen.getByRole('button', { name: 'Cerrar' });
    const tap = () => {
      fireEvent.pointerDown(photo, { pointerId: 1, clientX: 100, clientY: 300 });
      fireEvent.pointerUp(photo, { pointerId: 1, clientX: 100, clientY: 300 });
      act(() => {
        vi.advanceTimersByTime(400);
      });
    };
    expect(close.parentElement).not.toHaveClass('invisible');
    tap();
    expect(close.parentElement).toHaveClass('invisible');
    tap();
    expect(close.parentElement).not.toHaveClass('invisible');
  });

  it('closes with Escape and with the button Android’s back presses', () => {
    const onClose = vi.fn();
    open([moment('a')], { onClose });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    // AppBackHandler: the last [data-app-overlay], then the close button after it.
    const marker = Array.from(document.querySelectorAll('[data-app-overlay]')).at(-1);
    const button = marker?.nextElementSibling?.querySelector<HTMLButtonElement>('[data-modal-close]');
    button?.click();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('drops the moments of someone blocked and closes when none are left', () => {
    mocks.blocked = new Set(['lucia']);
    const onClose = vi.fn();
    open([moment('a'), moment('b', { userId: 'pepe', author: '@pepe' })], { onClose });
    expect(screen.getByText('@pepe')).toBeInTheDocument();
    expect(screen.queryByText('@lucia')).toBeNull();
    cleanup();
    open([moment('a')], { onClose });
    expect(onClose).toHaveBeenCalled();
  });
});
