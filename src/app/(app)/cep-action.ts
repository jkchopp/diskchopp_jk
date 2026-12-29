"use server";

import { lookupCep } from "@/server/cep/lookup";
import { run } from "../_lib/action";

/** Busca o endereço de um CEP (só para usuários logados). */
export async function lookupCepAction(cep: string) {
  return run(async () => lookupCep(String(cep ?? "").slice(0, 20)));
}
