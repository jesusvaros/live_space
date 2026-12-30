import { Capacitor } from '@capacitor/core';
import { publicAppBaseUrl } from '../../lib/uploadQr';
import { buildShareUrl } from '../../shared/shareLinks';

// The system share sheet (WhatsApp, Telegram, mail…) for a concert or a
// moment of it. The link is always the public one (https://<site>/c/…),
// never the WebView's own origin (https://localhost inside the app).

export type ShareRequest = {
  eventId?: string | null;
  momentId?: string | null;
  /** @username of whoever shares; null without an account. */
  sharer?: string | null;
};

/** The public link. A moment without a concert keeps its own /post/ link. */
export const shareUrlFor = (request: ShareRequest) => {
  const base = publicAppBaseUrl();
  const link = request.eventId
    ? buildShareUrl(base, { eventId: request.eventId, sharer: request.sharer, momentId: request.momentId })
    : '';
  if (link) return link;
  return request.momentId ? `${base}/post/${request.momentId}` : base;
};

/** Known before asking: without a system sheet the caller opens its own. */
export const canSystemShare = () =>
  Capacitor.isNativePlatform() || (typeof navigator !== 'undefined' && typeof navigator.share === 'function');

export type SystemShareResult = 'shared' | 'cancelled' | 'unavailable';

export const systemShare = async (input: { url: string; text: string }): Promise<SystemShareResult> => {
  if (Capacitor.isNativePlatform()) {
    try {
      const { Share } = await import('@capacitor/share');
      await Share.share({ text: input.text, url: input.url, dialogTitle: 'Compartir' });
      return 'shared';
    } catch (error) {
      return /cancel/i.test(String((error as Error | null)?.message)) ? 'cancelled' : 'unavailable';
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ text: input.text, url: input.url });
      return 'shared';
    } catch (error) {
      return (error as Error | null)?.name === 'AbortError' ? 'cancelled' : 'unavailable';
    }
  }
  return 'unavailable';
};
