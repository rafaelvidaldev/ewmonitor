-- db/tests/rls_isolation_test.sql
-- Proves RLS isolation (Cliente A vs Cliente B vs Técnico vs Admin),
-- secret isolation, alert partial unique index, and 90-day reading purge.
-- Runs inside BEGIN ... ROLLBACK so no test data persists.

BEGIN;

DO $$
DECLARE
  v_tenant_ew      uuid := '11111111-1111-4111-8111-111111111111';
  v_tenant_other   uuid := '22222222-2222-4222-8222-222222222222';

  v_admin_id       uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  v_tech_id        uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
  v_client_a_id    uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
  v_client_b_id    uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4';

  v_secret_id      uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
  v_acc_ew_id      uuid := 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
  v_acc_other_id   uuid := 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2';

  v_plant_a_id     uuid := 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
  v_plant_b_id     uuid := 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2';
  v_plant_other_id uuid := 'dddddddd-dddd-4ddd-8ddd-ddddddddddd3';

  v_alert_a_id     uuid;
  v_count          integer;
  v_deleted        bigint;
  v_blocked        boolean;
BEGIN
  -- ------------------------------------------------------------
  -- 1. Seed fixture data as owner (service role)
  -- ------------------------------------------------------------
  INSERT INTO monitor.tenants (id, name, slug) VALUES
    (v_tenant_ew, 'EnergieWende Test', 'energiewende-rls-test'),
    (v_tenant_other, 'Outra Integradora Test', 'outra-rls-test');

  INSERT INTO neon_auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES
    (v_admin_id, 'Admin EW', 'admin-rls@test.local', true, now(), now()),
    (v_tech_id, 'Tecnico EW', 'tech-rls@test.local', true, now(), now()),
    (v_client_a_id, 'Cliente A', 'client-a-rls@test.local', true, now(), now()),
    (v_client_b_id, 'Cliente B', 'client-b-rls@test.local', true, now(), now());

  INSERT INTO monitor.members (tenant_id, user_id, role) VALUES
    (v_tenant_ew, v_admin_id, 'admin'),
    (v_tenant_ew, v_tech_id, 'tecnico'),
    (v_tenant_ew, v_client_a_id, 'cliente'),
    (v_tenant_ew, v_client_b_id, 'cliente');

  INSERT INTO monitor.provider_secrets (id, encrypted_payload) VALUES
    (v_secret_id, 'enc:v1:never-visible-to-app');

  INSERT INTO monitor.provider_accounts (id, tenant_id, provider, label, base_url, vault_secret_id, status) VALUES
    (v_acc_ew_id, v_tenant_ew, 'huawei', 'Huawei EW', 'https://la5.fusionsolar.huawei.com/thirdData/', v_secret_id, 'ok'),
    (v_acc_other_id, v_tenant_other, 'foxess', 'FoxESS Other', 'https://www.foxesscloud.com', NULL, 'ok');

  INSERT INTO monitor.integration_logs (provider_account_id, endpoint, ok, http_status, message) VALUES
    (v_acc_ew_id, '/stations', true, 200, 'OK EW'),
    (v_acc_other_id, '/stations', true, 200, 'OK OTHER');

  INSERT INTO monitor.plants (id, tenant_id, provider_account_id, provider_plant_id, name, kwp, kind, has_battery, city) VALUES
    (v_plant_a_id, v_tenant_ew, v_acc_ew_id, 'HW-A', 'Casa Cliente A', 6.5, 'hybrid', true, 'Videira'),
    (v_plant_b_id, v_tenant_ew, v_acc_ew_id, 'HW-B', 'Casa Cliente B', 8.0, 'hybrid', true, 'Videira'),
    (v_plant_other_id, v_tenant_other, v_acc_other_id, 'FX-1', 'Usina Outro Tenant', 10.0, 'on_grid', false, 'Cacador');

  INSERT INTO monitor.plant_customers (plant_id, user_id) VALUES
    (v_plant_a_id, v_client_a_id),
    (v_plant_b_id, v_client_b_id);

  INSERT INTO monitor.devices (plant_id, provider_device_id, kind, model, serial) VALUES
    (v_plant_a_id, 'INV-A', 'inverter', 'SUN2000-5KTL', 'SN-A'),
    (v_plant_b_id, 'INV-B', 'inverter', 'SUN2000-8KTL', 'SN-B');

  INSERT INTO monitor.readings (plant_id, ts, pv_w, load_w, grid_w, battery_w, battery_soc, grid_voltage_v, grid_status, work_mode) VALUES
    (v_plant_a_id, now(), 3200, 1200, -2000, 0, 95, 220, 'on', 'normal'),
    (v_plant_a_id, now() - interval '95 days', 1000, 500, -500, 0, 80, 220, 'on', 'normal'),
    (v_plant_b_id, now(), 4500, 2000, -2500, 0, 88, 221, 'on', 'normal');

  INSERT INTO monitor.energy_daily (plant_id, day, generated_kwh, consumed_kwh) VALUES
    (v_plant_a_id, current_date, 22.4, 14.1),
    (v_plant_b_id, current_date, 31.8, 19.5);

  INSERT INTO monitor.alerts (tenant_id, plant_id, type, severity, status, data)
  VALUES (v_tenant_ew, v_plant_a_id, 'grid_outage', 'alta', 'aberto', '{"soc": 78}'::jsonb)
  RETURNING id INTO v_alert_a_id;

  INSERT INTO monitor.alerts (tenant_id, plant_id, type, severity, status, data) VALUES
    (v_tenant_ew, v_plant_b_id, 'grid_outage', 'alta', 'aberto', '{"soc": 65}'::jsonb);

  INSERT INTO monitor.push_tokens (user_id, expo_token, platform) VALUES
    (v_client_a_id, 'ExponentPushToken[CLIENT-A]', 'android'),
    (v_client_b_id, 'ExponentPushToken[CLIENT-B]', 'ios');

  INSERT INTO monitor.alert_settings (user_id, type, enabled) VALUES
    (v_client_a_id, 'grid_outage', true),
    (v_client_b_id, 'grid_outage', false);

  -- ------------------------------------------------------------
  -- 2. Partial unique index on alerts: 2nd unresolved alert fails
  -- ------------------------------------------------------------
  v_blocked := false;
  BEGIN
    INSERT INTO monitor.alerts (tenant_id, plant_id, type, severity, status)
    VALUES (v_tenant_ew, v_plant_a_id, 'grid_outage', 'alta', 'aberto');
  EXCEPTION WHEN unique_violation THEN
    v_blocked := true;
  END;
  ASSERT v_blocked, 'Expected unique_violation for duplicate unresolved alert';

  -- Resolving allows a new alert of same type later (then revert for RLS checks)
  UPDATE monitor.alerts SET status = 'resolvido', resolved_at = now() WHERE id = v_alert_a_id;
  INSERT INTO monitor.alerts (tenant_id, plant_id, type, severity, status)
  VALUES (v_tenant_ew, v_plant_a_id, 'grid_outage', 'alta', 'aberto');
  DELETE FROM monitor.alerts WHERE plant_id = v_plant_a_id AND status = 'aberto';
  UPDATE monitor.alerts SET status = 'aberto', resolved_at = NULL WHERE id = v_alert_a_id;

  -- ------------------------------------------------------------
  -- 3. 90-day retention function purges old readings only
  -- ------------------------------------------------------------
  SELECT monitor.purge_old_readings(interval '90 days') INTO v_deleted;
  ASSERT v_deleted = 1, format('Expected 1 old reading purged, got %s', v_deleted);

  -- ------------------------------------------------------------
  -- 4. Test as CLIENTE A (must NEVER see Cliente B data)
  -- ------------------------------------------------------------
  SET LOCAL ROLE monitor_app;
  PERFORM set_config('app.user_id', v_client_a_id::text, true);

  SELECT count(*) INTO v_count FROM monitor.plants;
  ASSERT v_count = 1, format('Cliente A should see 1 plant, saw %s', v_count);

  SELECT count(*) INTO v_count FROM monitor.plants WHERE id = v_plant_b_id;
  ASSERT v_count = 0, 'Cliente A must NOT see Plant B';

  SELECT count(*) INTO v_count FROM monitor.devices WHERE plant_id = v_plant_b_id;
  ASSERT v_count = 0, 'Cliente A must NOT see Device B';

  SELECT count(*) INTO v_count FROM monitor.readings WHERE plant_id = v_plant_b_id;
  ASSERT v_count = 0, 'Cliente A must NOT see Readings B';

  SELECT count(*) INTO v_count FROM monitor.energy_daily WHERE plant_id = v_plant_b_id;
  ASSERT v_count = 0, 'Cliente A must NOT see Energy Daily B';

  SELECT count(*) INTO v_count FROM monitor.alerts WHERE plant_id = v_plant_b_id;
  ASSERT v_count = 0, 'Cliente A must NOT see Alerts B';

  SELECT count(*) INTO v_count FROM monitor.push_tokens;
  ASSERT v_count = 1, format('Cliente A should see 1 push_token, saw %s', v_count);

  SELECT count(*) INTO v_count FROM monitor.alert_settings;
  ASSERT v_count = 1, format('Cliente A should see 1 alert_setting, saw %s', v_count);

  -- Cliente A can write own push_token
  INSERT INTO monitor.push_tokens (user_id, expo_token, platform)
  VALUES (v_client_a_id, 'ExponentPushToken[CLIENT-A-2]', 'android');

  -- Cliente A CANNOT write Cliente B's push_token
  v_blocked := false;
  BEGIN
    INSERT INTO monitor.push_tokens (user_id, expo_token, platform)
    VALUES (v_client_b_id, 'ExponentPushToken[HACK]', 'android');
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  ASSERT v_blocked, 'Cliente A must NOT insert push_tokens for Cliente B';

  -- Cliente A sees 0 provider_accounts and 0 integration_logs
  SELECT count(*) INTO v_count FROM monitor.provider_accounts;
  ASSERT v_count = 0, 'Cliente A must NOT see provider_accounts';

  SELECT count(*) INTO v_count FROM monitor.integration_logs;
  ASSERT v_count = 0, 'Cliente A must NOT see integration_logs';

  -- Cliente A CANNOT read provider_secrets
  v_blocked := false;
  BEGIN
    PERFORM count(*) FROM monitor.provider_secrets;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  ASSERT v_blocked, 'Cliente A must NOT have access to provider_secrets';

  -- ------------------------------------------------------------
  -- 5. Test as CLIENTE B (must NEVER see Cliente A data)
  -- ------------------------------------------------------------
  PERFORM set_config('app.user_id', v_client_b_id::text, true);

  SELECT count(*) INTO v_count FROM monitor.plants;
  ASSERT v_count = 1, format('Cliente B should see 1 plant, saw %s', v_count);

  SELECT count(*) INTO v_count FROM monitor.plants WHERE id = v_plant_a_id;
  ASSERT v_count = 0, 'Cliente B must NOT see Plant A';

  SELECT count(*) INTO v_count FROM monitor.readings WHERE plant_id = v_plant_a_id;
  ASSERT v_count = 0, 'Cliente B must NOT see Readings A';

  -- ------------------------------------------------------------
  -- 6. Test as TECNICO (sees tenant plants, NO provider_accounts/logs)
  -- ------------------------------------------------------------
  PERFORM set_config('app.user_id', v_tech_id::text, true);

  SELECT count(*) INTO v_count FROM monitor.plants;
  ASSERT v_count = 2, format('Tecnico should see 2 tenant plants, saw %s', v_count);

  SELECT count(*) INTO v_count FROM monitor.plants WHERE id = v_plant_other_id;
  ASSERT v_count = 0, 'Tecnico must NOT see other tenant plants';

  SELECT count(*) INTO v_count FROM monitor.provider_accounts;
  ASSERT v_count = 0, 'Tecnico must NOT see provider_accounts';

  SELECT count(*) INTO v_count FROM monitor.integration_logs;
  ASSERT v_count = 0, 'Tecnico must NOT see integration_logs';

  -- ------------------------------------------------------------
  -- 7. Test as ADMIN (sees own tenant accounts/logs, NEVER other tenant or secrets)
  -- ------------------------------------------------------------
  PERFORM set_config('app.user_id', v_admin_id::text, true);

  SELECT count(*) INTO v_count FROM monitor.provider_accounts;
  ASSERT v_count = 1, format('Admin should see 1 provider_account, saw %s', v_count);

  SELECT count(*) INTO v_count FROM monitor.integration_logs;
  ASSERT v_count = 1, format('Admin should see 1 integration_log, saw %s', v_count);

  v_blocked := false;
  BEGIN
    PERFORM count(*) FROM monitor.provider_secrets;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  ASSERT v_blocked, 'Admin app role must NOT read raw provider_secrets';

  RAISE NOTICE 'ALL RLS ISOLATION, UNIQUE ALERT, AND RETENTION ASSERTIONS PASSED!';
END
$$;

ROLLBACK;
