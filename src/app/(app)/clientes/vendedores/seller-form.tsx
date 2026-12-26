"use client";

import Link from "next/link";
import { ActionForm, SubmitButton, TextField } from "@/components/forms";
import { saveSellerAction } from "../actions";

export function SellerForm({ seller }: { seller: { id: string; name: string; phone: string; notes: string } | null }) {
  return (
    <ActionForm action={saveSellerAction} idempotent={false} resetOnSuccess={!seller} redirectTo={seller ? "/clientes/vendedores" : undefined} className="space-y-3">
      {seller ? <input type="hidden" name="id" value={seller.id} /> : null}
      <TextField label="Nome" name="name" defaultValue={seller?.name ?? ""} required />
      <TextField label="Telefone" name="phone" inputMode="tel" defaultValue={seller?.phone ?? ""} />
      <TextField label="Observações" name="notes" defaultValue={seller?.notes ?? ""} />
      <div className="flex items-center gap-3">
        <SubmitButton>{seller ? "Salvar" : "Cadastrar vendedor"}</SubmitButton>
        {seller ? (
          <Link href="/clientes/vendedores" className="text-sm underline">
            Cancelar
          </Link>
        ) : null}
      </div>
    </ActionForm>
  );
}
