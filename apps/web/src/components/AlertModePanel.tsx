import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";

interface AlertMode { tenantId: string; generationEnabled: boolean; notificationsEnabled: boolean }

export function AlertModePanel({token, tenantId}: {token: string; tenantId: string}) {
  const [mode, setMode] = useState<AlertMode | null>(null);
  const [saved, setSaved] = useState<AlertMode | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setMode(null); setSaved(null); setMessage(null); setLoading(true);
    if (!tenantId) return () => controller.abort();
    apiFetch<AlertMode>(`/api/alert-mode?tenantId=${encodeURIComponent(tenantId)}`, {token, signal: controller.signal})
      .then(data => { if (!controller.signal.aborted && data.tenantId === tenantId && typeof data.generationEnabled === "boolean" && typeof data.notificationsEnabled === "boolean") { setMode(data); setSaved(data); } })
      .catch(err => { if (!controller.signal.aborted) setMessage(err instanceof Error ? err.message : "Configuração indisponível."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  },[token,tenantId]);
  async function save() {
    if (!mode || mode.tenantId !== tenantId || saving) return;
    setSaving(true); setMessage(null);
    try {
      const next = await apiFetch<AlertMode>("/api/alert-mode", { method:"PUT", token, body:JSON.stringify(mode), signal:AbortSignal.timeout(15_000) });
      if (next.tenantId === tenantId && typeof next.generationEnabled === "boolean" && typeof next.notificationsEnabled === "boolean") {setMode(next);setSaved(next);setMessage("Configuração salva.");}
      else setMessage("Não foi possível confirmar a configuração salva. Reabra a tela.");
    } catch (err) {setMessage(err instanceof Error ? err.message : "Falha ao salvar; nenhuma alteração confirmada.");}
    finally {setSaving(false);}
  }
  return <section className="rounded-2xl bg-slate-900 border border-white/10 p-4 space-y-3">
    <h2 className="font-semibold">Alertas da empresa</h2>
    <p className="text-sm text-slate-300">Configuração administrativa global, independente da ocultação visual deste navegador. Não altera a coleta, o estado elétrico nem o histórico existente.</p>
    {loading ? <p role="status" className="text-sm text-slate-300">Consultando configuração…</p> : mode && mode.tenantId === tenantId ? <>
      <label className="flex items-center justify-between gap-4 min-h-12"><span>Gerar novos alertas</span><input className="size-6 accent-sky-400" type="checkbox" checked={mode.generationEnabled} onChange={e=>setMode({...mode,generationEnabled:e.target.checked,notificationsEnabled:e.target.checked ? mode.notificationsEnabled : false})}/></label>
      <label className="flex items-center justify-between gap-4 min-h-12"><span>Enviar notificações aos clientes</span><input className="size-6 accent-sky-400" type="checkbox" checked={mode.notificationsEnabled} disabled={!mode.generationEnabled} onChange={e=>setMode({...mode,notificationsEnabled:e.target.checked})}/></label>
      <button type="button" className="px-4 py-3 rounded-xl bg-sky-400 text-slate-950 font-semibold disabled:opacity-50" disabled={saving || JSON.stringify(mode) === JSON.stringify(saved)} onClick={()=>void save()}>{saving ? "Salvando…" : "Salvar configuração global"}</button>
    </> : <p className="text-sm text-amber-200">Configuração global ainda indisponível. O controle visual acima continua funcionando.</p>}
    {message && <p role="status" className="text-sm text-slate-200">{message}</p>}
  </section>
}
