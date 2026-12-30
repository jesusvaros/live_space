import { describe, expect, it } from 'vitest';

import { lineupFromDescription } from './lineupFromText';

describe('line-up in the text of a festival page', () => {
  it('reads the list after «con», headliner first', () => {
    expect(
      lineupFromDescription(
        '⚡ HYPEME FEST! — EL CAOS MÁS BONITO DE CADA ENERO VUELVE A MALANDAR.. Este 2027 con Teo Lucadamo, Los Vinagres, Las dianas, Perfecto Miserable y Helicóptero Boom.',
      ),
    ).toEqual(['Teo Lucadamo', 'Los Vinagres', 'Las dianas', 'Perfecto Miserable', 'Helicóptero Boom']);
  });

  it('reads other cues and keeps a band whose name has a conjunction', () => {
    expect(lineupFromDescription('Cartel: Alcalá Norte, Carolina Durante, Ciro y los Persas\nEntradas a la venta')).toEqual([
      'Alcalá Norte',
      'Carolina Durante',
      'Ciro y los Persas',
    ]);
    expect(lineupFromDescription('Line-up: Obscura, Pestilence, Cryptic Shift & Thus!')).toEqual([
      'Obscura',
      'Pestilence',
      'Cryptic Shift',
      'Thus',
    ]);
  });

  it('leaves prose alone', () => {
    // Genres, not bands.
    expect(
      lineupFromDescription(
        'Desde Fuera Fest llega con su primera edición: un festival DIY dedicado a la música alternativa en Sevilla. Cinco bandas de Punk Rock, Rock Alternativo, Midwest Emo y Post-Grunge en un solo día.',
      ),
    ).toEqual([]);
    expect(lineupFromDescription('Una noche con Punk Rock, Rock Alternativo y Midwest Emo.')).toEqual([]);
    // Two names are a concert, not a festival bill.
    expect(lineupFromDescription('Este viernes con Viva Suecia y Carolina Durante.')).toEqual([]);
    // A sentence that happens to follow «con».
    expect(lineupFromDescription('Volvemos con Malandar, Sevilla y toda la gente que nos sigue desde el principio.')).toEqual([]);
    expect(
      lineupFromDescription('mezclar el rock volcánico de LOS VINAGRES con el pop ácido y el punk luminoso de LAS DIANAS, el garage noventero.'),
    ).toEqual([]);
    expect(lineupFromDescription('')).toEqual([]);
    expect(lineupFromDescription(undefined)).toEqual([]);
  });
});
