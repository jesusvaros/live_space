import { describe, expect, it } from 'vitest';
import { profileUpdatePayload } from './profileUpdate';

describe('profileUpdatePayload', () => {
  it('keeps the editable columns that were given', () => {
    expect(profileUpdatePayload({ primary_city: 'Sevilla' })).toEqual({ primary_city: 'Sevilla' });
    expect(profileUpdatePayload({ display_name: null, bio: 'hola', external_links: {} })).toEqual({
      display_name: null,
      bio: 'hola',
      external_links: {},
    });
  });

  it('never sends the id, the role or anything else protected', () => {
    const payload = profileUpdatePayload({
      id: 'someone-else',
      role: 'admin',
      is_verified: true,
      subject_id: 'x',
      created_at: 'now',
      updated_at: 'now',
      app_role: 'admin',
      username: 'ana',
    } as never);
    expect(payload).toEqual({ username: 'ana' });
  });

  it('is empty when nothing editable changes', () => {
    expect(profileUpdatePayload({})).toEqual({});
    expect(profileUpdatePayload({ primary_city: undefined })).toEqual({});
  });
});
