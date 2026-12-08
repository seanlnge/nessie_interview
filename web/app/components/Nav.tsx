"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/new", label: "new" },
  { href: "/past", label: "past" },
  { href: "/comments", label: "comments" },
  { href: "/show", label: "show" },
  { href: "/ask", label: "ask" },
  { href: "/jobs", label: "jobs" },
];

export default function Nav() {
  const pathname = usePathname();

  return (
    <header className="bg-orange-500 text-black">
      <nav className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-x-3 gap-y-1 px-6 py-2 text-sm">
        <Link href="/" className="mr-2 font-bold">
          Hacker News
        </Link>
        {LINKS.map(({ href, label }, i) => (
          <span key={href} className="flex items-center gap-3">
            {i > 0 && <span aria-hidden>|</span>}
            <Link
              href={href}
              className={
                pathname === href ? "font-semibold text-white" : "hover:underline"
              }
            >
              {label}
            </Link>
          </span>
        ))}
      </nav>
    </header>
  );
}
