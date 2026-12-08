"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { AuthFormState } from "../lib/authActions";

type Action = (prev: AuthFormState, formData: FormData) => Promise<AuthFormState>;

export default function AuthForm({
  action,
  mode,
  next,
}: {
  action: Action;
  mode: "login" | "signup";
  next?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {
    error: null,
    username: "",
  });
  const isSignup = mode === "signup";
  const qs = next ? `?next=${encodeURIComponent(next)}` : "";
  const input =
    "w-full rounded border border-zinc-300 bg-transparent px-2 py-1 dark:border-zinc-700";

  return (
    <form action={formAction} className="flex max-w-xs flex-col gap-3 text-sm">
      {next && <input type="hidden" name="next" value={next} />}
      <label className="flex flex-col gap-1">
        <span>username</span>
        <input
          // React resets uncontrolled forms after an action; keying on the
          // returned username re-applies it as the default after an error.
          key={state.username}
          name="username"
          type="text"
          autoComplete="username"
          required
          defaultValue={state.username}
          className={input}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span>password</span>
        <input
          name="password"
          type="password"
          autoComplete={isSignup ? "new-password" : "current-password"}
          required
          className={input}
        />
      </label>
      {state.error && (
        <p role="alert" aria-live="polite" className="text-red-600">
          {state.error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="self-start rounded bg-orange-500 px-3 py-1 font-semibold text-black disabled:opacity-50"
      >
        {isSignup ? "create account" : "login"}
      </button>
      <p className="text-zinc-500">
        {isSignup ? (
          <>
            Already have an account?{" "}
            <Link href={`/login${qs}`} className="underline">
              Log in
            </Link>
          </>
        ) : (
          <>
            No account?{" "}
            <Link href={`/signup${qs}`} className="underline">
              Sign up
            </Link>
          </>
        )}
      </p>
    </form>
  );
}
