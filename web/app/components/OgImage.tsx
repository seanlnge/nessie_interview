"use client";

import { useState, type ReactNode } from "react";

/** Remote <img> that swaps to `fallback` (or nothing) if the image fails to load. */
export function OgImage({
  src,
  alt,
  className,
  fallback = null,
  minWidth = 0,
}: {
  src: string;
  alt: string;
  className?: string;
  fallback?: ReactNode;
  /** Treat images narrower than this (px) as failed, e.g. tiny logos in a hero slot. */
  minWidth?: number;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return fallback;

  const check = (el: HTMLImageElement) => {
    if (el.naturalWidth === 0 || el.naturalWidth < minWidth) setFailed(true);
  };

  return (
    // Arbitrary remote hosts, so next/image (which needs configured domains) doesn't fit.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      className={className}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      onLoad={(e) => check(e.currentTarget)}
      // Catches images that already loaded/failed before hydration attached handlers.
      ref={(el) => {
        if (el?.complete) check(el);
      }}
    />
  );
}
