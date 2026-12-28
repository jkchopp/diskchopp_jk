"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { Alert, Badge, btnCls, Card, Table, Td } from "@/components/ui";
import { SearchSelect } from "@/components/search-select";
import { formatDateBR } from "@/domain/dates";
import { formatBRL } from "@/domain/money";
import { isCombined, normName } from "@/domain/order-import";
import { parseCsv } from "@/domain/customer-import";
import { readXlsxSheets, type XlsxSheet } from "@/domain/xlsx";
import type { OrderImportCustomer, OrderImportResult } from "@/server/services/order-import";
import { importOrdersAction } from "../actions";

const RESULT: Record<string, { label: string; tone: string }> = {
  create: { label: "Será importado", tone: "green" },
  exists: { label: "Já importado", tone: "gray" },
  error: { label: "Erro", tone: "red" },
};

const HOW: Record<OrderImportCustomer["how"], { label: string; tone: string }> = {
  ambiguous: { label: "Vários cadastros com esse nome", tone: "yellow" },
  similar: { label: "Nome parecido", tone: "yellow" },
  none: { label: "Sem cadastro", tone: "blue" },
  partial: { label: "Encontrado pelo nome parcial", tone: "green" },
  chosen: { label: "Escolhido por você", tone: "green" },
  new: { label: "Novo cadastro", tone: "blue" },
  exact: { label: "Encontrado", tone: "green" },
};

/** Abas usadas na importação (a aba "Resumo" e outras ficam de fora do envio). */
const wanted = (name: string) => /^(pedido|iten|servic|pagament)/.test(normName(name).replace(/\s/g, ""));

export function ImportOrders() {
  const [fileName, setFileName] = useState("");
  const [sheets, setSheets] = useState<XlsxSheet[] | null>(null);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<OrderImportResult | null>(null);
  const [done, setDone] = useState<OrderImportResult | null>(null);
  const [pending, start] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const router = useRouter();

  function reset() {
    setSheets(null);
    setPreview(null);
    setDone(null);
    setChoices({});
    setError("");
    setFileName("");
    if (fileRef.current) fileRef.current.value = "";
  }

  function check(list: XlsxSheet[], ch: Record<string, string>) {
    start(async () => {
      const res = await importOrdersAction({ dryRun: true, sheets: list, customerChoices: ch });
      if (res.ok) {
        setPreview(res.data as OrderImportResult);
        setError("");
      } else setError(res.error);
    });
  }

  async function onFile(file: File | undefined) {
    setPreview(null);
    setDone(null);
    setError("");
    setSheets(null);
    setChoices({});
    if (!file) return;
    setFileName(file.name);
    if (!/\.(xlsx|csv)$/i.test(file.name)) {
      setError("Envie a planilha em .xlsx (Excel) ou .csv. No Excel, use “Salvar como” → Pasta de Trabalho do Excel (.xlsx).");
      return;
    }
    if (file.size > 10_000_000) {
      setError("Arquivo grande demais (máximo 10 MB). Exporte os pedidos em partes (por mês, por exemplo).");
      return;
    }
    if (/\.csv$/i.test(file.name)) {
      // CSV de itens com os dados do pedido em cada linha (ex.: "Pedidos ... - Itens.csv").
      const rows = parseCsv((await file.text()).replace(/^\uFEFF/, "")).filter((r, i) => i === 0 || r.some((c) => c.trim()));
      const sheet = { name: "Itens", rows };
      if (!isCombined(sheet)) {
        setError("O CSV precisa ter as colunas Pedido, Cliente, Status do pedido e Produto.");
        return;
      }
      setSheets([sheet]);
      check([sheet], {});
      return;
    }
    let list: XlsxSheet[];
    try {
      list = (await readXlsxSheets(await file.arrayBuffer())).filter((s) => wanted(s.name));
    } catch {
      setError("Não foi possível ler a planilha. Confira se o arquivo não está corrompido ou protegido por senha.");
      return;
    }
    if (!list.some((s) => /^pedido/.test(normName(s.name)))) {
      setError("A planilha não tem a aba “Pedidos”. Envie a exportação completa do Base44.");
      return;
    }
    // Envia só as colunas preenchidas (linhas vazias no fim da planilha não contam).
    list = list.map((s) => ({ name: s.name, rows: s.rows.filter((r, i) => i === 0 || r.some((c) => c.trim())) }));
    setSheets(list);
    check(list, {});
  }

  function choose(client: string, value: string) {
    const next = { ...choices, [client]: value };
    setChoices(next);
    if (sheets) check(sheets, next);
  }

  function confirm() {
    if (!sheets) return;
    start(async () => {
      const res = await importOrdersAction({ dryRun: false, sheets, customerChoices: choices });
      if (res.ok) {
        setDone(res.data as OrderImportResult);
        setPreview(null);
        router.refresh();
      } else setError(res.error);
    });
  }

  if (done) {
    return (
      <Card title="Importação concluída">
        <Alert tone="green">
          {done.created === 1 ? "1 pedido importado." : `${done.created} pedidos importados.`}
          {done.existing ? ` ${done.existing} já importado(s) antes ficaram como estavam.` : ""}
          {done.errors ? ` ${done.errors} com erro não importado(s).` : ""}
        </Alert>
        <Totals result={done} />
        <RowsTable result={done} onlyProblems />
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href="/pedidos" className={btnCls("primary")}>
            Ver pedidos
          </Link>
          <button type="button" className={btnCls("secondary")} onClick={reset}>
            Importar outra planilha
          </button>
        </div>
      </Card>
    );
  }

  const toCreate = preview ? preview.rows.filter((r) => r.result === "create").length : 0;
  return (
    <Card title="Planilha do Base44">
      <div className="space-y-4">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Planilha (.xlsx ou .csv)</span>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={pending}
            onChange={(e) => onFile(e.target.files?.[0])}
            className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-stone-100 file:px-3 file:py-2 file:text-sm file:font-medium hover:file:bg-stone-200 dark:file:bg-white/10 dark:file:text-stone-100"
          />
        </label>
        {error ? <Alert tone="red">{error}</Alert> : null}
        {pending && !preview ? <p className="text-sm text-stone-500">Conferindo {fileName}…</p> : null}
        {preview ? (
          <>
            <div className="flex flex-wrap gap-2 text-sm">
              <Badge tone="green">{toCreate} para importar</Badge>
              {preview.existing ? <Badge tone="gray">{preview.existing} já importado(s)</Badge> : null}
              {preview.errors ? <Badge tone="red">{preview.errors} com erro</Badge> : null}
              <Badge tone="green">{preview.matchedCustomers} cliente(s) encontrados</Badge>
              {preview.customers.length ? <Badge tone="yellow">{preview.customers.length} cliente(s) para conferir</Badge> : null}
            </div>
            <Totals result={preview} />
            {preview.customers.length ? (
              <CustomerChoices result={preview} choices={choices} disabled={pending} onChoose={choose} />
            ) : null}
            <Creations result={preview} />
            {preview.warnings.map((w) => (
              <Alert key={w} tone="yellow">
                {w}
              </Alert>
            ))}
            <RowsTable result={preview} />
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btnCls("primary")} disabled={pending || !toCreate} onClick={confirm}>
                {pending ? "Aguarde…" : !toCreate ? "Nada novo para importar" : toCreate === 1 ? "Importar 1 pedido" : `Importar ${toCreate} pedidos`}
              </button>
              <button type="button" className={btnCls("secondary")} disabled={pending} onClick={reset}>
                Cancelar
              </button>
            </div>
          </>
        ) : null}
      </div>
    </Card>
  );
}

function Totals({ result }: { result: OrderImportResult }) {
  const t = result.totals;
  const items = [
    { label: "Pedidos", value: String(t.orders), note: t.cancelled ? `${t.cancelled} cancelado${t.cancelled > 1 ? "s" : ""}` : "" },
    { label: "Valor líquido", value: formatBRL(t.dueCents) },
    { label: "Já pago", value: formatBRL(t.paidCents) },
    { label: "Pendente", value: formatBRL(t.pendingCents) },
  ];
  return (
    <div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {items.map((i) => (
          <div key={i.label} className="rounded-xl border border-stone-200 px-3 py-2 dark:border-white/10">
            <div className="text-xs text-stone-500 dark:text-stone-400">{i.label}</div>
            <div className="font-semibold tabular-nums">{i.value}</div>
            {"note" in i && i.note ? <div className="text-xs text-stone-500 dark:text-stone-400">{i.note}</div> : null}
          </div>
        ))}
      </div>
      {result.dryRun ? <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">Confira com a aba “Resumo” do Base44 (valores sem os pedidos cancelados e sem os já importados).</p> : null}
    </div>
  );
}

function CustomerChoices({ result, choices, disabled, onChoose }: { result: OrderImportResult; choices: Record<string, string>; disabled: boolean; onChoose: (client: string, value: string) => void }) {
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Clientes para conferir</h3>
      <p className="text-xs text-stone-500 dark:text-stone-400">
        Os demais clientes foram encontrados pelo nome. Confira estes e escolha o cadastro certo, ou deixe “Criar novo cliente”.
      </p>
      <ul className="divide-y divide-stone-200 rounded-xl border border-stone-200 dark:divide-white/10 dark:border-white/10">
        {result.customers.map((c) => {
          const value = choices[c.client] ?? c.customerId ?? "new";
          const suggested = new Set(c.candidates.map((x) => x.id));
          return (
            <li key={c.client} className="space-y-2 px-3 py-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium">{c.client}</span>
                <span className="text-xs text-stone-500 dark:text-stone-400">{c.orders === 1 ? "1 pedido" : `${c.orders} pedidos`}</span>
                <Badge tone={HOW[c.how].tone}>{HOW[c.how].label}</Badge>
              </div>
              <SearchSelect
                value={value}
                disabled={disabled}
                onChange={(v) => onChoose(c.client, v)}
                ariaLabel={`Cadastro para ${c.client}`}
                searchPlaceholder="Pesquisar cliente pelo nome, cidade ou telefone"
                options={[
                  { value: "new", label: `Criar novo cliente “${c.client}”` },
                  ...c.candidates.map((x) => ({ ...splitLabel(x.label, x.id), group: "Sugestões" })),
                  ...result.customerOptions.filter((o) => !suggested.has(o.id)).map((o) => ({ ...splitLabel(o.label, o.id), group: "Todos os clientes" })),
                ]}
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** "Nome — razão · cidade · fone" vira nome em destaque e o resto como detalhe. */
function splitLabel(label: string, value: string) {
  const i = label.indexOf(" — ");
  return i < 0 ? { value, label } : { value, label: label.slice(0, i), hint: label.slice(i + 3) };
}

function Creations({ result }: { result: OrderImportResult }) {
  const list = [
    { label: "Clientes novos", items: result.newCustomers },
    { label: "Produtos só do histórico (criados desativados: não aparecem no catálogo nem no pedido)", items: result.newProducts },
    { label: "Serviços novos", items: result.newServices },
    { label: "Itens avulsos (entram como acréscimo do pedido)", items: result.loose },
  ].filter((x) => x.items.length);
  if (!list.length) return null;
  return (
    <div className="space-y-1 rounded-xl bg-stone-50 px-3 py-2 text-sm dark:bg-white/[0.04]">
      <p className="text-xs font-semibold text-stone-600 dark:text-stone-300">Serão cadastrados automaticamente</p>
      {list.map((x) => (
        <p key={x.label}>
          <span className="font-medium">{x.label}:</span> <span className="text-stone-600 dark:text-stone-300">{x.items.join(", ")}</span>
        </p>
      ))}
    </div>
  );
}

function RowsTable({ result, onlyProblems }: { result: OrderImportResult; onlyProblems?: boolean }) {
  const list = onlyProblems ? result.rows.filter((r) => r.result === "error") : result.rows;
  if (!list.length) return null;
  const shown = list.slice(0, 300);
  return (
    <div className="mt-3 space-y-2">
      <div className="max-h-[32rem] overflow-y-auto">
        <Table head={["Pedido", "Data", "Cliente", "Status", "Valor", "Pago", "Situação"]}>
          {shown.map((r, i) => (
            <tr key={`${r.code}-${i}`}>
              <Td className="whitespace-nowrap font-medium">{r.code || `Linha ${r.line}`}</Td>
              <Td className="whitespace-nowrap">{r.date ? formatDateBR(r.date) : "—"}</Td>
              <Td className="min-w-40">
                <div>{r.customer || r.client || "—"}</div>
                {r.client && r.customer && normName(r.client) !== normName(r.customer) ? <div className="text-xs text-stone-500 dark:text-stone-400">Base44: {r.client}</div> : null}
              </Td>
              <Td className="whitespace-nowrap">{r.status}</Td>
              <Td num>{formatBRL(r.dueCents)}</Td>
              <Td num>{formatBRL(r.paidCents)}</Td>
              <Td className="min-w-44">
                <div>
                  <Badge tone={RESULT[r.result].tone}>{RESULT[r.result].label}</Badge>
                  {r.message ? <div className="mt-1 text-xs text-stone-500 dark:text-stone-400">{r.message}</div> : null}
                </div>
              </Td>
            </tr>
          ))}
        </Table>
      </div>
      {list.length > shown.length ? <p className="text-xs text-stone-500">Mostrando {shown.length} de {list.length} pedidos.</p> : null}
    </div>
  );
}
