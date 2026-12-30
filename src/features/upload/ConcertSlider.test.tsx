import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ConcertSlider from './ConcertSlider';
import type { ConcertSlide } from './concertSlides';
import type { EventListItem } from '../events/types';

const gig = (id: string, artist: string, venue: string): EventListItem =>
  ({
    id,
    name: artist,
    starts_at: '2026-12-30T21:00:00Z',
    ends_at: null,
    city: 'Madrid',
    venue_place: { id: `v-${id}`, name: venue, city: 'Madrid' },
    event_artists: [{ artist: { id: `a-${id}`, name: artist } }],
  }) as unknown as EventListItem;

const slides: ConcertSlide<EventListItem>[] = [
  { event: gig('one', 'Banda Uno', 'Sala Norte'), why: 'time-place', sure: true },
  { event: gig('two', 'Banda Dos', 'Sala Sur'), why: 'live', sure: false },
  { event: gig('three', 'Banda Tres', 'Sala Este'), why: 'chosen', sure: true },
];

const show = (props: Partial<React.ComponentProps<typeof ConcertSlider>> = {}) => {
  const onSelect = vi.fn();
  const onNotFound = vi.fn();
  render(
    <ConcertSlider
      slides={slides}
      selectedId="one"
      loading={false}
      when={() => 'Hoy, 22:00'}
      onSelect={onSelect}
      onNotFound={onNotFound}
      {...props}
    />,
  );
  return { onSelect, onNotFound };
};

afterEach(cleanup);

describe('ConcertSlider', () => {
  it('shows each concert with who plays, where, when and why it is offered', () => {
    show();
    const first = screen.getByRole('radio', { name: /Banda Uno/ });
    expect(first).toHaveAttribute('aria-checked', 'true');
    expect(first).toHaveTextContent('Sala Norte · Madrid');
    expect(first).toHaveTextContent('Hoy, 22:00');
    expect(first).toHaveTextContent('Por la hora y el lugar');
    expect(screen.getByRole('radio', { name: /Banda Dos/ })).toHaveTextContent('Ahora en tu ciudad');
  });

  it('chooses the concert that is tapped', () => {
    const { onSelect } = show();
    fireEvent.click(screen.getByRole('radio', { name: /Banda Dos/ }));
    expect(onSelect).toHaveBeenCalledWith(slides[1]);
  });

  it('says «Elegido por ti» only on the chosen one', () => {
    show();
    expect(screen.getByRole('radio', { name: /Banda Tres/ })).not.toHaveTextContent('Elegido por ti');
  });

  it('marks nothing while no concert is chosen', () => {
    show({ selectedId: null });
    expect(screen.getAllByRole('radio').every(radio => radio.getAttribute('aria-checked') === 'false')).toBe(true);
  });

  it('always ends with the way out for a concert that is not there', () => {
    const { onNotFound, onSelect } = show({ slides: [], selectedId: null });
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /No encuentro mi concierto/ }));
    expect(onNotFound).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });
});
