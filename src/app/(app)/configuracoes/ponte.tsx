import { headers } from "next/headers";
import { ActionForm, ConfirmAction, CopyButton, SelectField, SubmitButton } from "@/components/forms";
import { SearchSelectField } from "@/components/search-select";
import { Alert, Badge, Card, DL, Table, Td } from "@/components/ui";
import { formatDateTimeBR } from "@/domain/dates";
import { formatTaxId } from "@/domain/tax-id";
import type { Ctx } from "@/server/context";
import { ponteStatus } from "@/server/ponte/admin";
import { allCustomerOptions, customerHint } from "@/server/services/customers";
import {
  ponteConferirAction,
  ponteContaAction,
  ponteEnviarAction,
  ponteHistoricoAction,
  ponteReenviarErroAction,
  ponteResolverErrosAction,
  ponteVincularAction,
} from "./ponte-actions";

const TIPO_LABEL: Record<string, string> = {
  "cliente.upsert": "Cliente",
  "titulo.upsert": "Título",
  "titulo.cancelado": "Título cancelado",
  "pagamento.registrado": "Pagamento",
  "pagamento.estornado": "Estorno",
};

const dt = (d: Date | string | null | undefined) => (d ? formatDateTimeBR(new Date(d)) : "—");

export async function PonteFinanceira({ ctx }: { ctx: Ctx }) {
  const [s, clientes] = await Promise.all([ponteStatus(ctx), allCustomerOptions(ctx)]);
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const nosso = host ? `https://${host}` : "";
  const algumAtivo = s.parceiros.some((p) => p.ativo);
  const opcoes = clientes.map((c) => ({ value: c.id, kind: c.kind, label: c.name, hint: [c.kind === "fixed" ? "Ponto fixo" : "Evento", c.document ? formatTaxId(c.document) : "", customerHint(c)].filter(Boolean).join(" · ") }));

  return (
    <div className="space-y-4">
      <Card title="Como funciona">
        <p className="text-sm text-stone-600 dark:text-stone-400">
          O DISK CHOPP é o sistema principal. Todo cliente cadastrado ou alterado aqui (sempre marcado como ponto fixo ou evento) e todo produto com seus preços
          vão na hora para os outros sistemas da JK, que criam ou atualizam o mesmo cadastro lá. Dos pedidos segue só a parte financeira: valor, quanto foi pago,
          o que está em aberto, vencimento e boleto (itens não). Baixas feitas lá (boleto pago, por exemplo) voltam como recebimento aqui, em nome do usuário
          “Ponte financeira”. Uma conferência automática roda todo dia de madrugada.
        </p>
        {nosso ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-stone-500">Endereço do DISK CHOPP para configurar nos outros sistemas:</span>
            <code className="rounded bg-stone-100 px-2 py-0.5 dark:bg-white/10">{nosso}</code>
            <CopyButton value={nosso} />
          </div>
        ) : null}
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        {s.parceiros.map((p) => (
          <Card
            key={p.sigla}
            title={
              <span className="flex items-center gap-2">
                {p.nome}
                {p.ativo ? (p.ultimoErro ? <Badge tone="red">Com falha</Badge> : p.nuncaEnviou ? <Badge tone="yellow">Ainda não enviou</Badge> : <Badge tone="green">Conectado</Badge>) : <Badge tone="gray">Não configurado</Badge>}
              </span>
            }
          >
            {p.ativo ? (
              <>
                <DL
                  items={[
                    ["Aguardando envio", `${p.pendentes} registro(s)`],
                    ["Último envio com sucesso", dt(p.ultimoSucessoEm)],
                    ...(p.ultimoErro ? ([["Última falha", `${p.ultimoErro}${p.proximaTentativaEm ? ` Nova tentativa: ${dt(p.proximaTentativaEm)}.` : ""}`]] as [string, string][]) : []),
                    [
                      "Última conferência",
                      p.ultimaConferencia ? `${dt(p.ultimaConferencia.em)} — ${p.ultimaConferencia.erro ?? `${p.ultimaConferencia.verificados} verificado(s), ${p.ultimaConferencia.divergentes} corrigido(s)`}` : "—",
                    ],
                  ]}
                />
                <div className="mt-3 flex flex-wrap gap-2">
                  <ActionForm action={ponteConferirAction}>
                    <input type="hidden" name="sigla" value={p.sigla} />
                    <SubmitButton variant="secondary" pendingLabel="Conferindo…">
                      Conferir agora
                    </SubmitButton>
                  </ActionForm>
                </div>
              </>
            ) : (
              <p className="text-sm text-stone-600 dark:text-stone-400">
                Para ligar, cadastre na Vercel do DISK CHOPP as variáveis <code>PONTE_URL_{p.sigla.toUpperCase()}</code> (endereço do {p.nome}) e{" "}
                <code>PONTE_SEGREDO_{p.sigla.toUpperCase()}</code> (a mesma senha secreta cadastrada lá).
                {p.temEndereco && !p.temSegredo ? " Falta o segredo (mínimo 16 caracteres)." : ""}
                {!p.temEndereco && p.temSegredo ? " Falta o endereço." : ""}
              </p>
            )}
          </Card>
        ))}
      </div>

      {algumAtivo ? (
        <Card title="Envio">
          <div className="flex flex-wrap gap-2">
            <ActionForm action={ponteEnviarAction}>
              <SubmitButton pendingLabel="Enviando…">Enviar pendências agora</SubmitButton>
            </ActionForm>
            <ConfirmAction
              action={ponteHistoricoAction}
              label="Enviar histórico completo"
              variant="secondary"
              title="Enviar todo o histórico"
              confirmLabel="Enviar"
              description="Coloca na fila todos os produtos com preços, todos os clientes (ponto fixo e evento), todos os pedidos confirmados (pagos e em aberto) e os recebimentos. Use na primeira ligação ou para refazer a sincronização. Os outros sistemas não duplicam nada: cada registro tem um código único."
            />
          </div>
        </Card>
      ) : null}

      <Card title="Conta para baixas vindas de outros sistemas">
        <ActionForm action={ponteContaAction} className="flex flex-wrap items-end gap-2">
          <SelectField
            label="Conta"
            name="accountId"
            defaultValue={s.contaBaixasId ?? ""}
            options={[{ value: "", label: "Automática (conta padrão da forma de pagamento)" }, ...s.contas.map((c) => ({ value: c.id, label: c.name }))]}
            className="min-w-64"
          />
          <SubmitButton variant="secondary">Salvar</SubmitButton>
        </ActionForm>
      </Card>

      <Card title={`Clientes de outros sistemas sem ligação (${s.semVinculo.length})`}>
        {s.semVinculo.length ? (
          <div className="space-y-3">
            <p className="text-sm text-stone-600 dark:text-stone-400">Não foi possível ligar pelo CNPJ/CPF. Escolha o cliente correspondente do DISK CHOPP ou ignore.</p>
            {s.semVinculo.map((v) => (
              <div key={v.id} className="rounded-2xl border border-stone-200 p-3 dark:border-white/[0.06]">
                <div className="mb-2 text-sm">
                  <span className="font-semibold">{v.resumo.nome || "(sem nome)"}</span>
                  <span className="text-stone-500"> · {v.resumo.documento ? formatTaxId(v.resumo.documento) : "sem documento"} · {v.origem === "jkgestao" ? "JK GESTÃO" : "Multi Empresas"}</span>
                  {v.resumo.tipo ? <Badge tone={v.resumo.tipo === "fixed" ? "blue" : "yellow"}>{v.resumo.tipo === "fixed" ? "Ponto fixo" : "Evento"}</Badge> : null}
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <ActionForm action={ponteVincularAction} className="flex min-w-0 flex-1 flex-wrap items-end gap-2">
                    <input type="hidden" name="vinculoId" value={v.id} />
                    <SearchSelectField label="Cliente do DISK CHOPP" name="customerId" required options={v.resumo.tipo ? opcoes.filter((o) => o.kind === v.resumo.tipo) : opcoes} className="min-w-0 flex-1 basis-64" />
                    <SubmitButton variant="secondary">Ligar</SubmitButton>
                  </ActionForm>
                  <ActionForm action={ponteVincularAction}>
                    <input type="hidden" name="vinculoId" value={v.id} />
                    <input type="hidden" name="ignorar" value="1" />
                    <SubmitButton variant="ghost">Ignorar</SubmitButton>
                  </ActionForm>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-stone-500">Nenhum. Clientes com o mesmo CNPJ/CPF são ligados automaticamente.</p>
        )}
      </Card>

      <Card
        title={`Erros (${s.erros.length})`}
        actions={
          s.erros.length ? (
            <ActionForm action={ponteResolverErrosAction}>
              <SubmitButton variant="ghost">Marcar todos como resolvidos</SubmitButton>
            </ActionForm>
          ) : null
        }
      >
        {s.erros.length ? (
          <Table head={["Quando", "Sentido", "Sistema", "Tipo", "Mensagem", ""]}>
            {s.erros.map((e) => (
              <tr key={e.id}>
                <Td>{dt(e.criadoEm)}</Td>
                <Td label="Sentido">{e.sentido === "envio" ? "Envio" : "Recebimento"}</Td>
                <Td label="Sistema">{e.sistema === "jkgestao" ? "JK GESTÃO" : e.sistema === "multiempresas" ? "Multi Empresas" : e.sistema}</Td>
                <Td label="Tipo">{TIPO_LABEL[e.tipo] ?? e.tipo}</Td>
                <Td label="Mensagem">{e.mensagem}</Td>
                <Td>
                  <ActionForm action={ponteReenviarErroAction}>
                    <input type="hidden" name="erroId" value={e.id} />
                    <SubmitButton variant="secondary" pendingLabel="…">
                      {e.sentido === "envio" ? "Reenviar" : "Resolvido"}
                    </SubmitButton>
                  </ActionForm>
                </Td>
              </tr>
            ))}
          </Table>
        ) : (
          <p className="text-sm text-stone-500">Nenhum erro pendente.</p>
        )}
      </Card>

      <Card title="Últimos recebidos">
        {s.recebidos.length ? (
          <Table head={["Quando", "De", "Tipo", "Resultado"]}>
            {s.recebidos.map((r) => (
              <tr key={r.eventoId}>
                <Td>{dt(r.recebidoEm)}</Td>
                <Td label="De">{r.origem === "jkgestao" ? "JK GESTÃO" : r.origem === "multiempresas" ? "Multi Empresas" : r.origem}</Td>
                <Td label="Tipo">{TIPO_LABEL[r.tipo] ?? r.tipo}</Td>
                <Td label="Resultado">
                  <Badge tone={r.resultado === "ok" ? "green" : r.resultado === "erro" ? "red" : "gray"}>{r.resultado === "ok" ? "Aplicado" : r.resultado === "erro" ? "Erro" : "Ignorado"}</Badge>
                  {r.mensagem ? <span className="ml-2 text-xs text-stone-500">{r.mensagem}</span> : null}
                </Td>
              </tr>
            ))}
          </Table>
        ) : (
          <p className="text-sm text-stone-500">Nada recebido ainda.</p>
        )}
      </Card>
      {!algumAtivo ? <Alert tone="blue">Nenhum sistema ligado ainda. Assim que as variáveis forem cadastradas na Vercel e o sistema republicado, os cartões acima mostram a conexão.</Alert> : null}
    </div>
  );
}
