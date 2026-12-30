import React, { useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { eventWhenText } from '../../seo/jsonLd';
import { buildAndroidIntentUrl, buildPlayStoreUrl, parseShareUrl } from '../../shared/shareLinks';
import { DownloadCta, DownloadIcon, LandingFooter, LandingHeader, StoreButton } from '../parts';
import { fetchSharedBy, fetchSharedConcert, type SharedBy, type SharedConcert } from '../sharedConcert';
import { ANDROID_URL, HAS_STORE_LINKS, IOS_URL } from '../waitlist';

// /c/<concert id>?de=<username> on the public site: where a concert shared
// from the app lands when the app is not there to catch the link (App Links
// skip this page once the domain is verified, docs/runbooks.md).
//
// Android: «Abrir en la app» opens the concert if the app is installed and
// otherwise goes to Google Play, with the concert and who shared it in
// `referrer=`: the app reads it on its first launch and opens right there.
// iPhone: the app is not out yet, so the concert and the waitlist.

const platform = () => {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua)) return 'ios';
  return 'other';
};

const ShareLanding: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const target = useMemo(
    () => parseShareUrl(`https://site/c/${id ?? ''}${location.search}`),
    [id, location.search],
  );
  const os = useMemo(platform, []);
  const [concert, setConcert] = useState<SharedConcert | null>(null);
  const [sharedBy, setSharedBy] = useState<SharedBy | null>(null);

  const eventId = target?.eventId ?? null;
  const sharer = target?.sharer ?? null;

  useEffect(() => {
    if (!eventId) return undefined;
    let cancelled = false;
    void fetchSharedConcert(eventId).then(found => {
      if (!cancelled) setConcert(found);
    });
    return () => {
      cancelled = true;
    };
  }, [eventId]);

  useEffect(() => {
    if (!sharer) return undefined;
    let cancelled = false;
    void fetchSharedBy(sharer).then(found => {
      if (!cancelled) setSharedBy(found);
    });
    return () => {
      cancelled = true;
    };
  }, [sharer]);

  useEffect(() => {
    if (concert) document.title = `${concert.name} · Live Space`;
  }, [concert]);

  if (!target) return <Navigate to="/" replace />;

  const playUrl = buildPlayStoreUrl(target, ANDROID_URL);
  const openUrl = buildAndroidIntentUrl(target, playUrl);
  const where = [concert?.venue, concert?.city].filter(Boolean).join(' · ');
  const what = target.momentId ? 'un momento de este concierto' : 'este concierto';

  const playButton = <StoreButton href={playUrl} store="Google Play" />;
  const iphoneSoon = (
    <p className="m-0 text-[15px] text-[var(--ls-muted)]" data-testid="iphone-soon">
      Muy pronto en iPhone.
    </p>
  );

  return (
    <div className="ls-root h-dvh overflow-y-auto overflow-x-hidden text-[17px] leading-normal">
      <LandingHeader />
      <main className="mx-auto flex max-w-[720px] flex-col gap-6 px-5 pb-16 pt-6 md:px-8">
        {sharedBy ? (
          <p className="m-0 flex items-center gap-3 self-start rounded-full border border-[rgba(243,239,231,0.18)] py-1.5 pl-1.5 pr-4 text-[15px] font-semibold">
            {sharedBy.avatarUrl ? (
              <img src={sharedBy.avatarUrl} alt="" width={36} height={36} className="h-9 w-9 rounded-full object-cover" />
            ) : (
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--ls-surface)] text-sm font-bold uppercase" aria-hidden="true">
                {sharedBy.name.replace(/^@/, '').slice(0, 1)}
              </span>
            )}
            <span>{sharedBy.name} te ha compartido {what}</span>
          </p>
        ) : (
          <p className="ls-mono m-0 self-start rounded-full border border-[rgba(243,239,231,0.18)] px-3.5 py-2 text-[13px] font-semibold tracking-[0.1em]">
            TE HAN COMPARTIDO UN CONCIERTO
          </p>
        )}

        <article className="flex flex-col gap-5 sm:flex-row sm:items-end">
          {concert?.poster ? (
            <img
              src={concert.poster}
              alt={`Cartel de ${concert.name}`}
              className="max-h-[52dvh] w-full rounded-[20px] object-cover sm:w-[46%]"
            />
          ) : null}
          <div className="flex min-w-0 flex-col gap-2">
            <h1 className="ls-display m-0 text-[clamp(40px,11vw,76px)] leading-[0.9]">
              {concert ? concert.name : 'Un concierto en Live Space'}
            </h1>
            {concert ? (
              <p className="m-0 text-lg text-[var(--ls-ink)]">
                <time dateTime={concert.startsAt}>{eventWhenText({ starts_at: concert.startsAt, time_tbc: concert.timeTbc })}</time>
              </p>
            ) : null}
            {where ? <p className="m-0 text-[var(--ls-muted)]">{where}</p> : null}
          </div>
        </article>

        <section id="descargar" className="flex flex-col gap-4 rounded-[24px] border border-[rgba(243,239,231,0.14)] p-6" aria-label="Abrir en la app">
          {os === 'android' ? (
            <>
              <a
                href={openUrl}
                className="inline-flex min-h-14 items-center justify-center gap-2.5 rounded-full bg-[var(--ls-accent)] px-7 text-lg font-semibold text-[#0d0e12] no-underline"
              >
                Abrir en la app
              </a>
              <p className="m-0 text-[15px] text-[var(--ls-muted)]">
                ¿Aún no la tienes? Descárgala y se abre en este concierto.
              </p>
              <a
                href={playUrl}
                rel="noopener"
                className="inline-flex min-h-14 items-center justify-center gap-2.5 rounded-full border border-[rgba(243,239,231,0.35)] px-7 text-lg font-semibold text-[var(--ls-ink)] no-underline"
              >
                <DownloadIcon />
                Descargar en Google Play
              </a>
            </>
          ) : os === 'ios' ? (
            <>
              <h2 className="ls-display m-0 text-[clamp(32px,8vw,48px)] leading-[0.95]">Muy pronto en iPhone</h2>
              {IOS_URL ? (
                <div className="flex"><StoreButton href={IOS_URL} store="App Store" /></div>
              ) : HAS_STORE_LINKS ? (
                <p className="m-0 text-[var(--ls-muted)]">Ya está en Android. En iPhone, en cuanto Apple la apruebe.</p>
              ) : (
                <DownloadCta source="compartir" />
              )}
            </>
          ) : (
            <>
              <h2 className="ls-display m-0 text-[clamp(32px,8vw,48px)] leading-[0.95]">Ábrelo en el móvil</h2>
              <p className="m-0 text-[var(--ls-muted)]">
                Abre este enlace en tu Android: con la app se abre en el concierto y, si no la tienes, te la descargas desde aquí.
              </p>
              <div className="flex flex-wrap items-center gap-4">
                {playButton}
                {iphoneSoon}
              </div>
            </>
          )}
        </section>

        <p className="m-0 text-[var(--ls-muted)]">
          En Live Space ves quién va a cada concierto y, después, las fotos y los vídeos del público ordenados por canción.
        </p>
      </main>
      <LandingFooter />
    </div>
  );
};

export default ShareLanding;
