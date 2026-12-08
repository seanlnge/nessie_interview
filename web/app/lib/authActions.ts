"use server";

import { redirect } from "next/navigation";
import { login, signup } from "./auth";

export type AuthFormState = { error: string | null; username: string };

// Only same-origin relative paths: must start with "/" but not "//" or "/\"
// (both of which browsers treat as protocol-relative URLs).
function safeNext(value: FormDataEntryValue | null): string {
  if (typeof value !== "string") return "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return "/";
  return value;
}

async function run(
  fn: typeof login,
  formData: FormData,
): Promise<AuthFormState> {
  const username = String(formData.get("username") ?? "");
  const password = String(formData.get("password") ?? "");
  const result = await fn(username, password);
  if (!result.ok) return { error: result.error, username };
  // redirect() throws, so it must stay outside any try/catch.
  redirect(safeNext(formData.get("next")));
}

export async function loginAction(_prev: AuthFormState, formData: FormData) {
  return run(login, formData);
}

export async function signupAction(_prev: AuthFormState, formData: FormData) {
  return run(signup, formData);
}
