'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Children, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { IconButton } from './Button.js';
import { cx } from './primitives.js';

export interface CarouselProps {
  readonly label: string;
  readonly previousLabel: string;
  readonly nextLabel: string;
  readonly slideLabel: (index: number, total: number) => string;
  /** Largeur d'une diapositive, ex. `basis-4/5 md:basis-1/3`. */
  readonly slideClassName?: string;
  readonly children: ReactNode;
}

/** Défilement natif avec accroche : tactile, molette et clavier sans dépendance. */
export function Carousel({
  label,
  previousLabel,
  nextLabel,
  slideLabel,
  slideClassName = 'basis-full',
  children,
}: CarouselProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });
  const slides = Children.toArray(children);

  const measure = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    setEdges({
      start: track.scrollLeft <= 1,
      end: track.scrollLeft + track.clientWidth >= track.scrollWidth - 1,
    });
  }, []);

  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure, slides.length]);

  const move = (direction: 1 | -1) => {
    const track = trackRef.current;
    const width = track?.firstElementChild?.clientWidth ?? 0;
    if (typeof track?.scrollBy === 'function') track.scrollBy({ left: direction * width });
  };

  return (
    <section aria-label={label} className="min-w-0">
      <div
        ref={trackRef}
        onScroll={measure}
        tabIndex={0}
        role="group"
        aria-label={label}
        className="flex snap-x snap-mandatory gap-4 overflow-x-auto overscroll-x-contain pb-2 motion-safe:scroll-smooth"
      >
        {slides.map((slide, index) => (
          <div
            key={index}
            role="group"
            aria-label={slideLabel(index + 1, slides.length)}
            className={cx('min-w-0 shrink-0 snap-start', slideClassName)}
          >
            {slide}
          </div>
        ))}
      </div>
      {slides.length > 1 && (
        <div className="mt-2 flex justify-end gap-2">
          <IconButton
            label={previousLabel}
            icon={<ChevronLeft className="size-5" />}
            disabled={edges.start}
            onClick={() => move(-1)}
            className="border-line"
          />
          <IconButton
            label={nextLabel}
            icon={<ChevronRight className="size-5" />}
            disabled={edges.end}
            onClick={() => move(1)}
            className="border-line"
          />
        </div>
      )}
    </section>
  );
}
