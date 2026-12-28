-- Additive authorization hardening. No existing links or telemetry are deleted.
-- Legacy links not backed by a customer membership in the plant's tenant no longer grant access.

CREATE OR REPLACE FUNCTION monitor.has_plant_access(p_plant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = monitor, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM monitor.plants p
    JOIN monitor.members m ON m.tenant_id = p.tenant_id
      AND m.user_id = monitor.current_user_id()
    WHERE p.id = p_plant_id
      AND (
        m.role IN ('admin', 'tecnico')
        OR (
          m.role = 'cliente' AND EXISTS (
            SELECT 1 FROM monitor.plant_customers pc
            WHERE pc.plant_id = p.id AND pc.user_id = m.user_id
          )
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION monitor.can_link_plant_customer(p_plant_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = monitor, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1 FROM monitor.plants p
    JOIN monitor.members m ON m.tenant_id = p.tenant_id
      AND m.user_id = p_user_id AND m.role = 'cliente'
    WHERE p.id = p_plant_id AND monitor.is_tenant_admin(p.tenant_id)
  );
$$;
REVOKE ALL ON FUNCTION monitor.can_link_plant_customer(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION monitor.can_link_plant_customer(uuid, uuid) TO monitor_app;

DROP POLICY IF EXISTS plant_customers_select ON monitor.plant_customers;
CREATE POLICY plant_customers_select ON monitor.plant_customers
  FOR SELECT TO monitor_app
  USING (
    (user_id = monitor.current_user_id() AND monitor.has_plant_access(plant_id))
    OR EXISTS (
      SELECT 1 FROM monitor.plants p
      WHERE p.id = plant_customers.plant_id AND monitor.is_tenant_staff(p.tenant_id)
    )
  );

DROP POLICY IF EXISTS plant_customers_admin_write ON monitor.plant_customers;
CREATE POLICY plant_customers_admin_write ON monitor.plant_customers
  FOR ALL TO monitor_app
  USING (
    EXISTS (
      SELECT 1 FROM monitor.plants p
      WHERE p.id = plant_customers.plant_id AND monitor.is_tenant_admin(p.tenant_id)
    )
  )
  WITH CHECK (monitor.can_link_plant_customer(plant_id, user_id));

-- Integrity guard also applies to backend service/owner writes that bypass RLS.
CREATE OR REPLACE FUNCTION monitor.enforce_plant_customer_tenant()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = monitor, pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM monitor.plants p
    JOIN monitor.members m ON m.tenant_id = p.tenant_id
      AND m.user_id = NEW.user_id AND m.role = 'cliente'
    WHERE p.id = NEW.plant_id
  ) THEN
    RAISE EXCEPTION 'Plant customer must belong to the plant tenant' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION monitor.enforce_plant_customer_tenant() FROM PUBLIC;
DROP TRIGGER IF EXISTS enforce_plant_customer_tenant ON monitor.plant_customers;
CREATE TRIGGER enforce_plant_customer_tenant
  BEFORE INSERT OR UPDATE OF plant_id, user_id ON monitor.plant_customers
  FOR EACH ROW EXECUTE FUNCTION monitor.enforce_plant_customer_tenant();
