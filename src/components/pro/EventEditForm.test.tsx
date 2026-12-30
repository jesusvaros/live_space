import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ManagedEvent } from '../../services/eventManagement.service';

const mocks = vi.hoisted(() => ({ updateEvent: vi.fn() }));
vi.mock('../../services/eventManagement.service', () => ({
  eventManagementService: { updateEvent: mocks.updateEvent },
}));
vi.mock('../../media', () => ({ createConfiguredCloudinaryMediaProvider: () => ({ upload: vi.fn() }) }));

import EventEditForm from './EventEditForm';

// Anchored at 20:00 of its day on this machine's clock, as a concert without a time is.
const anchor = new Date(2027, 4, 8, 20, 0, 0);

const event = (over: Partial<ManagedEvent> = {}): ManagedEvent => ({
  id: 'e1',
  name: 'Las Rodes',
  starts_at: anchor.toISOString(),
  time_tbc: true,
  ends_at: null,
  ticket_url: null,
  image_url: null,
  poster_thumb_url: null,
  image_source: null,
  status: 'published',
  city: 'Madrid',
  venue_place_id: 'v1',
  venue_name: 'Sala X',
  manager_locked_fields: [],
  headliner: null,
  schedule: null,
  ...over,
});

const open = (value: ManagedEvent) => render(<EventEditForm event={value} subjectId="s1" onSaved={() => undefined} />);
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

describe('EventEditForm and «Hora por confirmar»', () => {
  afterEach(() => {
    cleanup();
    mocks.updateEvent.mockReset();
  });

  it('says the time is not known and changes nothing on its own', () => {
    open(event());
    expect(screen.getByText(/Hora por confirmar/)).toBeTruthy();
    save();
    expect(mocks.updateEvent).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe('No hay cambios.');
  });

  it('typing the real time announces it', async () => {
    mocks.updateEvent.mockResolvedValue(undefined);
    const view = open(event());
    const input = view.container.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '2027-05-08T21:30' } });
    save();
    await waitFor(() => expect(mocks.updateEvent).toHaveBeenCalledTimes(1));
    expect(mocks.updateEvent).toHaveBeenCalledWith('e1', {
      starts_at: new Date(2027, 4, 8, 21, 30, 0).toISOString(),
      time_tbc: false,
    });
  });

  it('ticking that the time shown is right confirms it without moving the start', async () => {
    mocks.updateEvent.mockResolvedValue(undefined);
    open(event());
    fireEvent.click(screen.getByRole('checkbox', { name: 'La hora de arriba es la buena' }));
    save();
    await waitFor(() => expect(mocks.updateEvent).toHaveBeenCalledWith('e1', { time_tbc: false }));
  });

  it('a concert with a time has nothing to confirm', () => {
    open(event({ time_tbc: false }));
    expect(screen.queryByText(/Hora por confirmar/)).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});
