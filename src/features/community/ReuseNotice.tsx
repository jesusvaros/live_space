import React from 'react';
import LegalSheetLink from '../legal/LegalSheetLink';

type ReuseNoticeProps = {
  className?: string;
};

/**
 * Upload licence notice. Publishing grants the artist and the venue reuse
 * with credit (docs/legal/licencia-momentos.md); there is no per-upload
 * opt-out here. Authors switch it off afterwards on each moment, or for
 * every future upload in Ajustes.
 */
const ReuseNotice: React.FC<ReuseNoticeProps> = ({ className = '' }) => (
  <p className={`m-0 text-center text-xs leading-snug text-white/55 ${className}`}>
    Al publicar, el artista y la sala pueden compartirlo citándote.{' '}
    {/* In a sheet, never another page: the files picked for upload stay
        selected here (in the Android app even target="_blank" replaced the
        whole WebView and the selection was gone on the way back). */}
    <LegalSheetLink
      slug="licencia-momentos"
      className="font-semibold text-app-accent underline-offset-2 hover:underline"
    >
      Condiciones
    </LegalSheetLink>
  </p>
);

export default ReuseNotice;
