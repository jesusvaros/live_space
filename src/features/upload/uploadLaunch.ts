import type { PickedMomentMedia } from '../../media';
import { hasUploadDraft } from './uploadDraft';

// «Subir» from anywhere opens the gallery right there and only then the upload
// screen, with what was picked: no empty screen in between. The host
// (UploadLauncher, mounted once inside the router) owns the picker; this is
// the hand-over between it, the buttons and the screen.

export const UPLOAD_PATH = '/tabs/upload';

/** What was just picked, on its way to the upload screen. */
export type UploadLaunch = { files: File[] } | { picked: PickedMomentMedia[] };

let pending: UploadLaunch | null = null;
let opener: (() => void) | null = null;

export const stashUploadLaunch = (launch: UploadLaunch) => {
  pending = launch;
};

/** Read once by the upload screen when it opens. */
export const takeUploadLaunch = (): UploadLaunch | null => {
  const launch = pending;
  pending = null;
  return launch;
};

export const registerUploadOpener = (open: (() => void) | null) => {
  opener = open;
};

/**
 * Open the gallery from a tap (it must run inside the tap: browsers only open
 * a file picker from one). False when there is no host, or when picks of an
 * earlier visit are waiting on the screen: go to the screen.
 */
export const openUploadPicker = () => {
  // Something picked earlier is still waiting to be published: show it.
  if (!opener || hasUploadDraft()) return false;
  opener();
  return true;
};
