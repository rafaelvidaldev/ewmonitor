import type { Pool, PoolClient } from "pg";
import type { FetchLike } from "../domain/adapter.js";
import { getLocalMinutesOfDay } from "../domain/alerts/rules.js";
import { formatAlertMessage } from "../domain/notify/messages.js";
import type { AlertAction, AlertSeverity, AlertType } from "../domain/types.js";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

export interface AlertSettingRow {
  user_id: string;
  type: string;
  enabled: boolean;
  quiet_start: string | null;
  quiet_end: string | null;
}

export interface PushTokenRow {
  user_id: string;
  expo_token: string;
  platform: string;
}

function parseTimeToMinutes(hhmm: string | null): number | null {
  if (!hhmm) return null;
  const parts = hhmm.split(":");
  if (parts.length < 2) return null;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

export function isInQuietHours(
  now: Date,
  timeZone: string,
  quietStart: string | null,
  quietEnd: string | null
): boolean {
  const start = parseTimeToMinutes(quietStart);
  const end = parseTimeToMinutes(quietEnd);
  if (start === null || end === null || start === end) return false;

  const current = getLocalMinutesOfDay(now, timeZone);
  if (start < end) {
    return current >= start && current < end;
  }
  // Overnight quiet window (e.g. 22:00 -> 07:00)
  return current >= start || current < end;
}

export function shouldSendPushToUser(params: {
  severity: AlertSeverity;
  setting?: AlertSettingRow;
  now: Date;
  timeZone: string;
}): { allowed: boolean; reason?: string } {
  const { severity, setting, now, timeZone } = params;

  if (setting && !setting.enabled) {
    return { allowed: false, reason: "disabled_by_user" };
  }

  // High-severity alerts always bypass quiet hours (e.g. grid outage / battery low)
  if (severity !== "alta" && setting) {
    if (isInQuietHours(now, timeZone, setting.quiet_start, setting.quiet_end)) {
      return { allowed: false, reason: "quiet_hours" };
    }
  }

  return { allowed: true };
}

export interface ExpoPushTicket {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
}

export interface DispatchNotificationInput {
  db: Pool | PoolClient;
  alertId: string;
  tenantId: string;
  plantId?: string | null;
  plantName?: string;
  city?: string;
  timeZone?: string;
  action: AlertAction;
  severity: AlertSeverity;
  now?: Date;
  fetchImpl?: FetchLike;
}

export interface DispatchNotificationSummary {
  sent: number;
  skipped: number;
  failed: number;
  removedInvalidTokens: string[];
}

export async function dispatchAlertNotifications(
  input: DispatchNotificationInput
): Promise<DispatchNotificationSummary> {
  const {
    db,
    alertId,
    tenantId,
    plantId,
    plantName,
    city,
    action,
    severity,
  } = input;
  const timeZone = input.timeZone ?? "America/Sao_Paulo";
  const now = input.now ?? new Date();
  const fetchImpl = input.fetchImpl ?? globalThis.fetch;

  // 1. Resolve recipient user IDs: tenant team (admin/tecnico) + linked customers (if applicable)
  const teamRes = await db.query<{ user_id: string }>(
    `SELECT user_id FROM monitor.members WHERE tenant_id = $1 AND role IN ('admin', 'tecnico')`,
    [tenantId]
  );

  const recipientIds = new Set<string>(teamRes.rows.map((r) => r.user_id));

  if (action.notifyAudience === "customer_and_team" && plantId) {
    const custRes = await db.query<{ user_id: string }>(
      `SELECT user_id FROM monitor.plant_customers WHERE plant_id = $1`,
      [plantId]
    );
    for (const row of custRes.rows) {
      recipientIds.add(row.user_id);
    }
  }

  const userIds = Array.from(recipientIds);
  if (userIds.length === 0) {
    return { sent: 0, skipped: 0, failed: 0, removedInvalidTokens: [] };
  }

  // 2. Load push tokens and alert settings for recipients
  const [tokensRes, settingsRes] = await Promise.all([
    db.query<PushTokenRow>(
      `SELECT user_id, expo_token, platform FROM monitor.push_tokens WHERE user_id = ANY($1::uuid[])`,
      [userIds]
    ),
    db.query<AlertSettingRow>(
      `SELECT user_id, type, enabled, quiet_start::text, quiet_end::text
       FROM monitor.alert_settings
       WHERE user_id = ANY($1::uuid[]) AND type = $2`,
      [userIds, action.type as AlertType]
    ),
  ]);

  const settingsByUser = new Map<string, AlertSettingRow>();
  for (const s of settingsRes.rows) {
    settingsByUser.set(s.user_id, s);
  }

  const message = formatAlertMessage(action, { plantName, city });

  const eligibleTokens: PushTokenRow[] = [];
  let skipped = 0;

  for (const tokenRow of tokensRes.rows) {
    const decision = shouldSendPushToUser({
      severity,
      setting: settingsByUser.get(tokenRow.user_id),
      now,
      timeZone,
    });
    if (!decision.allowed) {
      skipped += 1;
      continue;
    }
    eligibleTokens.push(tokenRow);
  }

  if (eligibleTokens.length === 0) {
    return { sent: 0, skipped, failed: 0, removedInvalidTokens: [] };
  }

  // 3. Send batch via Expo Push API
  const expoMessages = eligibleTokens.map((t) => ({
    to: t.expo_token,
    title: message.title,
    body: message.body,
    sound: severity === "alta" ? "default" : undefined,
    priority: severity === "alta" ? "high" : "default",
    data: {
      alertId,
      plantId: plantId ?? null,
      type: action.type,
      kind: action.kind,
      severity,
    },
  }));

  let tickets: ExpoPushTicket[] = [];
  let batchError: string | null = null;

  try {
    const res = await fetchImpl(EXPO_PUSH_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(expoMessages),
    });

    if (!res.ok) {
      batchError = `Expo Push HTTP ${res.status}`;
    } else {
      const json = (await res.json()) as { data?: ExpoPushTicket[] };
      tickets = json.data ?? [];
    }
  } catch (err) {
    batchError = err instanceof Error ? err.message : String(err);
  }

  let sent = 0;
  let failed = 0;
  const removedInvalidTokens: string[] = [];

  for (let i = 0; i < eligibleTokens.length; i += 1) {
    const tokenRow = eligibleTokens[i];
    const ticket = tickets[i];

    if (!batchError && ticket?.status === "ok") {
      sent += 1;
      await db.query(
        `INSERT INTO monitor.notifications (alert_id, user_id, channel, status, error)
         VALUES ($1, $2, 'push', 'sent', NULL)`,
        [alertId, tokenRow.user_id]
      );
    } else {
      failed += 1;
      const errCode = ticket?.details?.error;
      const errMsg = batchError ?? ticket?.message ?? errCode ?? "unknown_push_error";

      await db.query(
        `INSERT INTO monitor.notifications (alert_id, user_id, channel, status, error)
         VALUES ($1, $2, 'push', 'failed', $3)`,
        [alertId, tokenRow.user_id, errMsg]
      );

      // Remove invalid / unregistered Expo tokens automatically
      if (errCode === "DeviceNotRegistered" || errCode === "InvalidCredentials") {
        await db.query(
          `DELETE FROM monitor.push_tokens WHERE user_id = $1 AND expo_token = $2`,
          [tokenRow.user_id, tokenRow.expo_token]
        );
        removedInvalidTokens.push(tokenRow.expo_token);
      }
    }
  }

  return { sent, skipped, failed, removedInvalidTokens };
}
