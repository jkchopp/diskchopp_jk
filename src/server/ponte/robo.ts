import "server-only";
import { sql } from "drizzle-orm";
import type { Permission } from "@/domain/permissions";
import type { Ctx } from "../context";
import { withSystem } from "../db/client";

/**
 * Usuário "Ponte financeira": é em nome dele que o DISK CHOPP lança recebimentos/estornos
 * vindos dos outros sistemas. Não tem senha (não entra no sistema) e não aparece nas listas.
 */
import { PONTE_USER_ID } from "./ids";
export { PONTE_USER_ID };
const ROLE_KEY = "ponte";
// "orders.edit" só porque o registro de recebimento trava a linha do pedido (FOR UPDATE exige a política de escrita).
const PERMISSOES = ["ponte.sync", "orders.view", "orders.edit", "customers.view", "products.view", "finance.view", "finance.payment_register", "finance.payment_reverse", "settings.view"];

let pronto: Promise<void> | null = null;

export function garantirRobo(): Promise<void> {
  pronto ??= withSystem(async (tx) => {
    const perms = `{${PERMISSOES.join(",")}}`;
    await tx.execute(sql`
      insert into app.roles (key, name, privileged, system, permissions)
      values (${ROLE_KEY}, 'Ponte financeira (sistema)', false, true, ${perms}::text[])
      on conflict (key) do update set permissions = excluded.permissions, system = true`);
    await tx.execute(sql`
      insert into app.users (id, name, email, role_id, status)
      values (${PONTE_USER_ID}, 'Ponte financeira', 'ponte@sistema.invalid', (select id from app.roles where key = ${ROLE_KEY}), 'active')
      on conflict (id) do update set status = 'active', role_id = excluded.role_id`);
  }).catch((e) => {
    pronto = null;
    throw e;
  });
  return pronto;
}

export async function roboCtx(): Promise<Ctx> {
  await garantirRobo();
  return {
    user: {
      id: PONTE_USER_ID,
      name: "Ponte financeira",
      email: "ponte@sistema.invalid",
      roleKey: ROLE_KEY,
      roleName: "Ponte financeira (sistema)",
      privileged: false,
      permissions: PERMISSOES as Permission[],
      theme: "system",
      isDemo: false,
    },
  };
}
