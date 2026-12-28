/** Tenant-wide alert switches do not change telemetry collection or plant status. */
export interface AlertDeliverySettings {
  generationEnabled?: boolean | null;
  notificationsEnabled?: boolean | null;
}

export interface AlertDeliveryPolicy {
  generate: boolean;
  sendNotifications: boolean;
}

/**
 * Active: generate and notify. Shadow: generate but mute notifications.
 * Paused: generate neither incident transitions nor notifications.
 * Missing values preserve the pre-migration behaviour.
 */
export function resolveAlertDeliveryPolicy(
  settings: AlertDeliverySettings = {}
): AlertDeliveryPolicy {
  const generate = settings.generationEnabled !== false;
  return {
    generate,
    sendNotifications: generate && settings.notificationsEnabled !== false,
  };
}
