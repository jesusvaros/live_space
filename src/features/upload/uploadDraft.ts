import type { DetectionReason } from '../../lib/concertDetection';
import { toDatetimeLocalValue, type MomentItem } from '../../lib/moments';

// What is picked on «Subir» and not published yet, kept on the device so it
// is never lost on the way: opening a legal text, signing in (a full page
// redirect to Google/Apple on the web, an email link into a fresh start),
// Android recreating the app, or closing the screen by mistake.
//
// Files (web) are stored as they are in IndexedDB; the app's picks are native
// paths (a persisted read grant on Android, a private copy on iOS) and the
// in-app gallery's are asset ids, so only the reference is stored. The draft
// is cleared when it is published or discarded, and expires after a week.
//
// PRIVACY: where a photo was taken is not stored (lib/moments.ts keeps it in
// memory only); a restored draft keeps its concert instead.

export const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** «Publish once signed in» only survives a sign-in round trip this long. */
export const DRAFT_PUBLISH_INTENT_MS = 30 * 60 * 1000;

const FLAG_KEY = 'live_space.upload_draft';

export type DraftItem = {
  id: string;
  mediaType: 'image' | 'video';
  /** ISO capture time, or null when it was never known. */
  captureAt: string | null;
  captureSource: string | null;
  durationSec: number | null;
  file: File | null;
  galleryAssetId: string | null;
  nativePath: string | null;
  nativeThumbnailPath: string | null;
  /** Preview of a native item (a file URL of the WebView). Files make their own. */
  previewUrl: string | null;
};

export type DraftMeta = {
  /** The concert on screen, when the user (or the media) had chosen one. */
  eventId: string | null;
  detectedBy: DetectionReason | null;
  /** The concert was chosen by hand: detection must not replace it. */
  chosen: boolean;
  songOverrides: Record<string, number | null>;
  /** They pressed «Publicar» and were sent to sign in. */
  publishAfterAuth: boolean;
  /** Item ids, in the order of the screen. */
  order: string[];
  at: number;
};

export type UploadDraft = { meta: DraftMeta; items: DraftItem[] };

/** Where the draft lives: IndexedDB in the app and the web, memory in tests. */
export type DraftBackend = {
  readMeta: () => Promise<DraftMeta | null>;
  readItems: () => Promise<DraftItem[]>;
  /** One transaction: the meta, the new items and the removed ones. */
  write: (meta: DraftMeta, put: DraftItem[], remove: string[]) => Promise<void>;
  clear: () => Promise<void>;
};

export const toDraftItem = (item: MomentItem): DraftItem => ({
  id: item.id,
  mediaType: item.mediaType,
  captureAt: item.captureAt && !Number.isNaN(item.captureAt.getTime()) ? item.captureAt.toISOString() : null,
  captureSource: item.captureSource,
  durationSec: item.durationSec ?? null,
  file: item.file,
  galleryAssetId: item.galleryAssetId ?? null,
  nativePath: item.nativePath ?? null,
  nativeThumbnailPath: item.nativeThumbnailPath ?? null,
  previewUrl: item.file ? null : item.previewUrl || null,
});

/** Null when what was stored cannot be uploaded any more (no file, no path). */
export const fromDraftItem = (stored: DraftItem): MomentItem | null => {
  const file = typeof Blob !== 'undefined' && stored.file instanceof Blob ? (stored.file as File) : null;
  if (!file && !stored.nativePath && !stored.galleryAssetId) return null;
  const parsed = stored.captureAt ? new Date(stored.captureAt) : null;
  const captureAt = parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
  return {
    id: stored.id,
    file,
    ...(stored.galleryAssetId ? { galleryAssetId: stored.galleryAssetId } : {}),
    ...(stored.nativePath ? { nativePath: stored.nativePath } : {}),
    ...(stored.nativeThumbnailPath ? { nativeThumbnailPath: stored.nativeThumbnailPath } : {}),
    durationSec: stored.durationSec,
    previewUrl: file ? URL.createObjectURL(file) : stored.previewUrl ?? '',
    mediaType: stored.mediaType === 'video' ? 'video' : 'image',
    captureAt,
    captureSource: stored.captureSource,
    manualValue: toDatetimeLocalValue(captureAt ?? new Date()),
    location: null,
  };
};

// ---- A flag readable without waiting: «is there a draft?» -------------------

const setFlag = (at: number | null) => {
  try {
    if (at === null) globalThis.localStorage?.removeItem(FLAG_KEY);
    else globalThis.localStorage?.setItem(FLAG_KEY, String(at));
  } catch {
    // Storage blocked: «Subir» opens the gallery as if there were no draft.
  }
};

/** Something picked is waiting on the upload screen («Subir» goes there, not to the gallery). */
export const hasUploadDraft = (now = Date.now()) => {
  try {
    const at = Number(globalThis.localStorage?.getItem(FLAG_KEY));
    return Number.isFinite(at) && at > 0 && now - at < DRAFT_TTL_MS;
  } catch {
    return false;
  }
};

// ---- IndexedDB ---------------------------------------------------------------

const DB_NAME = 'live-space-upload-draft';
const ITEMS = 'items';
const META = 'meta';
const META_KEY = 'current';

const openDatabase = () =>
  new Promise<IDBDatabase | null>(resolve => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(ITEMS)) database.createObjectStore(ITEMS, { keyPath: 'id' });
        if (!database.objectStoreNames.contains(META)) database.createObjectStore(META);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

// Resolves once the transaction is on disk, not just queued: the page may be
// about to leave for Google/Apple.
const transact = async <T>(mode: IDBTransactionMode, action: (items: IDBObjectStore, meta: IDBObjectStore) => IDBRequest<T> | null) => {
  const database = await openDatabase();
  if (!database) return null;
  return new Promise<T | null>(resolve => {
    try {
      const transaction = database.transaction([ITEMS, META], mode);
      const request = action(transaction.objectStore(ITEMS), transaction.objectStore(META));
      transaction.oncomplete = () => resolve(request ? request.result : null);
      transaction.onerror = () => resolve(null);
      transaction.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  }).finally(() => database.close());
};

export const indexedDbDraftBackend: DraftBackend = {
  readMeta: async () => ((await transact('readonly', (_items, meta) => meta.get(META_KEY))) as DraftMeta | null | undefined) ?? null,
  readItems: async () => ((await transact('readonly', items => items.getAll())) as DraftItem[] | null) ?? [],
  // Rejects when it did not reach the disk (no room for a long video): the
  // store then tries those files again on the next change.
  write: async (meta, put, remove) => {
    const database = await openDatabase();
    if (!database) return;
    await new Promise<void>((resolve, reject) => {
      try {
        const transaction = database.transaction([ITEMS, META], 'readwrite');
        const items = transaction.objectStore(ITEMS);
        remove.forEach(id => items.delete(id));
        put.forEach(item => items.put(item));
        transaction.objectStore(META).put(meta, META_KEY);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error('draft write failed'));
        transaction.onabort = () => reject(transaction.error ?? new Error('draft write aborted'));
      } catch (error) {
        reject(error);
      }
    }).finally(() => database.close());
  },
  clear: async () => {
    await transact('readwrite', (items, meta) => {
      items.clear();
      return meta.clear();
    });
  },
};

/** For tests, and for a browser without IndexedDB: the draft lasts as long as the page. */
export const memoryDraftBackend = (): DraftBackend => {
  let meta: DraftMeta | null = null;
  const items = new Map<string, DraftItem>();
  return {
    readMeta: async () => meta,
    readItems: async () => [...items.values()],
    write: async (nextMeta, put, remove) => {
      remove.forEach(id => items.delete(id));
      put.forEach(item => items.set(item.id, item));
      meta = nextMeta;
    },
    clear: async () => {
      meta = null;
      items.clear();
    },
  };
};

// ---- The store -----------------------------------------------------------------

export type DraftState = {
  items: MomentItem[];
  eventId: string | null;
  detectedBy: DetectionReason | null;
  chosen: boolean;
  songOverrides: Record<string, number | null>;
  publishAfterAuth: boolean;
};

export type RestoredDraft = Omit<DraftState, 'publishAfterAuth'> & {
  /** «Publicar» was pressed and the sign-in it asked for is recent. */
  publishAfterAuth: boolean;
};

export type UploadDraftStore = {
  /** The draft as items of the screen, or null. An expired one is dropped (its files go to `onExpired`). */
  read: () => Promise<RestoredDraft | null>;
  /** Saves what is on screen; nothing picked clears the draft. Writes are queued in order. */
  save: (state: DraftState) => Promise<void>;
  clear: () => Promise<void>;
};

export const createUploadDraftStore = (options: {
  backend?: DraftBackend;
  now?: () => number;
  /** Items of a draft that expired: free their native files. */
  onExpired?: (items: DraftItem[]) => void;
} = {}): UploadDraftStore => {
  const backend = options.backend ?? indexedDbDraftBackend;
  const now = options.now ?? Date.now;
  // What is already on disk: a File is written once, not on every change.
  let stored: Set<string> | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task, task);
    queue = next.catch(() => undefined);
    return next;
  };

  const clearNow = async () => {
    stored = new Set();
    setFlag(null);
    await backend.clear();
  };

  return {
    read: () =>
      enqueue(async () => {
        const meta = await backend.readMeta().catch(() => null);
        const saved = await backend.readItems().catch(() => [] as DraftItem[]);
        if (!meta) {
          // Items without a meta: a write that never finished.
          if (saved.length) await clearNow().catch(() => undefined);
          else setFlag(null);
          return null;
        }
        if (now() - meta.at > DRAFT_TTL_MS) {
          options.onExpired?.(saved);
          await clearNow().catch(() => undefined);
          return null;
        }
        const byId = new Map(saved.map(item => [item.id, item]));
        const ordered = [
          ...meta.order.flatMap(id => (byId.has(id) ? [byId.get(id) as DraftItem] : [])),
          ...saved.filter(item => !meta.order.includes(item.id)),
        ];
        const items = ordered.flatMap(item => {
          const restored = fromDraftItem(item);
          return restored ? [restored] : [];
        });
        if (items.length === 0) {
          await clearNow().catch(() => undefined);
          return null;
        }
        stored = new Set(saved.map(item => item.id));
        setFlag(meta.at);
        const kept = new Set(items.map(item => item.id));
        return {
          items,
          eventId: meta.eventId,
          detectedBy: meta.detectedBy ?? null,
          chosen: Boolean(meta.chosen),
          songOverrides: Object.fromEntries(Object.entries(meta.songOverrides ?? {}).filter(([id]) => kept.has(id))),
          publishAfterAuth: Boolean(meta.publishAfterAuth) && now() - meta.at <= DRAFT_PUBLISH_INTENT_MS,
        };
      }),

    save: state =>
      enqueue(async () => {
        if (state.items.length === 0) {
          await clearNow();
          return;
        }
        if (!stored) stored = new Set((await backend.readItems().catch(() => [] as DraftItem[])).map(item => item.id));
        const ids = new Set(state.items.map(item => item.id));
        const put = state.items.filter(item => !stored?.has(item.id)).map(toDraftItem);
        const remove = [...stored].filter(id => !ids.has(id));
        const at = now();
        await backend.write(
          {
            eventId: state.eventId,
            detectedBy: state.detectedBy,
            chosen: state.chosen,
            songOverrides: state.songOverrides,
            publishAfterAuth: state.publishAfterAuth,
            order: state.items.map(item => item.id),
            at,
          },
          put,
          remove,
        );
        stored = ids;
        setFlag(at);
      }),

    clear: () => enqueue(clearNow),
  };
};

let shared: UploadDraftStore | null = null;

/** The app's draft (IndexedDB). */
export const getUploadDraftStore = (onExpired?: (items: DraftItem[]) => void) => {
  if (!shared) shared = createUploadDraftStore({ onExpired });
  return shared;
};
