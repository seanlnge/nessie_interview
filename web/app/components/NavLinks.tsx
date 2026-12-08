"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/foryou", label: "for you" },
  { href: "/new", label: "new" },
  { href: "/past", label: "past" },
  { href: "/comments", label: "comments" },
  { href: "/show", label: "show" },
  { href: "/ask", label: "ask" },
  { href: "/jobs", label: "jobs" },
];

export function NavLinks({ active }: { active?: string | null }) {
  return LINKS.map(({ href, label }, i) => (
    <span key={href} className="flex items-center gap-3">
      {i > 0 && <span aria-hidden>|</span>}
      <Link
        href={href}
        className={active === href ? "font-semibold text-white" : "hover:underline"}
      >
        {label}
      </Link>
    </span>
  ));
}

// usePathname is request data, so this must render inside <Suspense>
// (cacheComponents); Nav passes the un-highlighted links as the fallback.
export function ActiveNavLinks() {
  return <NavLinks active={usePathname()} />;
}
