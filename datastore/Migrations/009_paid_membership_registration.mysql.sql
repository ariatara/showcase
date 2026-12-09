-- Apply once after 008, after a verified backup and restored-copy rehearsal.
ALTER TABLE showcase.members
    ADD COLUMN member_status VARCHAR(16) NOT NULL DEFAULT 'active',
    ADD CONSTRAINT chk_member_status CHECK(member_status IN ('active','inactive'));

ALTER TABLE showcase.commerce_cart_items
    DROP CHECK chk_cart_product,
    MODIFY product_version INT NULL,
    ADD COLUMN membership_price_id INT NULL,
    ADD CONSTRAINT unq_cart_membership UNIQUE(cart_id,membership_price_id,member_id),
    ADD CONSTRAINT fk_cart_membership FOREIGN KEY(membership_price_id) REFERENCES showcase.membership_prices(id),
    ADD CONSTRAINT chk_cart_product CHECK (
        (membership_price_id IS NULL AND product_version IS NOT NULL AND
            ((product_id IS NOT NULL AND non_member_product_id IS NULL AND member_id IS NOT NULL) OR
             (product_id IS NULL AND non_member_product_id IS NOT NULL AND member_id IS NULL))) OR
        (membership_price_id IS NOT NULL AND product_id IS NULL AND non_member_product_id IS NULL AND
            member_id IS NOT NULL AND quantity=1 AND product_version IS NULL));

ALTER TABLE showcase.commerce_order_items
    DROP CHECK chk_order_product,
    MODIFY product_version INT NULL,
    MODIFY event_id INT NULL,
    ADD COLUMN membership_price_id INT NULL,
    ADD CONSTRAINT fk_order_membership FOREIGN KEY(membership_price_id) REFERENCES showcase.membership_prices(id),
    ADD CONSTRAINT chk_order_product CHECK (
        (membership_price_id IS NULL AND product_version IS NOT NULL AND event_id IS NOT NULL AND
            ((product_id IS NOT NULL AND non_member_product_id IS NULL AND member_id IS NOT NULL) OR
             (product_id IS NULL AND non_member_product_id IS NOT NULL AND member_id IS NULL))) OR
        (membership_price_id IS NOT NULL AND product_id IS NULL AND non_member_product_id IS NULL AND
            event_id IS NULL AND quantity=1 AND product_version IS NULL));
