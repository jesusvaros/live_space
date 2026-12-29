import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import AppShell from '../components/AppShell';
import DetailHeader from '../components/ui/DetailHeader';
import { useGoBack } from '../app/useGoBack';
import { fetchPostCardById, fetchPostCards } from '../data/postQueries';
import { fetchEventCardById } from '../data/eventQueries';
import { eventCacheKey, readCache } from '../data/pageCache';
import { useBlockedUserIds } from '../features/blocks/useBlockedUsers';
import type { EventListItem } from '../features/events/types';
import MomentViewer from '../features/moments/viewer/MomentViewer';
import { fromPostRow, type MomentRow } from '../features/moments/viewer/viewerMoments';
import type { PostWithRelations } from '../lib/types';

// A moment opened by its link (shared, a notification, an old bookmark): the
// same viewer every grid opens, as a page. The moment shows as soon as its
// row arrives; the concert's lineup and the rest of that concert's moments
// (a swipe away) come afterwards, in parallel, without holding it back.

const SIBLINGS = 60;

const timeOf = (row: MomentRow & { event_offset_ms?: number | null }) => {
  if (typeof row.event_offset_ms === 'number') return row.event_offset_ms;
  const parsed = Date.parse(row.captured_at || row.created_at || '');
  return Number.isFinite(parsed) ? parsed : 0;
};

const PostDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const contentRef = useRef<HTMLElement | null>(null);
  const [post, setPost] = useState<PostWithRelations | null>(null);
  const [siblings, setSiblings] = useState<PostWithRelations[]>([]);
  const [card, setCard] = useState<EventListItem | null>(null);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState('');
  const blocked = useBlockedUserIds();
  const goBack = useGoBack(post?.event_id ? `/event/${post.event_id}` : '/tabs/feed');

  useEffect(() => {
    let cancelled = false;
    setPost(null);
    setSiblings([]);
    setCard(null);
    setError('');
    setRemoved(new Set());
    if (!id) {
      setError('No encontramos este momento.');
      return undefined;
    }
    fetchPostCardById(id)
      .then(data => {
        if (cancelled) return;
        if (!data) {
          setError('No encontramos este momento.');
          return;
        }
        setPost(data);
        if (!data.event_id) return;
        const cached = readCache<EventListItem>(eventCacheKey(data.event_id));
        if (cached) setCard(cached);
        else void fetchEventCardById(data.event_id).then(found => !cancelled && setCard(found)).catch(() => undefined);
        void fetchPostCards({ eventId: data.event_id, from: 0, to: SIBLINGS - 1 })
          .then(rows => !cancelled && setSiblings(rows))
          .catch(() => undefined);
      })
      .catch(() => {
        if (!cancelled) setError('No encontramos este momento.');
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  // The concert's moments in the order they happened, this one among them.
  const moments = useMemo(() => {
    if (!post) return [];
    const rows = siblings.some(row => row.id === post.id) ? siblings : [post, ...siblings];
    return [...rows]
      .filter(row => !removed.has(row.id))
      .sort((left, right) => timeOf(left) - timeOf(right) || left.id.localeCompare(right.id))
      .map(row => fromPostRow(row, card));
  }, [post, siblings, card, removed]);

  const onRemoved = useCallback((postId: string) => setRemoved(previous => new Set(previous).add(postId)), []);

  const authorBlocked = Boolean(post?.user_id && blocked.has(post.user_id));
  const startIndex = post ? Math.max(0, moments.findIndex(moment => moment.id === post.id)) : 0;
  const message = error || (authorBlocked ? 'Has bloqueado a quien subió este momento.' : '');

  return (
    <AppShell headerProps={null} contentRef={contentRef} contentClassName="bg-black">
      {post && !message ? (
        <MomentViewer key={post.id} page moments={moments} startIndex={startIndex} onClose={goBack} onRemoved={onRemoved} />
      ) : (
        <>
          <DetailHeader title="Momento" scrollRef={contentRef} fallbackHref="/tabs/feed" />
          {message ? (
            <p className={`px-4 pt-24 text-sm ${error ? 'text-rose-400' : 'text-white/70'}`}>{message}</p>
          ) : (
            // The picture's place while its row is on the way: no spinner jumping in and out.
            <div role="status" aria-label="Cargando momento" className="fixed inset-0 animate-pulse bg-black" />
          )}
        </>
      )}
    </AppShell>
  );
};

export default PostDetail;
