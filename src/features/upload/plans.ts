import { supabase } from '../../lib/supabase';

// The concerts the signed-in user marked «Voy» or «Fui» (event_attendance,
// RLS: own rows only): the upload slider offers them first.
export const fetchPlanIds = async (profileId: string): Promise<Set<string>> => {
  const { data, error } = await supabase
    .from('event_attendance')
    .select('event_id')
    .eq('profile_id', profileId)
    .in('status', ['going', 'attended'])
    .order('created_at', { ascending: false })
    .limit(300);
  if (error) throw error;
  return new Set((data || []).map((row: { event_id: string }) => String(row.event_id)));
};
