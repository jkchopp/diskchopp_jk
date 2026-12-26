import { Card, LinkButton, PageHeader } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { IMPORT_COLUMNS, IMPORT_MAX_ROWS } from "@/domain/customer-import";
import { ImportCustomers } from "./import-customers";

export const metadata = { title: "Importar clientes" };

export default async function ImportCustomersPage({ searchParams }: { searchParams: Promise<{ tipo?: string }> }) {
  await requirePageCtx("customers.edit");
  const sp = await searchParams;
  return (
    <>
      <PageHeader
        title="Importar clientes"
        subtitle="Cadastre vários clientes de uma vez a partir de uma planilha."
        actions={<LinkButton href="/clientes">Voltar</LinkButton>}
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <ImportCustomers defaultKind={sp.tipo === "eventuais" ? "event" : "fixed"} />
        <Card title="Como preparar a planilha">
          <ol className="list-decimal space-y-2 pl-5 text-sm text-stone-600 dark:text-stone-300">
            <li>Baixe o modelo e preencha uma linha por cliente (pode apagar as linhas de exemplo).</li>
            <li>
              Só a coluna <strong>Nome</strong> é obrigatória. A coluna <strong>Tipo</strong> aceita “Ponto fixo” ou “Evento”; se ficar vazia, vale o tipo escolhido ao lado.
            </li>
            <li>
              Envie a planilha do Excel (<strong>.xlsx</strong>) ou um <strong>.csv</strong>. Vale também a planilha exportada de outro sistema: as colunas são reconhecidas pelo nome (ex.: “Nome / Razão social”, “CPF”, “CNPJ”, “WhatsApp”, “Categoria”).
            </li>
            <li>Envie o arquivo, confira a prévia e confirme. Até {IMPORT_MAX_ROWS} clientes por vez.</li>
          </ol>
          <p className="mt-3 text-xs text-stone-500 dark:text-stone-400">
            Clientes com o mesmo CPF/CNPJ (ou, sem documento, mesmo nome e telefone) de um já cadastrado são ignorados.
          </p>
          <details className="mt-3 text-xs text-stone-500 dark:text-stone-400">
            <summary className="cursor-pointer font-medium">Colunas aceitas</summary>
            <p className="mt-1">{IMPORT_COLUMNS.map((c) => c.label).join(" · ")}</p>
          </details>
        </Card>
      </div>
    </>
  );
}
