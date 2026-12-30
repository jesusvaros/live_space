import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ViewerMoment } from './viewerMoments';
import { closeMomentViewer, getMomentViewerSession, openMomentViewer, removeFromMomentViewer } from './viewerStore';

const moment = (id: string): ViewerMoment => ({
  id,
  mediaType: 'image',
  mediaUrl: `https://cdn.test/${id}.jpg`,
  thumbUrl: null,
  caption: null,
  userId: 'u1',
  author: '@lucia',
  avatarUrl: null,
  capturedAt: null,
  songTitle: null,
  likes: null,
  likedAtLoad: false,
  external: null,
  event: null,
});

describe('viewerStore', () => {
  afterEach(closeMomentViewer);

  it('opens on the moment asked for and closes', () => {
    openMomentViewer({ moments: [moment('a'), moment('b')], index: 1 });
    expect(getMomentViewerSession()?.index).toBe(1);
    expect(getMomentViewerSession()?.moments.map(item => item.id)).toEqual(['a', 'b']);
    closeMomentViewer();
    expect(getMomentViewerSession()).toBeNull();
  });

  it('does not open on nothing', () => {
    openMomentViewer({ moments: [], index: 0 });
    expect(getMomentViewerSession()).toBeNull();
  });

  it('drops a deleted moment, tells the caller and closes with the last one', () => {
    const onRemoved = vi.fn();
    openMomentViewer({ moments: [moment('a'), moment('b')], index: 0, onRemoved });
    removeFromMomentViewer('a');
    expect(onRemoved).toHaveBeenCalledWith('a');
    expect(getMomentViewerSession()?.moments.map(item => item.id)).toEqual(['b']);
    removeFromMomentViewer('b');
    expect(getMomentViewerSession()).toBeNull();
  });
});
