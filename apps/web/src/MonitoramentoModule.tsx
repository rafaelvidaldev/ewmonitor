import React, { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, UnauthorizedError } from "./lib/api";
import { TvDashboard } from "./TvDashboard";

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

type SortKey = "priority" | "pv" | "today" | "name";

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
  plant_count?: number;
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
  month_kwh?: string | null;
  total_kwh?: string | null;
  device_count?: number;
}

interface PlantDevice {
  id: string;
  provider_device_id: string;
  kind: "inverter" | "battery" | "meter" | "other";
  model: string | null;
  serial: string | null;
}

interface PlantDetail {
  plant: PlantRow;
  devices?: PlantDevice[];
  latestRaw?: {
    station?: { dataItemMap?: Record<string, unknown> };
    dataItemMap?: Record<string, unknown>;
    devices?: Array<{
      devTypeId: number;
      kpi: { devId?: number | string; sn?: string; dataItemMap?: Record<string, unknown> };
    }>;
  } | null;
  readings: Array<{
    ts: string;
    pv_w: string | null;
    load_w: string | null;
    grid_w?: string | null;
    battery_w?: string | null;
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

function formatRelativeTime(iso: string | null): string {
  if (!iso) return "sem leitura";
  const diffMin = Math.max(
    0,
    Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  );
  if (diffMin < 1) return "agora";
  if (diffMin < 60) return `há ${diffMin} min`;
  const hours = Math.floor(diffMin / 60);
  if (hours < 24) return `há ${hours}h`;
  return `há ${Math.floor(hours / 24)}d`;
}

function getPlantStatusMeta(p: Pick<PlantRow, "work_mode" | "grid_status">) {
  if (p.work_mode === "backup" || p.grid_status === "off") {
    return {
      key: "backup",
      label: "Na bateria",
      sublabel: "Sem energia da Celesc",
      dotClass: "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)] animate-pulse",
      badgeClass: "bg-amber-500/12 text-amber-300 ring-1 ring-amber-500/30",
      priority: 0,
    };
  }
  if (p.work_mode === "fault") {
    return {
      key: "fault",
      label: "Falha",
      sublabel: "Atenção necessária",
      dotClass: "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.7)] animate-pulse",
      badgeClass: "bg-rose-500/12 text-rose-300 ring-1 ring-rose-500/30",
      priority: 1,
    };
  }
  if (p.work_mode === "normal") {
    return {
      key: "normal",
      label: "Online",
      sublabel: "Operação normal",
      dotClass: "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.55)]",
      badgeClass: "bg-emerald-500/12 text-emerald-300 ring-1 ring-emerald-500/25",
      priority: 2,
    };
  }
  if (p.work_mode === "offline") {
    return {
      key: "offline",
      label: "Sem sinal",
      sublabel: "Sem comunicação",
      dotClass: "bg-slate-500",
      badgeClass: "bg-slate-800/90 text-slate-300 ring-1 ring-white/10",
      priority: 3,
    };
  }
  return {
    key: "none",
    label: "Aguardando",
    sublabel: "Sem leitura",
    dotClass: "bg-slate-600",
    badgeClass: "bg-slate-900 text-slate-400 ring-1 ring-white/10",
    priority: 4,
  };
}

const ALERT_LABELS: Record<string, string> = {
  grid_outage: "Sem energia da Celesc",
  low_battery_backup: "Bateria baixa no backup",
  no_communication: "Usina sem comunicação",
  inverter_fault: "Falha no inversor",
  zero_generation: "Geração zero de dia",
  regional_outage: "Queda regional",
};

function PowerCurveSvg({
  readings,
}: {
  readings: PlantDetail["readings"];
}) {
  const points = readings
    .map((r) => ({
      ts: new Date(r.ts),
      kw: Number(r.pv_w ?? 0) / 1000,
    }))
    .filter((p) => Number.isFinite(p.kw));

  if (points.length < 2) {
    return (
      <p className="text-xs text-slate-500 py-6 text-center">
        Coleta mais leituras ao longo do dia para desenhar a curva de potência.
      </p>
    );
  }

  const width = 480;
  const height = 140;
  const padX = 12;
  const padY = 14;
  const maxKw = Math.max(0.5, ...points.map((p) => p.kw));

  const coords = points.map((p, idx) => {
    const x =
      padX + (idx / Math.max(1, points.length - 1)) * (width - padX * 2);
    const y = height - padY - (p.kw / maxKw) * (height - padY * 2);
    return { x, y, kw: p.kw, ts: p.ts };
  });

  const linePath = coords
    .map((c, i) => `${i === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(" ");
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(
    height - padY
  ).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`;

  return (
    <div className="space-y-2">
      <div className="flex justify-between text-[11px] text-slate-400 tabular-nums">
        <span>Pico: {maxKw.toFixed(2)} kW</span>
        <span>{points.length} leituras (24h)</span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-36 overflow-visible"
      >
        <defs>
          <linearGradient id="pvAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.0" />
          </linearGradient>
        </defs>
        <line
          x1={padX}
          y1={height - padY}
          x2={width - padX}
          y2={height - padY}
          stroke="rgba(148,163,184,0.15)"
          strokeWidth="1"
        />
        <path d={areaPath} fill="url(#pvAreaGrad)" />
        <path
          d={linePath}
          fill="none"
          stroke="#38BDF8"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <div className="flex justify-between text-[11px] text-slate-500 tabular-nums">
        <span>
          {points[0].ts.toLocaleTimeString("pt-BR", {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </span>
        <span>
          {points[points.length - 1].ts.toLocaleTimeString("pt-BR", {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </span>
      </div>
    </div>
  );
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
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [tvMode, setTvMode] = useState<boolean>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("tv") === "1";
  });

  // Selected plant detail drawer
  const [selectedPlantId, setSelectedPlantId] = useState<string | null>(null);
  const [plantDetail, setPlantDetail] = useState<PlantDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Filters & sorting
  const [plantSearch, setPlantSearch] = useState("");
  const [brandFilter, setBrandFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sortBy, setSortBy] = useState<SortKey>("priority");
  const [alertSeverityFilter, setAlertSeverityFilter] = useState("all");

  // New credential form
  const [credProvider, setCredProvider] = useState<
    "huawei" | "foxess" | "fronius"
  >("huawei");
  const [credLabel, setCredLabel] = useState("");
  const [credBaseUrl, setCredBaseUrl] = useState(
    "https://la5.fusionsolar.huawei.com/thirdData/"
  );
  const [huaweiUser, setHuaweiUser] = useState("");
  const [huaweiCode, setHuaweiCode] = useState("");
  const [foxApiKey, setFoxApiKey] = useState("");
  const [froniusBaseUrl, setFroniusBaseUrl] = useState(
    "https://api.solarweb.com/swqapi"
  );
  const [froniusKeyId, setFroniusKeyId] = useState("");
  const [froniusKeyValue, setFroniusKeyValue] = useState("");
  const [froniusUserId, setFroniusUserId] = useState("");
  const [froniusPassword, setFroniusPassword] = useState("");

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
      setLastSyncedAt(new Date());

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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && selectedPlantId) {
        setSelectedPlantId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedPlantId]);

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
      if (err instanceof UnauthorizedError) {
        setToken(null);
        setAuthError(err.message);
        return;
      }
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
          : credProvider === "foxess"
            ? { apiKey: foxApiKey }
            : {
                accessKeyId: froniusKeyId,
                accessKeyValue: froniusKeyValue,
                ...(froniusUserId.trim() ? { userId: froniusUserId.trim() } : {}),
                ...(froniusPassword ? { password: froniusPassword } : {}),
              };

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
              : credProvider === "foxess"
                ? "https://www.foxesscloud.com"
                : froniusBaseUrl,
          credentials,
        }),
      });
      setCredLabel("");
      setHuaweiUser("");
      setHuaweiCode("");
      setFoxApiKey("");
      setFroniusKeyId("");
      setFroniusKeyValue("");
      setFroniusUserId("");
      setFroniusPassword("");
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

  async function handleDeleteAccount(acc: ProviderAccount) {
    if (!token) return;
    const confirmed = window.confirm(
      `Remover a integração "${acc.label}" (${acc.provider.toUpperCase()})? As credenciais salvas também serão excluídas.`
    );
    if (!confirmed) return;

    setStatusMessage(`Removendo integração "${acc.label}"...`);
    try {
      await apiFetch(`/api/integrations/${acc.id}`, {
        method: "DELETE",
        token,
      });
      setStatusMessage(`Integração "${acc.label}" removida com sucesso.`);
      await loadAll(token);
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : "Erro ao remover integração"
      );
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
    let fault = 0;
    let offline = 0;
    let totalPvW = 0;
    let maxPvW = 1;
    let totalTodayKwh = 0;
    let generatingCount = 0;

    for (const p of plants) {
      const st = getPlantStatusMeta(p).key;
      if (st === "normal") online += 1;
      else if (st === "backup") backup += 1;
      else if (st === "fault") fault += 1;
      else offline += 1;

      const pv = Number(p.pv_w ?? 0);
      if (Number.isFinite(pv) && pv > 0) {
        totalPvW += pv;
        generatingCount += 1;
        if (pv > maxPvW) maxPvW = pv;
      }
      const kwh = Number(p.today_kwh ?? 0);
      if (Number.isFinite(kwh) && kwh > 0) {
        totalTodayKwh += kwh;
      }
    }

    const openAlerts = alerts.filter((a) => a.status !== "resolvido");
    const highAlerts = openAlerts.filter((a) => a.severity === "alta");

    return {
      total: plants.length,
      online,
      backup,
      fault,
      offline,
      totalPvKw: totalPvW / 1000,
      maxPvW,
      totalTodayKwh,
      generatingCount,
      openAlertsCount: openAlerts.length,
      highAlertsCount: highAlerts.length,
    };
  }, [plants, alerts]);

  const filteredPlants = useMemo(() => {
    const list = plants.filter((p) => {
      const matchesText =
        !plantSearch ||
        p.name.toLowerCase().includes(plantSearch.toLowerCase()) ||
        (p.city ?? "").toLowerCase().includes(plantSearch.toLowerCase());
      const matchesBrand = brandFilter === "all" || p.provider === brandFilter;
      const st = getPlantStatusMeta(p).key;
      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "attention"
          ? st === "backup" || st === "fault"
          : statusFilter === "offline"
            ? st === "offline" || st === "none"
            : st === statusFilter);
      return matchesText && matchesBrand && matchesStatus;
    });

    return [...list].sort((a, b) => {
      if (sortBy === "pv") {
        return Number(b.pv_w ?? -1) - Number(a.pv_w ?? -1);
      }
      if (sortBy === "today") {
        return Number(b.today_kwh ?? -1) - Number(a.today_kwh ?? -1);
      }
      if (sortBy === "name") {
        return a.name.localeCompare(b.name, "pt-BR");
      }
      // Priority: backup/fault first, then online by PV descending, then offline
      const pa = getPlantStatusMeta(a).priority;
      const pb = getPlantStatusMeta(b).priority;
      if (pa !== pb) return pa - pb;
      return Number(b.pv_w ?? -1) - Number(a.pv_w ?? -1);
    });
  }, [plants, plantSearch, brandFilter, statusFilter, sortBy]);

  const filteredAlerts = useMemo(() => {
    return alerts.filter(
      (a) =>
        alertSeverityFilter === "all" || a.severity === alertSeverityFilter
    );
  }, [alerts, alertSeverityFilter]);

  if (!token) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 ew-bg-solar">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-md bg-[#0F172A]/85 backdrop-blur-xl border border-white/[0.1] rounded-2xl p-8 space-y-6 shadow-2xl"
        >
          <div className="space-y-3">
            <img
              src="/logos/logo-dark.png"
              alt="EnergieWende Energia Solar"
              className="h-11 w-auto object-contain"
            />
            <div className="pt-1">
              <h1 className="text-xl font-bold tracking-tight text-white">
                Painel de Monitoramento Solar
              </h1>
              <p className="text-sm text-slate-400 mt-0.5">
                Acesse o painel operacional para acompanhar usinas e alertas.
              </p>
            </div>
          </div>

          {authError && (
            <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-sm">
              {authError}
            </div>
          )}

          <div className="space-y-4">
            <label className="block text-sm">
              <span className="text-slate-300 font-medium">E-mail</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="contato@energiewende.com.br"
                className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 focus:border-emerald-400 focus:outline-none px-3.5 py-2.5 text-white transition"
              />
            </label>
            <label className="block text-sm">
              <span className="text-slate-300 font-medium">Senha</span>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 focus:border-emerald-400 focus:outline-none px-3.5 py-2.5 text-white transition"
              />
            </label>
          </div>

          <button
            type="submit"
            className="w-full rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold py-2.5 transition shadow-lg shadow-emerald-500/10"
          >
            Entrar no painel
          </button>

          <p className="text-xs text-slate-500 text-center pt-1">
            Desenvolvido por{" "}
            <a
              href="https://www.apexcode.dev.br/"
              target="_blank"
              rel="noreferrer"
              className="text-slate-300 hover:text-emerald-400 underline underline-offset-2"
            >
              ApexCode
            </a>{" "}
            • LGPD: contato@apexcode.dev.br
          </p>
        </form>
      </div>
    );
  }

  const onlinePct =
    kpis.total > 0 ? Math.round((kpis.online / kpis.total) * 100) : 0;
  const backupPct =
    kpis.total > 0 ? Math.round((kpis.backup / kpis.total) * 100) : 0;
  const faultPct =
    kpis.total > 0 ? Math.round((kpis.fault / kpis.total) * 100) : 0;

  if (tvMode) {
    return (
      <TvDashboard
        plants={plants}
        alerts={alerts}
        lastSyncedAt={lastSyncedAt}
        onRefresh={() => loadAll(token)}
        onCollectNow={handleCollectNow}
        collecting={collecting}
        onExit={() => {
          setTvMode(false);
          const url = new URL(window.location.href);
          url.searchParams.delete("tv");
          window.history.replaceState({}, "", url.toString());
        }}
      />
    );
  }

  return (
    <div className="min-h-screen flex flex-col ew-bg-solar text-slate-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#070B14]/75 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <img
              src="/logos/logo-dark.png"
              alt="EnergieWende Energia Solar"
              className="h-8 sm:h-9 w-auto object-contain"
            />
            <div className="hidden sm:block pl-4 border-l border-white/[0.08]">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-200">
                  Monitoramento Solar
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                {lastSyncedAt
                  ? `Atualizado às ${lastSyncedAt.toLocaleTimeString("pt-BR", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}`
                  : "Conectado ao Neon"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 text-sm">
            <button
              onClick={() => {
                setTvMode(true);
                const url = new URL(window.location.href);
                url.searchParams.set("tv", "1");
                window.history.replaceState({}, "", url.toString());
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-slate-200 font-semibold text-xs transition"
            >
              📺 Modo TV
            </button>
            <button
              onClick={handleCollectNow}
              disabled={collecting}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-xs transition shadow-lg shadow-emerald-500/10"
            >
              <span className={collecting ? "animate-spin" : ""}>↻</span>
              {collecting ? "Coletando..." : "Coletar agora"}
            </button>
            <div className="hidden md:flex items-center gap-2 pl-2 border-l border-white/[0.08]">
              <span className="text-xs text-slate-400">{userEmail}</span>
              <button
                onClick={handleLogout}
                className="px-3 py-1.5 text-xs rounded-lg text-slate-300 hover:text-white hover:bg-white/[0.06] transition"
              >
                Sair
              </button>
            </div>
          </div>
        </div>

        {/* Clean Tab Bar */}
        <div className="max-w-7xl mx-auto px-6 flex gap-1 overflow-x-auto">
          {(
            [
              ["usinas", "Usinas", kpis.total],
              ["alertas", "Alertas", kpis.openAlertsCount],
              ["saude", "Saúde", (health?.offlinePlants.length ?? 0) + (health?.erroredAccounts.length ?? 0)],
              ["integracoes", "Integrações", accounts.length],
              ["clientes", "Clientes do App", customers.length],
              ["parametros", "Parâmetros", null],
            ] as Array<[TabId, string, number | null]>
          ).map(([id, label, badge]) => {
            const active = tab === id;
            return (
              <button
                key={id}
                onClick={() => {
                  setSelectedPlantId(null);
                  setTab(id);
                }}
                className={`relative px-3.5 py-2.5 text-sm font-medium transition whitespace-nowrap flex items-center gap-2 ${
                  active
                    ? "text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <span>{label}</span>
                {badge !== null && (
                  <span
                    className={`text-[11px] tabular-nums px-1.5 py-0.5 rounded-md ${
                      active
                        ? "bg-emerald-500/20 text-emerald-300"
                        : id === "alertas" && badge > 0
                          ? "bg-rose-500/20 text-rose-300"
                          : "bg-white/[0.06] text-slate-400"
                    }`}
                  >
                    {badge}
                  </span>
                )}
                {active && (
                  <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-emerald-400" />
                )}
              </button>
            );
          })}
        </div>
      </header>

      {/* Toast Status Banner */}
      {statusMessage && (
        <div className="max-w-7xl w-full mx-auto px-6 pt-4">
          <div className="px-4 py-2.5 rounded-xl bg-[#0F172A] border border-white/10 text-sm text-slate-200 flex justify-between items-center">
            <span>{statusMessage}</span>
            <button
              onClick={() => setStatusMessage(null)}
              className="text-slate-400 hover:text-white ml-4 text-xs"
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-6 space-y-6">
        {selectedPlantId ? (
          <section className="space-y-6">
            {/* Full-Page Plant Header */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1.5">
                <button
                  onClick={() => setSelectedPlantId(null)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400 hover:text-emerald-300 transition"
                >
                  ← Voltar para Usinas
                </button>
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-3xl font-extrabold tracking-tight text-white">
                    {plantDetail?.plant.name ?? "Carregando usina..."}
                  </h2>
                  {plantDetail?.plant.kwp && (
                    <span className="px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/[0.08] text-xs font-semibold text-slate-200 tabular-nums">
                      {Number(plantDetail.plant.kwp).toFixed(1)} kWp
                    </span>
                  )}
                  {plantDetail?.plant.kind && (
                    <span className="px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/[0.08] text-xs text-slate-300">
                      {plantDetail.plant.kind === "hybrid" ? "Híbrida" : "On-Grid"}
                    </span>
                  )}
                </div>
                {plantDetail?.plant.city && (
                  <p className="text-sm text-slate-400">
                    {plantDetail.plant.city}
                  </p>
                )}
              </div>

              {plantDetail && (() => {
                const latest =
                  plantDetail.readings[plantDetail.readings.length - 1];
                const st = getPlantStatusMeta({
                  work_mode: latest?.work_mode ?? null,
                  grid_status: latest?.grid_status ?? null,
                });
                return (
                  <div
                    className={`rounded-2xl px-5 py-3 flex items-center gap-4 ${st.badgeClass}`}
                  >
                    <span className={`h-3 w-3 rounded-full ${st.dotClass}`} />
                    <div>
                      <div className="font-bold text-sm">{st.label}</div>
                      <div className="text-xs opacity-80">
                        {st.sublabel} • {formatRelativeTime(latest?.ts ?? null)}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>

            {loadingDetail && (
              <div className="rounded-2xl bg-[#0F172A]/85 border border-white/[0.07] p-12 text-center text-sm text-slate-400">
                Carregando telemetria completa da usina...
              </div>
            )}

            {plantDetail && !loadingDetail && (() => {
              const latest =
                plantDetail.readings[plantDetail.readings.length - 1];
              const todayEnergy =
                plantDetail.dailyEnergy[plantDetail.dailyEnergy.length - 1];
              const stationMap =
                plantDetail.latestRaw?.station?.dataItemMap ??
                plantDetail.latestRaw?.dataItemMap ??
                {};
              const rawDevices = plantDetail.latestRaw?.devices ?? [];
              const inverters = rawDevices.filter(
                (d) => d.devTypeId === 1 || d.devTypeId === 38
              );
              const batteries = rawDevices.filter((d) => d.devTypeId === 39);

              const num = (v: unknown) => {
                const n = Number(v);
                return v !== null && v !== undefined && v !== "" && Number.isFinite(n)
                  ? n
                  : null;
              };

              const dayPower =
                num(stationMap.day_power) ?? num(todayEnergy?.generated_kwh);
              const monthPower = num(stationMap.month_power);
              const totalPower = num(stationMap.total_power);
              const totalIncome = num(stationMap.total_income);

              return (
                <>
                  {/* Top Instantaneous + Accumulated KPI Strip */}
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 tabular-nums">
                    <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5">
                      <p className="text-xs text-slate-400">Potência PV Agora</p>
                      <p className="text-2xl font-bold text-sky-400 mt-1.5">
                        {formatKw(latest?.pv_w)}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5">
                      <p className="text-xs text-slate-400">Energia da Celesc</p>
                      <p className="text-2xl font-bold text-white mt-1.5">
                        {latest?.grid_voltage_v
                          ? `${Number(latest.grid_voltage_v).toFixed(1)} V`
                          : "—"}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5">
                      <p className="text-xs text-slate-400">Bateria</p>
                      <p className="text-2xl font-bold text-emerald-400 mt-1.5">
                        {latest?.battery_soc
                          ? `${Math.round(Number(latest.battery_soc))}%`
                          : "—"}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5">
                      <p className="text-xs text-slate-400">Geração Hoje</p>
                      <p className="text-2xl font-bold text-emerald-300 mt-1.5">
                        {dayPower !== null ? `${dayPower.toFixed(1)} kWh` : "—"}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5">
                      <p className="text-xs text-slate-400">Geração no Mês</p>
                      <p className="text-2xl font-bold text-white mt-1.5">
                        {monthPower !== null ? `${monthPower.toFixed(1)} kWh` : "—"}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5">
                      <p className="text-xs text-slate-400">Total / Economia</p>
                      <p className="text-xl font-bold text-amber-300 mt-1.5">
                        {totalPower !== null
                          ? totalPower >= 1000
                            ? `${(totalPower / 1000).toFixed(2)} MWh`
                            : `${totalPower.toFixed(0)} kWh`
                          : "—"}
                      </p>
                      {totalIncome !== null && (
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          R${" "}
                          {totalIncome.toLocaleString("pt-BR", {
                            maximumFractionDigits: 0,
                          })}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Main 2-Column Content Grid */}
                  <div className="grid lg:grid-cols-2 gap-6">
                    {/* Left Column: Power Curve + Inverters Telemetry */}
                    <div className="space-y-6">
                      <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-6 space-y-3">
                        <h3 className="text-base font-semibold text-white">
                          Curva de Potência (24h)
                        </h3>
                        <PowerCurveSvg readings={plantDetail.readings} />
                      </div>

                      {inverters.length > 0 && (
                        <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-6 space-y-4 tabular-nums">
                          <h3 className="text-base font-semibold text-white">
                            Telemetria dos Inversores ({inverters.length})
                          </h3>
                          {inverters.map((inv, idx) => {
                            const m = inv.kpi.dataItemMap ?? {};
                            const activeKw = num(m.active_power);
                            const mpptKw = num(m.mppt_power);
                            const eff = num(m.efficiency);
                            const temp = num(m.temperature);
                            const freq = num(m.elec_freq);
                            const pf = num(m.power_factor);
                            const dayCap = num(m.day_cap);
                            const totalCap = num(m.total_cap);

                            const strings: Array<{
                              idx: number;
                              u: number;
                              i: number;
                              w: number;
                            }> = [];
                            for (let s = 1; s <= 16; s += 1) {
                              const u = num(m[`pv${s}_u`]) ?? 0;
                              const i = num(m[`pv${s}_i`]) ?? 0;
                              if (u > 0 || i > 0) {
                                strings.push({ idx: s, u, i, w: u * i });
                              }
                            }

                            const phases = [
                              { label: "Fase A", u: num(m.a_u), i: num(m.a_i) },
                              { label: "Fase B", u: num(m.b_u), i: num(m.b_i) },
                              { label: "Fase C", u: num(m.c_u), i: num(m.c_i) },
                            ].filter((ph) => (ph.u ?? 0) > 0 || (ph.i ?? 0) > 0);

                            return (
                              <div
                                key={String(inv.kpi.devId ?? idx)}
                                className="rounded-xl bg-[#070B14]/90 border border-white/[0.06] p-4 space-y-3"
                              >
                                <div className="flex items-center justify-between text-sm">
                                  <span className="font-semibold text-white">
                                    Inversor {inv.kpi.sn ?? `#${idx + 1}`}
                                  </span>
                                  <span className="text-xs px-2 py-0.5 rounded-full bg-white/[0.06] text-slate-300">
                                    {num(m.run_state) === 1
                                      ? "Em operação"
                                      : "Desconectado"}
                                  </span>
                                </div>

                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                                  <div>
                                    <span className="text-slate-500 block">
                                      Potência AC
                                    </span>
                                    <span className="text-sky-300 font-semibold text-sm">
                                      {activeKw !== null
                                        ? `${activeKw.toFixed(2)} kW`
                                        : "—"}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="text-slate-500 block">
                                      Potência DC
                                    </span>
                                    <span className="text-slate-200 font-semibold text-sm">
                                      {mpptKw !== null
                                        ? `${mpptKw.toFixed(2)} kW`
                                        : "—"}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="text-slate-500 block">
                                      Eficiência
                                    </span>
                                    <span className="text-emerald-300 font-semibold text-sm">
                                      {eff !== null ? `${eff.toFixed(1)}%` : "—"}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="text-slate-500 block">
                                      Temperatura
                                    </span>
                                    <span className="text-slate-200 font-semibold text-sm">
                                      {temp !== null
                                        ? `${temp.toFixed(1)} °C`
                                        : "—"}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="text-slate-500 block">
                                      Frequência
                                    </span>
                                    <span className="text-slate-200">
                                      {freq !== null
                                        ? `${freq.toFixed(2)} Hz`
                                        : "—"}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="text-slate-500 block">
                                      Fator Potência
                                    </span>
                                    <span className="text-slate-200">
                                      {pf !== null ? pf.toFixed(3) : "—"}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="text-slate-500 block">
                                      Hoje (Inv.)
                                    </span>
                                    <span className="text-emerald-300">
                                      {dayCap !== null
                                        ? `${dayCap.toFixed(2)} kWh`
                                        : "—"}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="text-slate-500 block">
                                      Acumulado
                                    </span>
                                    <span className="text-slate-200">
                                      {totalCap !== null
                                        ? `${totalCap.toFixed(0)} kWh`
                                        : "—"}
                                    </span>
                                  </div>
                                </div>

                                {phases.length > 0 && (
                                  <div className="pt-2 border-t border-white/[0.06] flex flex-wrap gap-2 text-xs text-slate-300">
                                    {phases.map((ph) => (
                                      <span
                                        key={ph.label}
                                        className="bg-white/[0.05] px-2.5 py-1 rounded-lg"
                                      >
                                        {ph.label}: {ph.u?.toFixed(1) ?? "—"} V /{" "}
                                        {ph.i?.toFixed(1) ?? "—"} A
                                      </span>
                                    ))}
                                  </div>
                                )}

                                {strings.length > 0 && (
                                  <div className="pt-2 border-t border-white/[0.06] space-y-2">
                                    <div className="text-xs font-medium text-slate-400">
                                      Strings MPPT Ativas ({strings.length})
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                                      {strings.map((s) => (
                                        <div
                                          key={s.idx}
                                          className="flex justify-between bg-white/[0.04] px-3 py-1.5 rounded-lg"
                                        >
                                          <span className="text-slate-400 font-medium">
                                            PV{s.idx}
                                          </span>
                                          <span className="text-slate-200">
                                            {s.u.toFixed(0)} V • {s.i.toFixed(1)} A •{" "}
                                            <strong className="text-sky-300">
                                              {(s.w / 1000).toFixed(2)} kW
                                            </strong>
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Right Column: Daily Bars + Battery + Devices + Alerts */}
                    <div className="space-y-6">
                      <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-6 space-y-3">
                        <h3 className="text-base font-semibold text-white">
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
                              <div className="space-y-2.5 tabular-nums">
                                {slice.map((d) => {
                                  const val = Number(d.generated_kwh ?? 0);
                                  const pct = Math.max(
                                    3,
                                    Math.round((val / maxKwh) * 100)
                                  );
                                  return (
                                    <div
                                      key={d.day}
                                      className="flex items-center gap-3 text-xs"
                                    >
                                      <span className="w-12 text-slate-400">
                                        {d.day.slice(5, 10)}
                                      </span>
                                      <div className="flex-1 h-3 bg-slate-800 rounded-full overflow-hidden">
                                        <div
                                          className="h-full bg-gradient-to-r from-emerald-500 to-teal-300 rounded-full"
                                          style={{ width: `${pct}%` }}
                                        />
                                      </div>
                                      <span className="w-16 text-right font-semibold text-slate-200">
                                        {val.toFixed(1)} kWh
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })()
                        )}
                      </div>

                      {batteries.length > 0 && (
                        <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-sky-500/30 p-6 space-y-3 tabular-nums">
                          <h3 className="text-base font-semibold text-sky-300">
                            Bateria LUNA2000 ({batteries.length})
                          </h3>
                          {batteries.map((bat, idx) => {
                            const m = bat.kpi.dataItemMap ?? {};
                            return (
                              <div
                                key={String(bat.kpi.devId ?? idx)}
                                className="grid grid-cols-3 gap-3 text-sm bg-[#070B14]/90 p-4 rounded-xl border border-white/[0.06]"
                              >
                                <div>
                                  <span className="text-xs text-slate-400 block">
                                    Carga (SOC)
                                  </span>
                                  <strong className="text-lg text-emerald-400">
                                    {num(m.battery_soc) !== null
                                      ? `${num(m.battery_soc)!.toFixed(0)}%`
                                      : "—"}
                                  </strong>
                                </div>
                                <div>
                                  <span className="text-xs text-slate-400 block">
                                    Potência
                                  </span>
                                  <strong className="text-lg text-sky-300">
                                    {num(m.ch_discharge_power) !== null
                                      ? `${num(m.ch_discharge_power)!.toFixed(0)} W`
                                      : "—"}
                                  </strong>
                                </div>
                                <div>
                                  <span className="text-xs text-slate-400 block">
                                    Barramento
                                  </span>
                                  <strong className="text-lg text-slate-200">
                                    {num(m.busbar_u) !== null
                                      ? `${num(m.busbar_u)!.toFixed(1)} V`
                                      : "—"}
                                  </strong>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {(plantDetail.devices?.length ?? 0) > 0 && (
                        <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-6 space-y-3">
                          <h3 className="text-base font-semibold text-white">
                            Equipamentos Instalados ({plantDetail.devices!.length})
                          </h3>
                          <div className="space-y-2 text-xs">
                            {plantDetail.devices!.map((dev) => (
                              <div
                                key={dev.id}
                                className="flex items-center justify-between bg-[#070B14]/90 border border-white/[0.05] px-4 py-2.5 rounded-xl"
                              >
                                <div>
                                  <span className="font-semibold text-slate-200 text-sm">
                                    {dev.model ?? "Equipamento"}
                                  </span>
                                  <span className="ml-2 text-[10px] uppercase px-2 py-0.5 rounded bg-white/[0.06] text-slate-400">
                                    {dev.kind}
                                  </span>
                                </div>
                                <span className="font-mono text-slate-400">
                                  {dev.serial ?? dev.provider_device_id}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-6 space-y-3">
                        <h3 className="text-base font-semibold text-white">
                          Alertas da Usina ({plantDetail.alerts.length})
                        </h3>
                        {plantDetail.alerts.length === 0 ? (
                          <p className="text-xs text-slate-500">
                            Nenhum alerta registrado para esta usina.
                          </p>
                        ) : (
                          plantDetail.alerts.map((a) => (
                            <div
                              key={a.id}
                              className="p-3.5 rounded-xl bg-[#070B14]/90 border border-white/[0.06] text-xs flex justify-between items-center"
                            >
                              <span className="font-semibold text-slate-200">
                                {ALERT_LABELS[a.type] ?? a.type} ({a.severity})
                              </span>
                              <span className="text-slate-400">{a.status}</span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </>
              );
            })()}
          </section>
        ) : (
          <>
        {tab === "usinas" && (
          <section className="space-y-6">
            {/* Attention Banner (only shown when there are plants in backup or fault) */}
            {(kpis.backup > 0 || kpis.fault > 0) && (
              <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="h-3 w-3 rounded-full bg-amber-400 animate-pulse" />
                  <div>
                    <p className="text-sm font-semibold text-amber-200">
                      Atenção imediata:{" "}
                      {kpis.backup > 0 &&
                        `${kpis.backup} usina(s) na bateria (sem energia da Celesc)`}
                      {kpis.backup > 0 && kpis.fault > 0 && " • "}
                      {kpis.fault > 0 && `${kpis.fault} com falha`}
                    </p>
                    <p className="text-xs text-amber-200/70">
                      Clique para filtrar imediatamente as usinas que precisam de atenção.
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setStatusFilter("attention")}
                  className="px-3.5 py-1.5 rounded-lg bg-amber-400 text-slate-950 font-semibold text-xs hover:bg-amber-300 transition"
                >
                  Ver agora
                </button>
              </div>
            )}

            {/* Primary Clarity KPI Grid (4 clean cards) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Card 1: Live Solar Power */}
              <div className="rounded-2xl bg-[#0F172A] border border-white/[0.07] p-5 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-400">
                    Potência Solar Agora
                  </span>
                  <span className="text-xs text-sky-400 bg-sky-500/10 px-2 py-0.5 rounded-full">
                    Ao vivo
                  </span>
                </div>
                <div className="mt-3 flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-3xl font-bold tracking-tight text-white">
                    {kpis.totalPvKw.toFixed(1)}
                  </span>
                  <span className="text-sm font-medium text-sky-400">kW</span>
                </div>
                <p className="mt-2 text-xs text-slate-400 tabular-nums">
                  {kpis.generatingCount} de {kpis.total} usinas gerando agora
                </p>
              </div>

              {/* Card 2: Today Generation */}
              <div className="rounded-2xl bg-[#0F172A] border border-white/[0.07] p-5 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-400">
                    Energia Gerada Hoje
                  </span>
                  <span className="text-xs text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full">
                    Acumulado
                  </span>
                </div>
                <div className="mt-3 flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-3xl font-bold tracking-tight text-white">
                    {kpis.totalTodayKwh.toFixed(1)}
                  </span>
                  <span className="text-sm font-medium text-emerald-400">
                    kWh
                  </span>
                </div>
                <p className="mt-2 text-xs text-slate-400">
                  Soma diária de todas as usinas ativas
                </p>
              </div>

              {/* Card 3: Plants Status Bar */}
              <div className="rounded-2xl bg-[#0F172A] border border-white/[0.07] p-5 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-400">
                    Status das Usinas
                  </span>
                  <span className="text-xs font-semibold text-emerald-400 tabular-nums">
                    {onlinePct}% online
                  </span>
                </div>
                <div className="mt-3 flex items-baseline gap-3 tabular-nums">
                  <span className="text-3xl font-bold tracking-tight text-white">
                    {kpis.online}
                  </span>
                  <span className="text-xs text-slate-400">
                    online • {kpis.offline} sem sinal
                  </span>
                </div>
                <div className="mt-3 h-2 w-full rounded-full bg-slate-800 overflow-hidden flex">
                  <div
                    className="h-full bg-emerald-400 transition-all"
                    style={{ width: `${onlinePct}%` }}
                  />
                  <div
                    className="h-full bg-amber-400 transition-all"
                    style={{ width: `${backupPct}%` }}
                  />
                  <div
                    className="h-full bg-rose-500 transition-all"
                    style={{ width: `${faultPct}%` }}
                  />
                </div>
              </div>

              {/* Card 4: Open Alerts */}
              <button
                type="button"
                onClick={() => setTab("alertas")}
                className="text-left rounded-2xl bg-[#0F172A] hover:bg-[#131D35] border border-white/[0.07] p-5 flex flex-col justify-between transition"
              >
                <div className="flex items-center justify-between w-full">
                  <span className="text-xs font-medium text-slate-400">
                    Alertas Abertos
                  </span>
                  {kpis.highAlertsCount > 0 ? (
                    <span className="text-xs font-semibold text-rose-300 bg-rose-500/15 px-2 py-0.5 rounded-full">
                      {kpis.highAlertsCount} críticos
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400">Ver todos →</span>
                  )}
                </div>
                <div className="mt-3 flex items-baseline gap-2 tabular-nums">
                  <span
                    className={`text-3xl font-bold tracking-tight ${
                      kpis.openAlertsCount > 0
                        ? "text-amber-300"
                        : "text-emerald-400"
                    }`}
                  >
                    {kpis.openAlertsCount}
                  </span>
                  <span className="text-xs text-slate-400">
                    {kpis.openAlertsCount === 0
                      ? "Tudo tranquilo"
                      : "pendentes"}
                  </span>
                </div>
                <p className="mt-2 text-xs text-slate-400">
                  Backup Celesc, bateria baixa e quedas
                </p>
              </button>
            </div>

            {/* Filter & Sort Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Quick Status Pills */}
              <div className="flex flex-wrap items-center gap-1.5 bg-[#0F172A] p-1 rounded-xl border border-white/[0.07]">
                {(
                  [
                    ["all", "Todas", kpis.total],
                    ["normal", "Online", kpis.online],
                    ["backup", "Na bateria", kpis.backup],
                    ["offline", "Sem sinal", kpis.offline],
                    ["fault", "Falha", kpis.fault],
                  ] as Array<[string, string, number]>
                ).map(([key, label, count]) => (
                  <button
                    key={key}
                    onClick={() => setStatusFilter(key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition flex items-center gap-1.5 ${
                      statusFilter === key
                        ? "bg-white/[0.1] text-white shadow-sm"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    <span>{label}</span>
                    <span className="text-[11px] tabular-nums opacity-70">
                      {count}
                    </span>
                  </button>
                ))}
              </div>

              {/* Search + Brand + Sort */}
              <div className="flex flex-wrap items-center gap-2 flex-1 justify-end min-w-[260px]">
                <input
                  placeholder="Buscar usina ou cidade..."
                  value={plantSearch}
                  onChange={(e) => setPlantSearch(e.target.value)}
                  className="rounded-xl bg-[#0F172A] border border-white/[0.08] focus:border-emerald-400/60 focus:outline-none px-3.5 py-2 text-sm text-white placeholder:text-slate-500 w-full sm:w-64 transition"
                />
                <select
                  value={brandFilter}
                  onChange={(e) => setBrandFilter(e.target.value)}
                  className="rounded-xl bg-[#0F172A] border border-white/[0.08] px-3 py-2 text-xs text-slate-200"
                >
                  <option value="all">Todas as marcas</option>
                  <option value="huawei">Huawei</option>
                  <option value="foxess">Fox ESS</option>
                  <option value="fronius">Fronius Solar.web</option>
                </select>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortKey)}
                  className="rounded-xl bg-[#0F172A] border border-white/[0.08] px-3 py-2 text-xs text-slate-200"
                >
                  <option value="priority">Ordenar: Prioridade</option>
                  <option value="pv">Maior potência agora</option>
                  <option value="today">Maior geração hoje</option>
                  <option value="name">Nome (A–Z)</option>
                </select>
              </div>
            </div>

            {/* Clean Plants Table */}
            <div className="overflow-x-auto rounded-2xl border border-white/[0.07] bg-[#0F172A]">
              <table className="w-full text-sm text-left">
                <thead className="border-b border-white/[0.07] text-[11px] uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="py-3.5 px-4 font-semibold">Usina</th>
                    <th className="py-3.5 px-4 font-semibold">Status</th>
                    <th className="py-3.5 px-4 font-semibold">Potência PV</th>
                    <th className="py-3.5 px-4 font-semibold">Hoje (kWh)</th>
                    <th className="py-3.5 px-4 font-semibold">Rede / Bateria</th>
                    <th className="py-3.5 px-4 font-semibold text-right">
                      Leitura
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {filteredPlants.map((p) => {
                    const st = getPlantStatusMeta(p);
                    const pvNum = Number(p.pv_w ?? 0);
                    const pvPct =
                      pvNum > 0
                        ? Math.max(4, Math.round((pvNum / kpis.maxPvW) * 100))
                        : 0;

                    return (
                      <tr
                        key={p.id}
                        onClick={() => setSelectedPlantId(p.id)}
                        className="hover:bg-white/[0.03] cursor-pointer transition group"
                      >
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-100 group-hover:text-white">
                            {p.name}
                          </div>
                          <div className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
                            <span className="capitalize">
                              {p.provider ?? "—"}
                            </span>
                            <span>•</span>
                            <span>
                              {p.kind === "hybrid" ? "Híbrida" : "On-Grid"}
                            </span>
                            {p.kwp && (
                              <>
                                <span>•</span>
                                <span className="tabular-nums">
                                  {Number(p.kwp).toFixed(1)} kWp
                                </span>
                              </>
                            )}
                            {p.city && (
                              <>
                                <span>•</span>
                                <span>{p.city}</span>
                              </>
                            )}
                          </div>
                        </td>

                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-medium ${st.badgeClass}`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${st.dotClass}`}
                            />
                            {st.label}
                          </span>
                        </td>

                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-3">
                            <span
                              className={`font-semibold tabular-nums w-20 ${
                                pvNum > 0 ? "text-sky-300" : "text-slate-500"
                              }`}
                            >
                              {formatKw(p.pv_w)}
                            </span>
                            <div className="hidden sm:block w-24 h-1.5 rounded-full bg-slate-800/90 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-400"
                                style={{ width: `${pvPct}%` }}
                              />
                            </div>
                          </div>
                        </td>

                        <td className="py-3.5 px-4 tabular-nums">
                          <div className="font-medium text-emerald-300">
                            {p.today_kwh
                              ? `${Number(p.today_kwh).toFixed(1)} kWh`
                              : "—"}
                          </div>
                          {p.month_kwh && (
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              Mês: {Number(p.month_kwh).toFixed(0)} kWh
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4 tabular-nums text-xs text-slate-300">
                          <div className="flex items-center gap-3">
                            <span>
                              {p.grid_voltage_v
                                ? `${Number(p.grid_voltage_v).toFixed(0)} V`
                                : "—"}
                            </span>
                            {p.battery_soc && (
                              <span className="px-2 py-0.5 rounded-md bg-sky-500/10 text-sky-300 font-medium">
                                🔋 {Math.round(Number(p.battery_soc))}%
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 text-right text-xs text-slate-500 tabular-nums">
                          {formatRelativeTime(p.last_ts)}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredPlants.length === 0 && (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-10 text-center text-sm text-slate-500"
                      >
                        Nenhuma usina encontrada com os filtros selecionados.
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
                className="rounded-2xl border border-white/[0.07] bg-[#0F172A] p-6 space-y-4"
              >
                <div>
                  <h2 className="text-base font-semibold text-white">
                    Nova Conta de Fabricante
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Credenciais são criptografadas com AES-256-GCM e nunca retornam ao navegador.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="text-xs">
                    <span className="text-slate-300 font-medium">
                      Fabricante
                    </span>
                    <select
                      value={credProvider}
                      onChange={(e) =>
                        setCredProvider(
                          e.target.value as "huawei" | "foxess" | "fronius"
                        )
                      }
                      className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                    >
                      <option value="huawei">Huawei FusionSolar</option>
                      <option value="foxess">Fox ESS (FoxCloud)</option>
                      <option value="fronius">Fronius Solar.web (SWQAPI)</option>
                    </select>
                  </label>
                  <label className="text-xs">
                    <span className="text-slate-300 font-medium">
                      Apelido da conta
                    </span>
                    <input
                      required
                      value={credLabel}
                      onChange={(e) => setCredLabel(e.target.value)}
                      placeholder="Ex: EnergieWende Principal"
                      className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                    />
                  </label>
                </div>

                {credProvider === "huawei" ? (
                  <>
                    <label className="block text-xs">
                      <span className="text-slate-300 font-medium">
                        Base URL Northbound
                      </span>
                      <input
                        required
                        value={credBaseUrl}
                        onChange={(e) => setCredBaseUrl(e.target.value)}
                        className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="text-xs">
                        <span className="text-slate-300 font-medium">
                          Usuário Northbound
                        </span>
                        <input
                          required
                          value={huaweiUser}
                          onChange={(e) => setHuaweiUser(e.target.value)}
                          className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                        />
                      </label>
                      <label className="text-xs">
                        <span className="text-slate-300 font-medium">
                          System Code
                        </span>
                        <input
                          type="password"
                          required
                          value={huaweiCode}
                          onChange={(e) => setHuaweiCode(e.target.value)}
                          className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                        />
                      </label>
                    </div>
                  </>
                ) : credProvider === "foxess" ? (
                  <label className="block text-xs">
                    <span className="text-slate-300 font-medium">
                      FoxCloud API Key (Instalador)
                    </span>
                    <input
                      type="password"
                      required
                      value={foxApiKey}
                      onChange={(e) => setFoxApiKey(e.target.value)}
                      className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                    />
                  </label>
                ) : (
                  <>
                    <label className="block text-xs">
                      <span className="text-slate-300 font-medium">
                        Base URL Solar.web Query API
                      </span>
                      <input
                        required
                        value={froniusBaseUrl}
                        onChange={(e) => setFroniusBaseUrl(e.target.value)}
                        className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="text-xs">
                        <span className="text-slate-300 font-medium">
                          AccessKeyId (api-mgmt.solarweb.com)
                        </span>
                        <input
                          required
                          value={froniusKeyId}
                          onChange={(e) => setFroniusKeyId(e.target.value)}
                          placeholder="FKIA..."
                          className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                        />
                      </label>
                      <label className="text-xs">
                        <span className="text-slate-300 font-medium">
                          AccessKeyValue
                        </span>
                        <input
                          type="password"
                          required
                          value={froniusKeyValue}
                          onChange={(e) => setFroniusKeyValue(e.target.value)}
                          className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="text-xs">
                        <span className="text-slate-400 font-medium">
                          E-mail Solar.web (opcional p/ JWT)
                        </span>
                        <input
                          type="email"
                          value={froniusUserId}
                          onChange={(e) => setFroniusUserId(e.target.value)}
                          placeholder="opcional"
                          className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                        />
                      </label>
                      <label className="text-xs">
                        <span className="text-slate-400 font-medium">
                          Senha Solar.web (opcional p/ JWT)
                        </span>
                        <input
                          type="password"
                          value={froniusPassword}
                          onChange={(e) => setFroniusPassword(e.target.value)}
                          placeholder="opcional"
                          className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                        />
                      </label>
                    </div>
                  </>
                )}

                <button
                  type="submit"
                  className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs transition"
                >
                  Salvar credencial criptografada
                </button>
              </form>

              <div className="rounded-2xl border border-white/[0.07] bg-[#0F172A] p-6 space-y-3">
                <h2 className="text-base font-semibold text-white">
                  Contas Conectadas
                </h2>
                {accounts.map((acc) => (
                  <div
                    key={acc.id}
                    className="p-4 rounded-xl bg-[#070B14] border border-white/[0.07] space-y-2.5"
                  >
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm text-white">
                          {acc.label}
                        </span>
                        <span className="text-[11px] uppercase px-2 py-0.5 rounded-md bg-white/[0.06] text-slate-300">
                          {acc.provider}
                        </span>
                        <span className="text-[11px] text-slate-500 tabular-nums">
                          {acc.plant_count ?? 0}{" "}
                          {(acc.plant_count ?? 0) === 1 ? "usina" : "usinas"}
                        </span>
                      </div>
                      <span
                        className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${
                          acc.status === "ok"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-rose-500/15 text-rose-300"
                        }`}
                      >
                        {acc.status}
                      </span>
                    </div>
                    {acc.last_ok_at && (
                      <p className="text-xs text-slate-500 tabular-nums">
                        Último sucesso:{" "}
                        {new Date(acc.last_ok_at).toLocaleString("pt-BR")}
                      </p>
                    )}
                    {acc.last_error && (
                      <p className="text-xs text-rose-300">{acc.last_error}</p>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleTestConnection(acc.id)}
                          className="px-3 py-1.5 text-xs rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 transition"
                        >
                          Testar conexão
                        </button>
                        <button
                          onClick={() => handleSyncPlants(acc.id)}
                          className="px-3 py-1.5 text-xs rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-medium transition"
                        >
                          Importar usinas
                        </button>
                      </div>
                      {(acc.plant_count ?? 0) === 0 && (
                        <button
                          onClick={() => handleDeleteAccount(acc)}
                          className="px-3 py-1.5 text-xs rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 font-medium transition"
                        >
                          Remover
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {accounts.length === 0 && (
                  <p className="text-sm text-slate-500">
                    Nenhuma conta configurada ainda.
                  </p>
                )}
              </div>
            </div>

            {/* Integration Logs */}
            <div className="rounded-2xl border border-white/[0.07] bg-[#0F172A] p-6 space-y-3">
              <h2 className="text-base font-semibold text-white">
                Logs Recentes de Integração
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="text-slate-400 border-b border-white/[0.07]">
                    <tr>
                      <th className="py-2.5 pr-3">Data/Hora</th>
                      <th className="py-2.5 pr-3">Conta</th>
                      <th className="py-2.5 pr-3">Endpoint</th>
                      <th className="py-2.5 pr-3">Status</th>
                      <th className="py-2.5">Mensagem</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {logs.map((l) => (
                      <tr key={l.id}>
                        <td className="py-2.5 pr-3 text-slate-400 whitespace-nowrap tabular-nums">
                          {new Date(l.ts).toLocaleString("pt-BR")}
                        </td>
                        <td className="py-2.5 pr-3 font-medium text-slate-200">
                          {l.account_label} ({l.provider})
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-slate-400">
                          {l.endpoint}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span
                            className={`px-2 py-0.5 rounded-full font-semibold ${
                              l.ok
                                ? "bg-emerald-500/15 text-emerald-300"
                                : "bg-rose-500/15 text-rose-300"
                            }`}
                          >
                            {l.ok ? "OK" : "ERRO"}
                          </span>
                        </td>
                        <td className="py-2.5 text-slate-300">
                          {l.message ?? "—"}
                        </td>
                      </tr>
                    ))}
                    {logs.length === 0 && (
                      <tr>
                        <td
                          colSpan={5}
                          className="py-6 text-center text-slate-500"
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
            <div className="flex items-center gap-2">
              {(
                [
                  ["all", "Todos"],
                  ["alta", "Críticos (Alta)"],
                  ["media", "Médios"],
                  ["info", "Informativos"],
                ] as Array<[string, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setAlertSeverityFilter(key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                    alertSeverityFilter === key
                      ? "bg-white/[0.1] text-white"
                      : "bg-[#0F172A] text-slate-400 hover:text-slate-200 border border-white/[0.06]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="space-y-3">
              {filteredAlerts.map((a) => (
                <div
                  key={a.id}
                  className="p-4 rounded-2xl border border-white/[0.07] bg-[#0F172A] flex flex-wrap justify-between items-center gap-4"
                >
                  <div>
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`text-[11px] uppercase font-bold px-2.5 py-0.5 rounded-full ${
                          a.severity === "alta"
                            ? "bg-rose-500/15 text-rose-300"
                            : "bg-amber-500/15 text-amber-300"
                        }`}
                      >
                        {a.severity}
                      </span>
                      <span className="font-semibold text-white">
                        {ALERT_LABELS[a.type] ?? a.type}
                      </span>
                      <span className="text-xs text-slate-400">
                        • {a.plant_name ?? "Regional"} ({a.status})
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1 tabular-nums">
                      Aberto em {new Date(a.opened_at).toLocaleString("pt-BR")}
                    </p>
                  </div>
                  {a.status !== "resolvido" && (
                    <div className="flex gap-2">
                      {a.status === "aberto" && (
                        <button
                          onClick={() => handleAlertStatus(a.id, "reconhecido")}
                          className="px-3 py-1.5 text-xs rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-medium"
                        >
                          Reconhecer
                        </button>
                      )}
                      <button
                        onClick={() => handleAlertStatus(a.id, "resolvido")}
                        className="px-3 py-1.5 text-xs rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-medium"
                      >
                        Resolver
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {filteredAlerts.length === 0 && (
                <div className="rounded-2xl border border-white/[0.07] bg-[#0F172A] p-10 text-center">
                  <p className="text-sm font-medium text-emerald-300">
                    Nenhum alerta encontrado
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Todas as usinas filtradas estão sem ocorrências registradas.
                  </p>
                </div>
              )}
            </div>
          </section>
        )}

        {tab === "clientes" && (
          <section className="grid lg:grid-cols-3 gap-6">
            <form
              onSubmit={handleCreateCustomer}
              className="rounded-2xl border border-white/[0.07] bg-[#0F172A] p-6 space-y-3.5"
            >
              <h2 className="text-base font-semibold text-white">
                Novo Cliente do App
              </h2>
              <label className="block text-xs">
                <span className="text-slate-300 font-medium">Nome completo</span>
                <input
                  required
                  value={newCustName}
                  onChange={(e) => setNewCustName(e.target.value)}
                  className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                />
              </label>
              <label className="block text-xs">
                <span className="text-slate-300 font-medium">E-mail</span>
                <input
                  type="email"
                  required
                  value={newCustEmail}
                  onChange={(e) => setNewCustEmail(e.target.value)}
                  className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                />
              </label>
              <label className="block text-xs">
                <span className="text-slate-300 font-medium">
                  Senha inicial (mín. 8)
                </span>
                <input
                  type="password"
                  minLength={8}
                  required
                  value={newCustPassword}
                  onChange={(e) => setNewCustPassword(e.target.value)}
                  className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                />
              </label>
              <label className="block text-xs">
                <span className="text-slate-300 font-medium">
                  Usina inicial (opcional)
                </span>
                <select
                  value={newCustPlantId}
                  onChange={(e) => setNewCustPlantId(e.target.value)}
                  className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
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
                className="w-full px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs transition"
              >
                Criar acesso
              </button>
            </form>

            <form
              onSubmit={handleLinkCustomer}
              className="rounded-2xl border border-white/[0.07] bg-[#0F172A] p-6 space-y-4"
            >
              <h2 className="text-base font-semibold text-white">
                Vincular Usina a Cliente
              </h2>
              <label className="block text-xs">
                <span className="text-slate-300 font-medium">Cliente</span>
                <select
                  required
                  value={linkUserId}
                  onChange={(e) => setLinkUserId(e.target.value)}
                  className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                >
                  <option value="">Selecione...</option>
                  {customers.map((c) => (
                    <option key={c.user_id} value={c.user_id}>
                      {c.name ?? c.email} ({c.email})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs">
                <span className="text-slate-300 font-medium">Usina</span>
                <select
                  required
                  value={linkPlantId}
                  onChange={(e) => setLinkPlantId(e.target.value)}
                  className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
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
                className="w-full px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs transition"
              >
                Vincular usina
              </button>
            </form>

            <div className="rounded-2xl border border-white/[0.07] bg-[#0F172A] p-6 space-y-3">
              <h2 className="text-base font-semibold text-white">
                Clientes Cadastrados ({customers.length})
              </h2>
              {customers.map((c) => (
                <div
                  key={c.user_id}
                  className="p-3.5 rounded-xl bg-[#070B14] border border-white/[0.06] text-sm"
                >
                  <div className="font-semibold text-white">
                    {c.name ?? c.email}
                  </div>
                  <div className="text-xs text-slate-400">{c.email}</div>
                  <div className="text-xs text-emerald-300 mt-1.5">
                    Usinas:{" "}
                    {c.plants.length > 0
                      ? c.plants.map((p) => p.plant_name).join(", ")
                      : "nenhuma vinculada"}
                  </div>
                </div>
              ))}
              {customers.length === 0 && (
                <p className="text-sm text-slate-500">
                  Nenhum cliente cadastrado ainda.
                </p>
              )}
            </div>
          </section>
        )}

        {tab === "saude" && (
          <section className="grid md:grid-cols-3 gap-4">
            <div className="rounded-2xl border border-white/[0.07] bg-[#0F172A] p-5">
              <h3 className="text-sm font-semibold text-amber-300">
                Sem comunicação ({health?.offlinePlants.length ?? 0})
              </h3>
              <ul className="mt-3 space-y-2 text-xs text-slate-300">
                {(health?.offlinePlants ?? []).map((p) => (
                  <li
                    key={p.id}
                    className="flex justify-between py-1.5 border-b border-white/[0.05] last:border-0"
                  >
                    <span>{p.name}</span>
                    <span className="text-slate-500">
                      {formatRelativeTime(p.last_ts)}
                    </span>
                  </li>
                ))}
                {(health?.offlinePlants.length ?? 0) === 0 && (
                  <li className="text-slate-500">Todas comunicando normalmente.</li>
                )}
              </ul>
            </div>
            <div className="rounded-2xl border border-white/[0.07] bg-[#0F172A] p-5">
              <h3 className="text-sm font-semibold text-rose-300">
                Contas com erro/limite ({health?.erroredAccounts.length ?? 0})
              </h3>
              <ul className="mt-3 space-y-2 text-xs text-slate-300">
                {(health?.erroredAccounts ?? []).map((a) => (
                  <li key={a.id} className="py-1.5 border-b border-white/[0.05] last:border-0">
                    <div className="font-medium">{a.label} ({a.status})</div>
                    <div className="text-rose-300/80 mt-0.5">{a.last_error ?? "—"}</div>
                  </li>
                ))}
                {(health?.erroredAccounts.length ?? 0) === 0 && (
                  <li className="text-slate-500">Todas as contas OK.</li>
                )}
              </ul>
            </div>
            <div className="rounded-2xl border border-white/[0.07] bg-[#0F172A] p-5">
              <h3 className="text-sm font-semibold text-rose-400">
                Quedas regionais ({health?.regionalAlerts.length ?? 0})
              </h3>
              <ul className="mt-3 space-y-2 text-xs text-slate-300">
                {(health?.regionalAlerts ?? []).map((r) => (
                  <li key={r.id}>
                    {String(r.data?.city ?? "Região")} —{" "}
                    {String(r.data?.affectedCount ?? 0)} usinas
                  </li>
                ))}
                {(health?.regionalAlerts.length ?? 0) === 0 && (
                  <li className="text-slate-500">Nenhuma queda regional ativa.</li>
                )}
              </ul>
            </div>
          </section>
        )}

        {tab === "parametros" && (
          <section className="rounded-2xl border border-white/[0.07] bg-[#0F172A] p-6">
            <h2 className="text-base font-semibold text-white mb-3">
              Parâmetros das Regras de Alerta
            </h2>
            <pre className="text-xs bg-[#070B14] border border-white/[0.06] p-4 rounded-xl overflow-x-auto text-emerald-300 tabular-nums">
              {JSON.stringify(alertParams, null, 2)}
            </pre>
          </section>
        )}
          </>
        )}
      </main>

      <footer className="border-t border-white/[0.06] px-6 py-4 text-xs text-slate-500">
        <div className="max-w-7xl mx-auto flex flex-wrap justify-between gap-2">
          <span>
            Desenvolvido e distribuído por{" "}
            <a
              href="https://www.apexcode.dev.br/"
              target="_blank"
              rel="noreferrer"
              className="text-slate-300 hover:text-emerald-400 underline underline-offset-2"
            >
              ApexCode
            </a>
          </span>
          <span className="flex gap-4">
            <a
              href="https://wa.me/5549999281878"
              target="_blank"
              rel="noreferrer"
              className="hover:text-slate-200 transition"
            >
              WhatsApp: (49) 99928-1878
            </a>
            <a
              href="mailto:contato@apexcode.dev.br"
              className="hover:text-slate-200 transition"
            >
              Suporte &amp; LGPD: contato@apexcode.dev.br
            </a>
          </span>
        </div>
      </footer>
    </div>
  );
}
