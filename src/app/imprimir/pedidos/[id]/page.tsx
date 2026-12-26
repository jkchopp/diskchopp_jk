import { notFound } from "next/navigation";
import { requirePageCtx } from "@/server/auth/current";
import { PrintPdf } from "./print-pdf";

export const metadata = { title: "Imprimir pedido" };

/** Tela só de impressão: abre direto o diálogo de impressão do aparelho com o PDF do pedido. */
export default async function PrintOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePageCtx();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const sp = await searchParams;
  const cor = sp.cor === "pb" ? "pb" : "laranja";
  const vias = sp.vias === "cliente" || sp.vias === "jk" ? sp.vias : "2";
  return <PrintPdf src={`/pedidos/${id}/pdf?cor=${cor}&vias=${vias}`} back={`/pedidos/${id}`} />;
}
