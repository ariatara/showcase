-- Apply after 013 with checkout and reconciliation paused. Preserve product IDs and recorded roles.
ALTER TABLE showcase.commerce_order_items
    DROP FOREIGN KEY fk_order_member_product, DROP FOREIGN KEY fk_order_public_product,
    DROP COLUMN member_catalog_id, DROP COLUMN public_catalog_id,
    RENAME COLUMN order_role TO product_role,
    ADD CHECK(product_id > 0);
