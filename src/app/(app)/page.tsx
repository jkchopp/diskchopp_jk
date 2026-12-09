import { redirect } from "next/navigation";
import { NAV } from "@/components/shell/nav";
import { requirePageCtx } from "@/server/auth/current";

/** Início: primeira área permitida ao perfil (logística vai direto à agenda do dia). */
export default async function Home() {
  const { user } = await requirePageCtx();
  if (!user.permissions.includes("dashboard.view") && user.permissions.includes("agenda.execute")) redirect("/agenda/motorista");
  const first = NAV.find((n) => n.perms.some((p) => user.permissions.includes(p)));
  redirect(first?.href ?? "/sem-permissao");
}
