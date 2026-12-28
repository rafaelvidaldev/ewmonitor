-- Isolated database regression. Synthetic fixtures, all rolled back.
-- Run only in dev/test databases; apply migrations 0001–0011 first.
BEGIN;
DO $$
DECLARE
  a uuid := '11111111-1111-4111-8111-000000001001';
  b uuid := '22222222-2222-4222-8222-000000001001';
  admin_a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-000000001001';
  customer_a uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-000000001001';
  customer_b uuid := 'cccccccc-cccc-4ccc-8ccc-000000001001';
  acct_a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-000000001002';
  acct_b uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-000000001002';
  plant_a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-000000001003';
  plant_b uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-000000001003';
  denied boolean;
  count_visible integer;
BEGIN
  INSERT INTO monitor.tenants (id,name) VALUES (a, 'Test A'), (b, 'Test B');
  INSERT INTO neon_auth."user" (id,name,email,"emailVerified","createdAt","updatedAt")
  VALUES (admin_a,'Admin','tenant-security-admin@invalid.example',true,now(),now()),
    (customer_a,'Client A','tenant-security-a@invalid.example',true,now(),now()),
    (customer_b,'Client B','tenant-security-b@invalid.example',true,now(),now());
  INSERT INTO monitor.members (tenant_id,user_id,role) VALUES
    (a,admin_a,'admin'),(a,customer_a,'cliente'),(b,customer_b,'cliente');
  INSERT INTO monitor.provider_accounts (id,tenant_id,provider,label) VALUES
    (acct_a,a,'foxess','A'),(acct_b,b,'foxess','B');
  INSERT INTO monitor.plants(id,tenant_id,provider_account_id,provider_plant_id,name,kind) VALUES
    (plant_a,a,acct_a,'fixture-a','A','on_grid'),(plant_b,b,acct_b,'fixture-b','B','on_grid');
  INSERT INTO monitor.plant_customers(plant_id,user_id) VALUES (plant_a,customer_a),(plant_b,customer_b);

  ASSERT (SELECT alert_generation_enabled AND alert_notifications_enabled FROM monitor.tenants WHERE id=a),
    'new tenants keep active alert defaults';
  denied := false;
  BEGIN
    UPDATE monitor.tenants SET alert_generation_enabled=false, alert_notifications_enabled=true WHERE id=a;
  EXCEPTION WHEN check_violation THEN denied := true;
  END;
  ASSERT denied,'inconsistent alert mode must fail';

  denied := false;
  BEGIN
    INSERT INTO monitor.plant_customers(plant_id,user_id) VALUES (plant_b,customer_a);
  EXCEPTION WHEN check_violation THEN denied := true;
  END;
  ASSERT denied, 'even owner must not create cross-tenant links';

  -- Model legacy corrupt associations created before migration; migration must preserve
  -- row but refuse access. Only the isolated fixture temporarily disables the new trigger.
  ALTER TABLE monitor.plant_customers DISABLE TRIGGER enforce_plant_customer_tenant;
  INSERT INTO monitor.plant_customers(plant_id,user_id) VALUES (plant_b,customer_a);
  ALTER TABLE monitor.plant_customers ENABLE TRIGGER enforce_plant_customer_tenant;

  SET LOCAL ROLE monitor_app;
  PERFORM set_config('app.user_id',customer_a::text,true);
  SELECT count(*) INTO count_visible FROM monitor.plants WHERE id=plant_b;
  ASSERT count_visible=0,'legacy cross-tenant link must not grant visibility';
  SELECT count(*) INTO count_visible FROM monitor.plants WHERE id=plant_a;
  ASSERT count_visible=1,'valid customer link remains functional';

  PERFORM set_config('app.user_id',admin_a::text,true);
  denied := false;
  BEGIN
    INSERT INTO monitor.plant_customers(plant_id,user_id) VALUES (plant_a,customer_b);
  EXCEPTION WHEN check_violation OR insufficient_privilege THEN denied := true;
  END;
  ASSERT denied,'tenant admin must not link another tenant customer';

  RESET ROLE;
END
$$;
ROLLBACK;
