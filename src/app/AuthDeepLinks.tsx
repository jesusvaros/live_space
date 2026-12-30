import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { handleAuthCallbackUrl } from '../auth/nativeAuth';
import { readReturnTo } from '../auth/returnTo';
import { merchDeepLinkPath, uploadDeepLinkPath } from '../lib/uploadQr';
import { joinDeepLinkPath } from '../features/management/profileForm';
import { parseShareUrl, shareAppPath } from '../shared/shareLinks';

// Catches com.livespace.app://auth/callback links (Google/Apple sign-in,
// email confirmation, password reset) whether they wake the app or start it.
// The launch URL stays the same for the whole run: handle it once, or every
// navigation (which changes `navigate`) would open it again in a loop.
let launchUrlHandled = false;

const AuthDeepLinks: React.FC = () => {
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    const navigate = (path: string, options?: { replace?: boolean; state?: unknown }) => navigateRef.current(path, options);

    const handle = async (url: string | undefined) => {
      if (!url) return;
      const upload = uploadDeepLinkPath(url);
      if (upload) {
        navigate(upload);
        return;
      }
      // A shared concert: https://<site>/c/<id>?de=… (App Links) or
      // com.livespace.app://c/… (the landing's «Abrir en la app»).
      const shared = parseShareUrl(url);
      if (shared) {
        navigate(shareAppPath(shared), { state: { shareVia: 'app_link' } });
        return;
      }
      const join = joinDeepLinkPath(url);
      if (join) {
        navigate(join);
        return;
      }
      const merch = merchDeepLinkPath(url);
      if (merch) {
        void Browser.close().catch(() => undefined);
        navigate(merch);
        return;
      }
      const result = await handleAuthCallbackUrl(url);
      if (result.kind === 'recovery') navigate('/reset', { replace: true });
      else if (result.kind === 'signed-in') navigate(readReturnTo(), { replace: true });
      else if (result.kind === 'error') navigate(`/welcome?error=${encodeURIComponent(result.message)}`, { replace: true });
    };

    if (!launchUrlHandled) {
      launchUrlHandled = true;
      App.getLaunchUrl().then((launch) => handle(launch?.url)).catch(() => undefined);
    }
    const listener = App.addListener('appUrlOpen', ({ url }) => {
      handle(url).catch(() => undefined);
    });
    return () => {
      listener.then((handleRef) => handleRef.remove()).catch(() => undefined);
    };
  }, []);

  return null;
};

export default AuthDeepLinks;
