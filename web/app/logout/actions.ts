"use server";

import { redirect } from "next/navigation";
import { logout } from "../lib/auth";

// Server Action, so it is only reachable via POST (a <form action>): link
// prefetching or a stray GET to /logout can never end a session.
export async function logoutAction() {
  await logout();
  redirect("/");
}
