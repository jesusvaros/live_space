import { describe, expect, it } from 'vitest';
import { splitTitleStatus } from './titleStatus';

describe('splitTitleStatus', () => {
  it('takes the stamp off the titles the agenda already has', () => {
    // The seven upcoming concerts published with their status in the name.
    expect(splitTitleStatus('Las Rodes CANCELADO')).toEqual({ title: 'Las Rodes', status: 'cancelled' });
    expect(splitTitleStatus('Las Rodes APLAZADO')).toEqual({ title: 'Las Rodes', status: 'postponed' });
    expect(splitTitleStatus('Metrika sold out')).toEqual({ title: 'Metrika', status: 'sold-out' });
    expect(splitTitleStatus('L0rna Sold Out')).toEqual({ title: 'L0rna', status: 'sold-out' });
    expect(splitTitleStatus('Editors + Big Sleep Sold Out')).toEqual({ title: 'Editors + Big Sleep', status: 'sold-out' });
    expect(splitTitleStatus('Ojete Calor Nueva Fecha')).toEqual({ title: 'Ojete Calor', status: 'rescheduled' });
    expect(splitTitleStatus('The Cat Empire próximamente')).toEqual({ title: 'The Cat Empire', status: 'coming-soon' });
  });

  it('reads the ways venues write it', () => {
    expect(splitTitleStatus('Morat - CANCELADO')).toEqual({ title: 'Morat', status: 'cancelled' });
    expect(splitTitleStatus('Morat (aplazado)')).toEqual({ title: 'Morat', status: 'postponed' });
    expect(splitTitleStatus('Morat [SOLD OUT]')).toEqual({ title: 'Morat', status: 'sold-out' });
    expect(splitTitleStatus('Morat · Entradas agotadas')).toEqual({ title: 'Morat', status: 'sold-out' });
    expect(splitTitleStatus('Morat | SOLD-OUT!')).toEqual({ title: 'Morat', status: 'sold-out' });
    expect(splitTitleStatus('Morat SOLDOUT')).toEqual({ title: 'Morat', status: 'sold-out' });
    expect(splitTitleStatus('CANCELADO: Morat')).toEqual({ title: 'Morat', status: 'cancelled' });
    expect(splitTitleStatus('[SOLD OUT] Morat')).toEqual({ title: 'Morat', status: 'sold-out' });
    expect(splitTitleStatus('APLAZADO - Morat en La Riviera')).toEqual({ title: 'Morat en La Riviera', status: 'postponed' });
    expect(splitTitleStatus('Morat SUSPENDIDO')).toEqual({ title: 'Morat', status: 'cancelled' });
    expect(splitTitleStatus('Morat CANCEL·LAT')).toEqual({ title: 'Morat', status: 'cancelled' });
    expect(splitTitleStatus('Morat – Coming Soon')).toEqual({ title: 'Morat', status: 'coming-soon' });
    expect(splitTitleStatus('Morat Proximamente')).toEqual({ title: 'Morat', status: 'coming-soon' });
  });

  it('takes several stamps off and keeps the strongest', () => {
    expect(splitTitleStatus('Morat - NUEVA FECHA - SOLD OUT')).toEqual({ title: 'Morat', status: 'sold-out' });
    expect(splitTitleStatus('Morat SOLD OUT - CANCELADO')).toEqual({ title: 'Morat', status: 'cancelled' });
    expect(splitTitleStatus('APLAZADO: Morat (nueva fecha)')).toEqual({ title: 'Morat', status: 'postponed' });
  });

  it('leaves names alone', () => {
    const untouched = [
      'Las Rodes',
      'Sold Out',
      'SOLD OUT',
      'Los Suspendidos',
      'Vuelo cancelado',
      'Amor Aplazado',
      'Todo CANCELADO',
      'Nada está agotado',
      'Cancelled Flight',
      'Sold Out Band',
      'Próximamente en cines',
      'Nueva Fecha Records presenta: Morat',
      'La Cancelada',
      'Completo Incompleto',
      'Soldout Kids + Morat',
    ];
    for (const name of untouched) expect(splitTitleStatus(name)).toEqual({ title: name, status: null });
  });

  it('takes off the stamps Sala Pandora put on Haze, wherever they stand', () => {
    // Three titles of two nights (18 and 19 December 2026). The first two were
    // the same concert, published twice.
    expect(splitTitleStatus('Haze 2ª fecha')).toEqual({ title: 'Haze', status: 'extra-date' });
    expect(splitTitleStatus('Haze Sold Out - 2ª fecha')).toEqual({ title: 'Haze', status: 'sold-out' });
    expect(splitTitleStatus('Haze Sold Out')).toEqual({ title: 'Haze', status: 'sold-out' });
  });

  it('reads the second date, the last tickets and the change of room', () => {
    expect(splitTitleStatus('Walls: 2ª fecha')).toEqual({ title: 'Walls', status: 'extra-date' });
    expect(splitTitleStatus('D.Valentino 2a fecha')).toEqual({ title: 'D.Valentino', status: 'extra-date' });
    expect(splitTitleStatus('WISTIMBER 2ª FECHA')).toEqual({ title: 'WISTIMBER', status: 'extra-date' });
    expect(splitTitleStatus('DEF CON DOS - SEGUNDA FECHA')).toEqual({ title: 'DEF CON DOS', status: 'extra-date' });
    expect(splitTitleStatus('Los Enemigos Segunda Fecha')).toEqual({ title: 'Los Enemigos', status: 'extra-date' });
    expect(splitTitleStatus('Morat - Últimas entradas')).toEqual({ title: 'Morat', status: 'last-tickets' });
    expect(splitTitleStatus('Morat (cambio de sala)')).toEqual({ title: 'Morat', status: 'venue-change' });
    expect(splitTitleStatus('Morat - 2ª fecha - ÚLTIMAS ENTRADAS')).toEqual({ title: 'Morat', status: 'last-tickets' });
  });

  it('reads them in Basque, as Kafe Antzokia writes them', () => {
    expect(splitTitleStatus('Kaparrak sarrerak agortuta')).toEqual({ title: 'Kaparrak', status: 'sold-out' });
    expect(splitTitleStatus('J Martina + Mirotz Sarrerak agortuta')).toEqual({ title: 'J Martina + Mirotz', status: 'sold-out' });
    expect(splitTitleStatus('Niña Polaca bigarren eguna')).toEqual({ title: 'Niña Polaca', status: 'extra-date' });
  });

  it('keeps a name that only looks like a second date', () => {
    for (const name of ['La Segunda Fecha', '2ª Fecha', 'Sin Fecha', 'Fecha Límite']) {
      expect(splitTitleStatus(name)).toEqual({ title: name, status: null });
    }
  });

  it('copes with nothing', () => {
    expect(splitTitleStatus('')).toEqual({ title: '', status: null });
    expect(splitTitleStatus(null)).toEqual({ title: '', status: null });
    expect(splitTitleStatus('  Morat  ')).toEqual({ title: 'Morat', status: null });
  });
});
