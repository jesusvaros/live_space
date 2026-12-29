import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { TAB_LINK_STATE, isTabRoot, rememberScroll, resetScrollMemory, scrollTargetFor, useScrollMemory } from './scrollMemory';

afterEach(() => {
  cleanup();
  resetScrollMemory();
});

describe('where a screen opens', () => {
  it('back lands where that screen was left; a new screen starts at the top', () => {
    rememberScroll('inicio', '/tabs/events', 1400);
    expect(scrollTargetFor({ kind: 'PUSH', key: 'concierto', pathname: '/event/1' })).toBe(0);
    expect(scrollTargetFor({ kind: 'POP', key: 'inicio', pathname: '/tabs/events' })).toBe(1400);
  });

  it('a screen never seen (deep link, reload) is left alone', () => {
    expect(scrollTargetFor({ kind: 'POP', key: 'nuevo', pathname: '/event/1' })).toBeNull();
  });

  it('a replace (a sheet closing, a filter) does not move the screen', () => {
    rememberScroll('sala', '/tabs/venue/1', 600);
    expect(scrollTargetFor({ kind: 'REPLACE', key: 'sala', pathname: '/tabs/venue/1' })).toBeNull();
  });

  it('the bottom bar returns to a tab as it was left; any other link to it starts at the top', () => {
    rememberScroll('inicio', '/tabs/events', 900);
    expect(scrollTargetFor({ kind: 'PUSH', key: 'otra', pathname: '/tabs/events', state: TAB_LINK_STATE })).toBe(900);
    expect(scrollTargetFor({ kind: 'PUSH', key: 'otra', pathname: '/tabs/events' })).toBe(0);
    expect(scrollTargetFor({ kind: 'PUSH', key: 'otra', pathname: '/tabs/discover', state: TAB_LINK_STATE })).toBe(0);
  });

  it('only whole-page tabs are remembered by tab', () => {
    expect(isTabRoot('/tabs/events')).toBe(true);
    expect(isTabRoot('/tabs/profile')).toBe(true);
    expect(isTabRoot('/tabs/venue/1')).toBe(false);
    expect(isTabRoot('/event/1')).toBe(false);
  });
});

const Scroller: React.FC<{ name: string; children?: React.ReactNode }> = ({ name, children }) => {
  const ref = useRef<HTMLElement | null>(null);
  useScrollMemory(ref);
  return (
    <main ref={ref} data-testid={name}>
      {children}
    </main>
  );
};

const Back = () => {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Volver</button>;
};

describe('useScrollMemory', () => {
  it('list → concert → back puts the list where it was', () => {
    render(
      <MemoryRouter initialEntries={['/tabs/events']}>
        <Routes>
          <Route path="/tabs/events" element={<Scroller name="lista"><Link to="/event/1">Concierto</Link></Scroller>} />
          <Route path="/event/:id" element={<Scroller name="concierto"><Back /></Scroller>} />
        </Routes>
      </MemoryRouter>,
    );
    const list = screen.getByTestId('lista');
    list.scrollTop = 1234;
    fireEvent.scroll(list);

    fireEvent.click(screen.getByText('Concierto'));
    expect(screen.getByTestId('concierto').scrollTop).toBe(0);

    act(() => {
      fireEvent.click(screen.getByText('Volver'));
    });
    expect(screen.getByTestId('lista').scrollTop).toBe(1234);
  });
});
