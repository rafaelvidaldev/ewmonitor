import React, { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, UnauthorizedError } from "./lib/api";

/**
 * Metadata for registering this module in ApexSol's Module Gate (off by default).
 */
export const MONITORAMENTO_MODULE_GATE = {
  id: "monitoramento-solar",
  name: "Monitoramento Solar",
  enabledByDefault: false,
} as const;

type TabId =
  | "usinas"
  | "alertas"
  | "saude"
  | "integracoes"
  | "clientes"
  | "parametros";

interface ProviderAccount {
  id: string;
  tenant_id: string;
  provider: string;
  label: string;
  base_url: string | null;
  has_credentials: boolean;
  status: "ok" | "erro" | "limite";
  last_ok_at: string | null;
  last_error: string | null;
}

interface IntegrationLog {
  id: string;
  ts: string;
  endpoint: string;
  ok: boolean;
  http_status: number | null;
  message: string | null;
  account_label: string;
  provider: string;
}

interface PlantRow {
  id: string;
  name: string;
  kwp: string | null;
  kind: "on_grid" | "hybrid";
  has_battery: boolean;
  city: string | null;
  provider: string | null;
  last_ts: string | null;
  pv_w: string | null;
  load_w: string | null;
  grid_w: string | null;
  battery_w: string | null;
  battery_soc: string | null;
  grid_voltage_v: string | null;
  grid_status: string | null;
  work_mode: string | null;
  today_kwh: string | null;
}

interface PlantDetail {
  plant: PlantRow;
  readings: Array<{
    ts: string;
    pv_w: string | null;
    load_w: string | null;
    battery_soc: string | null;
    grid_voltage_v: string | null;
    grid_status: string;
    work_mode: string;
  }>;
  dailyEnergy: Array<{
    day: string;
    generated_kwh: string | null;
    consumed_kwh: string | null;
    exported_kwh: string | null;
    imported_kwh: string | null;
  }>;
  alerts: AlertRow[];
}

interface AlertRow {
  id: string;
  plant_id: string | null;
  plant_name?: string | null;
  plant_city?: string | null;
  type: string;
  severity: "info" | "media" | "alta";
  status: "aberto" | "reconhecido" | "resolvido";
  opened_at: string;
  resolved_at: string | null;
  data: Record<string, unknown>;
}

interface CustomerRow {
  user_id: string;
  name: string | null;
  email: string;
  plants: Array<{ plant_id: string; plant_name: string }>;
}

interface HealthSummary {
  offlinePlants: Array<{
    id: string;
    name: string;
    city: string | null;
    last_ts: string | null;
  }>;
  erroredAccounts: Array<{
    id: string;
    provider: string;
    label: string;
    status: string;
    last_error: string | null;
  }>;
  regionalAlerts: Array<{
    id: string;
    severity: string;
    status: string;
    opened_at: string;
    data: Record<string, unknown>;
  }>;
}

function formatKw(watts: string | number | null | undefined): string {
  if (watts === null || watts === undefined) return "—";
  const n = Number(watts);
  if (!Number.isFinite(n)) return "—";
  return `${(n / 1000).toFixed(2)} kW`;
}

export function MonitoramentoModule() {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem("ew_token")
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>("usinas");

  const [tenantId, setTenantId] = useState<string>("");
  const [userEmail, setUserEmail] = useState<string>("");
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  const [logs, setLogs] = useState<IntegrationLog[]>([]);
  const [plants, setPlants] = useState<PlantRow[]>([]);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [health, setHealth] = useState<HealthSummary | null>(null);
  const [alertParams, setAlertParams] = useState<Record<string, unknown> | null>(
    null
  );
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [collecting, setCollecting] = useState(false);

  // Selected plant detail drawer
  const [selectedPlantId, setSelectedPlantId] = useState<string | null>(null);
  const [plantDetail, setPlantDetail] = useState<PlantDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Filters
  const [plantSearch, setPlantSearch] = useState("");
  const [brandFilter, setBrandFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [alertSeverityFilter, setAlertSeverityFilter] = useState("all");

  // New credential form
  const [credProvider, setCredProvider] = useState<"huawei" | "foxess">("huawei");
  const [credLabel, setCredLabel] = useState("");
  const [credBaseUrl, setCredBaseUrl] = useState(
    "https://la5.fusionsolar.huawei.com/thirdData/"
  );
  const [huaweiUser, setHuaweiUser] = useState("");
  const [huaweiCode, setHuaweiCode] = useState("");
  const [foxApiKey, setFoxApiKey] = useState("");

  // Customer create + link forms
  const [newCustName, setNewCustName] = useState("");
  const [newCustEmail, setNewCustEmail] = useState("");
  const [newCustPassword, setNewCustPassword] = useState("");
  const [newCustPlantId, setNewCustPlantId] = useState("");
  const [linkPlantId, setLinkPlantId] = useState("");
  const [linkUserId, setLinkUserId] = useState("");

  const loadAll = useCallback(async (authToken: string) => {
    try {
      const me = await apiFetch<{
        email: string;
        memberships: Array<{ tenant_id: string; role: string }>;
      }>("/api/me", { token: authToken });
      setUserEmail(me.email ?? "");
      if (me.memberships?.[0]?.tenant_id) {
        setTenantId(me.memberships[0].tenant_id);
      }

      const [plantsRes, alertsRes, paramsRes] = await Promise.all([
        apiFetch<{ plants: PlantRow[] }>("/api/plants", { token: authToken }),
        apiFetch<{ alerts: AlertRow[] }>("/api/alerts", { token: authToken }),
        apiFetch<{ params: Record<string, unknown> }>("/api/alert-params", {
          token: authToken,
        }),
      ]);
      setPlants(plantsRes.plants);
      setAlerts(alertsRes.alerts);
      setAlertParams(paramsRes.params);

      apiFetch<{ accounts: ProviderAccount[] }>("/api/integrations", {
        token: authToken,
      })
        .then((r) => setAccounts(r.accounts))
        .catch(() => setAccounts([]));

      apiFetch<{ logs: IntegrationLog[] }>("/api/integrations/logs", {
        token: authToken,
      })
        .then((r) => setLogs(r.logs))
        .catch(() => setLogs([]));

      apiFetch<{ customers: CustomerRow[] }>("/api/customers", {
        token: authToken,
      })
        .then((r) => setCustomers(r.customers))
        .catch(() => setCustomers([]));

      apiFetch<HealthSummary>("/api/health-summary", { token: authToken })
        .then((r) => setHealth(r))
        .catch(() => setHealth(null));
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        setToken(null);
        setAuthError(err.message);
        return;
      }
      setStatusMessage(
        err instanceof Error ? err.message : "Erro ao carregar dados"
      );
    }
  }, []);

  useEffect(() => {
    if (token) {
      void loadAll(token);
    }
  }, [token, loadAll]);

  useEffect(() => {
    if (!token || !selectedPlantId) {
      setPlantDetail(null);
      return;
    }
    setLoadingDetail(true);
    apiFetch<PlantDetail>(`/api/plants/${selectedPlantId}`, { token })
      .then((d) => setPlantDetail(d))
      .catch(() => setPlantDetail(null))
      .finally(() => setLoadingDetail(false));
  }, [token, selectedPlantId]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    try {
      const res = await apiFetch<{ token?: string }>("/auth/sign-in", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      if (!res.token) {
        throw new Error("Não foi possível obter o token JWT do Neon Auth.");
      }
      localStorage.setItem("ew_token", res.token);
      setToken(res.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Falha no login");
    }
  }

  function handleLogout() {
    void apiFetch("/auth/sign-out", { method: "POST" }).catch(() => undefined);
    localStorage.removeItem("ew_token");
    setToken(null);
  }

  async function handleCollectNow() {
    if (!token || collecting) return;
    setCollecting(true);
    setStatusMessage("Coletando leituras ao vivo dos fabricantes...");
    try {
      const res = await apiFetch<{
        accountsProcessed: number;
        readingsUpserted: number;
        alertsOpened: number;
        errors: Array<{ message: string }>;
      }>("/api/collect-now", { method: "POST", token });
      setStatusMessage(
        `Coleta concluída: ${res.readingsUpserted} leituras atualizadas, ${res.alertsOpened} alerta(s) aberto(s)${
          res.errors.length > 0 ? ` (${res.errors.length} erro(s))` : ""
        }.`
      );
      await loadAll(token);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Erro na coleta");
    } finally {
      setCollecting(false);
    }
  }

  async function handleSaveCredential(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !tenantId) return;
    setStatusMessage("Salvando credencial com criptografia AES-256-GCM...");
    try {
      const credentials =
        credProvider === "huawei"
          ? { userName: huaweiUser, systemCode: huaweiCode }
          : { apiKey: foxApiKey };

      await apiFetch("/api/integrations/credentials", {
        method: "POST",
        token,
        body: JSON.stringify({
          tenantId,
          provider: credProvider,
          label: credLabel,
          baseUrl:
            credProvider === "huawei"
              ? credBaseUrl
              : "https://www.foxesscloud.com",
          credentials,
        }),
      });
      setCredLabel("");
      setHuaweiUser("");
      setHuaweiCode("");
      setFoxApiKey("");
      setStatusMessage("Credencial salva com segurança no cofre do servidor.");
      await loadAll(token);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Erro ao salvar");
    }
  }

  async function handleTestConnection(accountId: string) {
    if (!token) return;
    setStatusMessage("Testando conexão com o fabricante...");
    try {
      const res = await apiFetch<{ ok: boolean; error?: string }>(
        `/api/integrations/${accountId}/test`,
        { method: "POST", token }
      );
      setStatusMessage(
        res.ok ? "Conexão OK!" : `Falha na conexão: ${res.error ?? "erro"}`
      );
      await loadAll(token);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Erro no teste");
    }
  }

  async function handleSyncPlants(accountId: string) {
    if (!token) return;
    setStatusMessage("Importando usinas do fabricante...");
    try {
      const res = await apiFetch<{ syncedCount: number }>(
        `/api/integrations/${accountId}/sync-plants`,
        { method: "POST", token }
      );
      setStatusMessage(`Importação concluída: ${res.syncedCount} usina(s).`);
      await loadAll(token);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Erro ao importar");
    }
  }

  async function handleAlertStatus(
    alertId: string,
    status: "reconhecido" | "resolvido"
  ) {
    if (!token) return;
    await apiFetch(`/api/alerts/${alertId}`, {
      method: "PATCH",
      token,
      body: JSON.stringify({ status }),
    });
    await loadAll(token);
  }

  async function handleCreateCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !tenantId) return;
    setStatusMessage("Criando acesso do cliente...");
    try {
      await apiFetch("/api/customers", {
        method: "POST",
        token,
        body: JSON.stringify({
          tenantId,
          name: newCustName,
          email: newCustEmail,
          password: newCustPassword,
          plantIds: newCustPlantId ? [newCustPlantId] : [],
        }),
      });
      setNewCustName("");
      setNewCustEmail("");
      setNewCustPassword("");
      setNewCustPlantId("");
      setStatusMessage("Cliente criado e pronto para acessar o app!");
      await loadAll(token);
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : "Erro ao criar cliente"
      );
    }
  }

  async function handleLinkCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !linkPlantId || !linkUserId) return;
    await apiFetch("/api/customers/link", {
      method: "POST",
      token,
      body: JSON.stringify({ plantId: linkPlantId, userId: linkUserId }),
    });
    setStatusMessage("Usina vinculada ao cliente!");
    await loadAll(token);
  }

  const kpis = useMemo(() => {
    let online = 0;
    let backup = 0;
    let offlineOrFault = 0;
    let totalPvW = 0;
    let totalTodayKwh = 0;

    for (const p of plants) {
      if (p.work_mode === "normal") online += 1;
      else if (p.work_mode === "backup") backup += 1;
      else if (p.work_mode === "offline" || p.work_mode === "fault") {
        offlineOrFault += 1;
      }
      if (p.pv_w) totalPvW += Number(p.pv_w) || 0;
      if (p.today_kwh) totalTodayKwh += Number(p.today_kwh) || 0;
    }

    return {
      total: plants.length,
      online,
      backup,
      offlineOrFault,
      totalPvKw: totalPvW / 1000,
      totalTodayKwh,
    };
  }, [plants]);

  const filteredPlants = useMemo(() => {
    return plants.filter((p) => {
      const matchesText =
        !plantSearch ||
        p.name.toLowerCase().includes(plantSearch.toLowerCase()) ||
        (p.city ?? "").toLowerCase().includes(plantSearch.toLowerCase());
      const matchesBrand = brandFilter === "all" || p.provider === brandFilter;
      const matchesStatus =
        statusFilter === "all" || (p.work_mode ?? "none") === statusFilter;
      return matchesText && matchesBrand && matchesStatus;
    });
  }, [plants, plantSearch, brandFilter, statusFilter]);

  const filteredAlerts = useMemo(() => {
    return alerts.filter(
      (a) =>
        alertSeverityFilter === "all" || a.severity === alertSeverityFilter
    );
  }, [alerts, alertSeverityFilter]);

  if (!token) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-slate-950">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-8 space-y-5 shadow-xl"
        >
          <div>
            <p className="text-xs uppercase tracking-widest text-emerald-400 font-semibold">
              EnergieWende • Videira/SC
            </p>
            <h1 className="text-2xl font-bold mt-1">
              Painel de Monitoramento Solar
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              Entre com sua conta Neon Auth para gerenciar usinas e alertas.
            </p>
          </div>

          {authError && (
            <div className="p-3 rounded-lg bg-red-950/60 border border-red-700 text-red-200 text-sm">
              {authError}
            </div>
          )}

          <div className="space-y-3">
            <label className="block text-sm">
              <span className="text-slate-300">E-mail</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-white"
              />
            </label>
            <label className="block text-sm">
              <span className="text-slate-300">Senha</span>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-white"
              />
            </label>
          </div>

          <button
            type="submit"
            className="w-full rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold py-2.5 transition"
          >
            Entrar
          </button>

          <p className="text-xs text-slate-500 text-center pt-2">
            Desenvolvido por{" "}
            <a
              href="https://www.apexcode.dev.br/"
              target="_blank"
              rel="noreferrer"
              className="text-emerald-400 underline"
            >
              ApexCode
            </a>{" "}
            • Suporte &amp; LGPD: contato@apexcode.dev.br
          </p>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-xs uppercase tracking-widest text-emerald-400 font-semibold">
            EnergieWende • Monitoramento
          </span>
          <h1 className="text-xl font-bold">Módulo de Usinas Solares</h1>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <button
            onClick={handleCollectNow}
            disabled={collecting}
            className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold transition"
          >
            {collecting ? "Coletando..." : "↻ Coletar agora"}
          </button>
          <span className="text-slate-400 hidden sm:inline">{userEmail}</span>
          <button
            onClick={handleLogout}
            className="px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800"
          >
            Sair
          </button>
        </div>
      </header>

      <nav className="border-b border-slate-800 px-6 flex gap-2 overflow-x-auto bg-slate-900/40">
        {(
          [
            ["usinas", `Usinas (${plants.length})`],
            [
              "alertas",
              `Alertas (${alerts.filter((a) => a.status !== "resolvido").length})`,
            ],
            ["saude", "Saúde"],
            ["integracoes", "Integrações"],
            ["clientes", "Clientes do App"],
            ["parametros", "Parâmetros"],
          ] as Array<[TabId, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`px-4 py-3 text-sm font-medium border-b-2 transition whitespace-nowrap ${
              tab === id
                ? "border-emerald-400 text-emerald-400"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {statusMessage && (
        <div className="mx-6 mt-4 p-3 rounded-lg bg-slate-800 border border-slate-700 text-sm flex justify-between items-center">
          <span>{statusMessage}</span>
          <button
            onClick={() => setStatusMessage(null)}
            className="text-slate-400 hover:text-white ml-4"
          >
            ✕
          </button>
        </div>
      )}

      <main className="flex-1 p-6 max-w-7xl w-full mx-auto space-y-6">
        {tab === "usinas" && (
          <section className="space-y-5">
            {/* KPI Summary Cards */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                <p className="text-xs text-slate-400">Total de Usinas</p>
                <p className="text-2xl font-bold mt-1">{kpis.total}</p>
              </div>
              <div className="rounded-xl border border-emerald-900/60 bg-emerald-950/30 p-4">
                <p className="text-xs text-emerald-300">Online</p>
                <p className="text-2xl font-bold text-emerald-400 mt-1">
                  {kpis.online}
                </p>
              </div>
              <div className="rounded-xl border border-amber-900/60 bg-amber-950/30 p-4">
                <p className="text-xs text-amber-300">Em Backup</p>
                <p className="text-2xl font-bold text-amber-400 mt-1">
                  {kpis.backup}
                </p>
              </div>
              <div className="rounded-xl border border-red-900/60 bg-red-950/30 p-4">
                <p className="text-xs text-red-300">Offline / Falha</p>
                <p className="text-2xl font-bold text-red-400 mt-1">
                  {kpis.offlineOrFault}
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                <p className="text-xs text-slate-400">Potência PV Agora</p>
                <p className="text-2xl font-bold text-sky-400 mt-1">
                  {kpis.totalPvKw.toFixed(1)} kW
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                <p className="text-xs text-slate-400">Geração Hoje</p>
                <p className="text-2xl font-bold text-emerald-300 mt-1">
                  {kpis.totalTodayKwh.toFixed(1)} kWh
                </p>
              </div>
            </div>

            {/* Search & Filters */}
            <div className="flex flex-wrap gap-3">
              <input
                placeholder="Buscar por nome ou cidade..."
                value={plantSearch}
                onChange={(e) => setPlantSearch(e.target.value)}
                className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm flex-1 min-w-[220px]"
              />
              <select
                value={brandFilter}
                onChange={(e) => setBrandFilter(e.target.value)}
                className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm"
              >
                <option value="all">Todas as marcas</option>
                <option value="huawei">Huawei</option>
                <option value="foxess">Fox ESS</option>
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm"
              >
                <option value="all">Todos os status</option>
                <option value="normal">Normal (Online)</option>
                <option value="backup">Backup (Sem Celesc)</option>
                <option value="offline">Offline</option>
                <option value="fault">Falha</option>
              </select>
            </div>

            {/* Plants Table */}
            <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-800/70 text-slate-300">
                  <tr>
                    <th className="p-3">Usina</th>
                    <th className="p-3">Marca / Tipo</th>
                    <th className="p-3">Potência PV</th>
                    <th className="p-3">Tensão Rede</th>
                    <th className="p-3">Bateria</th>
                    <th className="p-3">Hoje (kWh)</th>
                    <th className="p-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {filteredPlants.map((p) => (
                    <tr
                      key={p.id}
                      onClick={() => setSelectedPlantId(p.id)}
                      className="hover:bg-slate-800/60 cursor-pointer transition"
                    >
                      <td className="p-3">
                        <div className="font-medium text-white">{p.name}</div>
                        {p.city && (
                          <div className="text-xs text-slate-400">{p.city}</div>
                        )}
                      </td>
                      <td className="p-3 capitalize text-slate-300">
                        {p.provider ?? "-"} • {p.kind}
                      </td>
                      <td className="p-3 font-semibold text-sky-300">
                        {formatKw(p.pv_w)}
                      </td>
                      <td className="p-3 text-slate-300">
                        {p.grid_voltage_v
                          ? `${Number(p.grid_voltage_v).toFixed(0)} V`
                          : "—"}
                      </td>
                      <td className="p-3">
                        {p.battery_soc
                          ? `${Math.round(Number(p.battery_soc))}%`
                          : "—"}
                      </td>
                      <td className="p-3 font-medium text-emerald-300">
                        {p.today_kwh
                          ? `${Number(p.today_kwh).toFixed(1)} kWh`
                          : "—"}
                      </td>
                      <td className="p-3">
                        <span
                          className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                            p.work_mode === "backup"
                              ? "bg-amber-500/20 text-amber-300"
                              : p.work_mode === "fault"
                                ? "bg-red-500/20 text-red-300"
                                : p.work_mode === "offline"
                                  ? "bg-slate-700 text-slate-300"
                                  : p.work_mode === "normal"
                                    ? "bg-emerald-500/20 text-emerald-300"
                                    : "bg-slate-800 text-slate-400"
                          }`}
                        >
                          {p.work_mode ?? "sem leitura"}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {filteredPlants.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-slate-400">
                        Nenhuma usina encontrada com os filtros atuais.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {tab === "integracoes" && (
          <section className="space-y-6">
            <div className="grid lg:grid-cols-2 gap-6">
              <form
                onSubmit={handleSaveCredential}
                className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-4"
              >
                <h2 className="text-lg font-semibold">
                  Nova Conta de Fabricante
                </h2>
                <div className="grid grid-cols-2 gap-3">
                  <label className="text-sm">
                    <span className="text-slate-300">Fabricante</span>
                    <select
                      value={credProvider}
                      onChange={(e) =>
                        setCredProvider(e.target.value as "huawei" | "foxess")
                      }
                      className="mt-1 w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2"
                    >
                      <option value="huawei">Huawei FusionSolar</option>
                      <option value="foxess">Fox ESS (FoxCloud)</option>
                    </select>
                  </label>
                  <label className="text-sm">
                    <span className="text-slate-300">Apelido da conta</span>
                    <input
                      required
                      value={credLabel}
                      onChange={(e) => setCredLabel(e.target.value)}
                      placeholder="Ex: EnergieWende Principal"
                      className="mt-1 w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2"
                    />
                  </label>
                </div>

                {credProvider === "huawei" ? (
                  <>
                    <label className="block text-sm">
                      <span className="text-slate-300">
                        Base URL Northbound
                      </span>
                      <input
                        required
                        value={credBaseUrl}
                        onChange={(e) => setCredBaseUrl(e.target.value)}
                        className="mt-1 w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="text-sm">
                        <span className="text-slate-300">
                          Usuário Northbound
                        </span>
                        <input
                          required
                          value={huaweiUser}
                          onChange={(e) => setHuaweiUser(e.target.value)}
                          className="mt-1 w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2"
                        />
                      </label>
                      <label className="text-sm">
                        <span className="text-slate-300">System Code</span>
                        <input
                          type="password"
                          required
                          value={huaweiCode}
                          onChange={(e) => setHuaweiCode(e.target.value)}
                          className="mt-1 w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2"
                        />
                      </label>
                    </div>
                  </>
                ) : (
                  <label className="block text-sm">
                    <span className="text-slate-300">
                      FoxCloud API Key (Instalador)
                    </span>
                    <input
                      type="password"
                      required
                      value={foxApiKey}
                      onChange={(e) => setFoxApiKey(e.target.value)}
                      className="mt-1 w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2"
                    />
                  </label>
                )}

                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm"
                >
                  Salvar credencial criptografada
                </button>
              </form>

              <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-3">
                <h2 className="text-lg font-semibold">Contas Conectadas</h2>
                {accounts.map((acc) => (
                  <div
                    key={acc.id}
                    className="p-4 rounded-lg bg-slate-800/70 border border-slate-700 space-y-2"
                  >
                    <div className="flex justify-between items-center">
                      <div>
                        <span className="font-semibold">{acc.label}</span>
                        <span className="ml-2 text-xs uppercase px-2 py-0.5 rounded bg-slate-700">
                          {acc.provider}
                        </span>
                      </div>
                      <span
                        className={`text-xs font-semibold px-2 py-0.5 rounded ${
                          acc.status === "ok"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : "bg-red-500/20 text-red-300"
                        }`}
                      >
                        {acc.status}
                      </span>
                    </div>
                    {acc.last_ok_at && (
                      <p className="text-xs text-slate-400">
                        Último sucesso:{" "}
                        {new Date(acc.last_ok_at).toLocaleString("pt-BR")}
                      </p>
                    )}
                    {acc.last_error && (
                      <p className="text-xs text-red-300">{acc.last_error}</p>
                    )}
                    <div className="flex gap-2 pt-1">
                      <button
                        onClick={() => handleTestConnection(acc.id)}
                        className="px-3 py-1.5 text-xs rounded-lg bg-slate-700 hover:bg-slate-600"
                      >
                        Testar conexão
                      </button>
                      <button
                        onClick={() => handleSyncPlants(acc.id)}
                        className="px-3 py-1.5 text-xs rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
                      >
                        Importar usinas
                      </button>
                    </div>
                  </div>
                ))}
                {accounts.length === 0 && (
                  <p className="text-sm text-slate-400">
                    Nenhuma conta configurada ainda.
                  </p>
                )}
              </div>
            </div>

            {/* Integration Logs */}
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-3">
              <h2 className="text-lg font-semibold">
                Logs Recentes de Integração
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-2 pr-3">Data/Hora</th>
                      <th className="py-2 pr-3">Conta</th>
                      <th className="py-2 pr-3">Endpoint</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2">Mensagem</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {logs.map((l) => (
                      <tr key={l.id}>
                        <td className="py-2 pr-3 text-slate-400 whitespace-nowrap">
                          {new Date(l.ts).toLocaleString("pt-BR")}
                        </td>
                        <td className="py-2 pr-3 font-medium">
                          {l.account_label} ({l.provider})
                        </td>
                        <td className="py-2 pr-3 font-mono text-slate-300">
                          {l.endpoint}
                        </td>
                        <td className="py-2 pr-3">
                          <span
                            className={`px-2 py-0.5 rounded font-semibold ${
                              l.ok
                                ? "bg-emerald-500/20 text-emerald-300"
                                : "bg-red-500/20 text-red-300"
                            }`}
                          >
                            {l.ok ? "OK" : "ERRO"}
                          </span>
                        </td>
                        <td className="py-2 text-slate-300">
                          {l.message ?? "—"}
                        </td>
                      </tr>
                    ))}
                    {logs.length === 0 && (
                      <tr>
                        <td
                          colSpan={5}
                          className="py-4 text-center text-slate-500"
                        >
                          Nenhum log registrado ainda.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {tab === "alertas" && (
          <section className="space-y-4">
            <div className="flex gap-3">
              <select
                value={alertSeverityFilter}
                onChange={(e) => setAlertSeverityFilter(e.target.value)}
                className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm"
              >
                <option value="all">Todas as severidades</option>
                <option value="alta">Alta</option>
                <option value="media">Média</option>
                <option value="info">Info</option>
              </select>
            </div>
            <div className="space-y-3">
              {filteredAlerts.map((a) => (
                <div
                  key={a.id}
                  className="p-4 rounded-xl border border-slate-800 bg-slate-900 flex flex-wrap justify-between items-center gap-4"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-xs uppercase font-bold px-2 py-0.5 rounded ${
                          a.severity === "alta"
                            ? "bg-red-500/20 text-red-300"
                            : "bg-amber-500/20 text-amber-300"
                        }`}
                      >
                        {a.severity}
                      </span>
                      <span className="font-semibold">{a.type}</span>
                      <span className="text-xs text-slate-400">
                        • {a.plant_name ?? "Regional"} ({a.status})
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-1">
                      Aberto em {new Date(a.opened_at).toLocaleString("pt-BR")}
                    </p>
                  </div>
                  {a.status !== "resolvido" && (
                    <div className="flex gap-2">
                      {a.status === "aberto" && (
                        <button
                          onClick={() => handleAlertStatus(a.id, "reconhecido")}
                          className="px-3 py-1.5 text-xs rounded-lg bg-amber-600 hover:bg-amber-500 text-white"
                        >
                          Reconhecer
                        </button>
                      )}
                      <button
                        onClick={() => handleAlertStatus(a.id, "resolvido")}
                        className="px-3 py-1.5 text-xs rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
                      >
                        Resolver
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {filteredAlerts.length === 0 && (
                <p className="text-sm text-slate-400">
                  Nenhum alerta registrado.
                </p>
              )}
            </div>
          </section>
        )}

        {tab === "clientes" && (
          <section className="grid lg:grid-cols-3 gap-6">
            <form
              onSubmit={handleCreateCustomer}
              className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-3"
            >
              <h2 className="text-lg font-semibold">Novo Cliente do App</h2>
              <label className="block text-sm">
                <span className="text-slate-300">Nome completo</span>
                <input
                  required
                  value={newCustName}
                  onChange={(e) => setNewCustName(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2"
                />
              </label>
              <label className="block text-sm">
                <span className="text-slate-300">E-mail</span>
                <input
                  type="email"
                  required
                  value={newCustEmail}
                  onChange={(e) => setNewCustEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2"
                />
              </label>
              <label className="block text-sm">
                <span className="text-slate-300">Senha inicial (mín. 8)</span>
                <input
                  type="password"
                  minLength={8}
                  required
                  value={newCustPassword}
                  onChange={(e) => setNewCustPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2"
                />
              </label>
              <label className="block text-sm">
                <span className="text-slate-300">Usina inicial (opcional)</span>
                <select
                  value={newCustPlantId}
                  onChange={(e) => setNewCustPlantId(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2"
                >
                  <option value="">Vincular depois...</option>
                  {plants.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="submit"
                className="w-full px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm"
              >
                Criar acesso
              </button>
            </form>

            <form
              onSubmit={handleLinkCustomer}
              className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-4"
            >
              <h2 className="text-lg font-semibold">
                Vincular Usina a Cliente
              </h2>
              <label className="block text-sm">
                <span className="text-slate-300">Cliente</span>
                <select
                  required
                  value={linkUserId}
                  onChange={(e) => setLinkUserId(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2"
                >
                  <option value="">Selecione...</option>
                  {customers.map((c) => (
                    <option key={c.user_id} value={c.user_id}>
                      {c.name ?? c.email} ({c.email})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                <span className="text-slate-300">Usina</span>
                <select
                  required
                  value={linkPlantId}
                  onChange={(e) => setLinkPlantId(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2"
                >
                  <option value="">Selecione...</option>
                  {plants.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="submit"
                className="w-full px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm"
              >
                Vincular usina
              </button>
            </form>

            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5 space-y-3">
              <h2 className="text-lg font-semibold">
                Clientes Cadastrados ({customers.length})
              </h2>
              {customers.map((c) => (
                <div
                  key={c.user_id}
                  className="p-3 rounded-lg bg-slate-800/60 border border-slate-700 text-sm"
                >
                  <div className="font-semibold">{c.name ?? c.email}</div>
                  <div className="text-xs text-slate-400">{c.email}</div>
                  <div className="text-xs text-emerald-300 mt-1">
                    Usinas:{" "}
                    {c.plants.length > 0
                      ? c.plants.map((p) => p.plant_name).join(", ")
                      : "nenhuma vinculada"}
                  </div>
                </div>
              ))}
              {customers.length === 0 && (
                <p className="text-sm text-slate-400">
                  Nenhum cliente cadastrado ainda.
                </p>
              )}
            </div>
          </section>
        )}

        {tab === "saude" && (
          <section className="grid md:grid-cols-3 gap-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <h3 className="font-semibold text-amber-300">
                Usinas sem comunicação ({health?.offlinePlants.length ?? 0})
              </h3>
              <ul className="mt-3 space-y-2 text-sm text-slate-300">
                {(health?.offlinePlants ?? []).map((p) => (
                  <li key={p.id}>
                    {p.name} ({p.city ?? "—"})
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <h3 className="font-semibold text-red-300">
                Contas com erro/limite ({health?.erroredAccounts.length ?? 0})
              </h3>
              <ul className="mt-3 space-y-2 text-sm text-slate-300">
                {(health?.erroredAccounts ?? []).map((a) => (
                  <li key={a.id}>
                    {a.label} ({a.status}): {a.last_error ?? "—"}
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <h3 className="font-semibold text-red-400">
                Quedas regionais abertas ({health?.regionalAlerts.length ?? 0})
              </h3>
              <ul className="mt-3 space-y-2 text-sm text-slate-300">
                {(health?.regionalAlerts ?? []).map((r) => (
                  <li key={r.id}>
                    {String(r.data?.city ?? "Região")} —{" "}
                    {String(r.data?.affectedCount ?? 0)} usinas
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}

        {tab === "parametros" && (
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
            <h2 className="text-lg font-semibold mb-3">
              Parâmetros das Regras de Alerta
            </h2>
            <pre className="text-xs bg-slate-950 p-4 rounded-lg overflow-x-auto text-emerald-300">
              {JSON.stringify(alertParams, null, 2)}
            </pre>
          </section>
        )}
      </main>

      {/* Plant Detail Drawer Modal */}
      {selectedPlantId && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex justify-end"
          onClick={() => setSelectedPlantId(null)}
        >
          <div
            className="w-full max-w-xl bg-slate-900 border-l border-slate-800 h-full overflow-y-auto p-6 space-y-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-between items-start gap-4">
              <div>
                <p className="text-xs uppercase tracking-wider text-emerald-400 font-semibold">
                  Detalhe da Usina
                </p>
                <h2 className="text-2xl font-bold mt-1">
                  {plantDetail?.plant.name ?? "Carregando..."}
                </h2>
                {plantDetail?.plant.city && (
                  <p className="text-sm text-slate-400">
                    {plantDetail.plant.city}
                  </p>
                )}
              </div>
              <button
                onClick={() => setSelectedPlantId(null)}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm"
              >
                Fechar ✕
              </button>
            </div>

            {loadingDetail && (
              <p className="text-sm text-slate-400">Carregando leituras...</p>
            )}

            {plantDetail && !loadingDetail && (
              <>
                {(() => {
                  const latest =
                    plantDetail.readings[plantDetail.readings.length - 1];
                  const todayEnergy =
                    plantDetail.dailyEnergy[plantDetail.dailyEnergy.length - 1];
                  return (
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-xl bg-slate-950 border border-slate-800 p-4">
                        <p className="text-xs text-slate-400">Potência PV</p>
                        <p className="text-xl font-bold text-sky-400 mt-1">
                          {formatKw(latest?.pv_w)}
                        </p>
                      </div>
                      <div className="rounded-xl bg-slate-950 border border-slate-800 p-4">
                        <p className="text-xs text-slate-400">Tensão Celesc</p>
                        <p className="text-xl font-bold text-slate-100 mt-1">
                          {latest?.grid_voltage_v
                            ? `${Number(latest.grid_voltage_v).toFixed(1)} V`
                            : "—"}
                        </p>
                      </div>
                      <div className="rounded-xl bg-slate-950 border border-slate-800 p-4">
                        <p className="text-xs text-slate-400">Bateria</p>
                        <p className="text-xl font-bold text-emerald-400 mt-1">
                          {latest?.battery_soc
                            ? `${Math.round(Number(latest.battery_soc))}%`
                            : "—"}
                        </p>
                      </div>
                      <div className="rounded-xl bg-slate-950 border border-slate-800 p-4">
                        <p className="text-xs text-slate-400">Último dia (kWh)</p>
                        <p className="text-xl font-bold text-emerald-300 mt-1">
                          {todayEnergy?.generated_kwh
                            ? `${Number(todayEnergy.generated_kwh).toFixed(1)} kWh`
                            : "—"}
                        </p>
                      </div>
                    </div>
                  );
                })()}

                {/* Daily Generation Bar Chart */}
                <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-200">
                    Geração Diária (últimos 14 dias — kWh)
                  </h3>
                  {plantDetail.dailyEnergy.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Sem histórico diário ainda.
                    </p>
                  ) : (
                    (() => {
                      const slice = plantDetail.dailyEnergy.slice(-14);
                      const maxKwh = Math.max(
                        1,
                        ...slice.map((d) => Number(d.generated_kwh ?? 0))
                      );
                      return (
                        <div className="space-y-1.5">
                          {slice.map((d) => {
                            const val = Number(d.generated_kwh ?? 0);
                            const pct = Math.max(
                              3,
                              Math.round((val / maxKwh) * 100)
                            );
                            return (
                              <div
                                key={d.day}
                                className="flex items-center gap-2 text-xs"
                              >
                                <span className="w-12 text-slate-400">
                                  {d.day.slice(5, 10)}
                                </span>
                                <div className="flex-1 h-3 bg-slate-800 rounded overflow-hidden">
                                  <div
                                    className="h-full bg-emerald-500 rounded"
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                                <span className="w-14 text-right font-mono text-slate-200">
                                  {val.toFixed(1)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()
                  )}
                </div>

                {/* Plant Alerts */}
                <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 space-y-2">
                  <h3 className="text-sm font-semibold text-slate-200">
                    Alertas da Usina ({plantDetail.alerts.length})
                  </h3>
                  {plantDetail.alerts.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Nenhum alerta para esta usina.
                    </p>
                  ) : (
                    plantDetail.alerts.map((a) => (
                      <div
                        key={a.id}
                        className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 text-xs flex justify-between"
                      >
                        <span className="font-semibold">
                          {a.type} ({a.severity})
                        </span>
                        <span className="text-slate-400">{a.status}</span>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <footer className="border-t border-slate-800 px-6 py-4 text-xs text-slate-400 flex flex-wrap justify-between gap-2">
        <span>
          Desenvolvido e distribuído por{" "}
          <a
            href="https://www.apexcode.dev.br/"
            target="_blank"
            rel="noreferrer"
            className="text-emerald-400 underline"
          >
            ApexCode
          </a>
        </span>
        <span className="flex gap-4">
          <a
            href="https://wa.me/5549999281878"
            target="_blank"
            rel="noreferrer"
            className="hover:text-white"
          >
            WhatsApp: (49) 99928-1878
          </a>
          <a
            href="mailto:contato@apexcode.dev.br"
            className="hover:text-white"
          >
            Suporte &amp; LGPD: contato@apexcode.dev.br
          </a>
        </span>
      </footer>
    </div>
  );
}
