"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { deletePreviewOutboxMessageAction, purgeExpiredPreviewOutboxAction } from "../actions";

// Sin messageId: limpia los vencidos. Con messageId: elimina ese mensaje.
export default function OutboxActions({ messageId }: { messageId?: string }) {
  const router = useRouter();
  const [state, setState] = useState("");
  const run = async () => {
    setState("…");
    const r = messageId ? await deletePreviewOutboxMessageAction(messageId) : await purgeExpiredPreviewOutboxAction();
    setState(r.ok ? "" : r.error);
    router.refresh();
  };
  return <div className="flex items-center gap-3">
    <button type="button" onClick={() => void run()} className="rounded-xl bg-slate-100 px-3 py-2 text-xs font-bold text-slate-800 hover:bg-slate-200">
      {messageId ? "Eliminar mensaje" : "Eliminar mensajes vencidos"}
    </button>
    {state && <span role="status" className="text-xs font-semibold text-slate-600">{state}</span>}
  </div>;
}
