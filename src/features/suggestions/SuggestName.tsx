import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import AuthPanel from '../../auth/AuthPanel';
import { rememberReturnTo } from '../../auth/returnTo';
import { Modal, Spinner } from '../../components/ui/AppPrimitives';
import { useAuth } from '../../contexts/AuthContext';
import {
  MAX_CITY_LENGTH,
  MAX_NAME_LENGTH,
  hasNameDraft,
  isSuggestableName,
  saveNameDraft,
  sendNameSuggestion,
  takeNameDraft,
  type NameKind,
  type NameSuggestResult,
} from './nameSuggestions';

// «Sugerir la sala "x"» / «Sugerir el artista "x"»: the sheet a search
// without results opens, with the name already written. Only the name is
// needed; the city helps to tell two with the same name apart.
// Without an account the same sheet asks for one (deferred login, as in
// SuggestConcertSheet) and sends what was typed once they are in.

const COPY: Record<NameKind, { title: string; heading: string; lead: string; nameLabel: string; namePlaceholder: string; cityHint: string }> = {
  venue: {
    title: 'Sugerir una sala',
    heading: '¿Qué sala falta?',
    lead: 'Nos basta con el nombre. La revisamos y la añadimos con su agenda.',
    nameLabel: 'Nombre de la sala',
    namePlaceholder: 'Sala, bar, teatro…',
    cityHint: 'Ciudad',
  },
  artist: {
    title: 'Sugerir un artista',
    heading: '¿Qué artista falta?',
    lead: 'Nos basta con el nombre. Lo revisamos y lo añadimos con sus conciertos.',
    nameLabel: 'Nombre del artista o la banda',
    namePlaceholder: 'Artista o banda',
    cityHint: 'De dónde es',
  },
};

const RESULT_ERRORS: Partial<Record<NameSuggestResult, string>> = {
  invalid_name: 'Escribe el nombre: al menos dos letras.',
  rate_limited: 'Ya nos has sugerido mucho hoy. Vuelve a probar mañana.',
  unavailable: 'Todavía no podemos recibir sugerencias. Vuelve a probar en unos días.',
  error: 'No se ha podido enviar. Inténtalo de nuevo.',
};

type Step = 'form' | 'auth' | 'done';

export type NameRequest = { kind: NameKind; name: string; city?: string };

type SuggestNameSheetProps = {
  /** What to suggest; null = closed. */
  request: NameRequest | null;
  /** Back from signing in elsewhere with a suggestion half written: open it again. */
  onRestore: (request: NameRequest) => void;
  onClose: () => void;
};

const inputClass =
  'min-h-12 border border-app-line bg-app-surface px-4 text-[15px] text-app-ink placeholder:text-white/35 focus:border-app-accent focus:outline-none';

export const SuggestNameSheet: React.FC<SuggestNameSheetProps> = ({ request, onRestore, onClose }) => {
  const { user } = useAuth();
  const location = useLocation();
  const [kind, setKind] = useState<NameKind>(request?.kind ?? 'venue');
  const [name, setName] = useState(request?.name ?? '');
  const [city, setCity] = useState(request?.city ?? '');
  const [step, setStep] = useState<Step>('form');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [alreadySent, setAlreadySent] = useState(false);
  const sendAfterAuth = useRef(false);

  // A new request (another row tapped, another search): start from it.
  useEffect(() => {
    if (!request) return;
    setKind(request.kind);
    setName(request.name);
    setCity(request.city ?? '');
    setStep('form');
    setError('');
    setAlreadySent(false);
    sendAfterAuth.current = false;
  }, [request]);

  // Back from signing in with Google/Apple or an email link: the sheet opens
  // again with what they had typed.
  // (Signed in from the sheet itself: the effect below sends it.)
  useEffect(() => {
    if (!user || sendAfterAuth.current || !hasNameDraft()) return;
    const draft = takeNameDraft();
    if (draft) onRestore(draft);
  }, [user]);

  const close = () => {
    onClose();
    // Closed while signing in: nothing is sent behind their back; the saved
    // draft reopens the sheet if they sign in within the next minutes.
    if (step === 'auth') {
      sendAfterAuth.current = false;
      setStep('form');
    }
  };

  const send = async () => {
    setError('');
    if (!isSuggestableName(name)) {
      setError(RESULT_ERRORS.invalid_name ?? '');
      return;
    }
    if (!user) {
      // Nothing is saved without an account. Keep what they typed and come
      // back here after signing in.
      rememberReturnTo(`${location.pathname}${location.search}`);
      saveNameDraft({ kind, name, city });
      sendAfterAuth.current = true;
      setStep('auth');
      return;
    }
    setSending(true);
    try {
      const result = await sendNameSuggestion(kind, name, city);
      if (result === 'sent' || result === 'already_sent') {
        takeNameDraft();
        setAlreadySent(result === 'already_sent');
        setStep('done');
        return;
      }
      if (result === 'signed_out') {
        setStep('auth');
        return;
      }
      setError(RESULT_ERRORS[result] ?? RESULT_ERRORS.error ?? '');
    } catch {
      setError(RESULT_ERRORS.error ?? '');
    } finally {
      setSending(false);
    }
  };

  // Signed in from the sheet (email here): send what was waiting.
  useEffect(() => {
    if (!user || step !== 'auth' || !sendAfterAuth.current) return;
    sendAfterAuth.current = false;
    setStep('form');
    void send();
  }, [user, step]);

  const copy = COPY[kind];
  const shownName = name.trim();

  return (
    <Modal isOpen={request !== null} onDidDismiss={close} initialBreakpoint={0.9} title={copy.title}>
      <div className="max-h-[90dvh] overflow-y-auto px-5 pb-[calc(24px+env(safe-area-inset-bottom,0px))] pt-3">
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20" aria-hidden />

        {step === 'done' ? (
          <div className="flex flex-col gap-4 pb-2" role="status">
            <h3 className="m-0 font-display text-2xl font-bold text-app-ink">Gracias, lo revisamos</h3>
            <p className="m-0 text-sm text-[#c9c5bd]">
              {alreadySent ? 'Ya nos lo habías sugerido. ' : ''}
              {kind === 'venue'
                ? `Miramos «${shownName}» y, si es una sala con conciertos, la verás en Explorar.`
                : `Miramos «${shownName}» y, si toca en directo, lo verás en Explorar.`}
            </p>
            <button
              type="button"
              onClick={close}
              className="flex h-12 w-full items-center justify-center bg-app-accent text-base font-bold text-[#14151a]"
            >
              Cerrar
            </button>
          </div>
        ) : step === 'auth' ? (
          <div>
            <h3 className="m-0 font-display text-2xl font-bold text-app-ink">Último paso</h3>
            <p className="m-0 mt-1.5 text-sm text-[#c9c5bd]">
              Crea tu cuenta o entra para enviarnos «{shownName}». Las sugerencias van siempre con cuenta, para que nadie llene Live Space de ruido.
            </p>
            <div className="mt-5">
              <AuthPanel
                confirmationNotice="Te hemos enviado un email. Pulsa el enlace en este móvil y te traemos aquí con lo que escribiste. Si lo abres en otro dispositivo, vuelve aquí y pulsa «Continuar»."
                providerReturnPath={`${location.pathname}${location.search}`}
                beforeProviderRedirect={async () => saveNameDraft({ kind, name, city })}
              />
            </div>
            <button type="button" onClick={() => setStep('form')} className="mt-4 min-h-11 w-full text-sm font-semibold text-white/60">
              Volver
            </button>
          </div>
        ) : (
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={event => {
              event.preventDefault();
              void send();
            }}
          >
            <div>
              <h3 className="m-0 font-display text-2xl font-bold text-app-ink">{copy.heading}</h3>
              <p className="m-0 mt-1.5 text-sm text-[#c9c5bd]">{copy.lead}</p>
            </div>
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold uppercase tracking-wide text-white/55">{copy.nameLabel}</span>
              <input
                type="text"
                autoComplete="off"
                maxLength={MAX_NAME_LENGTH}
                value={name}
                onChange={event => setName(event.target.value)}
                placeholder={copy.namePlaceholder}
                className={inputClass}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold uppercase tracking-wide text-white/55">
                {copy.cityHint} <span className="font-normal normal-case tracking-normal text-white/40">(opcional)</span>
              </span>
              <input
                type="text"
                autoComplete="address-level2"
                maxLength={MAX_CITY_LENGTH}
                value={city}
                onChange={event => setCity(event.target.value)}
                placeholder="Madrid, Sevilla…"
                className={inputClass}
              />
            </label>
            {error ? (
              <p role="alert" className="m-0 text-sm text-[#ff8a6b]">
                {error}
              </p>
            ) : null}
            <button
              type="submit"
              disabled={sending || !name.trim()}
              className="flex h-12 w-full items-center justify-center gap-2 bg-app-accent text-base font-bold text-[#14151a] disabled:opacity-50"
            >
              {sending ? <Spinner className="h-4 w-4" /> : null}
              Enviar sugerencia
            </button>
          </form>
        )}
      </div>
    </Modal>
  );
};
