import { supabase } from '../../lib/supabase';
import { personName } from '../../services/friends.service';

// Who shared the link: the public profile behind `?de=<username>`. Read with
// the visitor's own permissions (RLS): a private profile simply is not found
// and the concert opens without the sheet.

export type Sharer = {
  id: string;
  subjectId: string;
  username: string;
  name: string;
  avatarUrl: string | null;
};

export const fetchSharer = async (username: string): Promise<Sharer | null> => {
  const { data: profile, error } = await supabase
    .from('profiles')
    .select('id, username, display_name, avatar_url')
    .eq('username', username)
    .maybeSingle();
  if (error || !profile?.id) return null;
  const { data: subject, error: subjectError } = await supabase
    .from('subjects')
    .select('id')
    .eq('type', 'user')
    .eq('profile_id', profile.id)
    .maybeSingle();
  if (subjectError || !subject?.id) return null;
  return {
    id: String(profile.id),
    subjectId: String(subject.id),
    username: String(profile.username ?? username),
    name: personName(profile),
    avatarUrl: (profile.avatar_url as string | null) ?? null,
  };
};
