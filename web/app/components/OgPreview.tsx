import { Suspense } from "react";
import { getOpenGraph } from "../lib/og";
import { domain } from "../lib/format";
import { OgImage } from "./OgImage";

const thumbBox =
  "hidden h-20 w-28 shrink-0 overflow-hidden rounded-md border border-zinc-200 bg-zinc-100 sm:block dark:border-zinc-800 dark:bg-zinc-900";

function originFavicon(url: string) {
  try {
    return `${new URL(url).origin}/favicon.ico`;
  } catch {
    return undefined;
  }
}

/* ---------- Thumbnail (feed rows) ---------- */

function ThumbTile({ favicon, label }: { favicon?: string; label: string }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-2">
      {favicon && <OgImage src={favicon} alt="" className="size-6 rounded-sm" />}
      <span className="max-w-full truncate text-[11px] text-zinc-500">{label}</span>
    </div>
  );
}

async function OgThumbInner({ url }: { url: string }) {
  const og = await getOpenGraph(url);
  const host = domain(url) ?? url;
  const tile = <ThumbTile favicon={og?.favicon ?? originFavicon(url)} label={og?.siteName ?? host} />;

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={og?.title ?? host}
      className={`${thumbBox} transition-opacity hover:opacity-85`}
    >
      {og?.image ? (
        <OgImage
          src={og.image}
          alt={og.title ? `Preview: ${og.title}` : `Preview of ${host}`}
          className="h-full w-full object-cover"
          fallback={tile}
        />
      ) : (
        tile
      )}
    </a>
  );
}

export function OgThumb({ url }: { url: string }) {
  return (
    <Suspense fallback={<div aria-hidden className={`${thumbBox} animate-pulse`} />}>
      <OgThumbInner url={url} />
    </Suspense>
  );
}

/* ---------- Card (story detail) ---------- */

function CardSkeleton() {
  return (
    <div aria-hidden className="mb-6 animate-pulse overflow-hidden rounded-lg border border-zinc-200 dark:border-zinc-800">
      <div className="aspect-[1.91/1] bg-zinc-100 dark:bg-zinc-900" />
      <div className="space-y-2 p-4">
        <div className="h-3 w-32 rounded bg-zinc-200 dark:bg-zinc-800" />
        <div className="h-4 w-3/4 rounded bg-zinc-200 dark:bg-zinc-800" />
        <div className="h-3 w-full rounded bg-zinc-200 dark:bg-zinc-800" />
        <div className="h-3 w-5/6 rounded bg-zinc-200 dark:bg-zinc-800" />
      </div>
    </div>
  );
}

async function OgCardInner({ url }: { url: string }) {
  const og = await getOpenGraph(url);
  if (!og) return null;
  const host = domain(url) ?? url;

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="group mb-6 block overflow-hidden rounded-lg border border-zinc-200 transition-colors hover:border-orange-500 dark:border-zinc-800 dark:hover:border-orange-500"
    >
      {og.image && (
        <OgImage
          src={og.image}
          alt={og.title ? `Preview: ${og.title}` : `Preview of ${host}`}
          minWidth={400}
          className="aspect-[1.91/1] w-full rounded-t-lg border-b border-zinc-200 bg-zinc-100 object-cover dark:border-zinc-800 dark:bg-zinc-900"
        />
      )}
      <div className="p-4">
        <div className="flex items-center gap-2 text-xs text-zinc-500">
          {og.favicon && <OgImage src={og.favicon} alt="" className="size-4 rounded-sm" />}
          {og.siteName && <span className="font-medium text-zinc-700 dark:text-zinc-300">{og.siteName}</span>}
          {og.siteName && <span aria-hidden>·</span>}
          <span className="truncate">{host}</span>
        </div>
        {og.title && <h2 className="mt-1.5 font-semibold leading-snug group-hover:underline">{og.title}</h2>}
        {og.description && (
          <p className="mt-1 line-clamp-3 text-sm leading-6 text-zinc-600 dark:text-zinc-400">{og.description}</p>
        )}
      </div>
    </a>
  );
}

export function OgCard({ url }: { url: string }) {
  return (
    <Suspense fallback={<CardSkeleton />}>
      <OgCardInner url={url} />
    </Suspense>
  );
}
