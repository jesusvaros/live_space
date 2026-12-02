import { describe, expect, it } from 'vitest';
import { isTicketFileOk, TICKET_MAX_BYTES, ticketType } from './ticketFile';

describe('ticketType', () => {
  it('accepts photos, screenshots and PDFs by their type', () => {
    expect(ticketType({ type: 'image/jpeg' })).toBe('image/jpeg');
    expect(ticketType({ type: 'image/png', name: 'Screenshot_2026.png' })).toBe('image/png');
    expect(ticketType({ type: 'image/webp' })).toBe('image/webp');
    expect(ticketType({ type: 'application/pdf' })).toBe('application/pdf');
  });

  it('normalises odd names, and stores HEIF as HEIC', () => {
    expect(ticketType({ type: 'image/jpg' })).toBe('image/jpeg');
    expect(ticketType({ type: 'IMAGE/JPEG' })).toBe('image/jpeg');
    expect(ticketType({ type: 'image/heif' })).toBe('image/heic');
    expect(ticketType({ type: 'image/heic' })).toBe('image/heic');
  });

  it('falls back to the extension when the type is missing or generic', () => {
    expect(ticketType({ type: '', name: 'entrada.PDF' })).toBe('application/pdf');
    expect(ticketType({ type: '', name: 'IMG_0001.HEIC' })).toBe('image/heic');
    expect(ticketType({ type: 'application/octet-stream', name: 'foto.jpeg' })).toBe('image/jpeg');
  });

  it('rejects anything else', () => {
    expect(ticketType({ type: 'image/gif', name: 'a.gif' })).toBeNull();
    expect(ticketType({ type: 'text/plain', name: 'entrada.pdf' })).toBeNull();
    expect(ticketType({ type: '', name: 'entrada' })).toBeNull();
    expect(ticketType({ type: '', name: 'video.mp4' })).toBeNull();
  });
});

describe('isTicketFileOk', () => {
  it('keeps the 10 MB limit', () => {
    expect(isTicketFileOk({ type: 'image/jpeg', size: TICKET_MAX_BYTES })).toBe(true);
    expect(isTicketFileOk({ type: 'image/jpeg', size: TICKET_MAX_BYTES + 1 })).toBe(false);
  });

  it('rejects empty files and unknown types', () => {
    expect(isTicketFileOk({ type: 'image/png', size: 0 })).toBe(false);
    expect(isTicketFileOk({ type: 'image/gif', size: 1000 })).toBe(false);
  });

  it('accepts a file with no type but a known extension', () => {
    expect(isTicketFileOk({ type: '', name: 'Screenshot.png', size: 2000 })).toBe(true);
  });
});
