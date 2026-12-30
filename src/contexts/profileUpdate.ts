import { Profile } from '../lib/types';

// What a person may change on their own profile row from the app. Anything
// else (id, role, timestamps, fields that only exist on the client) is left
// out of the request, whatever the caller passes.
export const PROFILE_EDITABLE_COLUMNS = [
  'username',
  'display_name',
  'avatar_url',
  'bio',
  'primary_city',
  'external_links',
  'plans_visibility',
] as const;

type EditableColumn = (typeof PROFILE_EDITABLE_COLUMNS)[number];

/** The columns of `updates` that go in the UPDATE of the own profile. */
export const profileUpdatePayload = (updates: Partial<Profile>): Partial<Pick<Profile, EditableColumn>> => {
  const payload: Record<string, unknown> = {};
  for (const column of PROFILE_EDITABLE_COLUMNS) {
    if (updates[column] !== undefined) payload[column] = updates[column];
  }
  return payload as Partial<Pick<Profile, EditableColumn>>;
};
