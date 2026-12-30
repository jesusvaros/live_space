import { describe, expect, it } from 'vitest';

import { timeUpdates } from './upsertEvents';

const SOURCE = 'source-1';
const current = {
  starts_at: '2027-05-08T18:00:00.000Z',
  time_tbc: true,
  source_id: SOURCE,
  source_url: 'https://www.movistararena.es/programacion/evento/scorpions/8-5-2027/00:00',
  manager_locked_fields: [] as string[],
};

describe('timeUpdates', () => {
  it('moves an event without a time to the time the source announces', () => {
    const announced = {
      startsAt: '2027-05-08T18:30:00.000Z',
      timeTbc: false,
      sourceUrl: 'https://www.movistararena.es/programacion/evento/scorpions/8-5-2027/20:30',
    };
    expect(timeUpdates(announced, current, SOURCE)).toEqual({
      starts_at: '2027-05-08T18:30:00.000Z',
      time_tbc: false,
      source_url: announced.sourceUrl,
    });
  });

  it('never touches a known time: another capture, with or without a time, changes nothing', () => {
    const known = { ...current, time_tbc: false, starts_at: '2027-05-08T18:30:00.000Z' };
    expect(timeUpdates({ startsAt: '2027-05-08T19:00:00.000Z', timeTbc: false }, known, SOURCE)).toEqual({});
    expect(timeUpdates({ startsAt: '2027-05-08T18:00:00.000Z', timeTbc: true }, current, SOURCE)).toEqual({});
  });

  it('marks an event when its own source stops giving a time, and keeps its start', () => {
    const known = { ...current, time_tbc: false, starts_at: '2027-05-08T19:00:00.000Z' };
    expect(timeUpdates({ startsAt: '2027-05-08T18:00:00.000Z', timeTbc: true }, known, SOURCE)).toEqual({ time_tbc: true });
    // Another source without a time says nothing about a time someone else gave.
    expect(timeUpdates({ startsAt: '2027-05-08T18:00:00.000Z', timeTbc: true }, known, 'other-source')).toEqual({});
  });

  it('leaves a start edited by a manager alone', () => {
    const locked = { ...current, manager_locked_fields: ['starts_at'] };
    expect(timeUpdates({ startsAt: '2027-05-08T18:30:00.000Z', timeTbc: false }, locked, SOURCE)).toEqual({});
  });
});
