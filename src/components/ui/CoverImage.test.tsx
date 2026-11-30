import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import CoverImage from './CoverImage';

const fallback = <span data-testid="generated">poster</span>;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// jsdom has no IntersectionObserver: this one reports every image on screen.
const stubOnScreen = () => {
  class OnScreen {
    constructor(private readonly callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      this.callback([{ isIntersecting: true, target } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    disconnect() {}
    unobserve() {}
    takeRecords() {
      return [];
    }
  }
  vi.stubGlobal('IntersectionObserver', OnScreen);
};

const R2_THUMB = 'https://media.example.com/posters/v1/abc/w320.webp';

describe('CoverImage', () => {
  it('walks the chain on errors and ends on the generated poster', () => {
    const { container } = render(
      <CoverImage
        sources={['https://r2.example.com/w320.webp', 'http://insecure.example.com/a.jpg', 'https://r2.example.com/w800.webp', 'https://venue.es/a.jpg']}
        fallback={fallback}
        className="cover"
      />,
    );
    const current = () => container.querySelector('img');
    expect(current()).toHaveAttribute('src', 'https://r2.example.com/w320.webp');
    expect(current()).toHaveAttribute('loading', 'lazy');
    expect(current()).toHaveAttribute('decoding', 'async');
    expect(current()).toHaveAttribute('data-own-fallback');

    fireEvent.error(current()!);
    // The http:// URL is never tried.
    expect(current()).toHaveAttribute('src', 'https://r2.example.com/w800.webp');
    fireEvent.error(current()!);
    expect(current()).toHaveAttribute('src', 'https://venue.es/a.jpg');
    fireEvent.error(current()!);
    expect(current()).toBeNull();
    expect(screen.getByTestId('generated')).toBeInTheDocument();
  });

  it('shows the fallback when there is nothing safe to load', () => {
    render(<CoverImage sources={[null, 'http://a.com/x.jpg', '']} fallback={fallback} />);
    expect(screen.getByTestId('generated')).toBeInTheDocument();
  });

  it('starts over when the sources change (a poster mirrored meanwhile)', () => {
    const { container, rerender } = render(<CoverImage sources={['https://a.com/1.jpg']} fallback={fallback} />);
    fireEvent.error(container.querySelector('img')!);
    expect(screen.getByTestId('generated')).toBeInTheDocument();
    rerender(<CoverImage sources={['https://r2.example.com/w320.webp', 'https://a.com/1.jpg']} fallback={fallback} />);
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://r2.example.com/w320.webp');
  });

  it('loads eagerly above the fold', () => {
    const { container } = render(<CoverImage sources={['https://a.com/1.jpg']} fallback={fallback} eager />);
    expect(container.querySelector('img')).toHaveAttribute('loading', 'eager');
  });

  it('asks for the above-the-fold cover first', () => {
    const { container, rerender } = render(<CoverImage sources={['https://a.com/1.jpg']} fallback={fallback} eager />);
    expect(container.querySelector('img')).toHaveAttribute('fetchpriority', 'high');
    rerender(<CoverImage sources={['https://a.com/1.jpg']} fallback={fallback} />);
    expect(container.querySelector('img')).toHaveAttribute('fetchpriority', 'auto');
  });

  it('paints the surface colour while the image loads', () => {
    const { container } = render(<CoverImage sources={['https://a.com/1.jpg']} fallback={fallback} className="cover" />);
    expect(container.querySelector('img')).toHaveClass('bg-app-surface', 'cover');
  });

  it('moves on from a venue server that hangs, to the next host', () => {
    vi.useFakeTimers();
    stubOnScreen();
    const { container } = render(
      <CoverImage sources={['https://slow-venue.es/cartel.jpg', 'https://cdn.deezer.com/artist.jpg']} fallback={fallback} />,
    );
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://slow-venue.es/cartel.jpg');
    act(() => {
      vi.advanceTimersByTime(8000);
    });
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://cdn.deezer.com/artist.jpg');
  });

  it('keeps waiting on our R2 thumbnail and on a cover that already loaded', () => {
    vi.useFakeTimers();
    stubOnScreen();
    const { container, rerender } = render(<CoverImage sources={[R2_THUMB, 'https://venue.es/a.jpg']} fallback={fallback} />);
    act(() => {
      vi.advanceTimersByTime(30000);
    });
    expect(container.querySelector('img')).toHaveAttribute('src', R2_THUMB);

    rerender(<CoverImage sources={['https://venue.es/a.jpg', 'https://cdn.deezer.com/artist.jpg']} fallback={fallback} />);
    fireEvent.load(container.querySelector('img')!);
    act(() => {
      vi.advanceTimersByTime(30000);
    });
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://venue.es/a.jpg');
  });
});
