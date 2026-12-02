// What a ticket file may be: a photo, a screenshot or a PDF, up to 10 MB.
// Pure helpers (no Supabase) so they can be unit-tested.

export const TICKET_MAX_BYTES = 10 * 1024 * 1024;
export const TICKET_FILE_ERROR = 'Sube una foto, una captura o un PDF de menos de 10 MB.';

/** Storage extension for each accepted content type (the «tickets» bucket allows exactly these). */
export const TICKET_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'application/pdf': 'pdf',
};

// Some pickers (Android document providers, older WebViews) leave file.type
// empty or use non-standard names: fall back to the file name.
// HEIF is stored as HEIC: same container, and the bucket only lists image/heic.
const ALIASES: Record<string, string> = {
  'image/jpg': 'image/jpeg',
  'image/heif': 'image/heic',
  'image/pjpeg': 'image/jpeg',
  'application/x-pdf': 'application/pdf',
};
const BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heic',
  pdf: 'application/pdf',
};

/** The accepted content type of a file, or null when it is not a photo or PDF. */
export const ticketType = (file: { type?: string; name?: string }): string | null => {
  const declared = (file.type || '').toLowerCase().split(';')[0].trim();
  const normal = ALIASES[declared] || declared;
  if (TICKET_EXTENSIONS[normal]) return normal;
  // Trust the name only when the declared type is missing or generic.
  if (normal && normal !== 'application/octet-stream') return null;
  const name = (file.name || '').toLowerCase();
  const extension = name.includes('.') ? name.split('.').pop() || '' : '';
  return BY_EXTENSION[extension] || null;
};

export const isTicketFileOk = (file: { type?: string; name?: string; size: number }) =>
  ticketType(file) !== null && file.size > 0 && file.size <= TICKET_MAX_BYTES;
