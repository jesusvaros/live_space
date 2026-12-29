import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventListItem } from '../types';

vi.mock('../goingCounts', () => ({ goingLabel: () => null, useGoingCounts: () => new Map() }));

import CityListingSection, { forgetListingView } from './CityListingSection';
import { WEEK_CAP } from '../upcomingListing';

// Monday 30 November 2026, 20:00 in Madrid.
const NOW = new Date('2026-11-30T19:00:00Z');
const HOUR = 60 * 60 * 1000;
const concert = (index: number, at: number) => ({
  id: `e${String(index).padStart(2, '0')}`,
  name: `Banda ${index}`,
  city: 'Madrid',
  starts_at: new Date(at).toISOString(),
  ends_at: null,
});
// This week: 14 concerts (Mon 21:00 to Sun); next week: 3; 14–20 dic: 2.
const events = [
  ...Array.from({ length: 14 }, (_, index) => concert(index, NOW.getTime() + HOUR + index * 10 * HOUR)),
  concert(14, Date.parse('2026-12-08T19:00:00Z')),
  concert(15, Date.parse('2026-12-10T19:00:00Z')),
  concert(16, Date.parse('2026-12-12T19:00:00Z')),
  concert(17, Date.parse('2026-12-15T19:00:00Z')),
  concert(18, Date.parse('2026-12-18T19:00:00Z')),
] as EventListItem[];

const renderSection = (props: Partial<React.ComponentProps<typeof CityListingSection>> = {}) =>
  render(
    <MemoryRouter>
      <CityListingSection events={events} city="Madrid" loading={false} {...props} />
    </MemoryRouter>,
  );

const rows = () => screen.queryAllByRole('button', { name: /Banda \d+/ });
const weekStrip = () => screen.getByRole('group', { name: 'Semanas' });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  forgetListingView();
});

describe('Próximos conciertos', () => {
  it('groups the list by week with counts, each row with its own day', () => {
    renderSection();
    expect(screen.getByRole('heading', { name: 'Próximos conciertos' })).toBeInTheDocument();
    const headers = screen.getAllByRole('heading', { level: 3 });
    expect(headers.map(header => header.textContent)).toEqual(['Esta semana30 nov–6 dic', 'La semana que viene7–13 dic', '14–20 dic']);
    expect(screen.getByText('14 conciertos')).toBeInTheDocument();
    expect(screen.getByText('3 conciertos')).toBeInTheDocument();
    // The first row is today; the day is on the row, not on a header.
    expect(rows()[0]).toHaveTextContent('Hoy');
    expect(rows()[0]).toHaveTextContent('Banda 0');
    expect(rows()[0]).toHaveTextContent('21:00');
    // The long week is folded at WEEK_CAP; the others are whole.
    expect(rows()).toHaveLength(WEEK_CAP + 3 + 2);
  });

  it('«Ver más» opens the long week only', () => {
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: /Ver más/ }));
    expect(rows()).toHaveLength(19);
    expect(screen.queryByRole('button', { name: /Ver más/ })).not.toBeInTheDocument();
  });

  it('the week strip jumps to one week and «Todas» brings back every week', () => {
    renderSection();
    const strip = weekStrip();
    expect(within(strip).getAllByRole('button').map(chip => chip.textContent)).toEqual([
      'Todas19',
      'Esta semana14',
      'La que viene3',
      '14–20 dic2',
    ]);
    fireEvent.click(within(strip).getByRole('button', { name: /La semana que viene/ }));
    expect(within(strip).getByRole('button', { name: /La semana que viene/ })).toHaveAttribute('aria-pressed', 'true');
    expect(rows().map(row => row.textContent)).toEqual([
      expect.stringContaining('Banda 14'),
      expect.stringContaining('Banda 15'),
      expect.stringContaining('Banda 16'),
    ]);
    // A chosen week is shown whole, without «Ver más».
    fireEvent.click(within(strip).getByRole('button', { name: /Esta semana/ }));
    expect(rows()).toHaveLength(14);
    fireEvent.click(within(strip).getByRole('button', { name: /Todas/ }));
    expect(rows()).toHaveLength(WEEK_CAP + 5);
  });

  it('coming back to Inicio finds the week and the opened weeks as they were left', () => {
    const first = renderSection();
    fireEvent.click(screen.getByRole('button', { name: /Ver más/ }));
    expect(rows()).toHaveLength(19);
    first.unmount();

    const second = renderSection();
    expect(rows()).toHaveLength(19);
    fireEvent.click(within(weekStrip()).getByRole('button', { name: /La semana que viene/ }));
    second.unmount();

    const third = renderSection();
    expect(within(weekStrip()).getByRole('button', { name: /La semana que viene/ })).toHaveAttribute('aria-pressed', 'true');
    expect(rows()).toHaveLength(3);
    third.unmount();

    // Another city starts from every week, folded.
    const other = events.map(event => ({ ...event, city: 'Sevilla' })) as EventListItem[];
    renderSection({ events: other, city: 'Sevilla' });
    expect(within(weekStrip()).getByRole('button', { name: /Todas/ })).toHaveAttribute('aria-pressed', 'true');
    expect(rows()).toHaveLength(WEEK_CAP + 5);
  });

  it('has no city picker of its own (it is at the top of Inicio)', () => {
    renderSection();
    expect(screen.queryByRole('button', { name: /Ciudad:/ })).not.toBeInTheDocument();
  });

  it('keeps the skeleton while loading and says when the city has nothing', () => {
    const { rerender } = renderSection({ events: [], loading: true });
    expect(screen.getByRole('status', { name: 'Cargando próximos conciertos' })).toBeInTheDocument();
    rerender(
      <MemoryRouter>
        <CityListingSection events={[]} city="Madrid" loading={false} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByText('No hay conciertos anunciados en Madrid.')).toBeInTheDocument();
  });
});
