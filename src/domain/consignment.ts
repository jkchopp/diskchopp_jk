/** Regras de consignação por barril. */

export type ConsignmentEventKind = "consume" | "return_ok" | "return_loss" | "empty_return";

export const CONSIGNMENT_EVENT_LABEL: Record<ConsignmentEventKind, string> = {
  consume: "Consumido",
  return_ok: "Devolvido apto",
  return_loss: "Devolvido impróprio/perda",
  empty_return: "Vazio recolhido",
};

export interface ConsignmentQuantities {
  delivered: number;
  consumed: number;
  returnedOk: number;
  returnedLoss: number;
  emptiesReturned: number;
}

export function pendingQuantity(q: ConsignmentQuantities): number {
  return q.delivered - q.consumed - q.returnedOk - q.returnedLoss;
}

export class ConsignmentError extends Error {}

/** Valida um novo evento e retorna as quantidades resultantes. */
export function applyConsignmentEvent(
  q: ConsignmentQuantities,
  kind: ConsignmentEventKind,
  quantity: number,
): ConsignmentQuantities {
  if (!Number.isInteger(quantity) || quantity === 0) throw new ConsignmentError("Quantidade inválida");
  const next = { ...q };
  if (kind === "consume") next.consumed += quantity;
  if (kind === "return_ok") next.returnedOk += quantity;
  if (kind === "return_loss") next.returnedLoss += quantity;
  if (kind === "empty_return") next.emptiesReturned += quantity;
  if (next.consumed < 0 || next.returnedOk < 0 || next.returnedLoss < 0 || next.emptiesReturned < 0) {
    throw new ConsignmentError("Correção deixaria quantidade negativa");
  }
  if (next.consumed + next.returnedOk + next.returnedLoss > next.delivered) {
    throw new ConsignmentError(
      `Quantidade acima da entregue: entregue ${q.delivered}, já baixado ${q.consumed + q.returnedOk + q.returnedLoss}`,
    );
  }
  if (next.emptiesReturned > next.consumed) {
    throw new ConsignmentError("Vazios recolhidos acima dos barris consumidos");
  }
  return next;
}

export type ConsignmentStatus = "none" | "open" | "settled";

export function consignmentLineStatus(q: ConsignmentQuantities): "pending" | "partial" | "settled" {
  const pending = pendingQuantity(q);
  if (q.delivered === 0) return "pending";
  if (pending === 0) return "settled";
  if (pending === q.delivered) return "pending";
  return "partial";
}
