"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { Alert, Badge, btnCls, Card, inputCls, Table, Td } from "@/components/ui";
import { formatTaxId } from "@/domain/tax-id";
import { decodeCsv, importTemplateCsv, readImport, readImportTable, type ImportRow } from "@/domain/customer-import";
import { readXlsx } from "@/domain/xlsx";
import type { ImportResult } from "@/server/services/customers";
import { importCustomersAction } from "../actions";

type Kind = "fixed" | "event";

const STATUS: Record<string, { label: string; tone: string }> = {
  ok: { label: "Será criado", tone: "green" },
  duplicate: { label: "Já cadastrado", tone: "yellow" },
  error: { label: "Erro", tone: "red" },
};

export function ImportCustomers({ defaultKind }: { defaultKind: Kind }) {
  const [kind, setKind] = useState<Kind>(defaultKind);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [done, setDone] = useState<ImportResult | null>(null);
  const [pending, start] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const router = useRouter();

  function reset() {
    setRows(null);
    setPreview(null);
    setDone(null);
    setNotes([]);
    setError("");
    setFileName("");
    if (fileRef.current) fileRef.current.value = "";
  }

  function check(list: ImportRow[], k: Kind) {
    start(async () => {
      const res = await importCustomersAction({ defaultKind: k, dryRun: true, rows: list });
      if (res.ok) setPreview(res.data as ImportResult);
      else setError(res.error);
    });
  }

  async function onFile(file: File | undefined) {
    setPreview(null);
    setDone(null);
    setError("");
    setNotes([]);
    setRows(null);
    if (!file) return;
    setFileName(file.name);
    if (/\.(xls|ods|numbers)$/i.test(file.name)) {
      setError("Formato não suportado. Envie a planilha em .xlsx (Excel atual) ou .csv. No Excel, use “Salvar como” → Pasta de Trabalho do Excel (.xlsx).");
      return;
    }
    if (file.size > 5_000_000) {
      setError("Arquivo grande demais (máximo 5 MB). Divida a planilha em partes.");
      return;
    }
    const buf = await file.arrayBuffer();
    const isXlsx = /\.xlsx$/i.test(file.name) || new Uint8Array(buf.slice(0, 2)).join() === "80,75";
    let parsed;
    try {
      parsed = isXlsx ? readImportTable(await readXlsx(buf)) : readImport(decodeCsv(buf));
    } catch {
      setError("Não foi possível ler a planilha. Confira se o arquivo não está corrompido ou protegido por senha, ou salve como .csv e envie de novo.");
      return;
    }
    if (parsed.error) {
      setError(parsed.error);
      return;
    }
    const n: string[] = [];
    if (parsed.ignoredColumns.length) n.push(`Colunas ignoradas (nome não reconhecido): ${parsed.ignoredColumns.join(", ")}.`);
    if (parsed.badKinds.length)
      n.push(`Categoria não reconhecida em ${parsed.badKinds.length} linha(s) (ex.: linha ${parsed.badKinds[0].line}, “${parsed.badKinds[0].value}”): será usado o tipo padrão e a categoria fica anotada nas observações.`);
    setNotes(n);
    setRows(parsed.rows);
    check(parsed.rows, kind);
  }

  function confirm() {
    if (!rows) return;
    start(async () => {
      const res = await importCustomersAction({ defaultKind: kind, dryRun: false, rows });
      if (res.ok) {
        setDone(res.data as ImportResult);
        setPreview(null);
        router.refresh();
      } else setError(res.error);
    });
  }

  function downloadTemplate() {
    const url = URL.createObjectURL(new Blob([importTemplateCsv()], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "modelo-importacao-clientes.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  if (done) {
    return (
      <Card title="Importação concluída">
        <Alert tone="green">
          {done.created === 1 ? "1 cliente criado." : `${done.created} clientes criados.`}
          {done.duplicates ? ` ${done.duplicates} já cadastrado(s) ignorado(s).` : ""}
          {done.errors ? ` ${done.errors} linha(s) com erro não importada(s).` : ""}
        </Alert>
        <ResultTable result={done} onlyProblems />
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href={kind === "event" ? "/clientes?tab=eventuais" : "/clientes"} className={btnCls("primary")}>
            Ver clientes
          </Link>
          <button type="button" className={btnCls("secondary")} onClick={reset}>
            Importar outra planilha
          </button>
        </div>
      </Card>
    );
  }

  return (
    <Card title="Planilha">
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="block min-w-44 flex-1 text-sm">
            <span className="mb-1 block font-medium">Tipo padrão</span>
            <select
              className={inputCls}
              value={kind}
              disabled={pending}
              onChange={(e) => {
                const k = e.target.value as Kind;
                setKind(k);
                if (rows) check(rows, k);
              }}
            >
              <option value="fixed">Ponto fixo</option>
              <option value="event">Cliente eventual</option>
            </select>
          </label>
          <button type="button" className={btnCls("secondary")} onClick={downloadTemplate}>
            Baixar modelo (CSV)
          </button>
        </div>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Planilha (.xlsx ou .csv)</span>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.csv,text/csv,.txt,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={pending}
            onChange={(e) => onFile(e.target.files?.[0])}
            className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-stone-100 file:px-3 file:py-2 file:text-sm file:font-medium hover:file:bg-stone-200 dark:file:bg-white/10 dark:file:text-stone-100"
          />
        </label>
        {error ? <Alert tone="red">{error}</Alert> : null}
        {notes.map((n) => (
          <Alert key={n} tone="yellow">
            {n}
          </Alert>
        ))}
        {pending && !preview ? <p className="text-sm text-stone-500">Conferindo {fileName}…</p> : null}
        {preview ? (
          <>
            <div className="flex flex-wrap gap-2 text-sm">
              <Badge tone="green">{preview.created} para criar</Badge>
              {preview.duplicates ? <Badge tone="yellow">{preview.duplicates} já cadastrado(s)</Badge> : null}
              {preview.errors ? <Badge tone="red">{preview.errors} com erro</Badge> : null}
            </div>
            <ResultTable result={preview} />
            {preview.errors ? <p className="text-xs text-stone-500 dark:text-stone-400">Linhas com erro não são importadas. Corrija a planilha e envie de novo, ou importe só as linhas corretas.</p> : null}
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btnCls("primary")} disabled={pending || !preview.created} onClick={confirm}>
                {pending ? "Importando…" : !preview.created ? "Nada novo para importar" : preview.created === 1 ? "Importar 1 cliente" : `Importar ${preview.created} clientes`}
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

function ResultTable({ result, onlyProblems }: { result: ImportResult; onlyProblems?: boolean }) {
  const list = onlyProblems ? result.rows.filter((r) => r.status !== "ok") : result.rows;
  if (!list.length) return null;
  const shown = list.slice(0, 300);
  return (
    <div className="mt-3 space-y-2">
      <div className="max-h-[28rem] overflow-y-auto">
        <Table head={["Linha", "Nome", "CPF/CNPJ", "Cidade", "Situação"]}>
          {shown.map((r) => (
            <tr key={r.line}>
              <Td num>{r.line}</Td>
              <Td className="min-w-40">{r.name || "—"}</Td>
              <Td className="whitespace-nowrap">{r.document ? formatTaxId(r.document) : "—"}</Td>
              <Td className="min-w-28">{r.city || "—"}</Td>
              <Td className="min-w-44">
                <div>
                  <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                  {r.message ? <div className="mt-1 text-xs text-stone-500 dark:text-stone-400">{r.message}</div> : null}
                </div>
              </Td>
            </tr>
          ))}
        </Table>
      </div>
      {list.length > shown.length ? <p className="text-xs text-stone-500">Mostrando {shown.length} de {list.length} linhas.</p> : null}
    </div>
  );
}
