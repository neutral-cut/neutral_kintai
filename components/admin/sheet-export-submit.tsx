"use client";

import { useFormStatus } from "react-dom";

export function SheetExportSubmit({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return <button type="submit" disabled={disabled || pending}
    className="rounded-md bg-emerald-800 px-4 py-3 font-medium text-white disabled:opacity-50">
    {pending ? "反映・照合中…" : "差分を個人売上シートへ反映"}
  </button>;
}
