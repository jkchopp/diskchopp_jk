"use server";

import { redirect } from "next/navigation";
import { getAuthProvider } from "@/server/auth/provider";
import { setMyTheme } from "@/server/services/users";
import { run } from "../_lib/action";

export async function setThemeAction(theme: string) {
  return run((ctx) => setMyTheme(ctx, theme === "dark" ? "dark" : "light"), { revalidate: ["/"] });
}

export async function logoutAction() {
  const p = await getAuthProvider();
  await p.signOut();
  redirect("/login");
}
