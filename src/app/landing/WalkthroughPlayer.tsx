"use client";

import type { StaticImageData } from "next/image";
import { StaticImage } from "@/components/StaticImage";
import { useState } from "react";
import { buttonClass } from "@/components/ui";

/**
 * The walkthrough GIF loops forever, so it never plays on its own (WCAG 2.2.2): a still image
 * first, and a button that starts and stops the animation.
 */
export function WalkthroughPlayer({
  poster,
  gif,
  posterAlt,
  gifAlt,
  playLabel,
  pauseLabel,
}: {
  poster: StaticImageData;
  gif: StaticImageData;
  posterAlt: string;
  gifAlt: string;
  playLabel: string;
  pauseLabel: string;
}) {
  const [playing, setPlaying] = useState(false);
  return (
    <figure className="flex flex-col items-center gap-3">
      <div className="w-full overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
        {playing ? (
          <StaticImage
            src={gif}
            alt={gifAlt}
            unoptimized
            className="h-auto w-full"
            sizes="(min-width: 1024px) 960px, 100vw"
          />
        ) : (
          <StaticImage
            src={poster}
            alt={posterAlt}
            unoptimized
            priority
            className="h-auto w-full"
            sizes="(min-width: 1024px) 960px, 100vw"
          />
        )}
      </div>
      <button
        type="button"
        onClick={() => setPlaying((p) => !p)}
        className={`${buttonClass.secondary} gap-2`}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
          {playing ? <path d="M4 3h3v10H4zM9 3h3v10H9z" /> : <path d="M4 2.5v11l9-5.5z" />}
        </svg>
        {playing ? pauseLabel : playLabel}
      </button>
    </figure>
  );
}
