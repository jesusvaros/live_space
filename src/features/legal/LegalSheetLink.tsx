import React, { useEffect, useState } from 'react';
import { Modal } from '../../components/ui/AppPrimitives';
import LegalArticle from './LegalArticle';
import { isLegalSlug, type LegalSlug } from './paths';

// A legal text opened on top of the screen that links it, instead of going to
// /legal/<doc>. For screens that hold something the user would lose by
// leaving (the photos and videos picked on «Subir», a half-filled sign-in):
// in the Android app a link to another page, even with target="_blank",
// replaces the whole WebView.

type LegalDocuments = typeof import('./documents').LEGAL_DOCUMENTS;

const TITLES: Record<LegalSlug, string> = {
  privacidad: 'Política de privacidad',
  condiciones: 'Condiciones de uso',
  'borrar-cuenta': 'Borrar tu cuenta',
  'licencia-momentos': 'Licencia de los momentos',
};

export const LegalSheet: React.FC<{ slug: LegalSlug | null; onClose: () => void }> = ({ slug, onClose }) => {
  // Links between the texts stay in the sheet.
  const [current, setCurrent] = useState<LegalSlug | null>(slug);
  const [documents, setDocuments] = useState<LegalDocuments | null>(null);

  useEffect(() => setCurrent(slug), [slug]);

  // The texts are a chunk of their own: only fetched when one is opened.
  useEffect(() => {
    if (!slug || documents) return undefined;
    let cancelled = false;
    import('./documents')
      .then(module => {
        if (!cancelled) setDocuments(module.LEGAL_DOCUMENTS);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [slug, documents]);

  const shown = current ?? slug;
  const renderLink = (href: string, text: string, key: number) => {
    const target = href.replace(/^\/|\/$/g, '');
    if (href.startsWith('/') && isLegalSlug(target)) {
      return (
        <button
          key={key}
          type="button"
          onClick={() => setCurrent(target)}
          className="inline text-left text-app-accent underline underline-offset-2"
        >
          {text}
        </button>
      );
    }
    return (
      <a key={key} href={href} target="_blank" rel="noreferrer" className="text-app-accent underline underline-offset-2">
        {text}
      </a>
    );
  };

  return (
    <Modal isOpen={Boolean(slug)} onDidDismiss={onClose} initialBreakpoint={0.9} title={shown ? TITLES[shown] : 'Texto legal'}>
      <div className="flex max-h-[90dvh] flex-col">
        <div className="flex shrink-0 items-center gap-3 border-b border-app-line px-4 py-3">
          <p className="m-0 min-w-0 flex-1 truncate font-display text-base font-bold text-app-ink">{shown ? TITLES[shown] : ''}</p>
          <button
            type="button"
            onClick={onClose}
            className="min-h-9 shrink-0 rounded-full border border-app-line px-3 text-xs font-semibold text-app-ink"
          >
            Volver
          </button>
        </div>
        <article
          key={shown ?? 'none'}
          data-testid="legal-sheet"
          className="min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(32px+env(safe-area-inset-bottom,0px))] pt-4"
        >
          {shown && documents ? (
            <LegalArticle markdown={documents[shown].markdown} renderLink={renderLink} />
          ) : (
            <p className="m-0 text-sm text-white/60">Cargando…</p>
          )}
        </article>
      </div>
    </Modal>
  );
};

/** A link to a legal text that opens it in a sheet: the screen underneath stays as it was. */
const LegalSheetLink: React.FC<{ slug: LegalSlug; className?: string; children: React.ReactNode }> = ({
  slug,
  className,
  children,
}) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        {children}
      </button>
      <LegalSheet slug={open ? slug : null} onClose={() => setOpen(false)} />
    </>
  );
};

export default LegalSheetLink;
