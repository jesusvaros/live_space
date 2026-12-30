import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MomentItem } from '../../lib/moments';
import {
  DRAFT_PUBLISH_INTENT_MS,
  DRAFT_TTL_MS,
  createUploadDraftStore,
  fromDraftItem,
  hasUploadDraft,
  memoryDraftBackend,
  toDraftItem,
  type DraftState,
} from './uploadDraft';

const fileItem = (id: string, at = '2026-11-13T21:10:00.000Z'): MomentItem => ({
  id,
  file: new File(['x'], `${id}.mp4`, { type: 'video/mp4' }),
  previewUrl: `blob:${id}`,
  mediaType: 'video',
  captureAt: new Date(at),
  captureSource: 'video.metadata',
  manualValue: '',
  location: { lat: 37.4, lng: -6.0 },
});

const nativeItem = (id: string): MomentItem => ({
  id,
  file: null,
  nativePath: `content://media/${id}`,
  nativeThumbnailPath: `/cache/${id}.jpg`,
  durationSec: 31,
  previewUrl: `https://localhost/_capacitor_file_/cache/${id}.jpg`,
  mediaType: 'video',
  captureAt: new Date('2026-11-13T21:30:00.000Z'),
  captureSource: 'video.metadata',
  manualValue: '',
  location: null,
});

const state = (items: MomentItem[], extra: Partial<DraftState> = {}): DraftState => ({
  items,
  eventId: 'event-1',
  detectedBy: 'time',
  chosen: false,
  songOverrides: {},
  publishAfterAuth: false,
  ...extra,
});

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

beforeEach(() => {
  stubStorage();
  URL.createObjectURL = vi.fn(() => 'blob:restored');
});

describe('draft items', () => {
  it('keeps the file and its capture time, never where it was taken', () => {
    const stored = toDraftItem(fileItem('a'));
    expect(stored).not.toHaveProperty('location');
    expect(stored.previewUrl).toBeNull();
    const back = fromDraftItem(stored);
    expect(back?.file?.name).toBe('a.mp4');
    expect(back?.captureAt?.toISOString()).toBe('2026-11-13T21:10:00.000Z');
    expect(back?.previewUrl).toBe('blob:restored');
    expect(back?.location).toBeNull();
  });

  it('keeps a native pick by its path and preview', () => {
    const back = fromDraftItem(toDraftItem(nativeItem('n')));
    expect(back).toMatchObject({
      file: null,
      nativePath: 'content://media/n',
      nativeThumbnailPath: '/cache/n.jpg',
      durationSec: 31,
      previewUrl: 'https://localhost/_capacitor_file_/cache/n.jpg',
    });
  });

  it('drops what can no longer be uploaded', () => {
    expect(fromDraftItem({ ...toDraftItem(nativeItem('n')), nativePath: null })).toBeNull();
  });
});

describe('upload draft store', () => {
  it('brings back the picks, their order, the concert and the songs after the screen is gone', async () => {
    const backend = memoryDraftBackend();
    const first = createUploadDraftStore({ backend });
    await first.save(state([fileItem('b'), nativeItem('a')], { songOverrides: { a: 3, gone: 1 }, chosen: true }));
    expect(hasUploadDraft()).toBe(true);

    // A new screen (the route changed, or the app restarted).
    const draft = await createUploadDraftStore({ backend }).read();
    expect(draft?.items.map(item => item.id)).toEqual(['b', 'a']);
    expect(draft).toMatchObject({ eventId: 'event-1', detectedBy: 'time', chosen: true, songOverrides: { a: 3 }, publishAfterAuth: false });
  });

  it('writes each file once and forgets the ones removed', async () => {
    const backend = memoryDraftBackend();
    const write = vi.spyOn(backend, 'write');
    const store = createUploadDraftStore({ backend });
    const a = fileItem('a');
    const b = fileItem('b');
    await store.save(state([a, b]));
    await store.save(state([a, b], { eventId: 'event-2' }));
    await store.save(state([b], { eventId: 'event-2' }));
    expect(write.mock.calls.map(([, put, remove]) => [put.map(item => item.id), remove])).toEqual([
      [['a', 'b'], []],
      [[], []],
      [[], ['a']],
    ]);
    expect((await store.read())?.items.map(item => item.id)).toEqual(['b']);
    expect((await store.read())?.eventId).toBe('event-2');
  });

  it('is cleared when nothing is left, when published and on demand', async () => {
    const backend = memoryDraftBackend();
    const store = createUploadDraftStore({ backend });
    await store.save(state([fileItem('a')]));
    await store.save(state([]));
    expect(await store.read()).toBeNull();
    expect(hasUploadDraft()).toBe(false);

    await store.save(state([fileItem('a')]));
    await store.clear();
    expect(await createUploadDraftStore({ backend }).read()).toBeNull();
    expect(hasUploadDraft()).toBe(false);
  });

  it('publishes on return only right after the sign-in it asked for', async () => {
    const backend = memoryDraftBackend();
    let now = 1_000_000;
    const store = createUploadDraftStore({ backend, now: () => now });
    await store.save(state([fileItem('a')], { publishAfterAuth: true }));
    expect((await store.read())?.publishAfterAuth).toBe(true);
    now += DRAFT_PUBLISH_INTENT_MS + 1;
    const later = await store.read();
    expect(later?.publishAfterAuth).toBe(false);
    expect(later?.items).toHaveLength(1);
  });

  it('expires after a week and hands back its files to be freed', async () => {
    const backend = memoryDraftBackend();
    let now = 1_000_000;
    const onExpired = vi.fn();
    const store = createUploadDraftStore({ backend, now: () => now, onExpired });
    await store.save(state([nativeItem('n')]));
    now += DRAFT_TTL_MS + 1;
    expect(hasUploadDraft(now)).toBe(false);
    expect(await store.read()).toBeNull();
    expect(onExpired).toHaveBeenCalledWith([expect.objectContaining({ nativePath: 'content://media/n' })]);
    expect(await backend.readItems()).toEqual([]);
  });

  it('keeps the writes in order', async () => {
    const backend = memoryDraftBackend();
    const store = createUploadDraftStore({ backend });
    void store.save(state([fileItem('a')]));
    void store.save(state([fileItem('a'), fileItem('b')]));
    void store.save(state([fileItem('b')], { eventId: 'event-9' }));
    const draft = await store.read();
    expect(draft?.items.map(item => item.id)).toEqual(['b']);
    expect(draft?.eventId).toBe('event-9');
  });

  it('retries the files of a write that did not reach the disk', async () => {
    const backend = memoryDraftBackend();
    const write = vi.spyOn(backend, 'write').mockRejectedValueOnce(new Error('quota'));
    const store = createUploadDraftStore({ backend });
    await expect(store.save(state([fileItem('a')]))).rejects.toThrow('quota');
    await store.save(state([fileItem('a')]));
    expect(write.mock.calls[1][1].map(item => item.id)).toEqual(['a']);
  });
});
