"use client";

import { useState } from "react";
import { ActionForm, SelectField, SubmitButton, TextField } from "@/components/forms";
import { btnCls, inputCls } from "@/components/ui";
import { saveProductAction } from "./actions";

const STANDARD_LITERS = [10, 15, 20, 30, 50];

export type VariantRow = { id?: string; liters: string; cost: string; fixed: string; event: string; status: string };

export function ProductForm({ initial, onDone }: { initial?: { id: string; beerType: string; brand: string; name: string; status: string; variants: VariantRow[] }; onDone?: () => void }) {
  const [rows, setRows] = useState<VariantRow[]>(initial?.variants ?? [{ liters: "30", cost: "", fixed: "", event: "", status: "active" }]);
  const set = (i: number, k: keyof VariantRow, v: string) => setRows((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <ActionForm action={saveProductAction} onSuccess={onDone} resetOnSuccess={!initial}>
      {initial ? <input type="hidden" name="id" value={initial.id} /> : null}
      <input type="hidden" name="variants" value={JSON.stringify(rows)} />
      <div className="grid gap-3 sm:grid-cols-4">
        <TextField label="Tipo" name="beerType" defaultValue={initial?.beerType ?? "Pilsen"} required />
        <TextField label="Marca" name="brand" defaultValue={initial?.brand} required />
        <TextField label="Nome comercial" name="name" defaultValue={initial?.name} required />
        <SelectField label="Situação" name="status" defaultValue={initial?.status ?? "active"} options={[{ value: "active", label: "Ativo" }, { value: "inactive", label: "Inativo" }]} />
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <caption className="mb-1 text-left font-medium">Litragens (valores por litro, 4 casas)</caption>
          <thead className="text-left text-xs text-stone-500 uppercase">
            <tr>
              <th className="p-1">Litros</th>
              <th className="p-1">Custo/L</th>
              <th className="p-1">Preço ponto fixo/L</th>
              <th className="p-1">Preço evento/L</th>
              <th className="p-1">Situação</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="p-1">
                  <input aria-label="Litros" className={inputCls} inputMode="numeric" value={r.liters} onChange={(e) => set(i, "liters", e.target.value)} />
                </td>
                <td className="p-1">
                  <input aria-label="Custo por litro" className={inputCls} inputMode="decimal" value={r.cost} onChange={(e) => set(i, "cost", e.target.value)} />
                </td>
                <td className="p-1">
                  <input aria-label="Preço ponto fixo por litro" className={inputCls} inputMode="decimal" value={r.fixed} onChange={(e) => set(i, "fixed", e.target.value)} />
                </td>
                <td className="p-1">
                  <input aria-label="Preço evento por litro" className={inputCls} inputMode="decimal" value={r.event} onChange={(e) => set(i, "event", e.target.value)} />
                </td>
                <td className="p-1">
                  <select aria-label="Situação da litragem" className={inputCls} value={r.status} onChange={(e) => set(i, "status", e.target.value)}>
                    <option value="active">Ativa</option>
                    <option value="inactive">Inativa</option>
                  </select>
                </td>
                <td className="p-1">
                  {!r.id ? (
                    <button type="button" className={btnCls("ghost")} onClick={() => setRows((x) => x.filter((_, j) => j !== i))} aria-label="Remover litragem">
                      ✕
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btnCls("secondary")} onClick={() => setRows((r) => [...r, { liters: "", cost: "", fixed: "", event: "", status: "active" }])}>
          + Litragem
        </button>
        <span className="text-xs text-stone-500 dark:text-stone-400">Atalhos:</span>
        {STANDARD_LITERS.filter((l) => !rows.some((r) => Number(r.liters) === l)).map((l) => (
          <button
            key={l}
            type="button"
            className={btnCls("secondary")}
            onClick={() =>
              setRows((r) => {
                const base = r.find((x) => x.cost || x.fixed || x.event);
                return [...r.filter((x) => x.liters || x.cost || x.fixed || x.event), { liters: String(l), cost: base?.cost ?? "", fixed: base?.fixed ?? "", event: base?.event ?? "", status: "active" }];
              })
            }
          >
            + {l} L
          </button>
        ))}
      </div>
      {initial ? <TextField label="Motivo da alteração de preço/custo" name="reason" hint="Registrado no histórico de versões." /> : null}
      <SubmitButton>Salvar produto</SubmitButton>
    </ActionForm>
  );
}
