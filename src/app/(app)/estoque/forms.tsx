"use client";

import { useState } from "react";
import { ActionForm, SelectField, SubmitButton, TextField } from "@/components/forms";
import { inputCls } from "@/components/ui";
import { manualMovementAction, recordCountAction } from "./actions";

export function ManualMovementForm({ variants, canAdjust }: { variants: { id: string; label: string }[]; canAdjust: boolean }) {
  const [kind, setKind] = useState("entry");
  return (
    <ActionForm action={manualMovementAction} resetOnSuccess>
      <div className="grid gap-3 sm:grid-cols-4">
        <SelectField label="Produto" name="variantId" placeholder="Selecione" options={variants.map((v) => ({ value: v.id, label: v.label }))} required />
        <SelectField
          label="Tipo"
          name="kind"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          options={[
            { value: "entry", label: "Entrada (compra/recebimento)" },
            { value: "return_ok", label: "Devolução apta" },
            { value: "loss", label: "Perda" },
            { value: "damage", label: "Avaria" },
            ...(canAdjust ? [{ value: "adjustment", label: "Ajuste manual (±)" }] : []),
          ]}
        />
        <TextField label={kind === "adjustment" ? "Quantidade (± barris)" : "Quantidade (barris)"} name="quantity" type="number" step={1} required />
        <TextField label="Motivo / documento" name="reason" required minLength={3} />
      </div>
      <SubmitButton>Registrar</SubmitButton>
    </ActionForm>
  );
}

type Line = { id: string; label: string; referenceQty: number; countedQty: number | null; justification: string; movedAfterCutoff: number };

/** Lista de contagem mobile-first: um campo grande por item. */
export function CountSheet({ countId, lines, editable }: { countId: string; lines: Line[]; editable: boolean }) {
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((l) => [l.id, l.countedQty === null ? "" : String(l.countedQty)])));
  return (
    <ActionForm action={recordCountAction}>
      <input type="hidden" name="countId" value={countId} />
      <ul className="divide-y divide-stone-200 dark:divide-stone-800">
        {lines.map((l) => {
          const v = vals[l.id];
          const div = v === "" ? null : Number(v) - l.referenceQty;
          return (
            <li key={l.id} className="grid grid-cols-[1fr_auto] items-center gap-2 py-3 sm:grid-cols-[2fr_8rem_8rem_3fr]">
              <input type="hidden" name="lineId" value={l.id} />
              <div>
                <div className="font-medium">{l.label}</div>
                <div className="text-xs text-stone-500">
                  Referência no corte: {l.referenceQty}
                  {l.movedAfterCutoff ? ` · após o corte: ${l.movedAfterCutoff > 0 ? "+" : ""}${l.movedAfterCutoff}` : ""}
                </div>
              </div>
              <label className="text-sm">
                <span className="sr-only">Contado — {l.label}</span>
                <input
                  name={`qty_${l.id}`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  disabled={!editable}
                  value={v}
                  onChange={(e) => setVals((s) => ({ ...s, [l.id]: e.target.value }))}
                  className={`${inputCls} h-12 text-center text-lg`}
                />
              </label>
              <div className={`text-center text-sm font-semibold ${div ? "text-red-700 dark:text-red-400" : "text-stone-500"}`} aria-live="polite">
                {div === null ? "—" : div === 0 ? "OK" : `${div > 0 ? "+" : ""}${div}`}
              </div>
              <label className="min-[400px]:col-span-2 text-sm sm:col-span-1">
                <span className="sr-only">Justificativa — {l.label}</span>
                <input name={`just_${l.id}`} defaultValue={l.justification} disabled={!editable} placeholder={div ? "Justificativa obrigatória" : "Justificativa"} className={inputCls} />
              </label>
            </li>
          );
        })}
      </ul>
      {editable ? (
        <div className="sticky bottom-0 flex flex-wrap gap-2 bg-white/90 py-3 backdrop-blur dark:bg-stone-950/90">
          <SubmitButton variant="secondary" name="intent" value="save">
            Salvar parcial
          </SubmitButton>
          <SubmitButton name="intent" value="submit" pendingLabel="Enviando…">
            Salvar e enviar para revisão
          </SubmitButton>
        </div>
      ) : null}
    </ActionForm>
  );
}
