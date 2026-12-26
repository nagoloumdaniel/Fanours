'use client';

import { useI18n } from '@fanours/i18n';
import { Carousel, buttonClass } from '@fanours/ui';
import Link from 'next/link';
import { pathFor } from '@/lib/locale';
import { mediaUrl } from '@/lib/media';
import type { Slide } from '@/lib/shop-types';

export function HomeSlides({ slides }: { readonly slides: readonly Slide[] }) {
  const { locale, t } = useI18n();
  return (
    <Carousel
      label={t('home.slides.label')}
      previousLabel={t('common.previous')}
      nextLabel={t('common.next')}
      slideLabel={(page, pageCount) => t('common.page', { page, pageCount })}
    >
      {slides.map((slide) => (
        <div
          key={slide.id}
          className="flex h-full flex-col items-start gap-4 rounded-2xl bg-surface-secondary p-6 md:p-10"
        >
          {mediaUrl(slide.imageKey) && (
            // Décorative : le titre porte le sens.
            <img
              src={mediaUrl(slide.imageKey)}
              alt=""
              width={1200}
              height={450}
              className="aspect-8/3 w-full rounded-2xl object-cover"
            />
          )}
          <p className="m-0 max-w-[28ch] font-heading text-2xl font-bold md:text-3xl">
            {slide.title}
          </p>
          {/* Chemin interne, garanti par la base. */}
          <Link
            href={pathFor(locale, slide.linkPath.slice(1))}
            className={buttonClass('secondary')}
          >
            {slide.ctaLabel}
          </Link>
        </div>
      ))}
    </Carousel>
  );
}
