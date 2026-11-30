-- Apply once after 007 with a verified backup and a disposable-database rehearsal.
-- This is additive: existing member references, business IDs and payment history remain intact.
ALTER TABLE showcase.commerce_cart_items
    MODIFY product_id INT NULL,
    MODIFY member_id INT NULL,
    ADD COLUMN non_member_product_id INT NULL,
    ADD CONSTRAINT unq_cart_non_member UNIQUE(cart_id,non_member_product_id),
    ADD CONSTRAINT fk_cart_non_member_product FOREIGN KEY(non_member_product_id) REFERENCES showcase.non_member_products(id),
    ADD CONSTRAINT chk_cart_product CHECK (
        (product_id IS NOT NULL AND non_member_product_id IS NULL AND member_id IS NOT NULL) OR
        (product_id IS NULL AND non_member_product_id IS NOT NULL AND member_id IS NULL));

ALTER TABLE showcase.commerce_order_items
    MODIFY product_id INT NULL,
    MODIFY member_id INT NULL,
    ADD COLUMN non_member_product_id INT NULL,
    ADD CONSTRAINT fk_order_non_member_product FOREIGN KEY(non_member_product_id) REFERENCES showcase.non_member_products(id),
    ADD CONSTRAINT chk_order_product CHECK (
        (product_id IS NOT NULL AND non_member_product_id IS NULL AND member_id IS NOT NULL) OR
        (product_id IS NULL AND non_member_product_id IS NOT NULL AND member_id IS NULL));

ALTER TABLE showcase.commerce_reservations
    DROP PRIMARY KEY,
    ADD COLUMN id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    MODIFY product_id INT NULL,
    ADD COLUMN non_member_product_id INT NULL,
    ADD CONSTRAINT unq_reservation_member UNIQUE(order_id,product_id),
    ADD CONSTRAINT unq_reservation_non_member UNIQUE(order_id,non_member_product_id),
    ADD INDEX idx_reservation_non_member(non_member_product_id,state),
    ADD CONSTRAINT fk_reservation_non_member_product FOREIGN KEY(non_member_product_id) REFERENCES showcase.non_member_products(id),
    ADD CONSTRAINT chk_reservation_product CHECK (
        (product_id IS NOT NULL AND non_member_product_id IS NULL) OR
        (product_id IS NULL AND non_member_product_id IS NOT NULL));

ALTER TABLE showcase.commerce_orders
    ADD COLUMN payment_method VARCHAR(16) NOT NULL DEFAULT 'paypal',
    DROP CHECK commerce_orders_chk_3,
    DROP CHECK commerce_orders_chk_4,
    ADD CONSTRAINT commerce_orders_chk_3 CHECK(status IN ('creating_payment','awaiting_approval','capture_in_progress','payment_pending','paid','cancelled','expired','failed','reconciliation_required','refunded','reversed','completed')),
    ADD CONSTRAINT commerce_orders_chk_4 CHECK(total_cents >= 0 AND total_cents = subtotal_cents - discount_cents + fee_cents),
    ADD CONSTRAINT chk_order_payment_method CHECK (
        (payment_method = 'paypal' AND total_cents > 0 AND status <> 'completed') OR
        (payment_method = 'none' AND status = 'completed' AND total_cents = 0 AND fee_cents = 0 AND
            paypal_order_id IS NULL AND capture_id IS NULL AND approval_url IS NULL));

-- Do not roll back by dropping order data or rewriting completed orders as paid.
