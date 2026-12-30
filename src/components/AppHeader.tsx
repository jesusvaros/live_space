import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import AppBrand from './AppBrand';
import WorkspaceSwitcher from './WorkspaceSwitcher';
import ActivityBell from '../features/activity/ActivityBell';
import { useAuth } from '../contexts/AuthContext';

export type AppHeaderProps = {
  title?: string;
  rightSlot?: React.ReactNode;
  showBack?: boolean;
};

const AppHeader: React.FC<AppHeaderProps> = ({ title, rightSlot, showBack }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { profile } = useAuth();
  const isAdmin = profile?.role === 'admin';
  const inAdminRoute = location.pathname.startsWith('/admin');
  void showBack;

  // The bar adds little while you read, so it gets out of the way: see-through
  // at the top of the page, hidden while you scroll down, back (lightly
  // frosted) as soon as you scroll up.
  const headerRef = useRef<HTMLElement | null>(null);
  const [atTop, setAtTop] = useState(true);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const scroller = headerRef.current?.closest('main');
    if (!scroller) return undefined;
    let last = scroller.scrollTop;
    const onScroll = () => {
      const y = scroller.scrollTop;
      setAtTop(y < 8);
      if (Math.abs(y - last) < 6) return;
      setHidden(y > last && y > 64);
      last = y;
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, []);

  const handleBrandClick = () => {
    navigate('/');
  };

  return (
    <header
      ref={headerRef}
      className={`sticky top-0 z-[1200] px-4 pb-2.5 pt-[calc(14px+env(safe-area-inset-top,0px))] transition-[transform,background-color] duration-300 ease-out motion-reduce:transition-none ${
        atTop ? 'bg-transparent' : 'bg-app-bg/55 backdrop-blur-md'
      } ${hidden ? '-translate-y-full' : 'translate-y-0'}`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-1 items-center gap-2">
          {title ? (
            <h1 className="text-lg font-bold text-app-light">{title}</h1>
          ) : (
            <button
              type="button"
              className="flex items-center"
              onClick={handleBrandClick}
              aria-label="Ir al inicio"
            >
              <AppBrand />
            </button>
          )}
        </div>
        <div className="inline-flex items-center gap-2">
          <WorkspaceSwitcher />
          {isAdmin ? (
            <button
              type="button"
              className="inline-flex items-center justify-center rounded-full border border-white/20 bg-white/5 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/80 transition-colors hover:border-white/35 hover:bg-white/10 hover:text-white"
              aria-label={inAdminRoute ? 'Volver a la app' : 'Abrir acciones de admin'}
              onClick={() => navigate(inAdminRoute ? '/tabs/events' : '/admin')}
            >
              {inAdminRoute ? 'App' : 'Admin'}
            </button>
          ) : null}
          {title ? null : (
            <button
              type="button"
              className="flex h-11 w-11 items-center justify-center rounded-full border border-app-line bg-app-surface text-app-ink"
              aria-label="Buscar"
              onClick={() => navigate('/tabs/discover')}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" />
              </svg>
            </button>
          )}
          {title ? null : <ActivityBell />}
          {rightSlot}
        </div>
      </div>
    </header>
  );
};

export default AppHeader;
