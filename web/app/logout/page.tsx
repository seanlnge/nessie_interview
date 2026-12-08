import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getCurrentUser } from "../lib/auth";
import { logoutAction } from "./actions";

export const metadata: Metadata = {
  title: "Log out | HN Top Stories",
};

export default function LogoutPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-8 text-sm">
      {/* Reading the session cookie is request data, so it streams in behind
          a boundary (cacheComponents) while the shell stays static. */}
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <LogoutForm />
      </Suspense>
    </main>
  );
}

async function LogoutForm() {
  const user = await getCurrentUser();
  if (!user) redirect("/");

  return (
    <form action={logoutAction} className="flex flex-col items-start gap-3">
      <p>
        Logged in as <span className="font-semibold">{user.username}</span>.
      </p>
      <button
        type="submit"
        className="rounded bg-orange-500 px-3 py-1 font-semibold text-black hover:bg-orange-600"
      >
        Log out
      </button>
    </form>
  );
}
