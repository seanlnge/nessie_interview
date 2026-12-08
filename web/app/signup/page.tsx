import { redirect } from "next/navigation";
import { Suspense } from "react";
import AuthForm from "../components/AuthForm";
import { getCurrentUser } from "../lib/auth";
import { signupAction } from "../lib/authActions";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// Reads the session cookie and searchParams (request data), so with
// cacheComponents it must render inside <Suspense>; the heading stays in
// the static shell.
async function Form({ searchParams }: { searchParams: SearchParams }) {
  if (await getCurrentUser()) redirect("/");
  const next = (await searchParams).next;
  return <AuthForm action={signupAction} mode="signup" next={typeof next === "string" ? next : undefined} />;
}

export default function Page({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-8 font-sans">
      <h1 className="mb-4 text-2xl font-semibold">Create Account</h1>
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <Form searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
