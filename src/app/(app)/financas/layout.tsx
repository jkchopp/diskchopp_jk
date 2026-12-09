import { requirePageCtx } from "@/server/auth/current";
import { FinanceNav } from "./nav";

export default async function FinanceLayout({ children }: { children: React.ReactNode }) {
  await requirePageCtx("finance.view");
  return (
    <>
      <FinanceNav />
      {children}
    </>
  );
}
