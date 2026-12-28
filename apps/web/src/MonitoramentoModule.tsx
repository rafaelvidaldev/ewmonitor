import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch, UnauthorizedError } from "./lib/api";
import { TvDashboard } from "./TvDashboard";
import {
  PlantDetailView,
  type PlantDetailData,
} from "./components/PlantDetailView";
import { CustomersPanel, type CustomerItem } from "./components/CustomersPanel";
import {
  ParamsPanel,
  type AlertParamsShape,
} from "./components/ParamsPanel";
import { explainAlert } from "./lib/alert-explain";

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
  open_alert_count?: number;
  has_critical_alert?: boolean;
  property_type?: "casa" | "solo" | "galpao";
  system_type?: "on_grid" | "hybrid" | "micro";
  has_meter?: boolean | null;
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

interface HealthSummary {
  lastCollectionAt?: string | null;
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
  if (watts === null || watts === undefined || watts === "") return "—";
  const n = Number(watts);
  if (!Number.isFinite(n)) return "—";
  return `${(n / 1000).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kW`;
}

function formatRelativeTime(iso: string | null): string {
  if (!iso || !Number.isFinite(new Date(iso).getTime())) return "sem leitura";
  if (new Date(iso).getTime() > Date.now() + 5 * 60_000) return "horário inválido";
  const diffMin = Math.max(
    0,
    Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  );
  if (diffMin < 1) return "agora";
  if (diffMin < 60) return `há ${diffMin} min`;
  const hours = Math.floor(diffMin / 60);
  if (hours < 24) return `há ${hours}h`;
  return `há ${Math.floor(hours / 24)}d ${hours % 24}h`;
}

function getPlantStatusMeta(p: Pick<PlantRow, "work_mode" | "grid_status" | "last_ts" | "has_battery">) {
  const ts = p.last_ts ? new Date(p.last_ts).getTime() : NaN;
  if (!Number.isFinite(ts) || ts > Date.now() + 5 * 60_000 || Date.now() - ts >= 10 * 60_000) {
    return {
      key: "offline", label: p.last_ts && Number.isFinite(ts) ? "Desatualizado" : "Sem dados",
      sublabel: p.last_ts && Number.isFinite(ts) ? `Último registro ${formatRelativeTime(p.last_ts)}` : "Nenhuma leitura válida",
      dotClass: "bg-slate-500", badgeClass: "bg-slate-800/90 text-slate-300 ring-1 ring-white/10", priority: 3,
    };
  }
  if (p.work_mode === "backup" || p.grid_status === "off") {
    return {
      key: "backup",
      label: p.has_battery && p.work_mode === "backup" ? "Em backup" : "Sem rede",
      sublabel: "Sem energia da rede elétrica",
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
    label: "Estado desconhecido",
    sublabel: "Leitura recente; estado não informado",
    dotClass: "bg-slate-600",
    badgeClass: "bg-slate-900 text-slate-400 ring-1 ring-white/10",
    priority: 4,
  };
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
  const [rawPlants, setPlants] = useState<PlantRow[]>([]);
  const [plantsState, setPlantsState] = useState<"loading" | "ready" | "error">("loading");
  const [alertsReady, setAlertsReady] = useState(false);
  const [alertsUnavailable, setAlertsUnavailable] = useState(false);
  const [healthReady, setHealthReady] = useState(false);
  const [alertsMuted, setAlertsMuted] = useState(() => localStorage.getItem("ew_alerts_muted") === "1");
  const plants = useMemo(() => alertsMuted ? rawPlants.map(p => ({ ...p, open_alert_count: 0, has_critical_alert: false })) : rawPlants, [rawPlants, alertsMuted]);
  const [refreshIssue, setRefreshIssue] = useState<string | null>(null);
  const sessionRef = useRef(token);
  sessionRef.current = token;
  const inFlight = useRef<{ token: string; promise: Promise<void> } | null>(null);
  const [rawAlerts, setAlerts] = useState<AlertRow[]>([]);
  const alerts = useMemo(() => alertsMuted ? [] : rawAlerts, [rawAlerts, alertsMuted]);
  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [customersError, setCustomersError] = useState<string | null>(null);
  const [rawHealth, setHealth] = useState<HealthSummary | null>(null);
  const health = useMemo(() => alertsMuted && rawHealth ? { ...rawHealth, regionalAlerts: [] } : rawHealth, [rawHealth, alertsMuted]);
  const [clockNow, setClockNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setClockNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const [alertParams, setAlertParams] = useState<AlertParamsShape | null>(
    null
  );
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [collecting, setCollecting] = useState(false);
  const [autoCollectEnabled, setAutoCollectEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem("ew_auto_collect");
    return saved === null ? true : saved === "1";
  });
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [tvMode, setTvMode] = useState<boolean>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("tv") === "1";
  });

  // Selected plant full-page detail
  const [selectedPlantId, setSelectedPlantId] = useState<string | null>(null);
  const [detailRange, setDetailRange] = useState<"day" | "week" | "month">("day");
  const [plantDetail, setPlantDetail] = useState<PlantDetailData | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Filters, view mode & sorting
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");
  const [plantSearch, setPlantSearch] = useState("");
  const [brandFilter, setBrandFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sortBy, setSortBy] = useState<SortKey>("priority");
  const [advancedFilters, setAdvancedFilters] = useState(false);
  const [alertSeverityFilter, setAlertSeverityFilter] = useState("all");

  // New credential form
  const [credProvider, setCredProvider] = useState<
    "huawei" | "foxess" | "fronius" | "intelbras"
  >("fronius");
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
  const [intelbrasBaseUrl, setIntelbrasBaseUrl] = useState(
    "https://ens-server.intelbras.com.br/api"
  );
  const [intelbrasEmail, setIntelbrasEmail] = useState("");
  const [intelbrasPlus, setIntelbrasPlus] = useState("");

  const loadAll = useCallback((authToken: string): Promise<void> => {
    if (inFlight.current?.token === authToken) return inFlight.current.promise;
    const active = () => sessionRef.current === authToken;
    const handleError = (err: unknown) => {
      if (!active()) return;
      if (err instanceof UnauthorizedError) {
        sessionRef.current = null;
        setToken(null);
        setAuthError(err.message);
      }
    };
    const request = async <T,>(path: string, success: (value: T) => void, failure?: (err: unknown) => void) => {
      try {
        const value = await apiFetch<T>(path, { token: authToken, signal: AbortSignal.timeout(25_000) });
        if (active()) success(value);
      } catch (err) {
        handleError(err);
        if (active()) failure?.(err);
      }
    };
    // Principal telemetry is independent of alerts, configuration and customer lists.
    // Each section publishes immediately when its own response arrives.
    const primary = request<{ plants: PlantRow[] }>("/api/plants", r => {
      setPlants(r.plants);
      setPlantsState("ready");
      setLastSyncedAt(new Date());
      setRefreshIssue(null);
    }, () => {
      setPlantsState(previous => previous === "ready" ? "ready" : "error");
      setRefreshIssue("Não foi possível atualizar as usinas. Os dados disponíveis foram preservados.");
    });
    const alertTask = request<{ alerts: AlertRow[] }>("/api/alerts", r => {
      setAlerts(r.alerts);
      setAlertsReady(true);
      setAlertsUnavailable(false);
    }, () => setAlertsUnavailable(true));
    const healthTask = request<HealthSummary>("/api/health-summary", r => { setHealth(r); setHealthReady(true); }, () => setHealthReady(true));
    const identity = request<{ email: string; memberships: Array<{ tenant_id: string; role: string }> }>("/api/me", me => {
      setUserEmail(me.email ?? "");
      setTenantId(me.memberships?.[0]?.tenant_id ?? "");
    });
    const promise = (async () => {
      await primary;
      if (!active()) return;
      setLoadingCustomers(true);
      await Promise.all([
        alertTask, healthTask, identity,
        request<{ params: AlertParamsShape }>("/api/alert-params", r => setAlertParams(r.params)),
        request<{ accounts: ProviderAccount[] }>("/api/integrations", r => setAccounts(r.accounts)),
        request<{ logs: IntegrationLog[] }>("/api/integrations/logs", r => setLogs(r.logs)),
        request<{ customers: CustomerItem[] }>("/api/customers", r => {
          setCustomers(r.customers ?? []);
          setCustomersError(null);
        }, err => setCustomersError(err instanceof Error ? err.message : "Falha ao carregar clientes."))
          .finally(() => { if (active()) setLoadingCustomers(false); }),
      ]);
    })().finally(() => {
      if (inFlight.current?.promise === promise) inFlight.current = null;
    });
    inFlight.current = { token: authToken, promise };
    return promise;
  }, []);

  useEffect(() => {
    if (!token) return;
    void loadAll(token);
    // Auto-refresh screen every 60s so background collections appear automatically
    const refreshTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadAll(token);
      }
    }, 60_000);
    return () => window.clearInterval(refreshTimer);
  }, [token, loadAll]);

  // Automatic background collection every 5 minutes (respects server-side cadence & advisory lock)
  useEffect(() => {
    if (!token || !autoCollectEnabled) return;
    let cancelled = false;

    const triggerAutoCollect = async () => {
      if (cancelled || collecting) return;
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 290_000);
      try {
        setCollecting(true);
        const res = await apiFetch<{
          readingsUpserted: number;
          accountsSkippedByCadence?: number;
          skippedBecauseRunning?: boolean;
        }>("/api/collect-now", {
          method: "POST",
          token,
          signal: controller.signal,
          body: JSON.stringify({ force: false }),
        });
        if (!cancelled && res.readingsUpserted > 0) {
          await loadAll(token);
        }
      } catch {
        // Silent background error; user can inspect logs or click manual collect
      } finally {
        window.clearTimeout(timeoutId);
        if (!cancelled) setCollecting(false);
      }
    };

    const initialTimer = window.setTimeout(() => {
      void triggerAutoCollect();
    }, 4_000);
    const intervalTimer = window.setInterval(() => {
      void triggerAutoCollect();
    }, 5 * 60_000);

    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalTimer);
    };
  }, [token, autoCollectEnabled, loadAll]);

  useEffect(() => {
    if (!token || tab !== "clientes") return;
    setLoadingCustomers(true);
    apiFetch<{ customers: CustomerItem[] }>("/api/customers", { token })
      .then((r) => {
        setCustomers(r.customers ?? []);
        setCustomersError(null);
      })
      .catch((err) => {
        setCustomersError(
          err instanceof Error
            ? err.message
            : "Falha ao carregar lista de clientes."
        );
      })
      .finally(() => setLoadingCustomers(false));
  }, [token, tab]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && selectedPlantId) {
        setSelectedPlantId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedPlantId]);

  const loadPlantDetail = useCallback(async () => {
    if (!token || !selectedPlantId) {
      setPlantDetail(null);
      return;
    }
    setLoadingDetail(true);
    try {
      const d = await apiFetch<PlantDetailData>(
        `/api/plants/${selectedPlantId}?range=${detailRange}`,
        { token }
      );
      setPlantDetail(d);
    } catch {
      setPlantDetail(null);
    } finally {
      setLoadingDetail(false);
    }
  }, [token, selectedPlantId, detailRange]);

  useEffect(() => {
    void loadPlantDetail();
  }, [loadPlantDetail]);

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
      setPlants([]);
      setAlerts([]);
      setHealth(null);
      setAccounts([]);
      setLogs([]);
      setCustomers([]);
      setAlertParams(null);
      setLastSyncedAt(null);
      setRefreshIssue(null);
      setPlantsState("loading");
      setAlertsReady(false);
      setAlertsUnavailable(false);
      setHealthReady(false);
      setSelectedPlantId(null);
      setToken(res.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Falha no login");
    }
  }

  function handleLogout() {
    void apiFetch("/auth/sign-out", { method: "POST" }).catch(() => undefined);
    localStorage.removeItem("ew_token");
    sessionRef.current = null;
    setToken(null);
  }

  async function handleCollectNow() {
    if (!token || collecting) return;
    setCollecting(true);
    setStatusMessage("Coletando leituras ao vivo dos fabricantes...");
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 290_000);
    try {
      const res = await apiFetch<{
        durationMs?: number;
        accountsProcessed: number;
        readingsUpserted: number;
        alertsOpened: number;
        skippedBecauseRunning?: boolean;
        errors: Array<{ message: string }>;
      }>("/api/collect-now", {
        method: "POST",
        token,
        signal: controller.signal,
        body: JSON.stringify({ force: true }),
      });
      if (res.skippedBecauseRunning) {
        setStatusMessage("Coleta já está em andamento em outro processo. Atualizando painel...");
      } else {
        const secs =
          typeof res.durationMs === "number"
            ? ` em ${(res.durationMs / 1000).toFixed(1)}s`
            : "";
        setStatusMessage(
          `Coleta concluída${secs}: ${res.readingsUpserted} leituras atualizadas${alertsMuted ? "" : `, ${res.alertsOpened} alerta(s) aberto(s)`}${
            res.errors.length > 0 ? ` (${res.errors.length} erro(s))` : ""
          }.`
        );
      }
      await loadAll(token);
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        setToken(null);
        setAuthError(err.message);
        return;
      }
      setStatusMessage(
        controller.signal.aborted
          ? "A solicitação excedeu o limite de espera. Consulte o horário da última coleta e o histórico de integrações."
          : err instanceof Error
            ? err.message
            : "Erro na coleta"
      );
    } finally {
      window.clearTimeout(timeoutId);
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
            : credProvider === "intelbras"
              ? { email: intelbrasEmail.trim(), plus: intelbrasPlus.trim() }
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
                : credProvider === "intelbras"
                  ? intelbrasBaseUrl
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
      setIntelbrasEmail("");
      setIntelbrasPlus("");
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

  const kpis = useMemo(() => {
    let online = 0;
    let backup = 0;
    let fault = 0;
    let offline = 0;
    let unknown = 0;
    let totalPvW = 0;
    let maxPvW = 1;
    let totalTodayKwh = 0;
    let generatingCount = 0;
    let freshPvCount = 0;
    let dailyCount = 0;
    let plantsWithAlerts = 0;

    for (const p of plants) {
      const st = getPlantStatusMeta(p).key;
      if (st === "normal") online += 1;
      else if (st === "backup") backup += 1;
      else if (st === "fault") fault += 1;
      else if (st === "offline") offline += 1;
      else unknown += 1;

      if ((p.open_alert_count ?? 0) > 0) {
        plantsWithAlerts += 1;
      }

      const pv = Number(p.pv_w ?? 0);
      if (st !== "offline" && p.pv_w !== null && p.pv_w !== "" && Number.isFinite(pv) && pv >= 0) {
        totalPvW += pv;
        freshPvCount += 1;
        if (pv > 0) generatingCount += 1;
        if (pv > maxPvW) maxPvW = pv;
      }
      const kwh = Number(p.today_kwh ?? 0);
      if (p.today_kwh !== null && p.today_kwh !== "" && Number.isFinite(kwh) && kwh >= 0) {
        dailyCount += 1;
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
      offline, unknown,
      plantsWithAlerts,
      totalPvKw: totalPvW / 1000,
      maxPvW,
      totalTodayKwh,
      generatingCount,
      freshPvCount,
      dailyCount,
      openAlertsCount: openAlerts.length,
      highAlertsCount: highAlerts.length,
    };
  }, [plants, alerts, clockNow]);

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
          ? st === "backup" || st === "fault" || (p.open_alert_count ?? 0) > 0
          : statusFilter === "alerts"
            ? (p.open_alert_count ?? 0) > 0
            : statusFilter === "offline"
              ? st === "offline"
              : st === statusFilter);
      return matchesText && matchesBrand && matchesStatus;
    });

    const effectivePriority = (p: PlantRow): number => {
      const base = getPlantStatusMeta(p).priority;
      if (p.has_critical_alert) return -2;
      if (base <= 1) return -1; // backup or fault
      if ((p.open_alert_count ?? 0) > 0) return 0; // open non-critical alert
      if (base === 3) return 1; // offline
      if (base === 2) return 2; // normal online
      return 3; // waiting
    };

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
      const pa = effectivePriority(a);
      const pb = effectivePriority(b);
      if (pa !== pb) return pa - pb;
      if ((b.open_alert_count ?? 0) !== (a.open_alert_count ?? 0)) {
        return (b.open_alert_count ?? 0) - (a.open_alert_count ?? 0);
      }
      return Number(b.pv_w ?? -1) - Number(a.pv_w ?? -1);
    });
  }, [plants, plantSearch, brandFilter, statusFilter, sortBy, clockNow]);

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

  const plantsReady = plantsState === "ready";
  const onlinePct =
    kpis.total > 0 ? Math.round((kpis.online / kpis.total) * 100) : 0;
  const backupPct =
    kpis.total > 0 ? Math.round((kpis.backup / kpis.total) * 100) : 0;
  const faultPct =
    kpis.total > 0 ? Math.round((kpis.fault / kpis.total) * 100) : 0;

  if (tvMode && plantsState === "ready") {
    return (
      <TvDashboard
        plants={plants}
        alerts={alerts}
        alertsMuted={alertsMuted}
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
      <header className="relative md:sticky md:top-0 z-30 border-b border-white/[0.08] bg-[#070B14]/75 backdrop-blur-xl">
        <div className="ew-header-row w-full px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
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

          <div className="ew-header-actions flex flex-wrap items-center gap-2 text-sm">
            <button
              type="button"
              onClick={() => {
                const next = !autoCollectEnabled;
                setAutoCollectEnabled(next);
                localStorage.setItem("ew_auto_collect", next ? "1" : "0");
              }}
              title="Coleta auxiliar enquanto o painel estiver aberto; respeita a cadência do fabricante"
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold transition ${
                autoCollectEnabled
                  ? "bg-emerald-500/12 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20"
                  : "bg-white/[0.04] border-white/[0.08] text-slate-400 hover:text-slate-200"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  autoCollectEnabled
                    ? "bg-emerald-400 animate-pulse"
                    : "bg-slate-500"
                }`}
              />
              {autoCollectEnabled ? "Auto 5m" : "Auto off"}
            </button>
            {(() => {
              if (!healthReady) return <span className="text-xs text-slate-400">Verificando coleta…</span>;
              const ts = health?.lastCollectionAt
                ? new Date(health.lastCollectionAt).getTime()
                : null;
              if (ts === null || !Number.isFinite(ts)) return <span className="text-xs text-amber-300">Sem coleta confirmada</span>;
              const ageMin = Math.max(0, Math.round((clockNow - ts) / 60_000));
              const level = ageMin <= 10 ? "ok" : ageMin <= 20 ? "warn" : "bad";
              const cls =
                level === "ok"
                  ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                  : level === "warn"
                    ? "bg-amber-500/10 border-amber-500/30 text-amber-300"
                    : "bg-red-500/10 border-red-500/30 text-red-300";
              return (
                <span
                  title="Há quanto tempo o coletor gravou dados com sucesso pela última vez. Acima de 20 min indica que a coleta parou."
                  className={`inline-flex items-center px-3 py-2 rounded-xl border text-xs font-semibold tabular-nums ${cls}`}
                >
                  {level === "bad" ? "⚠ Coleta parada há " : "Última coleta há "}
                  {ageMin < 1 ? "menos de 1 min" : ageMin < 60 ? `${ageMin} min` : `${Math.floor(ageMin / 60)}h${String(ageMin % 60).padStart(2, "0")}`}
                </span>
              );
            })()}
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
            <div className="flex items-center gap-2 lg:pl-2 lg:border-l border-white/[0.08]">
              <span className="hidden xl:inline text-xs text-slate-400">{userEmail}</span>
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
        <div className="w-full px-4 sm:px-6 flex gap-1 overflow-x-auto">
          {(
            [
              ["usinas", "Usinas", plantsReady ? kpis.total : null],
              ["alertas", alertsMuted ? "Alertas ocultos" : "Alertas", alertsReady && !alertsMuted ? kpis.openAlertsCount : null],
              ["saude", "Saúde", health ? health.offlinePlants.length + health.erroredAccounts.length : null],
              ["integracoes", "Integrações", accounts.length || null],
              ["clientes", "Clientes do App", customers.length || null],
              ["parametros", "Configurações", null],
            ] as Array<[TabId, string, number | null]>
          ).map(([id, label, badge]) => {
            const active = tab === id;
            return (
              <button
                key={id}
                aria-current={active ? "page" : undefined}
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
        <div className="w-full px-4 sm:px-6 pt-4">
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

      <main className="flex-1 w-full min-w-0 max-w-[1800px] mx-auto px-3 sm:px-6 py-5 space-y-5">
        {selectedPlantId ? (
          loadingDetail && !plantDetail ? (
            <div className="rounded-2xl bg-[#0F172A]/85 border border-white/[0.07] p-12 text-center text-sm text-slate-400">
              Carregando telemetria completa e gráficos da usina...
            </div>
          ) : plantDetail ? (
            <PlantDetailView
              detail={plantDetail}
              alertsMuted={alertsMuted}
              token={token}
              range={detailRange}
              onRangeChange={(r) => setDetailRange(r)}
              onBack={() => setSelectedPlantId(null)}
              onReload={async () => {
                await Promise.all([loadPlantDetail(), loadAll(token)]);
              }}
            />
          ) : (
            <div className="rounded-2xl bg-[#0F172A]/85 border border-white/[0.07] p-12 text-center space-y-3">
              <p className="text-sm text-slate-300">
                Não foi possível carregar os dados desta usina.
              </p>
              <button
                onClick={() => setSelectedPlantId(null)}
                className="px-4 py-2 rounded-xl bg-white/[0.08] text-xs text-white"
              >
                Voltar para Usinas
              </button>
            </div>
          )
        ) : (
          <>
        {tab === "usinas" && (
          <section className="space-y-4 ew-enter" aria-label="Visão geral das usinas">
            <div className="flex flex-wrap justify-between items-end gap-2">
              <div><p className="text-xs font-semibold text-emerald-300 uppercase tracking-widest">Monitoramento</p>
                <h1 className="text-2xl sm:text-xl sm:text-3xl font-bold tracking-tight">Visão geral</h1></div>
              <span className="text-xs text-slate-300">{plantsReady ? `${kpis.total} usinas cadastradas` : "Carregando usinas…"}</span>
            </div>
            {alertsMuted && <div className="rounded-xl bg-sky-950/50 border border-sky-700/40 p-3 text-xs text-sky-200 flex justify-between gap-3 items-center"><span>Modo de testes: alertas ocultos. A coleta e o histórico continuam ativos.</span><button className="underline shrink-0" onClick={() => setTab("parametros")}>Configurar</button></div>}
            {refreshIssue && <div role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200 flex flex-wrap justify-between gap-2"><span>{refreshIssue}</span><button className="font-semibold underline" onClick={() => void loadAll(token)}>Tentar novamente</button></div>}
            {/* Attention Banner (only shown when there are plants in backup, fault, or with active alerts) */}
            {plantsReady && !alertsMuted && (kpis.backup > 0 || kpis.fault > 0 || kpis.plantsWithAlerts > 0) && (
              <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="h-3 w-3 rounded-full bg-amber-400 animate-pulse" />
                  <div>
                    <p className="text-sm font-semibold text-amber-200">
                      Atenção imediata:{" "}
                      {[
                        kpis.backup > 0
                          ? `${kpis.backup} usina(s) sem rede de distribuição`
                          : null,
                        kpis.fault > 0 ? `${kpis.fault} com falha` : null,
                        kpis.plantsWithAlerts > 0
                          ? `${kpis.plantsWithAlerts} com alerta(s) ativo(s)`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" • ")}
                    </p>
                    <p className="text-xs text-amber-200/70">
                      Usinas com problema já aparecem no topo. Clique para filtrar apenas as que precisam de atenção.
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
            <div className={`grid grid-cols-2 ${alertsMuted ? "lg:grid-cols-3" : "lg:grid-cols-4"} gap-2.5 sm:gap-4`}>
              {/* Card 1: Live Solar Power */}
              <div className="rounded-2xl bg-[#0F172A] border border-white/[0.07] p-3 sm:p-5 flex flex-col justify-between min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-xs font-medium text-slate-400">
                    Potência solar
                  </span>
                  <span className="text-xs text-sky-400 bg-sky-500/10 px-2 py-0.5 rounded-full">
                    Última leitura
                  </span>
                </div>
                <div className="mt-3 flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-xl sm:text-3xl font-bold tracking-tight text-white">
                    {!plantsReady || !kpis.freshPvCount ? "—" : kpis.totalPvKw.toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })}
                  </span>
                  <span className="text-sm font-medium text-sky-400">kW</span>
                </div>
                <p className="mt-2 text-xs text-slate-400 tabular-nums">
                  {plantsReady ? `${kpis.freshPvCount} de ${kpis.total} com potência atualizada` : "Consultando leituras…"}
                </p>
              </div>

              {/* Card 2: Today Generation */}
              <div className="rounded-2xl bg-[#0F172A] border border-white/[0.07] p-3 sm:p-5 flex flex-col justify-between min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-xs font-medium text-slate-400">
                    Energia Gerada Hoje
                  </span>
                  <span className="text-xs text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full">
                    Acumulado
                  </span>
                </div>
                <div className="mt-3 flex items-baseline gap-1.5 tabular-nums">
                  <span className="text-xl sm:text-3xl font-bold tracking-tight text-white">
                    {plantsReady && kpis.dailyCount > 0 ? kpis.totalTodayKwh.toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 }) : "—"}
                  </span>
                  <span className="text-sm font-medium text-emerald-400">
                    kWh
                  </span>
                </div>
                <p className="mt-2 text-xs text-slate-400">
                  {plantsReady ? `${kpis.dailyCount} de ${kpis.total} com dados de hoje` : "Aguardando total diário…"}
                </p>
              </div>

              {/* Card 3: Plants Status Bar */}
              <div className="rounded-2xl bg-[#0F172A] border border-white/[0.07] p-3 sm:p-5 flex flex-col justify-between min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-xs font-medium text-slate-400">
                    Status das Usinas
                  </span>
                  <span className="text-xs font-semibold text-emerald-400 tabular-nums">
                    {plantsReady && kpis.total > 0 ? `${onlinePct}% online` : "—"}
                  </span>
                </div>
                <div className="mt-3 flex items-baseline gap-3 tabular-nums">
                  <span className="text-xl sm:text-3xl font-bold tracking-tight text-white">
                    {plantsReady ? kpis.online : "—"}
                  </span>
                  <span className="text-xs text-slate-400">
                    {plantsReady ? `online · ${kpis.offline} sem dados atuais${kpis.unknown ? ` · ${kpis.unknown} sem estado` : ""}` : "Carregando…"}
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
              {!alertsMuted && <button
                type="button"
                onClick={() => setTab("alertas")}
                disabled={alertsMuted}
                className="text-left rounded-2xl bg-[#0F172A] hover:bg-[#131D35] border border-white/[0.07] p-3 sm:p-5 flex flex-col justify-between min-w-0 transition"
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
                    className={`text-xl sm:text-3xl font-bold tracking-tight ${
                      kpis.openAlertsCount > 0
                        ? "text-amber-300"
                        : "text-emerald-400"
                    }`}
                  >
                    {alertsMuted ? "—" : alertsReady ? kpis.openAlertsCount : "—"}
                  </span>
                  <span className="text-xs text-slate-400">
                    {alertsMuted ? "Ocultos" : alertsUnavailable ? "Indisponíveis" : !alertsReady ? "Carregando…" : kpis.openAlertsCount === 0 ? "Sem alertas" : "pendentes"}
                  </span>
                </div>
                <p className="mt-2 text-xs text-slate-400">
                  {alertsMuted ? "Modo de testes" : "Ocorrências de monitoramento"}
                </p>
              </button>}
            </div>

            {/* Filter & Sort Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Quick Status Pills */}
              <div className="flex md:flex-wrap items-center gap-1.5 bg-[#0F172A] p-1 rounded-xl border border-white/[0.07] max-w-full overflow-x-auto">
                {(
                  [
                    ["all", "Todas", kpis.total],
                    ["alerts", "Com alertas", kpis.plantsWithAlerts],
                    ["normal", "Online", kpis.online],
                    ["backup", "Sem rede", kpis.backup],
                    ["offline", "Sem sinal", kpis.offline],
                    ["fault", "Falha", kpis.fault],
                    ...(kpis.unknown > 0 ? [["none", "Sem estado", kpis.unknown]] : []),
                  ] as Array<[string, string, number]>
                ).filter(([key]) => !alertsMuted || key !== "alerts").map(([key, label, count]) => (
                  <button
                    key={key}
                    aria-pressed={statusFilter === key}
                    onClick={() => setStatusFilter(key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition flex items-center gap-1.5 whitespace-nowrap ${
                      statusFilter === key
                        ? "bg-white/[0.1] text-white shadow-sm"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    <span>{label}</span>
                    <span
                      className={`text-[11px] tabular-nums ${
                        key === "alerts" && count > 0
                          ? "text-rose-300 font-semibold"
                          : "opacity-70"
                      }`}
                    >
                      {plantsReady ? count : "—"}
                    </span>
                  </button>
                ))}
              </div>

              {/* Search + Brand + Sort + View Toggle */}
              <div className="flex flex-wrap items-center gap-2 flex-1 justify-end min-w-0 w-full sm:min-w-[260px]">
                <input
                  aria-label="Buscar usina ou cidade"
                  placeholder="Buscar usina ou cidade..."
                  value={plantSearch}
                  onChange={(e) => setPlantSearch(e.target.value)}
                  className="rounded-xl bg-[#0F172A] border border-white/[0.08] focus:border-emerald-400/60 focus:outline-none px-3.5 py-2 text-sm text-white placeholder:text-slate-500 w-full sm:w-64 transition"
                />
                <button type="button" aria-expanded={advancedFilters} className="md:hidden px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-xs font-semibold" onClick={() => setAdvancedFilters(v => !v)}>{advancedFilters ? "Menos filtros" : "Mais filtros"}{brandFilter !== "all" || sortBy !== "priority" ? " •" : ""}</button>
                <div className={`${advancedFilters ? "flex" : "hidden"} md:flex flex-wrap items-center justify-end gap-2`}>
                <select
                  aria-label="Filtrar por fabricante"
                  value={brandFilter}
                  onChange={(e) => setBrandFilter(e.target.value)}
                  className="rounded-xl bg-[#0F172A] border border-white/[0.08] px-3 py-2 text-xs text-slate-200"
                >
                  <option value="all">Todas as marcas</option>
                  <option value="fronius">Fronius Solar.web</option>
                  <option value="foxess">Fox ESS</option>
                  <option value="intelbras">Intelbras Solar Plus</option>
                  <option value="huawei">Huawei</option>
                </select>
                <select
                  aria-label="Ordenar usinas"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortKey)}
                  className="rounded-xl bg-[#0F172A] border border-white/[0.08] px-3 py-2 text-xs text-slate-200"
                >
                  <option value="priority">Ordenar: Problemas no topo</option>
                  <option value="pv">Maior potência agora</option>
                  <option value="today">Maior geração hoje</option>
                  <option value="name">Nome (A–Z)</option>
                </select>
                <div className="inline-flex rounded-xl bg-[#0F172A] border border-white/[0.08] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setViewMode("grid")}
                    className={`px-2.5 py-1.5 rounded-lg font-medium transition ${
                      viewMode === "grid"
                        ? "bg-white/[0.12] text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    Grade
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("table")}
                    className={`px-2.5 py-1.5 rounded-lg font-medium transition ${
                      viewMode === "table"
                        ? "bg-white/[0.12] text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    Tabela
                  </button>
                </div></div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2"><h2 className="font-semibold text-base">Usinas</h2><span className="text-xs text-slate-400">{plantsReady ? `${filteredPlants.length} de ${plants.length}` : "Aguardando dados"}</span></div>
            {!plantsReady ? (
              plantsState === "error" ? <div className="rounded-xl border border-white/10 p-8 text-center text-sm text-slate-300">Não foi possível carregar as usinas. Use “Tentar novamente”.</div> :
              <div role="status" aria-label="Carregando usinas" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                {[0,1,2,3].map(i => <div key={i} className="ew-skeleton rounded-2xl border border-white/10 bg-slate-900 p-4 h-36"><div className="h-4 w-3/5 rounded bg-slate-700"/><div className="h-8 mt-5 w-2/5 rounded bg-slate-800"/><div className="h-3 mt-5 w-4/5 rounded bg-slate-800"/></div>)}
              </div>
            ) : viewMode === "grid" ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3.5">
                {filteredPlants.map((p) => {
                  const st = getPlantStatusMeta(p);
                  const pvNum = st.key === "offline" ? 0 : Number(p.pv_w ?? 0);
                  const openAlertsCount = p.open_alert_count ?? 0;
                  const hasIssue =
                    openAlertsCount > 0 ||
                    st.key === "backup" ||
                    st.key === "fault";

                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSelectedPlantId(p.id)}
                      className={`text-left rounded-2xl p-4 transition flex flex-col justify-between gap-3 border ${
                        p.has_critical_alert || st.key === "fault"
                          ? "bg-rose-950/35 border-rose-500/40 hover:border-rose-400/70"
                          : hasIssue
                            ? "bg-amber-950/25 border-amber-500/35 hover:border-amber-400/60"
                            : "bg-[#0F172A]/90 border-white/[0.07] hover:border-emerald-400/40 hover:bg-[#131D35]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-sm text-white break-words line-clamp-2">
                            {p.name}
                          </div>
                          <div className="text-[11px] text-slate-400 flex items-center gap-1.5 mt-0.5 truncate">
                            <span className="capitalize">
                              {p.provider ?? "—"}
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
                                <span className="truncate">{p.city}</span>
                              </>
                            )}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium ${st.badgeClass}`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${st.dotClass}`}
                          />
                          {st.label}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-1 tabular-nums border-y border-white/10 py-3">
                        <div className="min-w-0 px-1 py-1">
                          <span className="text-[11px] font-medium text-slate-400 block">
                            Potência
                          </span>
                          <span
                            className={`text-lg font-bold ${
                              pvNum > 0 ? "text-sky-300" : "text-slate-500"
                            }`}
                          >
                            {st.key === "offline" ? "—" : formatKw(p.pv_w)}
                          </span>
                        </div>
                        <div className="min-w-0 px-1 py-1">
                          <span className="text-[11px] font-medium text-slate-400 block">
                            Hoje
                          </span>
                          <span className="text-lg font-bold text-emerald-300">
                            {p.today_kwh
                              ? `${Number(p.today_kwh).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kWh`
                              : "—"}
                          </span>
                        </div>
                      </div>

                      <div className="space-y-2">

                        <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                          <div className="flex items-center gap-1.5">
                            {openAlertsCount > 0 ? (
                              <span
                                className={`px-2 py-0.5 rounded-md font-semibold ${
                                  p.has_critical_alert
                                    ? "bg-rose-500/20 text-rose-300"
                                    : "bg-amber-500/20 text-amber-300"
                                }`}
                              >
                                {openAlertsCount}{" "}
                                {openAlertsCount === 1 ? "alerta" : "alertas"}
                              </span>
                            ) : (
                              <span>
                                {p.device_count
                                  ? `${p.device_count} equip.`
                                  : "Sem alertas"}
                              </span>
                            )}
                            {st.key !== "offline" && p.has_battery && p.battery_soc && (
                              <span className="text-sky-300">
                                🔋 {Math.round(Number(p.battery_soc))}%
                              </span>
                            )}
                          </div>
                          <span title="Idade do último registro de telemetria">Registro {formatRelativeTime(p.last_ts)}</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
                {filteredPlants.length === 0 && (
                  <div className="col-span-full rounded-2xl border border-white/[0.07] bg-[#0F172A] py-10 text-center text-sm text-slate-500">
                    Nenhuma usina encontrada com os filtros selecionados.
                  </div>
                )}
              </div>
            ) : (
              /* Dense Plants Table */
              <div className="overflow-x-auto rounded-2xl border border-white/[0.07] bg-[#0F172A]">
                <table className="w-full text-sm text-left">
                  <thead className="border-b border-white/[0.07] text-[11px] uppercase tracking-wider text-slate-400">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Usina</th>
                      <th className="py-3 px-4 font-semibold">Status</th>
                      <th className="py-3 px-4 font-semibold">Alertas</th>
                      <th className="py-3 px-4 font-semibold">Potência PV</th>
                      <th className="py-3 px-4 font-semibold">Hoje (kWh)</th>
                      <th className="py-3 px-4 font-semibold">Rede / Bateria</th>
                      <th className="py-3 px-4 font-semibold text-right">
                        Leitura
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredPlants.map((p) => {
                      const st = getPlantStatusMeta(p);
                      const pvNum = st.key === "offline" ? 0 : Number(p.pv_w ?? 0);
                      const pvPct =
                        pvNum > 0
                          ? Math.max(4, Math.round((pvNum / kpis.maxPvW) * 100))
                          : 0;
                      const openAlertsCount = p.open_alert_count ?? 0;

                      return (
                        <tr
                          key={p.id}
                          onClick={() => setSelectedPlantId(p.id)}
                          className="hover:bg-white/[0.03] cursor-pointer transition group"
                        >
                          <td className="py-3 px-4">
                            <button type="button" className="font-semibold text-slate-100 group-hover:text-white text-left underline-offset-4 hover:underline" onClick={() => setSelectedPlantId(p.id)}>{p.name}</button>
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

                          <td className="py-3 px-4">
                            <span
                              className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-medium ${st.badgeClass}`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${st.dotClass}`}
                              />
                              {st.label}
                            </span>
                          </td>

                          <td className="py-3 px-4">
                            {openAlertsCount > 0 ? (
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold tabular-nums ${
                                  p.has_critical_alert
                                    ? "bg-rose-500/20 text-rose-300"
                                    : "bg-amber-500/20 text-amber-300"
                                }`}
                              >
                                {openAlertsCount} ativo(s)
                              </span>
                            ) : (
                              <span className="text-xs text-slate-600">—</span>
                            )}
                          </td>

                          <td className="py-3 px-4">
                            <div className="flex items-center gap-3">
                              <span
                                className={`font-semibold tabular-nums w-20 ${
                                  pvNum > 0 ? "text-sky-300" : "text-slate-500"
                                }`}
                              >
                                {st.key === "offline" ? "—" : formatKw(p.pv_w)}
                              </span>
                              <div className="hidden sm:block w-24 h-1.5 rounded-full bg-slate-800/90 overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-400"
                                  style={{ width: `${pvPct}%` }}
                                />
                              </div>
                            </div>
                          </td>

                          <td className="py-3 px-4 tabular-nums">
                            <div className="font-medium text-emerald-300">
                              {p.today_kwh
                                ? `${Number(p.today_kwh).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kWh`
                                : "—"}
                            </div>
                            {p.month_kwh && (
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                Mês: {Number(p.month_kwh).toFixed(0)} kWh
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-4 tabular-nums text-xs text-slate-300">
                            <div className="flex items-center gap-3">
                              <span>
                                {st.key !== "offline" && p.grid_voltage_v
                                  ? `${Number(p.grid_voltage_v).toFixed(0)} V`
                                  : "—"}
                              </span>
                              {st.key !== "offline" && p.has_battery && p.battery_soc && (
                                <span className="px-2 py-0.5 rounded-md bg-sky-500/10 text-sky-300 font-medium">
                                  🔋 {Math.round(Number(p.battery_soc))}%
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="py-3 px-4 text-right text-xs text-slate-500 tabular-nums">
                            {formatRelativeTime(p.last_ts)}
                          </td>
                        </tr>
                      );
                    })}
                    {filteredPlants.length === 0 && (
                      <tr>
                        <td
                          colSpan={7}
                          className="py-10 text-center text-sm text-slate-500"
                        >
                          Nenhuma usina encontrada com os filtros selecionados.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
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
                          e.target.value as
                            | "huawei"
                            | "foxess"
                            | "fronius"
                            | "intelbras"
                        )
                      }
                      className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                    >
                      <option value="fronius">Fronius Solar.web (SWQAPI)</option>
                      <option value="foxess">Fox ESS (FoxCloud)</option>
                      <option value="intelbras">Intelbras Solar Plus</option>
                      <option value="huawei">Huawei FusionSolar</option>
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
                ) : credProvider === "intelbras" ? (
                  <>
                    <label className="block text-xs">
                      <span className="text-slate-300 font-medium">
                        Base URL Solar Plus
                      </span>
                      <input
                        required
                        value={intelbrasBaseUrl}
                        onChange={(e) => setIntelbrasBaseUrl(e.target.value)}
                        className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="text-xs">
                        <span className="text-slate-300 font-medium">
                          E-mail da conta Solar Plus
                        </span>
                        <input
                          type="email"
                          required
                          value={intelbrasEmail}
                          onChange={(e) => setIntelbrasEmail(e.target.value)}
                          placeholder="conta@empresa.com.br"
                          className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                        />
                      </label>
                      <label className="text-xs">
                        <span className="text-slate-300 font-medium">
                          Token "plus" (portal Solar Plus)
                        </span>
                        <input
                          type="password"
                          required
                          value={intelbrasPlus}
                          onChange={(e) => setIntelbrasPlus(e.target.value)}
                          placeholder="Cabeçalho plus"
                          className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                        />
                      </label>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Como obter o token: entre em{" "}
                      <span className="text-slate-200">
                        solarplus.intelbras.com.br
                      </span>
                      , abra F12 → Rede (Network), clique em qualquer requisição
                      para <span className="font-mono">ens-server.intelbras.com.br</span>{" "}
                      e copie o valor do cabeçalho{" "}
                      <span className="font-mono text-emerald-300">plus</span>.
                    </p>
                  </>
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

        {tab === "alertas" && alertsMuted && <section className="rounded-2xl border border-sky-600/30 bg-sky-950/40 p-6 text-sm"><h2 className="font-bold">Alertas ocultos no modo de testes</h2><p className="mt-1 text-slate-300">A coleta e os registros continuam ativos.</p><button className="mt-3 underline text-sky-300" onClick={() => setTab("parametros")}>Abrir configurações</button></section>}
        {tab === "alertas" && !alertsMuted && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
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
              <span className="text-xs text-slate-400 tabular-nums">
                {filteredAlerts.length} ocorrência(s) exibida(s)
              </span>
            </div>

            <div className="space-y-3">
              {filteredAlerts.map((a) => {
                const exp = explainAlert(a);
                const isResolved = a.status === "resolvido";
                return (
                  <div
                    key={a.id}
                    className={`p-5 rounded-2xl border space-y-3 transition ${
                      isResolved
                        ? "border-white/[0.06] bg-[#0F172A]/75 opacity-85"
                        : a.severity === "alta"
                          ? "border-rose-500/35 bg-[#0F172A]"
                          : "border-amber-500/30 bg-[#0F172A]"
                    }`}
                  >
                    <div className="flex flex-wrap justify-between items-start gap-4">
                      <div className="space-y-1.5 flex-1 min-w-[260px]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-[11px] uppercase font-bold px-2.5 py-0.5 rounded-full ${
                              a.severity === "alta"
                                ? "bg-rose-500/15 text-rose-300"
                                : a.severity === "media"
                                  ? "bg-amber-500/15 text-amber-300"
                                  : "bg-sky-500/15 text-sky-300"
                            }`}
                          >
                            {a.severity}
                          </span>
                          <span className="font-semibold text-white text-sm">
                            {exp.title}
                          </span>
                          <span className="text-xs text-slate-400">
                            • {a.plant_name ?? "Regional"}
                          </span>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                              isResolved
                                ? "bg-emerald-500/10 text-emerald-300"
                                : a.status === "reconhecido"
                                  ? "bg-sky-500/15 text-sky-300"
                                  : "bg-amber-500/15 text-amber-300"
                            }`}
                          >
                            {a.status}
                          </span>
                        </div>

                        {/* Clear PT-BR explanation */}
                        <p className="text-xs text-slate-200 leading-relaxed">
                          {exp.summary}
                        </p>

                        {/* Metric / context chips */}
                        {exp.chips.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {exp.chips.map((chip) => (
                              <span
                                key={chip}
                                className="text-[11px] px-2 py-0.5 rounded-md bg-white/[0.06] text-slate-300 tabular-nums"
                              >
                                {chip}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Affected plants list for regional outages */}
                        {exp.affectedPlants && exp.affectedPlants.length > 0 && (
                          <div className="text-[11px] text-slate-300 bg-[#070B14]/80 border border-white/[0.06] rounded-xl px-3 py-2">
                            <span className="text-slate-400 font-semibold">
                              Usinas afetadas:{" "}
                            </span>
                            {exp.affectedPlants.join(", ")}
                          </div>
                        )}

                        {/* Recommended action */}
                        <p className="text-[11px] text-emerald-300/90">
                          <strong>O que verificar:</strong> {exp.action}
                        </p>

                        <p className="text-[11px] text-slate-500 tabular-nums pt-0.5">
                          Aberto em{" "}
                          {new Date(a.opened_at).toLocaleString("pt-BR")}
                          {a.resolved_at
                            ? ` • Resolvido em ${new Date(
                                a.resolved_at
                              ).toLocaleString("pt-BR")}`
                            : ""}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-2 shrink-0">
                        {a.plant_id && (
                          <button
                            onClick={() => {
                              setSelectedPlantId(a.plant_id);
                            }}
                            className="px-3 py-1.5 text-xs rounded-lg bg-white/[0.07] hover:bg-white/[0.14] text-slate-200 font-medium transition"
                          >
                            Abrir usina →
                          </button>
                        )}
                        {!isResolved && a.status === "aberto" && (
                          <button
                            onClick={() =>
                              handleAlertStatus(a.id, "reconhecido")
                            }
                            className="px-3 py-1.5 text-xs rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-medium"
                          >
                            Reconhecer
                          </button>
                        )}
                        {!isResolved && (
                          <button
                            onClick={() => handleAlertStatus(a.id, "resolvido")}
                            className="px-3 py-1.5 text-xs rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-medium"
                          >
                            Resolver
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              {(!alertsReady || alertsUnavailable) && <div role="status" className="rounded-xl bg-slate-900 p-4 text-slate-300">{alertsUnavailable ? "Não foi possível atualizar os alertas." : "Carregando alertas…"}</div>}
              {alertsReady && !alertsUnavailable && filteredAlerts.length === 0 && (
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
          <CustomersPanel
            token={token}
            tenantId={tenantId}
            customers={customers}
            plants={plants}
            loading={loadingCustomers}
            error={customersError}
            onReload={async () => {
              await loadAll(token);
            }}
            onStatus={(msg) => setStatusMessage(msg)}
          />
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
          <div className="space-y-4"><section className="rounded-2xl bg-slate-900 border border-white/10 p-4 flex flex-wrap justify-between items-center gap-3">
            <div><h2 className="font-semibold">Modo de testes</h2><p className="text-sm text-slate-400">Oculta alertas e contadores neste navegador; preserva status, coleta e histórico.</p></div>
            <button type="button" role="switch" aria-checked={alertsMuted} onClick={() => {
              const next = !alertsMuted; setAlertsMuted(next); localStorage.setItem("ew_alerts_muted", next ? "1" : "0"); setStatusFilter("all");
            }} className={`px-4 py-3 rounded-xl font-semibold text-sm ${alertsMuted ? "bg-sky-400 text-slate-950" : "bg-white/10 text-slate-200"}`}>{alertsMuted ? "Alertas ocultos" : "Ocultar alertas"}</button>
          </section><ParamsPanel
            token={token}
            tenantId={tenantId}
            initialParams={alertParams}
            onSaved={(next) => setAlertParams(next)}
            onStatus={(msg) => setStatusMessage(msg)}
          /></div>
        )}
          </>
        )}
      </main>

      <footer className="border-t border-white/[0.06] px-4 sm:px-6 py-4 text-xs text-slate-500">
        <div className="w-full flex flex-wrap justify-between gap-2">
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
