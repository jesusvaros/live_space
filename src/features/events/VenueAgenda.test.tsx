import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventListItem } from './types';
import VenueAgenda, { AGENDA_CAP, forgetOpenedAgendas } from './VenueAgenda';

// Monday 30 November 2026, 20:00 in Madrid.
const NOW = new Date('2026-11-30T19:00:00Z');
const HOUR = 60 * 60 * 1000;
const concert = (index: number, at: number) =>
  ({
    id: `e${String(index).padStart(2, '0')}`,
    name: `Banda ${index}`,
    city: 'Madrid',
    starts_at: new Date(at).toISOString(),
    ends_at: null,
  }) as EventListItem;
// On now, three more this week, three next week, two the week after.
const events = [
  concert(0, NOW.getTime() - HOUR),
  concert(1, Date.parse('2026-12-02T20:00:00Z')),
  concert(2, Date.parse('2026-12-04T20:00:00Z')),
  concert(3, Date.parse('2026-12-05T20:30:00Z')),
  concert(4, Date.parse('2026-12-08T20:00:00Z')),
  concert(5, Date.parse('2026-12-10T20:00:00Z')),
  concert(6, Date.parse('2026-12-12T20:00:00Z')),
  concert(7, Date.parse('2026-12-15T20:00:00Z')),
  concert(8, Date.parse('2026-12-18T20:00:00Z')),
];

const renderAgenda = (props: Partial<React.ComponentProps<typeof VenueAgenda>> = {}) =>
  render(
    <MemoryRouter>
      <VenueAgenda venueId="sala" events={events} hasMore={false} loading={false} onLoadMore={async () => undefined} {...props} />
    </MemoryRouter>,
  );

const rows = () => screen.queryAllByRole('button', { name: /Banda \d+/ });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  forgetOpenedAgendas();
});

describe('a venue’s «Próximos conciertos»', () => {
  it('lists the next dates in order under week headers, each row with its day and time', () => {
    renderAgenda();
    expect(screen.getByRole('heading', { name: 'Próximos conciertos' })).toBeInTheDocument();
    expect(rows()).toHaveLength(AGENDA_CAP);
    expect(rows().map(row => /Banda \d+/.exec(row.textContent || '')?.[0])).toEqual(
      events.slice(0, AGENDA_CAP).map(event => event.name),
    );
    expect(screen.getAllByRole('heading', { level: 3 }).map(header => header.textContent)).toEqual([
      'Esta semana30 nov–6 dic',
      'La semana que viene7–13 dic',
    ]);
    // The one that is on says so instead of a time that reads as tonight's.
    expect(rows()[0]).toHaveTextContent('Hoy');
    expect(rows()[0]).toHaveTextContent('Ahora');
    expect(rows()[1]).toHaveTextContent('21:00');
    expect(rows()[1]).toHaveTextContent('miércoles, 2 de diciembre');
  });

  it('«Ver más» opens what is loaded, then asks for the next page', async () => {
    const onLoadMore = vi.fn(async () => undefined);
    renderAgenda({ hasMore: true, onLoadMore });
    const more = screen.getByRole('button', { name: /Ver más conciertos/ });
    expect(more).toHaveTextContent('quedan 3+');
    fireEvent.click(more);
    expect(rows()).toHaveLength(events.length);
    expect(onLoadMore).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Ver más conciertos/ }));
    await waitFor(() => expect(onLoadMore).toHaveBeenCalledTimes(1));
  });

  it('with everything shown there is no «Ver más», and coming back finds it open', () => {
    const first = renderAgenda();
    fireEvent.click(screen.getByRole('button', { name: /Ver más conciertos/ }));
    expect(rows()).toHaveLength(events.length);
    expect(screen.queryByRole('button', { name: /Ver más conciertos/ })).not.toBeInTheDocument();
    first.unmount();

    renderAgenda();
    expect(rows()).toHaveLength(events.length);
  });

  it('keeps rows in place while loading; nothing announced is one quiet line without a heading', () => {
    const { unmount } = renderAgenda({ events: [], loading: true });
    expect(screen.getByRole('status', { name: 'Cargando conciertos' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Próximos conciertos' })).toBeInTheDocument();
    unmount();
    renderAgenda({ events: [] });
    expect(screen.getByText('No hay conciertos anunciados ahora mismo.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Próximos conciertos' })).not.toBeInTheDocument();
  });
});
