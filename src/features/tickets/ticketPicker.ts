import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Capacitor } from '@capacitor/core';

// Where «Guarda tu entrada» takes the ticket from. On the phone, photos go
// through @capacitor/camera (the camera app, or the system photo picker where
// the screenshots are), so no storage or camera permission is asked. PDFs,
// and everything on the web, go through a plain file input.

export type TicketSource = 'camera' | 'gallery' | 'pdf';

/** The file input to use for a source on the web (and for PDFs everywhere). */
export const ticketInput = (source: TicketSource): { accept: string; capture?: 'environment' } => {
  if (source === 'pdf') return { accept: 'application/pdf' };
  if (source === 'camera') return { accept: 'image/*', capture: 'environment' };
  return { accept: 'image/*' };
};

/** Photos come from the native plugin on Android/iOS; the rest from an input. */
export const usesNativePicker = (source: TicketSource, native = Capacitor.isNativePlatform()) =>
  native && source !== 'pdf';

/** The user closed the camera or the picker without choosing anything. */
export const isPickerCancel = (error: unknown) => {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return /cancel/i.test(message) || /no image picked/i.test(message);
};

// Big enough to read any QR or barcode, small enough to stay well under 10 MB.
const MAX_SIDE_PX = 2400;

/** Turns what the plugin returns into a File the upload accepts. */
export const photoToFile = (blob: Blob, format: string | undefined): File => {
  const raw = (format || 'jpeg').toLowerCase();
  const subtype = raw === 'jpg' ? 'jpeg' : raw;
  const type = blob.type && blob.type.startsWith('image/') ? blob.type : `image/${subtype}`;
  return new File([blob], `entrada.${subtype === 'jpeg' ? 'jpg' : subtype}`, { type });
};

/** A photo from the camera or the gallery as a File, or null if cancelled. */
export const pickNativePhoto = async (source: 'camera' | 'gallery'): Promise<File | null> => {
  try {
    const photo = await Camera.getPhoto({
      source: source === 'camera' ? CameraSource.Camera : CameraSource.Photos,
      resultType: CameraResultType.Uri,
      quality: 85,
      width: MAX_SIDE_PX,
      height: MAX_SIDE_PX,
      correctOrientation: true,
      saveToGallery: false,
    });
    if (!photo.webPath) return null;
    const blob = await (await fetch(photo.webPath)).blob();
    return photoToFile(blob, photo.format);
  } catch (error) {
    if (isPickerCancel(error)) return null;
    throw error;
  }
};
