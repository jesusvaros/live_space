import { describe, expect, it } from 'vitest';

import { artistNamesFromTitle, cleanArtistName, isEventLabel } from './cleanArtistName';

describe('the name of the night is not a performer', () => {
  it.each([
    'HypeMe! Fest nº7',
    'Desde Fuera Fest',
    'FOLK & METAL FEST 2027',
    'METAL ORANGE FEST 27',
    'NO FUN FEST VALENCIA (VIERNES)',
    'American Rock Punk Tribute Fest 2027',
    'Festival Tomavistas',
    // The bands a tribute night covers are not on stage.
    'Rock N Roses Fest – Guns N´Roses Whitesnake Motorhead',
    'PURO ROCK FEST Trib LEÑO, ROSENDO Y BARRICADA',
  ])('%s yields no artist', (title) => {
    expect(cleanArtistName(title)).toEqual({ names: [], tourName: null, reason: 'not-artist' });
  });

  it('only whole words count', () => {
    expect(isEventLabel('Manifest')).toBe(false);
    expect(isEventLabel('Festina Lente')).toBe(false);
    expect(isEventLabel('Marilia 30 Aniversario')).toBe(false);
    expect(artistNamesFromTitle('Manifest')).toEqual(['Manifest']);
    expect(artistNamesFromTitle('La Cabra Mecánica - Negufest 2027')).toEqual(['La Cabra Mecánica']);
  });

  it('takes the bill that follows the label and keeps the label as the tour', () => {
    expect(cleanArtistName('Aniversari WOLF - Guim i Model Man')).toMatchObject({
      names: ['Guim', 'Model Man'],
      tourName: 'Aniversari WOLF',
    });
    expect(artistNamesFromTitle('Aniversari WOLF - FUET! + Comic Sans + Xiprer')).toEqual(['FUET!', 'Comic Sans', 'Xiprer']);
    expect(artistNamesFromTitle('Aniversari WOLF - Merina Gris + Ke Lepo')).toEqual(['Merina Gris', 'Ke Lepo']);
    expect(artistNamesFromTitle('Shred Fest 2026: Obscura + Pestilence + Cryptic Shift')).toEqual([
      'Obscura',
      'Pestilence',
      'Cryptic Shift',
    ]);
    expect(artistNamesFromTitle('Festival de Jazz: Chano Domínguez')).toEqual(['Chano Domínguez']);
  });

  it('drops who presents the night', () => {
    expect(artistNamesFromTitle('Chavalada Sound presenta: BAF')).toEqual(['BAF']);
    expect(artistNamesFromTitle('Inverfest presenta: Carmesí')).toEqual(['Carmesí']);
    expect(artistNamesFromTitle('08 Club Presenta – Soul Lab + Ju Kaia + Lobo El & Cotchei')).toEqual([
      'Soul Lab',
      'Ju Kaia',
      'Lobo El & Cotchei',
    ]);
    // An artist presenting a record is still the artist.
    expect(artistNamesFromTitle('AITOR CASTELLS presenta «Salvaría El Fuego»')).toEqual(['AITOR CASTELLS']);
  });
});

describe('bills', () => {
  it('splits the bill before the subtitle of its first act', () => {
    expect(artistNamesFromTitle('EASY DISCO: PETER POWER -VYNIL SET- + MÖNT + BISONTE')).toEqual([
      'PETER POWER',
      'MÖNT',
      'BISONTE',
    ]);
    expect(cleanArtistName('Mujeres - "Es un dolor inexplicable" bira + Fantasmage')).toMatchObject({
      names: ['Mujeres', 'Fantasmage'],
      tourName: '"Es un dolor inexplicable" bira',
    });
    expect(cleanArtistName('Morat - YEM World Tour')).toMatchObject({ names: ['Morat'], tourName: 'YEM World Tour' });
  });

  it('reads a named guest as one more act and an unnamed one as nobody', () => {
    expect(artistNamesFromTitle('BEN YART + Artista invitado: Pipe Núñez')).toEqual(['BEN YART', 'Pipe Núñez']);
    expect(artistNamesFromTitle('Steve Wynn – Artista invitada: Juana Everett')).toEqual(['Steve Wynn', 'Juana Everett']);
    expect(artistNamesFromTitle('INVISIBLE LIMITS + ARTISTA INVITADO')).toEqual(['INVISIBLE LIMITS']);
    expect(artistNamesFromTitle('Mujeres + Invitados')).toEqual(['Mujeres']);
  });

  it('keeps band names that carry a conjunction and splits real lists', () => {
    expect(artistNamesFromTitle('Love of Lesbian')).toEqual(['Love of Lesbian']);
    expect(artistNamesFromTitle('Vetusta Morla')).toEqual(['Vetusta Morla']);
    expect(artistNamesFromTitle('Viva Suecia')).toEqual(['Viva Suecia']);
    expect(artistNamesFromTitle('Ciro y los Persas')).toEqual(['Ciro y los Persas']);
    expect(artistNamesFromTitle('Leo Sidran & The Groovy French Band')).toEqual(['Leo Sidran & The Groovy French Band']);
    expect(artistNamesFromTitle('Sons of Aguirre & Scila')).toEqual(['Sons of Aguirre & Scila']);
    expect(artistNamesFromTitle('C+C Music Factory')).toEqual(['C+C Music Factory']);
    // A collaboration of two acts is both of them.
    expect(artistNamesFromTitle('Los Planetas & Niño de Elche')).toEqual(['Los Planetas', 'Niño de Elche']);
    expect(artistNamesFromTitle('Ginebras, Repion y Cariño')).toEqual(['Ginebras', 'Repion', 'Cariño']);
  });
});
