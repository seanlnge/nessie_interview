import Link from "next/link";
import { getCurrentUser } from "../lib/auth";
import { logoutAction } from "../logout/actions";

// Reads the session cookie (request data), so Nav renders this inside
// <Suspense> with <UserMenuFallback /> as the static-shell placeholder.
export async function UserMenu() {
  const user = await getCurrentUser();

  if (!user) {
    return (
      <span className="flex items-center gap-3">
        <Link href="/login" className="hover:underline">
          login
        </Link>
        <span aria-hidden>|</span>
        <Link href="/signup" className="hover:underline">
          signup
        </Link>
      </span>
    );
  }

  return (
    <span className="flex items-center gap-3">
      <Link href={`/user?id=${encodeURIComponent(user.username)}`} className="font-semibold hover:underline">
        {user.username}
      </Link>
      <span aria-hidden>|</span>
      <Link href={`/threads?id=${encodeURIComponent(user.username)}`} className="hover:underline">
        threads
      </Link>
      <span aria-hidden>|</span>
      <form action={logoutAction} className="contents">
        <button type="submit" className="cursor-pointer hover:underline">
          logout
        </button>
      </form>
    </span>
  );
}

// Same footprint as the logged-out links but invisible, so the nav doesn't
// shift much or flash "login" at signed-in users while the session resolves.
export function UserMenuFallback() {
  return (
    <span aria-hidden className="invisible flex items-center gap-3">
      <span>login</span>
      <span>|</span>
      <span>signup</span>
    </span>
  );
}
