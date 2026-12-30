import { describe, expect, it } from 'vitest';
import {
  buildAndroidIntentUrl,
  buildAppSchemeUrl,
  buildAssetLinks,
  buildInstallReferrer,
  buildPlayStoreUrl,
  buildShareUrl,
  cleanSharer,
  parseCertFingerprints,
  parseInstallReferrer,
  parseShareUrl,
  searchWithoutSharer,
  shareAppPath,
  sharerFromSearch,
} from './shareLinks';

const EVENT = '30000000-0000-4000-8000-000000000002';
const MOMENT = '40000000-0000-4000-8000-000000000003';
const SITE = 'https://livespace.example';

describe('buildShareUrl', () => {
  it('builds the short public link, signed with the username', () => {
    expect(buildShareUrl(`${SITE}/`, { eventId: EVENT, sharer: 'Ana_92' })).toBe(`${SITE}/c/${EVENT}?de=ana_92`);
    expect(buildShareUrl(SITE, { eventId: EVENT })).toBe(`${SITE}/c/${EVENT}`);
    expect(buildShareUrl(SITE, { eventId: EVENT, sharer: 'ana', momentId: MOMENT })).toBe(`${SITE}/c/${EVENT}?de=ana&m=${MOMENT}`);
  });

  it('never puts anything but a username in the link', () => {
    expect(buildShareUrl(SITE, { eventId: EVENT, sharer: 'ana@example.test' })).toBe(`${SITE}/c/${EVENT}`);
    expect(buildShareUrl(SITE, { eventId: EVENT, sharer: EVENT + EVENT })).toBe(`${SITE}/c/${EVENT}`);
    expect(buildShareUrl(SITE, { eventId: 'not-an-id', sharer: 'ana' })).toBe('');
  });
});

describe('cleanSharer', () => {
  it('accepts usernames, with or without @, and nothing else', () => {
    expect(cleanSharer('@Ana.g-1')).toBe('ana.g-1');
    expect(cleanSharer('  ana  ')).toBe('ana');
    expect(cleanSharer('an')).toBeNull();
    expect(cleanSharer('<script>')).toBeNull();
    expect(cleanSharer('ana garcia')).toBeNull();
    expect(cleanSharer(null)).toBeNull();
  });
});

describe('parseShareUrl', () => {
  it('reads the public link, with or without the trailing slash', () => {
    expect(parseShareUrl(`${SITE}/c/${EVENT}?de=ana`)).toEqual({ eventId: EVENT, sharer: 'ana', momentId: null });
    expect(parseShareUrl(`${SITE}/c/${EVENT}/?de=ana&m=${MOMENT}`)).toEqual({ eventId: EVENT, sharer: 'ana', momentId: MOMENT });
    expect(parseShareUrl(`${SITE}/c/${EVENT.toUpperCase()}`)).toEqual({ eventId: EVENT, sharer: null, momentId: null });
  });

  it('reads the custom scheme of «Abrir en la app»', () => {
    expect(parseShareUrl(`com.livespace.app://c/${EVENT}?de=ana`)).toEqual({ eventId: EVENT, sharer: 'ana', momentId: null });
  });

  it('round-trips what buildShareUrl and buildAppSchemeUrl write', () => {
    const target = { eventId: EVENT, sharer: 'ana', momentId: MOMENT };
    expect(parseShareUrl(buildShareUrl(SITE, target))).toEqual(target);
    expect(parseShareUrl(buildAppSchemeUrl(target))).toEqual(target);
  });

  it('leaves every other link alone', () => {
    expect(parseShareUrl(`${SITE}/upload?qr=abcdefgh`)).toBeNull();
    expect(parseShareUrl('com.livespace.app://auth/callback#access_token=x')).toBeNull();
    expect(parseShareUrl('com.livespace.app://upload?qr=abcdefgh')).toBeNull();
    expect(parseShareUrl(`${SITE}/c/not-an-id?de=ana`)).toBeNull();
    expect(parseShareUrl(`${SITE}/c/${EVENT}/extra`)).toBeNull();
    expect(parseShareUrl(`javascript:alert(1)//c/${EVENT}`)).toBeNull();
    expect(parseShareUrl('')).toBeNull();
  });

  it('drops a sharer that is not a username', () => {
    expect(parseShareUrl(`${SITE}/c/${EVENT}?de=%3Cb%3Ehola`)).toEqual({ eventId: EVENT, sharer: null, momentId: null });
  });
});

describe('shareAppPath', () => {
  it('goes to the concert, or to the moment, keeping who shared it', () => {
    expect(shareAppPath({ eventId: EVENT, sharer: 'ana', momentId: null })).toBe(`/event/${EVENT}?de=ana`);
    expect(shareAppPath({ eventId: EVENT, sharer: null, momentId: null })).toBe(`/event/${EVENT}`);
    expect(shareAppPath({ eventId: EVENT, sharer: 'ana', momentId: MOMENT })).toBe(`/post/${MOMENT}?de=ana`);
  });
});

describe('install referrer', () => {
  const target = { eventId: EVENT, sharer: 'ana', momentId: null };

  it('round-trips through Google Play', () => {
    const referrer = buildInstallReferrer(target);
    expect(referrer).toBe(`utm_source=share&utm_medium=link&c=${EVENT}&de=ana`);
    expect(parseInstallReferrer(referrer)).toEqual(target);
    // As it travels in the store link, and as some devices hand it back.
    const storeUrl = new URL(buildPlayStoreUrl(target));
    expect(storeUrl.origin + storeUrl.pathname).toBe('https://play.google.com/store/apps/details');
    expect(storeUrl.searchParams.get('id')).toBe('com.livespace.app');
    expect(parseInstallReferrer(storeUrl.searchParams.get('referrer'))).toEqual(target);
    expect(parseInstallReferrer(encodeURIComponent(referrer))).toEqual(target);
  });

  it('carries the moment too', () => {
    const withMoment = { ...target, momentId: MOMENT };
    expect(parseInstallReferrer(buildInstallReferrer(withMoment))).toEqual(withMoment);
  });

  it('is not ours when the install is organic or the data is broken', () => {
    expect(parseInstallReferrer('utm_source=google-play&utm_medium=organic')).toBeNull();
    expect(parseInstallReferrer('c=nope&de=ana')).toBeNull();
    expect(parseInstallReferrer('%E0%A4%A')).toBeNull();
    expect(parseInstallReferrer('')).toBeNull();
    expect(parseInstallReferrer(null)).toBeNull();
    expect(parseInstallReferrer(`c=${EVENT}&de=ana@example.test`)).toEqual({ ...target, sharer: null });
  });

  it('keeps the configured Play listing and ignores links that would drop the referrer', () => {
    const custom = new URL(buildPlayStoreUrl(target, 'https://play.google.com/store/apps/details?id=com.livespace.app&hl=es'));
    expect(custom.searchParams.get('hl')).toBe('es');
    expect(custom.searchParams.get('referrer')).toContain(`c=${EVENT}`);
    for (const other of ['https://play.google.com/apps/internaltest/123', 'https://example.test/app?id=x', 'nope', '']) {
      expect(buildPlayStoreUrl(target, other).startsWith('https://play.google.com/store/apps/details?id=com.livespace.app&referrer=')).toBe(true);
    }
  });
});

describe('buildAndroidIntentUrl', () => {
  it('opens the app on the concert and falls back to the store', () => {
    const target = { eventId: EVENT, sharer: 'ana', momentId: null };
    const fallback = buildPlayStoreUrl(target);
    expect(buildAndroidIntentUrl(target, fallback)).toBe(
      `intent://c/${EVENT}?de=ana#Intent;scheme=com.livespace.app;package=com.livespace.app;S.browser_fallback_url=${encodeURIComponent(fallback)};end`,
    );
  });
});

describe('in-app search helpers', () => {
  it('reads and removes ?de= without touching the rest', () => {
    expect(sharerFromSearch('?de=Ana&x=1')).toBe('ana');
    expect(sharerFromSearch('?x=1')).toBeNull();
    expect(searchWithoutSharer('?de=ana&x=1')).toBe('?x=1');
    expect(searchWithoutSharer('?de=ana')).toBe('');
  });
});

describe('asset links', () => {
  const real = Array.from({ length: 32 }, (_, index) => index.toString(16).padStart(2, '0').toUpperCase()).join(':');

  it('accepts only SHA-256 fingerprints, in any case, comma or space separated', () => {
    expect(parseCertFingerprints(`${real.toLowerCase()}, ${real}`)).toEqual([real, real]);
    expect(parseCertFingerprints('REPLACE_ME')).toEqual([]);
    expect(parseCertFingerprints('AA:BB')).toEqual([]);
    expect(parseCertFingerprints(undefined)).toEqual([]);
  });

  it('declares the app as the handler of every link of the site', () => {
    expect(buildAssetLinks([real])).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: { namespace: 'android_app', package_name: 'com.livespace.app', sha256_cert_fingerprints: [real] },
      },
    ]);
  });
});
