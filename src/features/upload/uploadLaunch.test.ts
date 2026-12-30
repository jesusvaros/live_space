import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openUploadPicker, registerUploadOpener, stashUploadLaunch, takeUploadLaunch } from './uploadLaunch';

// Node's own (file-less) localStorage can shadow jsdom's: use a plain one.
const stubStorage = () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, String(value)),
    removeItem: (key: string) => void values.delete(key),
    clear: () => values.clear(),
  });
};

beforeEach(stubStorage);

afterEach(() => {
  vi.unstubAllGlobals();
  registerUploadOpener(null);
  takeUploadLaunch();
});

describe('uploadLaunch', () => {
  it('hands what was picked to the upload screen once', () => {
    const files = [new File(['x'], 'foto.jpg', { type: 'image/jpeg' })];
    stashUploadLaunch({ files });
    expect(takeUploadLaunch()).toEqual({ files });
    expect(takeUploadLaunch()).toBeNull();
  });

  it('opens the gallery through the host, and says so when there is none', () => {
    expect(openUploadPicker()).toBe(false);
    const open = vi.fn();
    registerUploadOpener(open);
    expect(openUploadPicker()).toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('goes to the screen, not the gallery, while earlier picks wait there', () => {
    const open = vi.fn();
    registerUploadOpener(open);
    globalThis.localStorage.setItem('live_space.upload_draft', String(Date.now()));
    expect(openUploadPicker()).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });
});
