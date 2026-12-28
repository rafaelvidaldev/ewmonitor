import React, { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";

export interface AlertParamsShape {
  gridOutage: { consecutiveReadings: number; severity: "info" | "media" | "alta" };
  lowBatteryBackup: { socThresholdPct: number; severity: "info" | "media" | "alta" };
  noCommunication: {
    maxSilenceMinutes: number;
    windowStartHour: number;
    windowEndHour: number;
    severity: "info" | "media" | "alta";
  };
  inverterFault: { severity: "info" | "media" | "alta" };
  zeroGeneration: {
    consecutiveReadings: number;
    windowStartHour: number;
    windowEndHour: number;
    maxPvW: number;
    severity: "info" | "media" | "alta";
  };
  regionalOutage: {
    minAffectedPlants: number;
    windowMinutes: number;
    severity: "info" | "media" | "alta";
  };
  stringDiagnostics: {
    windowStartHour: number;
    windowEndHour: number;
    minInverterPowerW: number;
    minActiveCurrentA: number;
    minBaselineSamples: number;
    consecutiveCycles: number;
    warningDeviationPct: number;
    criticalDeviationPct: number;
  };
}

const RECOMMENDED: AlertParamsShape = {
  gridOutage: { consecutiveReadings: 2, severity: "alta" },
  lowBatteryBackup: { socThresholdPct: 20, severity: "alta" },
  noCommunication: {
    maxSilenceMinutes: 30,
    windowStartHour: 7,
    windowEndHour: 18,
    severity: "media",
  },
  inverterFault: { severity: "alta" },
  zeroGeneration: {
    consecutiveReadings: 3,
    windowStartHour: 9,
    windowEndHour: 16,
    maxPvW: 0,
    severity: "media",
  },
  regionalOutage: { minAffectedPlants: 3, windowMinutes: 15, severity: "alta" },
  stringDiagnostics: {
    windowStartHour: 9,
    windowEndHour: 16,
    minInverterPowerW: 800,
    minActiveCurrentA: 0.5,
    minBaselineSamples: 3,
    consecutiveCycles: 3,
    warningDeviationPct: 30,
    criticalDeviationPct: 55,
  },
};

function ParamRow({
  label,
  help,
  recommended,
  children,
}: {
  label: string;
  help: string;
  recommended: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid md:grid-cols-12 gap-3 items-center py-3 border-b border-white/[0.06] last:border-0">
      <div className="md:col-span-7">
        <div className="text-sm font-medium text-white">{label}</div>
        <p className="text-xs text-slate-400 mt-0.5">{help}</p>
        <p className="text-[11px] text-emerald-400/90 mt-0.5">
          Recomendado: {recommended}
        </p>
      </div>
      <div className="md:col-span-5 flex justify-end">{children}</div>
    </div>
  );
}

export function ParamsPanel({
  token,
  tenantId,
  initialParams,
  onSaved,
  onStatus,
}: {
  token: string;
  tenantId: string;
  initialParams: AlertParamsShape | null;
  onSaved: (next: AlertParamsShape) => void;
  onStatus: (msg: string) => void;
}) {
  const [form, setForm] = useState<AlertParamsShape>(
    initialParams ?? RECOMMENDED
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (initialParams) setForm(initialParams);
  }, [initialParams]);

  async function handleSave() {
    if (!tenantId) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ params: AlertParamsShape }>(
        "/api/alert-params",
        {
          method: "PUT",
          token,
          body: JSON.stringify({ tenantId, params: form }),
        }
      );
      onSaved(res.params);
      onStatus("Parâmetros de monitoramento salvos no banco Neon.");
    } catch (err) {
      onStatus(
        err instanceof Error ? err.message : "Erro ao salvar parâmetros."
      );
    } finally {
      setSaving(false);
    }
  }

  const inputCls =
    "w-28 rounded-xl bg-[#070B14] border border-white/10 px-3 py-1.5 text-sm text-white text-right tabular-nums";

  return (
    <section className="space-y-6">
      <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-white">
            Parâmetros de Monitoramento e Diagnóstico
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Todas as regras rodam com algoritmos determinísticos locais (zero custo de IA). Ajuste os limites abaixo conforme o perfil das usinas.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setForm(RECOMMENDED)}
            className="px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-slate-200 transition"
          >
            Restaurar recomendados
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-xs transition"
          >
            {saving ? "Salvando..." : "Salvar parâmetros"}
          </button>
        </div>
      </div>

      {/* Section 1: String / MPPT Deterministic Diagnostics */}
      <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-6">
        <h3 className="text-base font-bold text-sky-300 mb-2">
          1. Diagnóstico Automático de Strings / MPPT (Sem IA paga)
        </h3>
        <ParamRow
          label="Janela de horário de sol (início e fim)"
          help="Só analisa quedas e desvios de string dentro deste intervalo no fuso da usina para evitar falsos positivos ao amanhecer e entardecer."
          recommended="09h às 16h"
        >
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={5}
              max={12}
              value={form.stringDiagnostics.windowStartHour}
              onChange={(e) =>
                setForm({
                  ...form,
                  stringDiagnostics: {
                    ...form.stringDiagnostics,
                    windowStartHour: Number(e.target.value),
                  },
                })
              }
              className={inputCls}
            />
            <span className="text-xs text-slate-400">às</span>
            <input
              type="number"
              min={13}
              max={20}
              value={form.stringDiagnostics.windowEndHour}
              onChange={(e) =>
                setForm({
                  ...form,
                  stringDiagnostics: {
                    ...form.stringDiagnostics,
                    windowEndHour: Number(e.target.value),
                  },
                })
              }
              className={inputCls}
            />
          </div>
        </ParamRow>

        <ParamRow
          label="Potência mínima do inversor (W)"
          help="Ignora análises quando o inversor está gerando abaixo deste valor (dias muito nublados ou chuvosos)."
          recommended="800 W"
        >
          <input
            type="number"
            step={100}
            value={form.stringDiagnostics.minInverterPowerW}
            onChange={(e) =>
              setForm({
                ...form,
                stringDiagnostics: {
                  ...form.stringDiagnostics,
                  minInverterPowerW: Number(e.target.value),
                },
              })
            }
            className={inputCls}
          />
        </ParamRow>

        <ParamRow
          label="Corrente mínima ativa por MPPT (A)"
          help="Abaixo desta corrente em horário de sol, a entrada é considerada sem corrente (perda de string)."
          recommended="0.5 A"
        >
          <input
            type="number"
            step={0.1}
            value={form.stringDiagnostics.minActiveCurrentA}
            onChange={(e) =>
              setForm({
                ...form,
                stringDiagnostics: {
                  ...form.stringDiagnostics,
                  minActiveCurrentA: Number(e.target.value),
                },
              })
            }
            className={inputCls}
          />
        </ParamRow>

        <ParamRow
          label="Ciclos consecutivos de confirmação"
          help="Quantidade de coletas seguidas confirmando o problema antes de abrir o alerta (evita nuvens passageiras)."
          recommended="3 ciclos (~15 min)"
        >
          <input
            type="number"
            min={1}
            max={10}
            value={form.stringDiagnostics.consecutiveCycles}
            onChange={(e) =>
              setForm({
                ...form,
                stringDiagnostics: {
                  ...form.stringDiagnostics,
                  consecutiveCycles: Number(e.target.value),
                },
              })
            }
            className={inputCls}
          />
        </ParamRow>

        <ParamRow
          label="Desvio para alerta de Atenção (%) e Crítico (%)"
          help="Diferença percentual de uma entrada em relação às demais entradas do inversor, ao próprio histórico ou a inversores irmãos."
          recommended="30% (Atenção) / 55% (Crítico)"
        >
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={10}
              max={90}
              value={form.stringDiagnostics.warningDeviationPct}
              onChange={(e) =>
                setForm({
                  ...form,
                  stringDiagnostics: {
                    ...form.stringDiagnostics,
                    warningDeviationPct: Number(e.target.value),
                  },
                })
              }
              className={inputCls}
            />
            <span className="text-xs text-slate-400">/</span>
            <input
              type="number"
              min={20}
              max={95}
              value={form.stringDiagnostics.criticalDeviationPct}
              onChange={(e) =>
                setForm({
                  ...form,
                  stringDiagnostics: {
                    ...form.stringDiagnostics,
                    criticalDeviationPct: Number(e.target.value),
                  },
                })
              }
              className={inputCls}
            />
          </div>
        </ParamRow>
      </div>

      {/* Section 2: Power Outage & Backup */}
      <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-6">
        <h3 className="text-base font-bold text-amber-300 mb-2">
          2. Falta de Energia da rede elétrica e Bateria (Sistemas Híbridos)
        </h3>
        <ParamRow
          label="Leituras seguidas em modo backup para disparar push"
          help="Evita alertas por piscadas rápidas da rede elétrica. Ao voltar para rede normal, envia aviso de energia restabelecida."
          recommended="2 leituras seguidas"
        >
          <input
            type="number"
            min={1}
            max={6}
            value={form.gridOutage.consecutiveReadings}
            onChange={(e) =>
              setForm({
                ...form,
                gridOutage: {
                  ...form.gridOutage,
                  consecutiveReadings: Number(e.target.value),
                },
              })
            }
            className={inputCls}
          />
        </ParamRow>

        <ParamRow
          label="Nível de bateria baixa no backup (%)"
          help="Quando a usina está na bateria e a carga cai abaixo deste percentual, dispara alerta crítico."
          recommended="20%"
        >
          <input
            type="number"
            min={5}
            max={50}
            value={form.lowBatteryBackup.socThresholdPct}
            onChange={(e) =>
              setForm({
                ...form,
                lowBatteryBackup: {
                  ...form.lowBatteryBackup,
                  socThresholdPct: Number(e.target.value),
                },
              })
            }
            className={inputCls}
          />
        </ParamRow>
      </div>

      {/* Section 3: Communication & Regional */}
      <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-6">
        <h3 className="text-base font-bold text-emerald-300 mb-2">
          3. Comunicação, Geração Zero e Queda Regional
        </h3>
        <ParamRow
          label="Tempo máximo sem comunicação (minutos)"
          help="Se nenhuma leitura chegar dentro deste intervalo durante o dia (07h–18h), abre alerta de usina sem comunicação."
          recommended="30 minutos"
        >
          <input
            type="number"
            min={10}
            max={180}
            value={form.noCommunication.maxSilenceMinutes}
            onChange={(e) =>
              setForm({
                ...form,
                noCommunication: {
                  ...form.noCommunication,
                  maxSilenceMinutes: Number(e.target.value),
                },
              })
            }
            className={inputCls}
          />
        </ParamRow>

        <ParamRow
          label="Queda regional: mínimo de usinas na mesma cidade"
          help="Se várias usinas da mesma cidade caírem ou entrarem em backup na mesma janela de 15 min, avisa a equipe técnica."
          recommended="3 usinas em 15 min"
        >
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={2}
              max={20}
              value={form.regionalOutage.minAffectedPlants}
              onChange={(e) =>
                setForm({
                  ...form,
                  regionalOutage: {
                    ...form.regionalOutage,
                    minAffectedPlants: Number(e.target.value),
                  },
                })
              }
              className={inputCls}
            />
            <span className="text-xs text-slate-400">em</span>
            <input
              type="number"
              min={5}
              max={60}
              value={form.regionalOutage.windowMinutes}
              onChange={(e) =>
                setForm({
                  ...form,
                  regionalOutage: {
                    ...form.regionalOutage,
                    windowMinutes: Number(e.target.value),
                  },
                })
              }
              className={inputCls}
            />
            <span className="text-xs text-slate-400">min</span>
          </div>
        </ParamRow>
      </div>
    </section>
  );
}
