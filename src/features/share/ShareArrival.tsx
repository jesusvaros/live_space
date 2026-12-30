import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import Avatar from '../../components/ui/Avatar';
import { Modal, useToast } from '../../components/ui/AppPrimitives';
import { useAuth } from '../../contexts/AuthContext';
import { askForAccount } from '../../auth/askForAccount';
import { friendsService } from '../../services/friends.service';
import { socialService } from '../../services/social.service';
import { searchWithoutSharer, shareAppPath, sharerFromSearch } from '../../shared/shareLinks';
import { track } from '../analytics/analytics';
import { useBlockedUserIds } from '../blocks/useBlockedUsers';
import { notifyFollowsChanged } from '../friends/followsChanged';
import { clearPendingFollow, markSharerSeen, readPendingFollow, savePendingFollow, wasSharerSeen } from './arrivalStore';
import { installShareForLaunch } from './installReferrer';
import { fetchSharer, type Sharer } from './sharer';

// Arriving through someone's shared link (docs/producto.md, «Compartir un
// concierto»). Mounted once in App.tsx. Three jobs:
//
// 1. First launch after installing from a shared link: open that concert
//    (Play install referrer).
// 2. A concert or moment opened with ?de=<username>: the sheet «X te ha
//    compartido este concierto» with «Seguir» / «Ahora no». Once per sharer,
//    never for your own link, someone you already follow or someone blocked.
//    The page underneath is the concert: closing the sheet leaves you there.
// 3. «Seguir» without an account: the account sheet, and the follow is
//    completed when the session lands (even in a fresh app start).

const SHARED_PAGE = /^\/(event|concierto|post)\//;
const HOME_PATHS = ['/', '/tabs/events', '/bienvenida'];

type Arrival = { username: string; kind: 'event' | 'post' };

const ShareArrival: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, profile, loading } = useAuth();
  const { presentToast } = useToast();
  const blocked = useBlockedUserIds();
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  const [arrival, setArrival] = useState<Arrival | null>(null);
  const [sheet, setSheet] = useState<{ sharer: Sharer; kind: Arrival['kind'] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const completing = useRef(false);

  const userId = user?.id ?? null;
  const mySubject = profile?.subject_id ?? null;
  const myUsername = profile?.username?.toLowerCase() ?? null;

  // 1. Installed from a shared link: straight to that concert, unless the
  // app was opened by a link of its own or the person already moved on.
  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return undefined;
    let cancelled = false;
    void (async () => {
      const launch = await CapacitorApp.getLaunchUrl().catch(() => undefined);
      const target = await installShareForLaunch();
      if (cancelled || !target || launch?.url) return;
      if (!HOME_PATHS.includes(window.location.pathname)) return;
      navigateRef.current(shareAppPath(target), { replace: true, state: { shareVia: 'install' } });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // 2a. ?de= leaves the address at once (it must not come back with «Volver»
  // or travel on in a link copied from here) and is remembered for the sheet.
  useEffect(() => {
    if (!new URLSearchParams(location.search).has('de')) return;
    const username = sharerFromSearch(location.search);
    const shared = SHARED_PAGE.test(location.pathname);
    navigate(`${location.pathname}${searchWithoutSharer(location.search)}${location.hash}`, {
      replace: true,
      state: location.state,
    });
    if (!shared) return;
    const kind = location.pathname.startsWith('/post/') ? 'post' : 'event';
    const via = (location.state as { shareVia?: string } | null)?.shareVia;
    track('share_opened', { kind, via: via === 'install' || via === 'app_link' ? via : 'web', signed: Boolean(username) });
    if (username) setArrival({ username, kind });
    // Only when the address changes.
  }, [location.pathname, location.search]);

  // 2b. Who is it, and is the sheet worth showing?
  useEffect(() => {
    if (!arrival || loading) return undefined;
    // Signed in but the profile is still loading: wait for it.
    if (userId && !mySubject) return undefined;
    const { username, kind } = arrival;
    if (wasSharerSeen(username) || username === myUsername) {
      setArrival(null);
      return undefined;
    }
    let cancelled = false;
    void (async () => {
      const sharer = await fetchSharer(username).catch(() => null);
      if (cancelled) return;
      if (!sharer || sharer.id === userId || blockedRef.current.has(sharer.id)) {
        setArrival(null);
        return;
      }
      if (mySubject) {
        const relation = await friendsService.relation(mySubject, sharer.subjectId).catch(() => null);
        if (cancelled) return;
        if (relation?.iFollow) {
          markSharerSeen(username);
          setArrival(null);
          return;
        }
      }
      markSharerSeen(username);
      setError('');
      setSheet({ sharer, kind });
      setArrival(null);
    })();
    return () => {
      cancelled = true;
    };
  }, [arrival, loading, userId, mySubject, myUsername]);

  // 3. «Seguir» tapped before having an account: done now that there is one.
  useEffect(() => {
    if (!userId || !mySubject || completing.current) return;
    const pending = readPendingFollow();
    if (!pending) return;
    if (pending.profileId === userId) {
      clearPendingFollow();
      return;
    }
    completing.current = true;
    socialService
      .followMany(mySubject, [pending.subjectId])
      .then(() => {
        clearPendingFollow();
        track('follow', { kind: 'profile', source: 'share' });
        track('follow_from_share', { after_sign_in: true });
        notifyFollowsChanged();
        presentToast({ message: pending.name ? `Ya sigues a ${pending.name}.` : 'Hecho: ya le sigues.' });
      })
      // Kept for the next launch (it expires by itself).
      .catch(() => undefined)
      .finally(() => {
        completing.current = false;
      });
  }, [userId, mySubject, presentToast]);

  const close = () => {
    setSheet(null);
    setBusy(false);
  };

  const follow = async () => {
    if (!sheet) return;
    const { sharer } = sheet;
    if (!userId || !mySubject) {
      savePendingFollow({ profileId: sharer.id, subjectId: sharer.subjectId, name: sharer.name });
      close();
      askForAccount(navigate, `Crea tu cuenta para seguir a ${sharer.name} y ver a qué conciertos va.`, 'share_follow');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await socialService.followMany(mySubject, [sharer.subjectId]);
      track('follow', { kind: 'profile', source: 'share' });
      track('follow_from_share', { after_sign_in: false });
      notifyFollowsChanged();
      presentToast({ message: `Ya sigues a ${sharer.name}.` });
      close();
    } catch {
      setError('No se ha podido. Prueba otra vez.');
      setBusy(false);
    }
  };

  const sharer = sheet?.sharer;
  const what = sheet?.kind === 'post' ? 'este momento' : 'este concierto';

  return (
    <Modal isOpen={Boolean(sheet)} onDidDismiss={close} initialBreakpoint={0.5} title="Te han compartido un concierto">
      {sharer ? (
        <div className="px-5 pb-[calc(20px+env(safe-area-inset-bottom,0px))] pt-3" data-testid="share-arrival">
          <div className="mx-auto h-1 w-10 rounded-full bg-white/20" aria-hidden />
          <div className="mt-5 flex items-center gap-4">
            <Avatar name={sharer.name} src={sharer.avatarUrl} className="h-16 w-16 shrink-0" />
            <div className="min-w-0">
              <p className="m-0 font-display text-[22px] font-bold leading-tight text-app-ink text-balance">
                {sharer.name} te ha compartido {what}
              </p>
              {sharer.name !== `@${sharer.username}` ? (
                <p className="m-0 mt-1 truncate text-sm text-white/60">@{sharer.username}</p>
              ) : null}
            </div>
          </div>
          <p className="m-0 mt-4 text-[15px] leading-snug text-white/75">
            Si le sigues, verás a qué conciertos va y las fotos y vídeos que sube.
          </p>
          {error ? <p role="alert" className="m-0 mt-3 text-sm text-[#ffb4a0]">{error}</p> : null}
          <div className="mt-5 flex flex-col gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void follow()}
              className="inline-flex min-h-[52px] items-center justify-center rounded-full border-0 bg-app-ink px-6 text-base font-semibold text-app-bg disabled:opacity-60"
            >
              Seguir
            </button>
            <button
              type="button"
              onClick={close}
              className="min-h-11 border-0 bg-transparent text-sm font-semibold text-white/75"
            >
              Ahora no
            </button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
};

export default ShareArrival;
