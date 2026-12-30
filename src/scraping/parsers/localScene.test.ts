import { describe, expect, it } from 'vitest';

import { billArtists } from './localScene';

describe('billArtists', () => {
  it('keeps the headliner when the guest is named after a colon', () => {
    expect(billArtists('BEN YART + Artista invitado: Pipe Núñez')).toEqual(['BEN YART', 'Pipe Núñez']);
    expect(billArtists('Steve Wynn – Artista invitada: Juana Everett')).toEqual(['Steve Wynn', 'Juana Everett']);
    expect(billArtists('Carolina Durante con invitados: Sexy Zebras')).toEqual(['Carolina Durante', 'Sexy Zebras']);
  });

  it('still drops the series in front of the bill', () => {
    expect(billArtists('Bistec Music: BRAVA + Space Surimi')).toEqual(['BRAVA', 'Space Surimi']);
    expect(billArtists('CIRCUIT A-BANDA + LA PREVIA: DUPLA + HOLISTIKS')).toEqual(['DUPLA', 'HOLISTIKS']);
  });

  it('gives the bill of a labelled night, not the label', () => {
    expect(billArtists('Aniversari WOLF - Merina Gris + Ke Lepo')).toEqual(['Merina Gris', 'Ke Lepo']);
    expect(billArtists('Aniversari WOLF - Guim i Model Man')).toEqual(['Guim', 'Model Man']);
    expect(billArtists('HypeMe! Fest nº7')).toEqual([]);
  });
});
