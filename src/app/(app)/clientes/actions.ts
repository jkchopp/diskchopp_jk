"use server";

import { redirect } from "next/navigation";
import { parseE4 } from "@/domain/money";
import { ValidationError, type ActionResult } from "@/server/errors";
import { addInteraction, completeCrmTask, deleteCustomerPrice, importCustomers, endCustomerPrice, mergeCustomers, saveCrmTask, saveCustomer, setCustomerPrices } from "@/server/services/customers";
import { fd, run } from "../../_lib/action";

type Prev = ActionResult<unknown> | null;
const R = ["/clientes", "/agenda", "/pedidos"];

function customerFromForm(form: FormData) {
  const f = fd(form);
  const contactName = f.str("contactName");
  return {
    id: f.opt("id"),
    kind: f.str("kind"),
    name: f.str("name"),
    legalName: f.str("legalName"),
    document: f.str("document"),
    personType: f.str("personType") === "pf" ? ("pf" as const) : f.str("personType") === "pj" ? ("pj" as const) : undefined,
    registryLookupId: f.opt("registryLookupId"),
    applyRegisteredAddress: f.str("applyRegisteredAddress") !== "false",
    stateRegistration: f.opt("stateRegistration"),
    phone: f.str("phone"),
    email: f.str("email"),
    address: {
      street: f.str("street"),
      number: f.str("number"),
      complement: f.str("complement"),
      district: f.str("district"),
      city: f.str("city"),
      state: f.str("state").toUpperCase(),
      zip: f.str("zip"),
      lat: f.str("lat") ? Number(f.str("lat").replace(",", ".")) : null,
      lng: f.str("lng") ? Number(f.str("lng").replace(",", ".")) : null,
    },
    contacts: contactName ? [{ name: contactName, role: f.str("contactRole"), phone: f.str("contactPhone") }] : [],
    responsible: form.has("respShown")
      ? {
          name: f.str("respName"),
          document: f.str("respDocument"),
          phone: f.str("respPhone"),
          email: f.str("respEmail"),
          address: {
            street: f.str("respStreet"),
            number: f.str("respNumber"),
            complement: f.str("respComplement"),
            district: f.str("respDistrict"),
            city: f.str("respCity"),
            state: f.str("respState").toUpperCase(),
            zip: f.str("respZip"),
          },
        }
      : undefined,
    serviceHours: f.str("serviceHours"),
    routeDays: f.all("routeDays").map(Number),
    paymentTerms: f.str("paymentTerms"),
    notes: f.str("notes"),
    commercialStatus: f.str("commercialStatus") || "active",
    salesOwnerId: f.opt("salesOwnerId"),
    sellerId: f.opt("sellerId"),
    partnershipStage: f.opt("partnershipStage"),
    funnelStage: f.opt("funnelStage"),
    leadSource: f.str("leadSource"),
    lossReason: f.str("lossReason"),
    nextContactDate: f.opt("nextContactDate"),
    nextAction: f.str("nextAction"),
  };
}

export async function saveCustomerAction(_: Prev, form: FormData) {
  const res = await run((ctx) => saveCustomer(ctx, customerFromForm(form)), { revalidate: R });
  if (res.ok) redirect(`/clientes/${res.data as string}`);
  return res;
}

export async function addInteractionAction(_: Prev, form: FormData) {
  const f = fd(form);
  const visit = f.str("kind") === "visit" ? { delivered: f.str("visitDelivered"), collected: f.str("visitCollected"), left: f.str("visitLeft") } : null;
  return run((ctx) => addInteraction(ctx, { customerId: f.str("customerId"), kind: f.str("kind"), summary: f.str("summary"), nextAction: f.str("nextAction"), nextContactDate: f.opt("nextContactDate"), visit }), {
    revalidate: R,
    message: "Interação registrada.",
  });
}

export async function saveCrmTaskAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run((ctx) => saveCrmTask(ctx, { customerId: f.opt("customerId"), title: f.str("title"), dueDate: f.str("dueDate"), assignedTo: f.opt("assignedTo") }), { revalidate: R, message: "Tarefa criada na agenda." });
}

export async function completeCrmTaskAction(_: Prev, form: FormData) {
  return run((ctx) => completeCrmTask(ctx, fd(form).str("taskId")), { revalidate: R });
}

export async function setPricesAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run(
    (ctx) => {
      const priceE4 = parseE4(f.str("price"));
      if (priceE4 === null) throw new ValidationError("Informe o preço por litro.", { price: "Obrigatório" });
      return setCustomerPrices(ctx, { customerId: f.str("customerId"), productId: f.str("productId"), liters: f.all("liters").map(Number), priceE4, kind: f.str("kind") || "product", reason: f.str("reason") });
    },
    { revalidate: R, message: "Preços negociados salvos (regra anterior encerrada no histórico)." },
  );
}

export async function endPriceAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run((ctx) => endCustomerPrice(ctx, f.str("priceId"), f.str("reason")), { revalidate: R });
}

export async function deletePriceAction(_: Prev, form: FormData) {
  const f = fd(form);
  return run((ctx) => deleteCustomerPrice(ctx, f.str("priceId")), { revalidate: R, message: "Preço negociado excluído." });
}

export async function mergeCustomersAction(_: Prev, form: FormData) {
  const f = fd(form);
  const res = await run((ctx) => mergeCustomers(ctx, f.str("sourceId"), f.str("targetId"), f.str("reason")), { revalidate: R });
  if (res.ok) redirect(`/clientes/${f.str("targetId")}`);
  return res;
}

/** Importação por planilha: `dryRun` valida e mostra a prévia; sem ele, grava. */
export async function importCustomersAction(payload: { defaultKind: string; dryRun: boolean; rows: unknown[] }) {
  return run((ctx) => importCustomers(ctx, payload), payload.dryRun ? {} : { revalidate: R, message: "Importação concluída." });
}

// ─── Vendedores (indicação de clientes) ───

export async function saveSellerAction(_: Prev, form: FormData) {
  const f = fd(form);
  const { saveSeller } = await import("@/server/services/sellers");
  return run((ctx) => saveSeller(ctx, { id: f.opt("id"), name: f.str("name"), phone: f.str("phone"), notes: f.str("notes") }), {
    revalidate: ["/clientes", "/relatorios"],
    message: f.opt("id") ? "Vendedor atualizado." : "Vendedor cadastrado.",
  });
}

export async function setSellerActiveAction(_: Prev, form: FormData) {
  const f = fd(form);
  const active = f.str("active") === "1";
  const { setSellerActive } = await import("@/server/services/sellers");
  return run((ctx) => setSellerActive(ctx, f.str("id"), active), { revalidate: ["/clientes", "/relatorios"], message: active ? "Vendedor reativado." : "Vendedor desativado." });
}

export async function deleteSellerAction(_: Prev, form: FormData) {
  const f = fd(form);
  const { deleteSeller } = await import("@/server/services/sellers");
  return run((ctx) => deleteSeller(ctx, f.str("id")), { revalidate: ["/clientes", "/relatorios"], message: "Vendedor excluído." });
}
