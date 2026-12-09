import Link from "next/link";
import { btnCls } from "@/components/ui";

export const metadata = { title: "Sem permissão" };

export default function NoPermission() {
  return (
    <div className="space-y-3 text-center">
      <h2 className="text-lg font-semibold">Acesso não permitido</h2>
      <p className="text-sm text-stone-600 dark:text-stone-400">Seu perfil não tem permissão para esta área. Se precisar, fale com a administração.</p>
      <Link href="/" className={btnCls("primary")}>
        Voltar ao início
      </Link>
    </div>
  );
}
