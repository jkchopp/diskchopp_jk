import type { Ctx } from "./context";
import type { Tx } from "./db/client";
import { auditLog } from "./db/schema";

export interface AuditEntry {
  action: string;
  entity: string;
  entityId?: string | null;
  reason?: string | null;
  data?: Record<string, unknown> | null;
}

/** Registra trilha de auditoria (usuário, data, motivo, referência). Dados pessoais mínimos. */
export async function audit(tx: Tx, ctx: Ctx | null, entry: AuditEntry): Promise<void> {
  await tx.insert(auditLog).values({
    userId: ctx?.user.id ?? null,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId ?? null,
    reason: entry.reason ?? null,
    data: entry.data ?? null,
  });
}
