import { afterEach, describe, expect, it, vi } from 'vitest';

const getPhoto = vi.fn();
vi.mock('@capacitor/camera', () => ({
  Camera: { getPhoto: (...args: unknown[]) => getPhoto(...args) },
  CameraResultType: { Uri: 'uri' },
  CameraSource: { Camera: 'CAMERA', Photos: 'PHOTOS' },
}));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));

import { isPickerCancel, photoToFile, pickNativePhoto, ticketInput, usesNativePicker } from './ticketPicker';

afterEach(() => {
  getPhoto.mockReset();
  vi.unstubAllGlobals();
});

describe('ticketInput', () => {
  it('opens the camera, the gallery or the PDF picker', () => {
    expect(ticketInput('camera')).toEqual({ accept: 'image/*', capture: 'environment' });
    expect(ticketInput('gallery')).toEqual({ accept: 'image/*' });
    expect(ticketInput('pdf')).toEqual({ accept: 'application/pdf' });
  });
});

describe('usesNativePicker', () => {
  it('uses the plugin for photos on the phone only', () => {
    expect(usesNativePicker('camera', true)).toBe(true);
    expect(usesNativePicker('gallery', true)).toBe(true);
    expect(usesNativePicker('pdf', true)).toBe(false);
    expect(usesNativePicker('camera', false)).toBe(false);
  });
});

describe('isPickerCancel', () => {
  it('recognises the plugin cancel messages', () => {
    expect(isPickerCancel(new Error('User cancelled photos app'))).toBe(true);
    expect(isPickerCancel(new Error('No image picked'))).toBe(true);
    expect(isPickerCancel('User canceled')).toBe(true);
    expect(isPickerCancel(new Error('Unable to access camera'))).toBe(false);
  });
});

describe('photoToFile', () => {
  it('names and types the photo for the upload', () => {
    const file = photoToFile(new Blob(['x']), 'jpeg');
    expect(file.name).toBe('entrada.jpg');
    expect(file.type).toBe('image/jpeg');
    expect(photoToFile(new Blob(['x'], { type: 'image/png' }), 'png').type).toBe('image/png');
  });
});

describe('pickNativePhoto', () => {
  it('asks the camera or the photo picker and returns a File', async () => {
    getPhoto.mockResolvedValue({ webPath: 'capacitor://photo.jpg', format: 'jpeg' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ blob: () => Promise.resolve(new Blob(['x'], { type: 'image/jpeg' })) }));
    const file = await pickNativePhoto('gallery');
    expect(getPhoto).toHaveBeenCalledWith(expect.objectContaining({ source: 'PHOTOS', resultType: 'uri', saveToGallery: false }));
    expect(file?.type).toBe('image/jpeg');
    await pickNativePhoto('camera');
    expect(getPhoto).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'CAMERA' }));
  });

  it('returns null when the user cancels', async () => {
    getPhoto.mockRejectedValue(new Error('User cancelled photos app'));
    await expect(pickNativePhoto('camera')).resolves.toBeNull();
  });

  it('passes other errors on', async () => {
    getPhoto.mockRejectedValue(new Error('Unable to access camera'));
    await expect(pickNativePhoto('camera')).rejects.toThrow('Unable to access camera');
  });
});
