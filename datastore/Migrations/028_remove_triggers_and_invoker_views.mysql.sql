-- Apply after 027 on either layout. Drop dependent triggers before their view.
DROP TRIGGER IF EXISTS check_event_order_revision;
DROP TRIGGER IF EXISTS check_membership_order_revision;
DROP TRIGGER IF EXISTS keep_event_order_revision;
DROP TRIGGER IF EXISTS keep_membership_order_revision;
DROP TRIGGER IF EXISTS protect_unpaid_registration;
DROP VIEW IF EXISTS order_source_carts;
