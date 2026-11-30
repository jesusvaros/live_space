import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ value: false }));
const httpGet = vi.hoisted(() => vi.fn());
const invoke = vi.hoisted(() => vi.fn());

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => native.value, getPlatform: () => (native.value ? 'android' : 'web') },
  CapacitorHttp: { get: httpGet },
}));
vi.mock('../../lib/supabase', () => ({ supabase: { functions: { invoke } } }));

import { lookupSocialMetadata } from './oembed';
import type { ParsedSocialUrl } from './socialUrl';

const youtube = {
  source: 'youtube',
  url: 'https://www.youtube.com/watch?v=abc123',
  externalId: 'abc123',
  publishedAt: null,
  needsResolve: false,
} as unknown as ParsedSocialUrl;

const oembedBody = {
  title: 'Live at the venue',
  author_name: 'Band',
  author_url: 'https://www.youtube.com/@band',
  thumbnail_url: 'https://i.ytimg.com/vi/abc123/hqdefault.jpg',
  html: '<iframe></iframe>',
};

describe('lookupSocialMetadata public oEmbed fallback', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    // The Edge Function is out of reach, so the public endpoint is used.
    invoke.mockResolvedValue({ data: null, error: new Error('offline') });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    native.value = false;
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('uses CapacitorHttp on native, never the WebView fetch (no CORS there)', async () => {
    native.value = true;
    httpGet.mockResolvedValue({ status: 200, data: oembedBody, headers: {}, url: '' });

    const metadata = await lookupSocialMetadata(youtube);

    expect(httpGet).toHaveBeenCalledWith(expect.objectContaining({
      url: expect.stringContaining('https://www.youtube.com/oembed?format=json&url='),
    }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(metadata).toMatchObject({ title: 'Live at the venue', authorName: 'Band', degraded: false });
  });

  it('parses a JSON string body from the native client', async () => {
    native.value = true;
    httpGet.mockResolvedValue({ status: 200, data: JSON.stringify(oembedBody), headers: {}, url: '' });

    await expect(lookupSocialMetadata(youtube)).resolves.toMatchObject({ title: 'Live at the venue' });
  });

  it('falls back to a link-only card when the native request fails', async () => {
    native.value = true;
    httpGet.mockResolvedValue({ status: 404, data: null, headers: {}, url: '' });

    await expect(lookupSocialMetadata(youtube)).resolves.toMatchObject({ degraded: true, externalId: 'abc123' });
  });

  it('uses fetch on the web', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(oembedBody), { status: 200 }));

    const metadata = await lookupSocialMetadata(youtube);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(httpGet).not.toHaveBeenCalled();
    expect(metadata.degraded).toBe(false);
  });
});
