import React, { useEffect, useState } from 'react';
import { IconMap, IconMic } from '../icons';
import { artistService } from '../../services/artist.service';
import { venueService } from '../../services/venue.service';
import { useAuth } from '../../contexts/AuthContext';
import {
  listNameSuggestions,
  resolveNameSuggestion,
  type NameKind,
  type NameSuggestionRow,
} from '../../features/suggestions/nameSuggestions';

// Admin → «Sugeridos» → «Pedidos por nombre»: venues and artists people asked
// for from a search without results (only a name and maybe a city). One tap
// creates it (name and city editable first); «Ya existe» and «Descartar»
// close the request without creating anything.

const KIND_LABEL: Record<NameKind, string> = { venue: 'Sala', artist: 'Artista' };
const KIND_ICON: Record<NameKind, React.FC<{ size?: number }>> = { venue: IconMap, artist: IconMic };

const inputClass = 'w-full rounded-xl border border-white/10 bg-white/[0.02] p-2.5 text-sm text-white outline-none focus:border-app-accent/60';

const keyOf = (row: Pick<NameSuggestionRow, 'kind' | 'nameKey'>) => `${row.kind}:${row.nameKey}`;

const NameItem: React.FC<{ row: NameSuggestionRow; onDone: (row: NameSuggestionRow, message: string) => void }> = ({ row, onDone }) => {
  const { profile } = useAuth();
  const [name, setName] = useState(row.name);
  const [city, setCity] = useState(row.cities[0] ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const Icon = KIND_ICON[row.kind];

  const run = async (task: () => Promise<string>) => {
    setBusy(true);
    setError('');
    try {
      onDone(row, await task());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se ha podido completar.');
      setBusy(false);
    }
  };

  const create = () =>
    run(async () => {
      if (row.kind === 'venue') {
        if (!name.trim() || !city.trim()) throw new Error('La sala necesita nombre y ciudad.');
        const venue = await venueService.createVenue({
          name: name.trim(),
          city: city.trim(),
          address: null,
          capacity: null,
          venue_type: null,
          latitude: null,
          longitude: null,
          website_url: null,
          photos: [],
          created_by: profile?.id ?? null,
        });
        await resolveNameSuggestion(row, 'created', { venuePlaceId: venue.id });
        return `Sala «${venue.name}» creada. Para traer su agenda sola hace falta una fuente con parser (docs/scraping.md).`;
      }
      if (!name.trim()) throw new Error('El artista necesita nombre.');
      const artist = await artistService.createArtist({
        name: name.trim(),
        artist_type: 'band',
        city: city.trim() || null,
        bio: null,
        avatar_url: null,
        genres: [],
        external_links: {},
      });
      await resolveNameSuggestion(row, 'created', { artistId: artist.id });
      return `Artista «${artist.name}» creado.`;
    });

  const dismiss = (message: string) =>
    run(async () => {
      await resolveNameSuggestion(row, 'dismissed');
      return message;
    });

  return (
    <li className="space-y-3 p-3">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 text-white/70" aria-hidden="true">
          <Icon size={18} />
        </span>
        <div className="min-w-0 flex-1 text-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/50">
            {KIND_LABEL[row.kind]}
            {row.people > 1 ? ` · ${row.people} personas` : ''}
          </p>
          <p className="break-words text-white/90">{row.name}</p>
          {row.cities.length > 0 ? <p className="truncate text-xs text-white/50">{row.cities.join(', ')}</p> : null}
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <input className={inputClass} value={name} onChange={event => setName(event.target.value)} placeholder="Nombre" aria-label="Nombre" />
        <input className={inputClass} value={city} onChange={event => setCity(event.target.value)} placeholder="Ciudad" aria-label="Ciudad" />
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={create} className="rounded-xl bg-app-accent px-3 py-2 text-xs font-semibold text-white disabled:opacity-60">
          {row.kind === 'venue' ? 'Crear sala' : 'Crear artista'}
        </button>
        <button type="button" disabled={busy} onClick={() => dismiss('Cerrada: ya existía.')} className="rounded-xl border border-white/15 px-3 py-2 text-xs font-semibold text-white/70 disabled:opacity-60">
          Ya existe
        </button>
        <button type="button" disabled={busy} onClick={() => dismiss('Descartada.')} className="rounded-xl border border-white/15 px-3 py-2 text-xs font-semibold text-white/70 disabled:opacity-60">
          Descartar
        </button>
      </div>
      {error ? <p className="text-xs text-white/70">{error}</p> : null}
    </li>
  );
};

const NameSuggestions: React.FC = () => {
  const [rows, setRows] = useState<NameSuggestionRow[] | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    listNameSuggestions()
      .then(setRows)
      .catch(() => {
        setRows([]);
        setMessage('No se han podido cargar los nombres pedidos.');
      });
  }, []);

  const done = (resolved: NameSuggestionRow, text: string) => {
    setRows(current => (current || []).filter(row => keyOf(row) !== keyOf(resolved)));
    setMessage(text);
  };

  return (
    <section className="space-y-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <div>
        <h2 className="text-sm font-semibold">Pedidos por nombre</h2>
        <p className="text-sm text-white/70">
          Salas y artistas que alguien buscó en Explorar, no encontró y pidió con «Sugerir». Los más pedidos, primero. Comprueba antes que no exista con otro nombre.
        </p>
      </div>
      {message ? <p className="text-sm text-white/70">{message}</p> : null}
      {rows === null ? (
        <p className="text-sm text-white/50">Cargando…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-white/50">No hay nombres pendientes.</p>
      ) : (
        <ul className="divide-y divide-white/10 rounded-xl border border-white/10">
          {rows.map(row => (
            <NameItem key={keyOf(row)} row={row} onDone={done} />
          ))}
        </ul>
      )}
    </section>
  );
};

export default NameSuggestions;
