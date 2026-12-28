-- Synthetic data only, executed exclusively by the isolated test runner.
BEGIN;
DO $$
DECLARE
  tenant uuid := 'aaaaaaaa-abcd-4aaa-8aaa-000000001001';
  another uuid := 'bbbbbbbb-abcd-4bbb-8bbb-000000001001';
  account uuid := 'cccccccc-abcd-4ccc-8ccc-000000001001';
  plant uuid := 'dddddddd-abcd-4ddd-8ddd-000000001001';
  rejected boolean;
BEGIN
  INSERT INTO monitor.tenants(id,name) VALUES (tenant,'Isolation fixture'),(another,'Other fixture');
  INSERT INTO monitor.provider_accounts(id,tenant_id,provider,label) VALUES(account,tenant,'fronius','fixture');
  INSERT INTO monitor.plants(id,tenant_id,provider_account_id,provider_plant_id,name)
    VALUES(plant,tenant,account,'fixture','Fixture');
  INSERT INTO monitor.alerts(tenant_id,plant_id,type,severity,data)
    VALUES (tenant,NULL,'regional_outage','media','{"city":"Videira"}'),
      (another,NULL,'regional_outage','media','{"city":"Videira"}');
  rejected := false;
  BEGIN
    INSERT INTO monitor.alerts(tenant_id,plant_id,type,severity,data)
      VALUES (tenant,NULL,'regional_outage','media','{"city":" videira "}');
  EXCEPTION WHEN unique_violation THEN rejected := true;
  END;
  ASSERT rejected, 'One active region incident per normalized city and tenant';
  INSERT INTO monitor.alerts(tenant_id,plant_id,type,severity,data)
    VALUES (tenant,plant,'string_loss','media','{"deviceId":"d1","mpptIndex":1}'),
      (tenant,plant,'string_loss','media','{"deviceId":"d1","mpptIndex":2}');
  rejected := false;
  BEGIN
    INSERT INTO monitor.alerts(tenant_id,plant_id,type,severity,data)
      VALUES (tenant,plant,'string_loss','media','{"deviceId":"d1","mpptIndex":1}');
  EXCEPTION WHEN unique_violation THEN rejected := true;
  END;
  ASSERT rejected, 'Same device/MPPT incident must be unique';
  INSERT INTO monitor.alerts(tenant_id,plant_id,type,severity,data)
    VALUES (tenant,plant,'zero_generation','media','{}');
  rejected := false;
  BEGIN
    INSERT INTO monitor.alerts(tenant_id,plant_id,type,severity,data)
      VALUES (tenant,plant,'zero_generation','media','{}');
  EXCEPTION WHEN unique_violation THEN rejected := true;
  END;
  ASSERT rejected, 'Ordinary plant incident uniqueness retained';
END;
$$;
ROLLBACK;
