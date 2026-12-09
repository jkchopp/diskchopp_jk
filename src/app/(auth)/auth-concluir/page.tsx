import { redirect } from "next/navigation";
import { authProviderKind } from "@/server/auth/provider";
import { FinishLink } from "./finish-link";

export const metadata = { title: "Validando link" };

/** Conclui links do Supabase no fluxo implícito (tokens no fragmento #). */
export default async function FinishAuthPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (authProviderKind() !== "supabase") redirect("/login");
  const { next } = await searchParams;
  const dest = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  return (
    <FinishLink
      next={dest}
      supabaseUrl={process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""}
      publishableKey={process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ""}
    />
  );
}
