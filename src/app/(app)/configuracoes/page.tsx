import type { Metadata } from "next";
import { cnpjModeInfo } from "@/server/services/cnpj";
import type { RegistryInfo } from "@/domain/registry";
import { formatDateTimeBR } from "@/domain/dates";
import { centsToInput } from "@/domain/money";
import { ConfirmAction } from "@/components/forms";
import { InstallApp } from "@/components/pwa/install-app";
import { Badge, Card, PageHeader, Pagination, Table, Tabs, Td } from "@/components/ui";
import { requirePageCtx } from "@/server/auth/current";
import { can, type Ctx } from "@/server/context";
import { auditTrail } from "@/server/services/metrics";
import { getSettings, listAccounts, listCategories, listRoles } from "@/server/services/settings";
import { listUsers } from "@/server/services/users";
import { resetMfaAction, setUserStatusAction } from "./actions";
import { PonteFinanceira } from "./ponte";
import { AccountForm, CategoryForm, ResetAccess, RoleForm, SettingsForm, UserForm } from "./forms";

export const metadata: Metadata = { title: "Configurações" };

const bpsToInput = (b: number | null | undefined) => (b === null || b === undefined ? "" : (b / 100).toFixed(2).replace(".", ","));
const mapToText = (m: Record<string, number>) =>
  Object.entries(m)
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([k, v]) => `${k}=${bpsToInput(v)}`)
    .join("\n");

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string; page?: string; acao?: string }> }) {
  const ctx = await requirePageCtx(["settings.view", "users.admin", "audit.view"]);
  const sp = await searchParams;
  const tabs = [
    ...(can(ctx, "settings.view") ? [{ key: "empresa", label: "Empresa e regras" }] : []),
    ...(can(ctx, "finance.view") ? [{ key: "contas", label: "Contas e categorias" }] : []),
    ...(can(ctx, "users.admin") ? [{ key: "usuarios", label: "Usuários" }, { key: "perfis", label: "Perfis e permissões" }] : []),
    ...(can(ctx, "audit.view") ? [{ key: "auditoria", label: "Auditoria" }] : []),
    ...(can(ctx, "settings.edit") ? [{ key: "ponte", label: "Ponte financeira" }] : []),
  ];
  const tab = tabs.find((t) => t.key === sp.tab)?.key ?? tabs[0]?.key;
  return (
    <>
      <PageHeader title="Configurações" subtitle="Alterações são registradas na auditoria com usuário, data e valores anteriores." />
      <Card title="Aplicativo no celular e tablet" className="mb-4">
        <p className="mb-3 text-sm text-stone-600 dark:text-stone-400">
          Instale o DISK CHOPP na tela inicial para abrir em tela cheia. Os dados continuam no servidor: sem internet, nada é salvo nem exibido.
        </p>
        <InstallApp variant="settings" />
      </Card>
      <Tabs base="/configuracoes" current={tab} tabs={tabs} />
      {tab === "empresa" ? <Company ctx={ctx} /> : null}
      {tab === "contas" ? <Accounts ctx={ctx} /> : null}
      {tab === "usuarios" ? <Users ctx={ctx} /> : null}
      {tab === "perfis" ? <Roles ctx={ctx} /> : null}
      {tab === "auditoria" ? <Audit ctx={ctx} page={Number(sp.page) || 1} action={sp.acao} /> : null}
      {tab === "ponte" ? <PonteFinanceira ctx={ctx} /> : null}
    </>
  );
}

async function Company({ ctx }: { ctx: Ctx }) {
  const s = await getSettings(ctx);
  const cp = s.creditPolicy;
  const rp = s.routePrefs;
  const crm = s.crmPrefs;
  return (
    <SettingsForm
      editable={can(ctx, "settings.edit")}
      cnpj={{
        mode: cnpjModeInfo().mode,
        perms: { lookup: can(ctx, "settings.edit"), paid: can(ctx, "settings.edit") && can(ctx, "customers.registry_paid"), updateExisting: false },
        canSeeCredit: can(ctx, "users.admin") && can(ctx, "settings.edit"),
      }}
      s={{
        legalName: s.legalName,
        tradeName: s.tradeName,
        document: s.document ?? "",
        address: s.address ?? "",
        city: s.city ?? "",
        state: s.state ?? "",
        zip: s.zip ?? "",
        phone: s.phone ?? "",
        email: s.email ?? "",
        website: s.website ?? "",
        pixKey: s.pixKey ?? "",
        pixKeyType: s.pixKeyType ?? "cnpj",
        minMargin: bpsToInput(s.minMarginBps),
        boletoDefaultDays: s.boletoDefaultDays,
        containersEnabled: s.containersEnabled,
        allowNegativeStock: s.allowNegativeStock,
        threshold: centsToInput(cp.thresholdCents),
        maxInstallmentsBelow: cp.maxInstallmentsBelow,
        maxInstallmentsAbove: cp.maxInstallmentsAbove,
        maxInstallments: cp.maxInstallments,
        interest: mapToText(cp.interestBps),
        creditFees: mapToText(cp.creditFeeBps),
        debitFee: bpsToInput(cp.debitFeeBps),
        settlementDaysCredit: cp.settlementDaysCredit,
        settlementDaysDebit: cp.settlementDaysDebit,
        startAddress: rp.startAddress,
        startLat: String(rp.startLat),
        startLng: String(rp.startLng),
        startTime: rp.startTime,
        speedKmh: String(rp.speedKmh),
        defaultServiceMinutes: rp.defaultServiceMinutes,
        contactWeekdays: crm.contactWeekdays,
        orderCutoffWeekday: crm.orderCutoffWeekday,
        orderCutoffTime: crm.orderCutoffTime,
        routeWeekday: crm.routeWeekday,
        registry: (s.registry ?? null) as RegistryInfo | null,
        logoData: s.logoData,
      }}
    />
  );
}

async function Accounts({ ctx }: { ctx: Ctx }) {
  const [accounts, cats] = await Promise.all([listAccounts(ctx), listCategories(ctx)]);
  const editable = can(ctx, "finance.edit");
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Contas financeiras">
        <div className="space-y-3">
          {accounts.map((a) =>
            editable ? (
              <AccountForm key={a.id} a={{ id: a.id, name: a.name, kind: a.kind, active: a.active, openingBalance: centsToInput(a.openingBalanceCents), isDefaultFor: a.isDefaultFor as string[] }} />
            ) : (
              <div key={a.id}>
                {a.name} {a.active ? null : <Badge tone="neutral">inativa</Badge>}
              </div>
            ),
          )}
          {editable ? (
            <details>
              <summary className="cursor-pointer text-sm font-medium">Nova conta</summary>
              <div className="mt-2">
                <AccountForm />
              </div>
            </details>
          ) : null}
        </div>
      </Card>
      <Card title="Categorias financeiras">
        <ul className="mb-3 columns-2 text-sm">
          {cats.map((c) => (
            <li key={c.id}>
              {c.name} <span className="text-xs text-stone-500">({c.kind === "expense" ? "despesa" : "receita"})</span>
            </li>
          ))}
        </ul>
        {editable ? <CategoryForm /> : null}
      </Card>
    </div>
  );
}

async function Users({ ctx }: { ctx: Ctx }) {
  const [users, roles] = await Promise.all([listUsers(ctx), listRoles(ctx)]);
  const roleOpts = roles.map((r) => ({ value: r.id, label: r.name }));
  const STATUS: Record<string, [string, "green" | "amber" | "neutral"]> = { active: ["Ativo", "green"], invited: ["Convidado", "amber"], inactive: ["Inativo", "neutral"] };
  return (
    <>
      <Card title="Convidar usuário" className="mb-4">
        <UserForm roles={roleOpts} />
      </Card>
      <Table head={["Usuário", "Perfil", "Situação", "Último acesso", "Ações"]}>
        {users.map((u) => (
          <tr key={u.id}>
            <Td>
              <div className="font-medium">
                {u.name} {u.isDemo ? <Badge tone="blue">demo</Badge> : null}
              </div>
              <div className="text-xs text-stone-500">
                {u.email}
                {u.jobTitle ? ` · ${u.jobTitle}` : ""}
                {u.sector ? ` · ${u.sector}` : ""}
              </div>
            </Td>
            <Td>{u.roleName}</Td>
            <Td>
              <Badge tone={STATUS[u.status]?.[1] ?? "neutral"}>{STATUS[u.status]?.[0] ?? u.status}</Badge>
            </Td>
            <Td>{u.lastLoginAt ? formatDateTimeBR(u.lastLoginAt) : "—"}</Td>
            <Td>
              <div className="flex flex-wrap gap-1">
                <details>
                  <summary className="cursor-pointer text-sm underline">Editar</summary>
                  <div className="mt-2 w-full sm:min-w-[40rem]">
                    <UserForm roles={roleOpts} u={{ id: u.id, name: u.name, email: u.email, sector: u.sector ?? "", jobTitle: u.jobTitle ?? "", roleId: u.roleId }} />
                  </div>
                </details>
                {u.id !== ctx.user.id ? (
                  u.status === "inactive" ? (
                    <ConfirmAction action={setUserStatusAction} label="Reativar" variant="secondary" title={`Reativar ${u.name}`} requireReason hidden={{ userId: u.id, active: "1" }} />
                  ) : (
                    <ConfirmAction action={setUserStatusAction} label="Desativar" title={`Desativar ${u.name}`} requireReason hidden={{ userId: u.id, active: "0" }} description="Encerra imediatamente as sessões ativas. Histórico e auditoria são preservados." />
                  )
                ) : null}
                {u.status !== "inactive" ? <ResetAccess userId={u.id} /> : null}
                <ConfirmAction action={resetMfaAction} label="Recuperar MFA" variant="ghost" title="Recuperar MFA" requireReason reasonLabel="Como a identidade foi conferida?" hidden={{ userId: u.id }} description="Remove os autenticadores do usuário; ele cadastra um novo no próximo acesso." />
              </div>
            </Td>
          </tr>
        ))}
      </Table>
    </>
  );
}

async function Roles({ ctx }: { ctx: Ctx }) {
  const roles = await listRoles(ctx);
  return (
    <div className="space-y-4">
      {roles.map((r) => (
        <details key={r.id} className="rounded-2xl border border-stone-200 bg-white p-4 dark:border-white/[0.06] dark:bg-stone-900">
          <summary className="cursor-pointer font-semibold">
            {r.name} {r.privileged ? <Badge tone="amber">privilegiado · MFA</Badge> : null} <span className="text-sm font-normal text-stone-500">({(r.permissions as string[]).length} permissões)</span>
          </summary>
          <div className="mt-3">
            <RoleForm role={{ id: r.id, key: r.key, name: r.name, privileged: r.privileged, permissions: r.permissions as string[] }} />
          </div>
        </details>
      ))}
      <Card title="Novo perfil">
        <RoleForm />
      </Card>
    </div>
  );
}

async function Audit({ ctx, page, action }: { ctx: Ctx; page: number; action?: string }) {
  const res = await auditTrail(ctx, { page, action: action?.slice(0, 40) || undefined });
  return (
    <>
      <form method="get" className="mb-3 flex gap-2 text-sm">
        <input type="hidden" name="tab" value="auditoria" />
        <input name="acao" defaultValue={action} placeholder="Filtrar ação (ex.: price, payment, user)" className="rounded border px-2 py-1 dark:bg-stone-900" />
        <button className="rounded border px-3 py-1">Filtrar</button>
      </form>
      <Table head={["Quando", "Usuário", "Ação", "Entidade", "Motivo", "Dados"]} empty={!res.rows.length}>
        {res.rows.map((r) => (
          <tr key={r.a.id}>
            <Td>{formatDateTimeBR(r.a.createdAt)}</Td>
            <Td>{r.userName ?? "sistema"}</Td>
            <Td>
              <code className="text-xs">{r.a.action}</code>
            </Td>
            <Td>
              {r.a.entity}
              {r.a.entityId ? <div className="font-mono text-xs text-stone-500">{r.a.entityId.slice(0, 8)}</div> : null}
            </Td>
            <Td>{r.a.reason}</Td>
            <Td>
              {r.a.data ? (
                <details>
                  <summary className="cursor-pointer text-xs">ver</summary>
                  <pre className="max-w-md overflow-x-auto text-xs whitespace-pre-wrap">{JSON.stringify(r.a.data, null, 1)}</pre>
                </details>
              ) : null}
            </Td>
          </tr>
        ))}
      </Table>
      <Pagination page={res.page} pageSize={res.pageSize} total={res.total} basePath="/configuracoes" params={{ tab: "auditoria", acao: action }} />
    </>
  );
}
