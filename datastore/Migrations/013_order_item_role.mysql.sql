-- Apply once after 012 with writers stopped. Historical JWT claims were not stored.
ALTER TABLE showcase.commerce_order_items
    DROP CHECK chk_order_product, DROP FOREIGN KEY commerce_order_items_ibfk_2,
    ADD COLUMN order_role VARCHAR(64) NULL;

UPDATE showcase.commerce_order_items SET product_id=non_member_product_id WHERE non_member_product_id IS NOT NULL;

ALTER TABLE showcase.commerce_order_items
    DROP FOREIGN KEY fk_order_non_member_product, DROP COLUMN non_member_product_id,
    ADD COLUMN member_catalog_id INT GENERATED ALWAYS AS (IF(member_id IS NOT NULL,product_id,NULL)) STORED,
    ADD COLUMN public_catalog_id INT GENERATED ALWAYS AS (IF(member_id IS NULL,product_id,NULL)) STORED,
    ADD CONSTRAINT fk_order_member_product FOREIGN KEY(member_catalog_id) REFERENCES showcase.member_products(id),
    ADD CONSTRAINT fk_order_public_product FOREIGN KEY(public_catalog_id) REFERENCES showcase.non_member_products(id),
    ADD CONSTRAINT chk_order_product CHECK (
        (membership_price_id IS NULL AND product_id IS NOT NULL AND product_version IS NOT NULL AND event_id IS NOT NULL) OR
        (membership_price_id IS NOT NULL AND product_id IS NULL AND event_id IS NULL AND quantity=1 AND product_version IS NULL));
