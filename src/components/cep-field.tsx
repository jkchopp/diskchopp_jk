"use client";

import { useRef, useState, useTransition } from "react";
import { lookupCepAction } from "@/app/(app)/cep-action";
import { TextField } from "@/components/forms";

export type CepAddress = { zip: string; street: string; district: string; city: string; state: string; lat: number | null; lng: number | null };

/** Dispara a busca quando o CEP fica com 8 números (uma vez por CEP). */
export function useCepLookup(onFound: (a: CepAddress) => void) {
  const [status, setStatus] = useState<{ tone: "info" | "ok" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const last = useRef("");
  function check(value: string) {
    const d = value.replace(/\D/g, "");
    if (d.length !== 8) {
      if (d.length < 8) last.current = "";
      setStatus(null);
      return;
    }
    if (d === last.current) return;
    last.current = d;
    setStatus({ tone: "info", text: "Buscando endereço…" });
    start(async () => {
      const res = await lookupCepAction(d);
      if (!res.ok) {
        setStatus({ tone: "error", text: res.error });
        return;
      }
      if (!res.data) {
        setStatus({ tone: "error", text: "CEP não encontrado. Confira o número ou preencha o endereço." });
        return;
      }
      onFound(res.data);
      setStatus({ tone: "ok", text: res.data.street ? "Endereço preenchido pelo CEP. Falta só o número." : "Cidade preenchida pelo CEP (CEP geral: informe a rua)." });
    });
  }
  const hint = status ? <span className={status.tone === "error" ? "text-red-600 dark:text-red-400" : status.tone === "ok" ? "text-emerald-700 dark:text-emerald-400" : ""}>{status.text}</span> : "Digite o CEP para preencher o endereço";
  return { check, hint, pending };
}

/**
 * Campo de CEP para formulários com campos não controlados: ao achar o CEP,
 * preenche os campos do mesmo formulário pelos nomes informados.
 */
export function CepField({
  name = "zip",
  defaultValue,
  className,
  fields = { street: "street", district: "district", city: "city", state: "state", lat: "lat", lng: "lng" },
}: {
  name?: string;
  defaultValue?: string;
  className?: string;
  fields?: Partial<Record<"street" | "district" | "city" | "state" | "lat" | "lng", string>>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { check, hint } = useCepLookup((a) => {
    const form = ref.current?.querySelector("input")?.form;
    if (!form) return;
    const set = (key: keyof typeof fields, value: string, onlyIfEmpty = false) => {
      const n = fields[key];
      if (!n || !value) return;
      const el = form.elements.namedItem(n);
      if (!(el instanceof HTMLInputElement)) return;
      if (onlyIfEmpty && el.value.trim()) return;
      el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    set("street", a.street);
    set("district", a.district);
    set("city", a.city);
    set("state", a.state);
    set("lat", a.lat === null ? "" : String(a.lat), true);
    set("lng", a.lng === null ? "" : String(a.lng), true);
    const zip = form.elements.namedItem(name);
    if (zip instanceof HTMLInputElement) zip.value = a.zip;
  });
  return (
    <div ref={ref} className={className}>
      <TextField label="CEP" name={name} inputMode="numeric" autoComplete="postal-code" defaultValue={defaultValue} hint={hint} onChange={(e) => check(e.currentTarget.value)} onBlur={(e) => check(e.currentTarget.value)} />
    </div>
  );
}
