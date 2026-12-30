import { useCallback, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { track } from '../analytics/analytics';
import { canSystemShare, shareUrlFor, systemShare } from './systemShare';

// «Compartir» on a concert or a moment: the system sheet with the public
// link, signed with your @username so whoever opens it can follow you.
// Where there is no system sheet (a desktop browser) the caller shows
// <ShareSheet link={fallbackLink}> (copy + QR).

export type ShareInput = {
  kind: 'event' | 'post';
  eventId?: string | null;
  momentId?: string | null;
  /** What goes next to the link, e.g. «Vetusta Morla en La Riviera». */
  text: string;
};

export const useShare = () => {
  const { profile } = useAuth();
  const sharer = profile?.username ?? null;
  const [fallbackLink, setFallbackLink] = useState('');

  const share = useCallback(
    (input: ShareInput) => {
      const url = shareUrlFor({ eventId: input.eventId, momentId: input.momentId, sharer });
      if (!canSystemShare()) {
        setFallbackLink(url);
        return;
      }
      void systemShare({ url, text: input.text }).then(result => {
        if (result === 'shared') track('share_created', { kind: input.kind, method: 'system', signed: Boolean(sharer) });
        else if (result === 'unavailable') setFallbackLink(url);
      });
    },
    [sharer],
  );

  const closeFallback = useCallback(() => setFallbackLink(''), []);

  return { share, fallbackLink, closeFallback };
};
