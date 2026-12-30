import React from 'react';
import { useNavigate } from 'react-router-dom';
import { IconBell } from '../../components/icons';
import { useAuth } from '../../contexts/AuthContext';
import { track } from '../analytics/analytics';
import { unreadBadge } from './activity';
import { useUnreadActivity } from './useActivity';

// The bell of the top bar: opens «Actividad». What is new is said with a
// square marker carrying the number, not with a colour. Only with a session.
const ActivityBell: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const unread = useUnreadActivity(user?.id ?? null);
  if (!user) return null;
  const badge = unreadBadge(unread);
  return (
    <button
      type="button"
      className="relative flex h-11 w-11 items-center justify-center rounded-full border border-app-line bg-app-surface text-app-ink"
      aria-label={unread > 0 ? `Actividad: ${unread} ${unread === 1 ? 'novedad' : 'novedades'}` : 'Actividad'}
      onClick={() => {
        track('activity_bell_tapped', { unread });
        navigate('/actividad');
      }}
    >
      <IconBell size={20} />
      {badge ? (
        <span
          aria-hidden
          data-testid="activity-unread"
          className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center bg-app-ink px-1 font-mono text-[11px] font-bold leading-none text-app-bg"
        >
          {badge}
        </span>
      ) : null}
    </button>
  );
};

export default ActivityBell;
