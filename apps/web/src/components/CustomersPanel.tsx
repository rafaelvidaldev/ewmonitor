import React, { useMemo, useState } from "react";
import { apiFetch } from "../lib/api";

export type PropertyType = "casa" | "solo" | "galpao";
export type SystemType = "on_grid" | "hybrid" | "micro";
export type MeterMode = "auto" | "yes" | "no";

export interface CustomerLinkedPlant {
  plant_id: string;
  plant_name: string;
  city?: string | null;
  kwp?: string | null;
  kind?: "on_grid" | "hybrid";
  has_battery?: boolean;
  property_type?: PropertyType;
  system_type?: SystemType;
  has_meter?: boolean | null;
}

export interface CustomerItem {
  user_id: string;
  name: string | null;
  email: string;
  phone?: string | null;
  tariff_brl?: string | number | null;
  notes?: string | null;
  plants: CustomerLinkedPlant[];
}

export interface SimplePlant {
  id: string;
  name: string;
  city: string | null;
  kwp?: string | null;
  kind?: "on_grid" | "hybrid";
  has_battery?: boolean;
  property_type?: PropertyType;
  system_type?: SystemType;
  has_meter?: boolean | null;
  work_mode: string | null;
  grid_status: string | null;
}

const SYSTEM_LABELS: Record<SystemType, string> = {
  on_grid: "On-Grid",
  hybrid: "Híbrido (Bateria)",
  micro: "Microinversor",
};

const PROPERTY_LABELS: Record<PropertyType, string> = {
  casa: "Casa",
  solo: "Sítio / Solo",
  galpao: "Empresa / Galpão",
};

const METER_OPTIONS: Array<{ key: MeterMode; label: string }> = [
  { key: "auto", label: "Automático" },
  { key: "yes", label: "Com medidor" },
  { key: "no", label: "Sem medidor" },
];

function meterModeToBoolean(mode: MeterMode): boolean | null {
  if (mode === "yes") return true;
  if (mode === "no") return false;
  return null;
}

function booleanToMeterMode(val: boolean | null | undefined): MeterMode {
  if (val === true) return "yes";
  if (val === false) return "no";
  return "auto";
}

function formatTariffInput(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === "") return "";
  const n = Number(v);
  if (!Number.isFinite(n)) return "";
  return n.toFixed(2).replace(".", ",");
}

export function CustomersPanel({
  token,
  tenantId,
  customers,
  plants,
  loading = false,
  error = null,
  onReload,
  onStatus,
}: {
  token: string;
  tenantId: string;
  customers: CustomerItem[];
  plants: SimplePlant[];
  loading?: boolean;
  error?: string | null;
  onReload: () => Promise<void>;
  onStatus: (msg: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [plantSearch, setPlantSearch] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [editing, setEditing] = useState<CustomerItem | null>(null);

  // Shared form fields for both Cadastro and Edição
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [notes, setNotes] = useState("");
  const [tariffInput, setTariffInput] = useState("");
  const [systemType, setSystemType] = useState<SystemType | "auto">("auto");
  const [profileTouched, setProfileTouched] = useState({system: false, property: false, meter: false});
  const [propertyType, setPropertyType] = useState<PropertyType>("casa");
  const [meterMode, setMeterMode] = useState<MeterMode>("auto");
  const [selectedPlantIds, setSelectedPlantIds] = useState<string[]>([]);

  const plantById = useMemo(
    () => new Map(plants.map((p) => [p.id, p])),
    [plants]
  );

  const resetForm = () => {
    setEditing(null);
    setFormError(null);
    setName("");
    setEmail("");
    setPhone("");
    setPassword("");
    setNotes("");
    setTariffInput("");
    setSystemType("auto");
    setProfileTouched({system:false,property:false,meter:false});
    setPropertyType("casa");
    setMeterMode("auto");
    setSelectedPlantIds([]);
    setPlantSearch("");
  };

  const startEditing = (customer: CustomerItem) => {
    setEditing(customer);
    setFormError(null);
    setName(customer.name ?? "");
    setEmail(customer.email);
    setPhone(customer.phone ?? "");
    setPassword("");
    setNotes(customer.notes ?? "");
    setTariffInput(formatTariffInput(customer.tariff_brl));

    const firstLinked = customer.plants[0];
    const fullPlant = firstLinked ? plantById.get(firstLinked.plant_id) : undefined;
    const inferredSys: SystemType =
      firstLinked?.has_battery || fullPlant?.has_battery ? "hybrid" :
      firstLinked?.system_type ?? fullPlant?.system_type ?? "on_grid";
    const inferredProp: PropertyType =
      firstLinked?.property_type ?? fullPlant?.property_type ?? "casa";
    const inferredMeter: boolean | null | undefined =
      firstLinked?.has_meter !== undefined
        ? firstLinked.has_meter
        : fullPlant?.has_meter;

    setSystemType(inferredSys);
    setProfileTouched({system:false,property:false,meter:false});
    setPropertyType(inferredProp);
    setMeterMode(booleanToMeterMode(inferredMeter));
    setSelectedPlantIds(customer.plants.map((p) => p.plant_id));
    setPlantSearch("");
  };

  const togglePlant = (id: string) => {
    const next = selectedPlantIds.includes(id) ? selectedPlantIds.filter((x) => x !== id) : [...selectedPlantIds, id];
    setSelectedPlantIds(next);
    // A profile override belongs only to the selected plant, never the next plant.
    setProfileTouched({system:false,property:false,meter:false});
    if (next.length === 1) {
      const p = plantById.get(next[0]);
      setSystemType(p?.has_battery || p?.kind === "hybrid" ? "hybrid" : p?.system_type ?? "auto");
      setPropertyType(p?.property_type ?? "casa");
      setMeterMode(booleanToMeterMode(p?.has_meter));
    }
  };

  const visiblePlants = useMemo(() => {
    const q = plantSearch.trim().toLowerCase();
    const base = q
      ? plants.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            (p.city ?? "").toLowerCase().includes(q)
        )
      : plants;
    const selectedSet = new Set(selectedPlantIds);
    return [...base].sort((a, b) => {
      const aSel = selectedSet.has(a.id) ? 0 : 1;
      const bSel = selectedSet.has(b.id) ? 0 : 1;
      if (aSel !== bSel) return aSel - bSel;
      return a.name.localeCompare(b.name);
    });
  }, [plants, plantSearch, selectedPlantIds]);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        (c.name ?? "").toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        (c.phone ?? "").toLowerCase().includes(q) ||
        c.plants.some((p) => p.plant_name.toLowerCase().includes(q))
    );
  }, [customers, search]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    setSubmitting(true);

    const parsedTariff = tariffInput.trim()
      ? Number(tariffInput.trim().replace(",", "."))
      : null;

    if (
      tariffInput.trim() &&
      (!Number.isFinite(parsedTariff) || (parsedTariff ?? 0) <= 0 || (parsedTariff ?? 0) > 20)
    ) {
      setFormError("Informe uma tarifa válida em R$/kWh (ex.: 0,85).");
      setSubmitting(false);
      return;
    }

    const plantConfig = selectedPlantIds.length === 1 ? {
      ...(profileTouched.property ? { propertyType } : {}),
      ...(profileTouched.system && systemType !== "auto" ? { systemType } : {}),
      ...(profileTouched.meter ? { hasMeter: meterModeToBoolean(meterMode) } : {}),
    } : undefined;

    try {
      if (editing) {
        onStatus("Salvando alterações do cliente...");
        await apiFetch(`/api/customers/${editing.user_id}`, {
          method: "PATCH",
          token,
          body: JSON.stringify({
            tenantId,
            name,
            email,
            phone: phone || null,
            tariffBrl: parsedTariff,
            notes: notes || null,
            plantIds: selectedPlantIds,
            plantConfig,
          }),
        });
        onStatus("Cadastro e perfil do sistema atualizados com sucesso.");
        resetForm();
      } else {
        onStatus("Criando acesso do cliente...");
        await apiFetch("/api/customers", {
          method: "POST",
          token,
          body: JSON.stringify({
            tenantId,
            name,
            email,
            phone: phone || null,
            password,
            tariffBrl: parsedTariff,
            notes: notes || null,
            plantIds: selectedPlantIds,
            plantConfig,
          }),
        });
        onStatus("Cliente cadastrado e vinculado com sucesso.");
        resetForm();
      }
      await onReload();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Erro ao salvar cliente.";
      setFormError(msg);
      onStatus(msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteCustomer(customer: CustomerItem) {
    const confirmed = window.confirm(
      `Remover acesso do cliente "${customer.name ?? customer.email}" e desvincular suas ${customer.plants.length} usina(s)?`
    );
    if (!confirmed) return;
    onStatus("Removendo acesso do cliente...");
    try {
      await apiFetch(
        `/api/customers/${customer.user_id}?tenantId=${encodeURIComponent(
          tenantId
        )}`,
        {
          method: "DELETE",
          token,
        }
      );
      if (editing?.user_id === customer.user_id) {
        resetForm();
      }
      onStatus("Acesso do cliente removido com sucesso.");
      await onReload();
    } catch (err) {
      onStatus(err instanceof Error ? err.message : "Erro ao remover cliente.");
    }
  }

  return (
    <section className="space-y-6">
      {/* Header + Search + Actions */}
      <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-white">
            Clientes do Aplicativo ({customers.length})
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 max-w-3xl">
            Cadastre os acessos do app EnergieWende, defina o tipo de sistema (On-Grid, Híbrido ou Microinversor), tipo de imóvel na cena 3D, medidor e vincule as usinas do cliente.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
          <input
            placeholder="Buscar cliente, e-mail, telefone ou usina..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="rounded-xl bg-[#070B14] border border-white/10 px-3.5 py-2 text-sm text-white flex-1 sm:w-72"
          />
          <button
            type="button"
            onClick={() => void onReload()}
            disabled={loading}
            className="px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-medium text-slate-200 transition disabled:opacity-50"
          >
            {loading ? "Atualizando..." : "Atualizar"}
          </button>
          <button
            type="button"
            onClick={resetForm}
            className="px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-xs font-semibold text-emerald-300 transition"
          >
            + Novo Cliente
          </button>
        </div>
      </div>

      {/* Explicit error state instead of fake (0) */}
      {error && (
        <div className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-rose-200">
              Não foi possível carregar a lista de clientes
            </p>
            <p className="text-xs text-rose-300/80 mt-0.5">{error}</p>
          </div>
          <button
            type="button"
            onClick={() => void onReload()}
            className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-xs font-semibold text-rose-100"
          >
            Tentar novamente
          </button>
        </div>
      )}

      <div className="grid xl:grid-cols-12 gap-6 items-start">
        {/* Left: Redesigned Customer + System Config Form */}
        <form
          onSubmit={handleSubmit}
          className="xl:col-span-5 rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-6 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
            <div>
              <h3 className="text-base font-semibold text-white">
                {editing ? "Editar Cliente" : "Cadastrar Novo Cliente"}
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {editing
                  ? "Atualize dados de acesso, perfil do sistema 3D e usinas vinculadas."
                  : "Cria o acesso do cliente e configura o painel 3D da usina."}
              </p>
            </div>
            {editing && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs text-slate-400 hover:text-white px-2 py-1 rounded bg-white/[0.05]"
              >
                Cancelar
              </button>
            )}
          </div>

          {formError && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-200">
              {formError}
            </div>
          )}

          {/* Section 1: Dados do Cliente */}
          <div className="space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              1. Dados de Acesso
            </p>
            <div className="grid sm:grid-cols-2 gap-3">
              <label className="block text-xs sm:col-span-2">
                <span className="text-slate-300 font-medium">Nome completo *</span>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex: Alexandre Zardo"
                  className="mt-1 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                />
              </label>

              <label className="block text-xs">
                <span className="text-slate-300 font-medium">E-mail *</span>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="cliente@email.com"
                  className="mt-1 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                />
              </label>

              <label className="block text-xs">
                <span className="text-slate-300 font-medium">WhatsApp / Telefone</span>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="(49) 99999-9999"
                  className="mt-1 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                />
              </label>
            </div>

            {!editing && (
              <label className="block text-xs">
                <span className="text-slate-300 font-medium">
                  Senha inicial (mínimo 8 caracteres) *
                </span>
                <input
                  type="password"
                  minLength={8}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="mt-1 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                />
              </label>
            )}
          </div>

          {/* Section 2: Tipo de Sistema, Imóvel 3D, Medidor e Tarifa */}
          <div className="space-y-3 border-t border-white/[0.06] pt-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              2. Perfil do Sistema (App 3D)
            </p>

            <p className="text-xs text-slate-400">O perfil de cada usina é identificado automaticamente. Ao vincular várias usinas, as configurações existentes são preservadas. Para alterar manualmente, selecione apenas uma.</p>
            <div className="space-y-3">
            <div className="space-y-1.5">
              <span className="text-xs text-slate-300 font-medium block">
                Tipo de Sistema
              </span>
              <div className="grid grid-cols-3 gap-2">
                {(Object.keys(SYSTEM_LABELS) as SystemType[]).map((key) => {
                  const active = systemType === key;
                  return (
                    <button
                      key={key}
                      type="button" disabled={selectedPlantIds.length !== 1}
                      onClick={() => { setSystemType(key); setProfileTouched(p => ({...p,system:true})); }}
                      className={`px-2.5 py-2 rounded-xl text-xs font-medium border transition ${
                        active
                          ? "bg-emerald-500/20 border-emerald-400 text-emerald-200"
                          : "bg-[#070B14] border-white/10 text-slate-400 hover:text-white"
                      }`}
                    >
                      {SYSTEM_LABELS[key]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs text-slate-300 font-medium block">
                Tipo de Imóvel na Cena 3D
              </span>
              <div className="grid grid-cols-3 gap-2">
                {(Object.keys(PROPERTY_LABELS) as PropertyType[]).map((key) => {
                  const active = propertyType === key;
                  return (
                    <button
                      key={key}
                      type="button" disabled={selectedPlantIds.length !== 1}
                      onClick={() => { setPropertyType(key); setProfileTouched(p => ({...p,property:true})); }}
                      className={`px-2.5 py-2 rounded-xl text-xs font-medium border transition ${
                        active
                          ? "bg-sky-500/20 border-sky-400 text-sky-200"
                          : "bg-[#070B14] border-white/10 text-slate-400 hover:text-white"
                      }`}
                    >
                      {PROPERTY_LABELS[key]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div className="space-y-1.5 sm:col-span-2">
                <span className="text-xs text-slate-300 font-medium block">
                  Medidor de Consumo (Smart Meter)
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {METER_OPTIONS.map((opt) => {
                    const active = meterMode === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button" disabled={selectedPlantIds.length !== 1}
                        onClick={() => { setMeterMode(opt.key); setProfileTouched(p => ({...p,meter:true})); }}
                        className={`px-2.5 py-1.5 rounded-xl text-xs font-medium border transition ${
                          active
                            ? "bg-amber-500/20 border-amber-400 text-amber-200"
                            : "bg-[#070B14] border-white/10 text-slate-400 hover:text-white"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="block text-xs">
                <span className="text-slate-300 font-medium">
                  Tarifa padrão (R$/kWh)
                </span>
                <input
                  value={tariffInput}
                  onChange={(e) => setTariffInput(e.target.value)}
                  placeholder="Ex: 0,85"
                  className="mt-1 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                />
              </label>

              <label className="block text-xs">
                <span className="text-slate-300 font-medium">Observações</span>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Opcional (ex: Backup portão)"
                  className="mt-1 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                />
              </label>
            </div>
            </div>
          </div>

          {/* Section 3: Linked Plants */}
          <div className="space-y-2 border-t border-white/[0.06] pt-4">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                3. Usinas Vinculadas ({selectedPlantIds.length} selecionadas)
              </span>
              {selectedPlantIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedPlantIds([])}
                  className="text-[11px] text-slate-400 hover:text-white"
                >
                  Limpar seleção
                </button>
              )}
            </div>
            <input
              type="search"
              placeholder="Filtrar usinas por nome ou cidade..."
              value={plantSearch}
              onChange={(e) => setPlantSearch(e.target.value)}
              className="w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-xs text-white"
            />
            <div className="max-h-52 overflow-y-auto space-y-1 rounded-xl bg-[#070B14] border border-white/[0.08] p-2">
              {visiblePlants.map((p) => {
                const checked = selectedPlantIds.includes(p.id);
                const sysBadge =
                  p.system_type ??
                  (p.has_battery || p.kind === "hybrid" ? "hybrid" : "on_grid");
                return (
                  <label
                    key={p.id}
                    className={`flex items-center justify-between gap-2 text-xs cursor-pointer py-1.5 px-2 rounded-lg transition ${
                      checked
                        ? "bg-emerald-500/10 text-white"
                        : "text-slate-300 hover:bg-white/[0.04]"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePlant(p.id)}
                        className="accent-emerald-400 shrink-0"
                      />
                      <span className="truncate font-medium">{p.name}</span>
                    </span>
                    <span className="text-[10px] text-slate-400 shrink-0">
                      {p.city ? `${p.city} · ` : ""}
                      {SYSTEM_LABELS[sysBadge]}
                    </span>
                  </label>
                );
              })}
              {visiblePlants.length === 0 && (
                <p className="text-[11px] text-slate-500 px-2 py-3 text-center">
                  Nenhuma usina encontrada para "{plantSearch}".
                </p>
              )}
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-bold text-xs transition"
          >
            {submitting
              ? "Salvando..."
              : editing
                ? "Salvar alterações do cliente"
                : "Criar cliente e vincular usinas"}
          </button>
        </form>

        {/* Right: Customer List */}
        <div className="xl:col-span-7 rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-white">
              Clientes Cadastrados ({filteredCustomers.length})
            </h3>
            {loading && (
              <span className="text-xs text-slate-400">Carregando...</span>
            )}
          </div>

          {filteredCustomers.length === 0 ? (
            <div className="rounded-xl bg-[#070B14]/80 border border-dashed border-white/10 p-10 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-200">
                {customers.length === 0
                  ? error
                    ? "Erro ao buscar clientes"
                    : "Nenhum cliente cadastrado ainda"
                  : `Nenhum cliente encontrado para "${search}"`}
              </p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                {customers.length === 0
                  ? "Use o formulário ao lado para criar o primeiro acesso de cliente, escolher o tipo de sistema e liberar o acompanhamento no app."
                  : "Limpe o filtro de busca acima para exibir todos os clientes cadastrados."}
              </p>
            </div>
          ) : (
            <div className="grid md:grid-cols-2 gap-4">
              {filteredCustomers.map((c) => {
                let online = 0;
                let issues = 0;
                for (const lp of c.plants) {
                  const full = plantById.get(lp.plant_id);
                  if (full?.work_mode === "normal") online += 1;
                  else if (full) issues += 1;
                }

                const primaryPlant = c.plants[0];
                const fullPrimary = primaryPlant
                  ? plantById.get(primaryPlant.plant_id)
                  : undefined;
                const cSys: SystemType | null = primaryPlant
                  ? primaryPlant.system_type ??
                    fullPrimary?.system_type ??
                    (primaryPlant.has_battery || fullPrimary?.has_battery
                      ? "hybrid"
                      : "on_grid")
                  : null;
                const cProp: PropertyType | null = primaryPlant
                  ? primaryPlant.property_type ?? fullPrimary?.property_type ?? "casa"
                  : null;

                const isEditingCard = editing?.user_id === c.user_id;

                return (
                  <div
                    key={c.user_id}
                    className={`rounded-xl bg-[#070B14]/90 border p-4 flex flex-col justify-between gap-3 ${
                      isEditingCard
                        ? "border-emerald-400/60 ring-1 ring-emerald-400/40"
                        : "border-white/[0.07]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-white truncate">
                          {c.name ?? "Sem nome"}
                        </div>
                        <div className="text-xs text-slate-400 truncate">
                          {c.email}
                        </div>
                        {c.phone && (
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {c.phone}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEditing(c)}
                          className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-slate-200 transition"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteCustomer(c)}
                          className="px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-xs text-rose-300 transition"
                        >
                          Remover
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums">
                      {cSys && (
                        <span
                          className={`px-2 py-0.5 rounded-full ${
                            cSys === "hybrid"
                              ? "bg-violet-500/15 text-violet-300"
                              : cSys === "micro"
                                ? "bg-sky-500/15 text-sky-300"
                                : "bg-cyan-500/15 text-cyan-300"
                          }`}
                        >
                          {SYSTEM_LABELS[cSys]}
                        </span>
                      )}
                      {cProp && (
                        <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-slate-300">
                          {PROPERTY_LABELS[cProp]}
                        </span>
                      )}
                      {c.tariff_brl !== null &&
                        c.tariff_brl !== undefined &&
                        c.tariff_brl !== "" && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300">
                            R$ {formatTariffInput(c.tariff_brl)}/kWh
                          </span>
                        )}
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300">
                        {online} online
                      </span>
                      {issues > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300">
                          {issues} atenção
                        </span>
                      )}
                    </div>

                    <div className="text-xs text-slate-400 border-t border-white/[0.06] pt-2">
                      {c.plants.length > 0
                        ? c.plants.map((p) => p.plant_name).join(" • ")
                        : "Nenhuma usina vinculada"}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
