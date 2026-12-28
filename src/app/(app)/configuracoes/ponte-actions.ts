"use server";

import type { ActionResult } from "@/server/errors";
import { ponteConferirAgora, ponteEnviarAgora, ponteEnviarHistorico, ponteReenviarErro, ponteResolverErros, ponteSalvarConta, ponteVincularCliente } from "@/server/ponte/admin";
import { fd, run } from "../../_lib/action";

type Prev = ActionResult<unknown> | null;
const R = ["/configuracoes"];

function resumo(r: { destino: string; enviados: number; recusados: number; erro?: string }[]) {
  if (!r.length) return "Nenhum sistema configurado para envio.";
  return r.map((x) => (x.erro ? `${x.destino}: ${x.erro}` : `${x.destino}: ${x.enviados} enviado(s)${x.recusados ? `, ${x.recusados} recusado(s)` : ""}`)).join(" · ");
}

export async function ponteEnviarAction() {
  let msg = "";
  const r = await run(async (ctx) => {
    msg = resumo(await ponteEnviarAgora(ctx));
  }, { revalidate: R });
  return r.ok ? { ...r, message: msg } : r;
}

export async function ponteConferirAction(_: Prev, form: FormData) {
  let msg = "";
  const r = await run(async (ctx) => {
    const c = await ponteConferirAgora(ctx, fd(form).str("sigla"));
    msg = c.erro ?? `Conferidos ${c.verificados} título(s); ${c.divergentes} reenviado(s).`;
  }, { revalidate: R });
  return r.ok ? { ...r, message: msg } : r;
}

export async function ponteHistoricoAction() {
  let msg = "";
  const r = await run(async (ctx) => {
    const h = await ponteEnviarHistorico(ctx);
    msg = `Na fila: ${h.produtos} produto(s), ${h.clientes} cliente(s), ${h.titulos} pedido(s), ${h.pagamentos} recebimento(s). ${resumo(h.envio)}`;
  }, { revalidate: R });
  return r.ok ? { ...r, message: msg } : r;
}

export async function ponteReenviarErroAction(_: Prev, form: FormData) {
  return run((ctx) => ponteReenviarErro(ctx, Number(fd(form).str("erroId"))), { revalidate: R, message: "Reenviado." });
}

export async function ponteResolverErrosAction() {
  return run((ctx) => ponteResolverErros(ctx), { revalidate: R, message: "Erros marcados como resolvidos." });
}

export async function ponteContaAction(_: Prev, form: FormData) {
  return run((ctx) => ponteSalvarConta(ctx, { accountId: fd(form).opt("accountId") }), { revalidate: R, message: "Conta salva." });
}

export async function ponteVincularAction(_: Prev, form: FormData) {
  const f = fd(form);
  const ignorar = f.str("ignorar") === "1";
  return run((ctx) => ponteVincularCliente(ctx, { vinculoId: f.str("vinculoId"), customerId: ignorar ? null : f.opt("customerId"), ignorar }), {
    revalidate: R,
    message: ignorar ? "Cliente ignorado." : "Cliente ligado.",
  });
}
