import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  personal: undefined as unknown,
  festivals: { festivals: [] as unknown[], loading: false },
}));

vi.mock('../hooks/useEventsList', () => ({
  useInicioPersonal: () => ({ userId: 'u1', personal: mocks.personal, status: 'loading', loading: true, refetch: vi.fn() }),
  useUpcomingFestivals: () => mocks.festivals,
}));

import FollowingSection from './FollowingSection';
import ForYouSection from './ForYouSection';
import GoingSection from './GoingSection';
import FestivalsSection from './FestivalsSection';
import FriendsSection from '../../friends/FriendsSection';

const wrap = (node: React.ReactNode) => render(<MemoryRouter>{node}</MemoryRouter>);

const EMPTY_PERSONAL = {
  attendance: [],
  saves: [],
  follows: [],
  entities: [],
  people: [],
  friendsGoing: [],
  postEventIds: [],
  followedEventIds: [],
  events: [],
};

describe('Inicio sections: loading vs loaded and empty', () => {
  beforeEach(() => {
    mocks.personal = undefined;
    mocks.festivals = { festivals: [], loading: false };
  });

  it('«Lo que sigues» shows a skeleton while loading, the invitation once empty', () => {
    const { rerender } = wrap(<FollowingSection events={[]} entities={[]} signedIn loading />);
    expect(screen.getByRole('status', { name: 'Cargando lo que sigues' })).toBeInTheDocument();
    expect(screen.queryByText('Sigue artistas y salas')).not.toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <FollowingSection events={[]} entities={[]} signedIn loading={false} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByText('Sigue artistas y salas')).toBeInTheDocument();
  });

  it('«Para ti» does not say «Entra» or «Nada que encaje» before knowing', () => {
    wrap(<ForYouSection events={[]} city="Madrid" entities={[]} tastes={['rock']} frequentVenues={[]} signedIn={false} loading />);
    expect(screen.getByRole('status', { name: 'Cargando recomendaciones' })).toBeInTheDocument();
    expect(screen.queryByText('Entra')).not.toBeInTheDocument();
  });

  it('«Voy» keeps its place while loading and is hidden when there are no plans', () => {
    const { rerender, container } = wrap(<GoingSection userId="u1" loading />);
    expect(screen.getByRole('status', { name: 'Cargando tus planes' })).toBeInTheDocument();

    mocks.personal = EMPTY_PERSONAL;
    rerender(
      <MemoryRouter>
        <GoingSection userId="u1" loading={false} />
      </MemoryRouter>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('«Gente que sigues» does not offer «Busca a tus amigos» before their data', () => {
    const { rerender } = wrap(<FriendsSection userId="u1" loading />);
    expect(screen.getByRole('status', { name: 'Cargando gente que sigues' })).toBeInTheDocument();
    expect(screen.queryByText('Busca a tus amigos')).not.toBeInTheDocument();

    mocks.personal = EMPTY_PERSONAL;
    rerender(
      <MemoryRouter>
        <FriendsSection userId="u1" loading={false} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Busca a tus amigos')).toBeInTheDocument();
  });

  it('«Festivales» keeps its place while loading and is hidden when there are none', () => {
    mocks.festivals = { festivals: [], loading: true };
    const { rerender, container } = wrap(<FestivalsSection />);
    expect(screen.getByRole('status', { name: 'Cargando festivales' })).toBeInTheDocument();

    mocks.festivals = { festivals: [], loading: false };
    rerender(
      <MemoryRouter>
        <FestivalsSection />
      </MemoryRouter>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
