"use server";

import { cnpjCredit, lookupCnpj } from "@/server/services/cnpj";
import { updateCustomerRegistry } from "@/server/services/customers";
import { run } from "./action";

/** Consulta de CNPJ: autenticação e permissão checadas no servidor antes da chamada externa. */
export async function cnpjLookupAction(input: { taxId: string; purpose?: "basic" | "fiscal" | "online"; context?: "customer" | "settings"; excludeCustomerId?: string | null; skipInternal?: boolean }) {
  return run((ctx) => lookupCnpj(ctx, input));
}

export async function cnpjCreditAction() {
  return run((ctx) => cnpjCredit(ctx));
}

/** Atualização cadastral de cliente existente (só campos escolhidos; dados operacionais preservados). */
export async function updateCustomerRegistryAction(input: unknown) {
  return run((ctx) => updateCustomerRegistry(ctx, input), { revalidate: ["/clientes", "/pedidos"] });
}
