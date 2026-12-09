import { redirect } from "next/navigation";
import { qs } from "../../../_lib/period";

/** Atalho usado pelo Dashboard. */
export default async function SalesReportRedirect({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  redirect(`/relatorios${qs({ ...(await searchParams), r: "vendas" })}`);
}
