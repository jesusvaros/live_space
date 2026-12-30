import { afterEach, describe, expect, it, vi } from 'vitest';
import { openUploadPicker, registerUploadOpener, stashUploadLaunch, takeUploadLaunch } from './uploadLaunch';

afterEach(() => {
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
});
