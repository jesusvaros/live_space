import React, { useEffect, useState } from 'react';
import { Content, Modal } from './ui/AppPrimitives';
import { IconCopy, IconShare } from './icons';
import { track } from '../features/analytics/analytics';

type ShareSheetProps = {
  isOpen: boolean;
  onClose: () => void;
  link: string;
  /** What is shared, for the `share_link` event. */
  kind?: 'event' | 'post' | 'profile';
};

const ShareSheet: React.FC<ShareSheetProps> = ({ isOpen, onClose, link, kind = 'event' }) => {
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setMessage('');
    }
  }, [isOpen]);

  const handleCopy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      track('share_link', { kind, method: 'copy' });
      track('share_created', { kind, method: 'copy' });
      setMessage('Enlace copiado.');
    } catch {
      setMessage('No se pudo copiar. Mantén pulsado para copiarlo.');
    }
  };

  const handleShare = async () => {
    if (!link) return;
    if (navigator.share) {
      try {
        await navigator.share({ url: link, title: 'Evento en Live Space' });
        track('share_link', { kind, method: 'share' });
        return;
      } catch {
        // Fall back to copy.
      }
    }
    handleCopy();
  };

  return (
    <Modal
      isOpen={isOpen}
      onDidDismiss={onClose}
      initialBreakpoint={0.5}
      breakpoints={[0, 0.5, 0.9]}
      className="share-sheet"
    >
      <Content fullscreen>
        <div className="min-h-full bg-app-bg p-5">
          <div className="flex items-center justify-between gap-4">
            <h2 className="font-display text-lg font-bold text-white">Compartir</h2>
            <button
              type="button"
              className="text-[11px] font-semibold uppercase tracking-[0.22em] text-white/70"
              onClick={onClose}
            >
              Cerrar
            </button>
          </div>

          <div className="mt-6 flex items-center justify-center bg-white/5 p-5">
            {link && (
              <img
                src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(link)}`}
                alt="QR del evento"
                className="h-40 w-40 bg-white"
              />
            )}
          </div>

          <div className="mt-6 space-y-2">
            <button type="button" className="inline-flex w-full items-center justify-center gap-2 bg-white/10 px-4 py-3 text-sm font-semibold text-white" onClick={handleCopy}>
              <IconCopy className="h-4 w-4" />
              Copiar enlace
            </button>
            <button type="button" className="inline-flex w-full items-center justify-center gap-2 bg-white/10 px-4 py-3 text-sm font-semibold text-white" onClick={handleShare}>
              <IconShare className="h-4 w-4" />
              Compartir
            </button>
          </div>

          {message && <p className="mt-4 text-sm text-white/55">{message}</p>}
        </div>
      </Content>
    </Modal>
  );
};

export default ShareSheet;
