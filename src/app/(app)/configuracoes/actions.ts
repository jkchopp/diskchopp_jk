"use server";

import { parseCents, parseDecimalBR } from "@/domain/money";
import { ValidationError, type ActionResult } from "@/server/errors";
import { resetUserAccess, resetUserMfa, saveUser, setUserStatus } from "@/server/services/users";
import { saveAccount, saveCategory, saveRole, updateSettings } from "@/server/services/settings";
import { fd, run } from "../../_lib/action";

type Prev = ActionResult<unknown> | null;
const R = ["/configuracoes", "/pedidos", "/financas", "/agenda", "/clientes"];

/** "5,00" → 500 bps */
function pctToBps(s: string) {
  const v = parseDecimalBR(s, 2);
  return v === null ? null : v;
}

/** Linhas "parcelas=percentual" → mapa em bps. */
function parseBpsMap(text: string, field: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const raw of text.split(/\n|;/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^(\d{1,2})\s*[=:x]\s*([\d.,]+)\s*%?$/.exec(line);
    if (!m) throw new ValidationError(`Linha inválida: "${line}". Use parcelas=percentual, ex.: 3=4,50`, { [field]: "Formato inválido" });
    out[m[1]] = pctToBps(m[2]) ?? 0;
  }
  return out;
}

export async function updateSettingsAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run(
    (ctx) => {
      const minMargin = pctToBps(f.str("minMargin"));
      if (minMargin === null) throw new ValidationError("Informe a margem mínima.", { minMargin: "Obrigatório" });
      const num = (k: string) => Number(f.str(k).replace(",", "."));
      const logo = f.str("logoData");
      return updateSettings(ctx, {
        legalName: f.str("legalName"),
        tradeName: f.str("tradeName"),
        document: f.str("document"),
        registryLookupId: f.opt("registryLookupId"),
        stateRegistration: f.opt("stateRegistration"),
        address: f.str("address"),
        city: f.str("city"),
        state: f.str("state").toUpperCase(),
        zip: f.str("zip"),
        phone: f.str("phone"),
        email: f.str("email"),
        website: f.str("website"),
        pixKey: f.str("pixKey"),
        pixKeyType: f.str("pixKeyType"),
        minMarginBps: minMargin,
        boletoDefaultDays: f.int("boletoDefaultDays") ?? 30,
        containersEnabled: f.bool("containersEnabled"),
        allowNegativeStock: f.bool("allowNegativeStock"),
        creditPolicy: {
          thresholdCents: parseCents(f.str("threshold")) ?? 0,
          maxInstallmentsBelow: f.int("maxInstallmentsBelow") ?? 1,
          maxInstallmentsAbove: f.int("maxInstallmentsAbove") ?? 1,
          maxInstallments: f.int("maxInstallments") ?? 1,
          interestBps: parseBpsMap(f.str("interest"), "interest"),
          creditFeeBps: parseBpsMap(f.str("creditFees"), "creditFees"),
          debitFeeBps: f.str("debitFee") ? pctToBps(f.str("debitFee")) : null,
          settlementDaysCredit: f.int("settlementDaysCredit") ?? 30,
          settlementDaysDebit: f.int("settlementDaysDebit") ?? 1,
        },
        routePrefs: {
          startAddress: f.str("startAddress"),
          startLat: num("startLat"),
          startLng: num("startLng"),
          startTime: f.str("startTime"),
          speedKmh: num("speedKmh"),
          defaultServiceMinutes: f.int("defaultServiceMinutes") ?? 20,
        },
        crmPrefs: {
          contactWeekdays: f.all("contactWeekdays").map(Number),
          orderCutoffWeekday: f.int("orderCutoffWeekday") ?? 4,
          orderCutoffTime: f.str("orderCutoffTime"),
          routeWeekday: f.int("routeWeekday") ?? 5,
        },
        logoData: f.bool("removeLogo") ? null : logo ? logo : undefined,
      });
    },
    { revalidate: R, message: "Configurações salvas e auditadas." },
  );
}

export async function saveAccountAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run(
    (ctx) => saveAccount(ctx, { id: f.opt("id"), name: f.str("name"), kind: f.str("kind"), active: f.bool("active"), openingBalanceCents: parseCents(f.str("openingBalance")) ?? 0, isDefaultFor: f.all("isDefaultFor") }),
    { revalidate: R, message: "Conta salva." },
  );
}

export async function saveCategoryAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run((ctx) => saveCategory(ctx, { id: f.opt("id"), name: f.str("name"), kind: f.str("kind"), active: f.str("active") ? f.bool("active") : true }), { revalidate: R, message: "Categoria salva." });
}

export async function saveRoleAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run((ctx) => saveRole(ctx, { id: f.opt("id"), name: f.str("name"), privileged: f.bool("privileged"), permissions: f.all("permissions"), reason: f.str("reason") }), { revalidate: R, message: "Perfil salvo. Sessões passam a usar as novas permissões na próxima requisição." });
}

export async function saveUserAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run((ctx) => saveUser(ctx, { id: f.opt("id"), name: f.str("name"), email: f.str("email"), sector: f.str("sector"), jobTitle: f.str("jobTitle"), roleId: f.str("roleId") }), {
    revalidate: R,
    message: "Usuário salvo.",
  });
}

export async function setUserStatusAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run((ctx) => setUserStatus(ctx, f.str("userId"), f.str("active") === "1", f.str("reason")), { revalidate: R, message: "Situação atualizada; sessões do usuário desativado foram encerradas." });
}

export async function resetAccessAction(_: Prev, form: FormData) {
  return run((ctx) => resetUserAccess(ctx, fd(form).str("userId")), { revalidate: R });
}

export async function resetMfaAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run((ctx) => resetUserMfa(ctx, f.str("userId"), f.str("reason")), { revalidate: R, message: "Autenticadores removidos. O usuário cadastra um novo no próximo acesso." });
}
