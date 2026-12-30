import { Capacitor, registerPlugin } from '@capacitor/core';
import { parseInstallReferrer, type ShareTarget } from '../../shared/shareLinks';
import { track } from '../analytics/analytics';
import { markInstallReferrerRead, wasInstallReferrerRead } from './arrivalStore';

// Deferred deep link. Someone without the app opens a shared concert, taps
// «Descargar en Google Play» and installs: Google Play keeps the `referrer=`
// of that link and hands it to the app (Play Install Referrer, native bridge
// in android/app/src/main/java/com/livespace/app/referrer/InstallReferrerPlugin.java).
// Read once, on the first launch, and the app opens on that concert.
// Android only: the App Store has nothing like it.

type InstallReferrerPlugin = {
  getReferrer(): Promise<{ referrer?: string | null; installBeginSeconds?: number | null }>;
};

const InstallReferrer = registerPlugin<InstallReferrerPlugin>('InstallReferrer');

// Play keeps answering with the same referrer for 90 days: an install older
// than this is no longer «just installed from a link».
export const INSTALL_FRESH_MS = 7 * 24 * 60 * 60 * 1000;

/** The shared concert of a referrer, unless the install is old. Pure. */
export const installShareTarget = (
  result: { referrer?: string | null; installBeginSeconds?: number | null },
  now = Date.now(),
): ShareTarget | null => {
  const target = parseInstallReferrer(result.referrer);
  if (!target) return null;
  const began = Number(result.installBeginSeconds) * 1000;
  if (Number.isFinite(began) && began > 0 && now - began > INSTALL_FRESH_MS) return null;
  return target;
};

let reading: Promise<ShareTarget | null> | null = null;

/** The concert this install came from, or null. Asks Google Play once per install. */
export const readInstallShare = (): Promise<ShareTarget | null> => {
  if (reading) return reading;
  reading = (async () => {
    if (Capacitor.getPlatform() !== 'android' || !Capacitor.isPluginAvailable('InstallReferrer')) return null;
    if (wasInstallReferrerRead()) return null;
    try {
      const result = await InstallReferrer.getReferrer();
      // Only once it answered: a Play Store that was not ready is asked again next launch.
      markInstallReferrerRead();
      const target = installShareTarget(result);
      if (target) track('install_attributed', { source: 'share', signed: Boolean(target.sharer), moment: Boolean(target.momentId) });
      return target;
    } catch {
      return null;
    }
  })();
  return reading;
};

let launch: Promise<ShareTarget | null> | null = null;

/**
 * The same, for deciding the first screen: never waits longer than `ms`
 * (the first-run gate holds the onboarding on it).
 */
export const installShareForLaunch = (ms = 1500): Promise<ShareTarget | null> => {
  launch ??= Promise.race([
    readInstallShare(),
    new Promise<null>(resolve => {
      setTimeout(() => resolve(null), ms);
    }),
  ]);
  return launch;
};
