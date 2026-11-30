import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EventListItem } from '../types';

vi.mock('../goingCounts', () => ({ goingLabel: () => null, useGoingCounts: () => new Map() }));

import CityListingSection from './CityListingSection';
import { UPCOMING_BATCH } from '../upcomingListing';

const HOUR = 60 * 60 * 1000;
// One concert every 12 hours from an hour from now: 40 over 20 days.
const events = Array.from({ length: 40 }, (_, index) => ({
  id: `e${String(index).padStart(2, '0')}`,
  name: `Banda ${index}`,
  city: 'Madrid',
  starts_at: new Date(Date.now() + HOUR + index * 12 * HOUR).toISOString(),
  ends_at: null,
})) as EventListItem[];

const renderSection = (props: Partial<React.ComponentProps<typeof CityListingSection>> = {}) =>
  render(
    <MemoryRouter>
      <CityListingSection events={events} city="Madrid" onOpenCityPicker={() => undefined} loading={false} {...props} />
    </MemoryRouter>,
  );

const rows = () => screen.getAllByRole('button', { name: /Banda \d+/ });

afterEach(cleanup);

describe('Próximos conciertos', () => {
  it('lists a first batch in order, under date headers, and «Ver más» reveals the rest', () => {
    renderSection();
    expect(screen.getByRole('heading', { name: 'Próximos conciertos' })).toBeInTheDocument();
    expect(rows()).toHaveLength(UPCOMING_BATCH);
    expect(rows()[0]).toHaveTextContent('Banda 0');
    expect(screen.getAllByRole('heading', { level: 3 })[0]).toHaveTextContent(/Hoy|Mañana/);

    fireEvent.click(screen.getByRole('button', { name: /Ver más/ }));
    expect(rows()).toHaveLength(UPCOMING_BATCH * 2);
    fireEvent.click(screen.getByRole('button', { name: /Ver más/ }));
    expect(rows()).toHaveLength(40);
    expect(screen.queryByRole('button', { name: /Ver más/ })).not.toBeInTheDocument();
  });

  it('«Esta semana» narrows the same list and «Todos» brings it back', () => {
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: /Esta semana/ }));
    expect(rows().length).toBeLessThanOrEqual(14);
    expect(rows().length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Todos' }));
    expect(rows()).toHaveLength(UPCOMING_BATCH);
  });

  it('keeps the skeleton while loading and says when the city has nothing', () => {
    const { rerender } = renderSection({ events: [], loading: true });
    expect(screen.getByRole('status', { name: 'Cargando próximos conciertos' })).toBeInTheDocument();
    rerender(
      <MemoryRouter>
        <CityListingSection events={[]} city="Madrid" onOpenCityPicker={() => undefined} loading={false} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByText('No hay conciertos anunciados en Madrid.')).toBeInTheDocument();
  });
});
