-- Apply once after 011 with a verified backup and all application writers stopped.
-- Catalog and membership prices already use USD. Only legacy cent amounts are scaled.
ALTER TABLE showcase.membership_prices MODIFY price DECIMAL(12,2) NOT NULL;

ALTER TABLE showcase.commerce_coupons ADD COLUMN discount_amount DECIMAL(19,2) NULL;
UPDATE showcase.commerce_coupons SET discount_amount = IF(kind='fixed', amount * 0.01, amount);
ALTER TABLE showcase.commerce_coupons
    DROP CHECK commerce_coupons_chk_2, DROP CHECK commerce_coupons_chk_3, DROP COLUMN amount,
    MODIFY discount_amount DECIMAL(19,2) NOT NULL,
    ADD CHECK (discount_amount > 0),
    ADD CHECK (kind <> 'percent' OR (discount_amount <= 10000 AND MOD(discount_amount,1) = 0));

ALTER TABLE showcase.commerce_settings ADD COLUMN fee_fixed_amount DECIMAL(19,2) NULL;
UPDATE showcase.commerce_settings SET fee_fixed_amount = fee_fixed_cents * 0.01;
ALTER TABLE showcase.commerce_settings
    DROP CHECK commerce_settings_chk_3, DROP COLUMN fee_fixed_cents,
    MODIFY fee_fixed_amount DECIMAL(19,2) NOT NULL DEFAULT 0,
    ADD CHECK (fee_fixed_amount BETWEEN 0 AND 1000000.00);

ALTER TABLE showcase.commerce_order_items ADD COLUMN unit_price DECIMAL(19,2) NULL;
UPDATE showcase.commerce_order_items SET unit_price = unit_cents * 0.01;
ALTER TABLE showcase.commerce_order_items
    DROP CHECK commerce_order_items_chk_2, DROP COLUMN unit_cents,
    MODIFY unit_price DECIMAL(19,2) NOT NULL, ADD CHECK (unit_price >= 0);

ALTER TABLE showcase.commerce_orders
    ADD COLUMN order_subtotal DECIMAL(19,2) NULL, ADD COLUMN order_discount DECIMAL(19,2) NULL,
    ADD COLUMN order_fee DECIMAL(19,2) NULL, ADD COLUMN order_total DECIMAL(19,2) NULL;
UPDATE showcase.commerce_orders
    SET order_subtotal = subtotal_cents * 0.01, order_discount = discount_cents * 0.01,
        order_fee = fee_cents * 0.01, order_total = total_cents * 0.01, updated_at = updated_at;
UPDATE showcase.commerce_orders
    SET pricing = JSON_SET(JSON_REMOVE(pricing,'$.settings.fee_fixed_cents'), '$.settings.fee_fixed_amount',
            CAST(CAST(pricing->>'$.settings.fee_fixed_cents' AS DECIMAL(19,0)) * 0.01 AS CHAR)),
        updated_at = updated_at
    WHERE JSON_CONTAINS_PATH(pricing,'one','$.settings.fee_fixed_cents');
UPDATE showcase.commerce_orders
    SET pricing = JSON_SET(pricing, '$.coupon.amount',
            CAST(CAST(pricing->>'$.coupon.amount' AS DECIMAL(19,0)) * 0.01 AS CHAR)),
        updated_at = updated_at
    WHERE pricing->>'$.coupon.kind' = 'fixed' AND JSON_CONTAINS_PATH(pricing,'one','$.coupon.amount');
ALTER TABLE showcase.commerce_orders
    DROP CHECK commerce_orders_chk_2, DROP CHECK commerce_orders_chk_4, DROP CHECK chk_order_payment_method,
    DROP COLUMN subtotal_cents, DROP COLUMN discount_cents, DROP COLUMN fee_cents, DROP COLUMN total_cents,
    MODIFY order_subtotal DECIMAL(19,2) NOT NULL, MODIFY order_discount DECIMAL(19,2) NOT NULL,
    MODIFY order_fee DECIMAL(19,2) NOT NULL, MODIFY order_total DECIMAL(19,2) NOT NULL,
    ADD CHECK (order_subtotal >= 0 AND order_discount >= 0 AND order_fee >= 0),
    ADD CHECK (order_total >= 0 AND order_total = order_subtotal - order_discount + order_fee),
    ADD CONSTRAINT chk_order_payment_method CHECK (
        (payment_method = 'paypal' AND order_total > 0 AND status <> 'completed') OR
        (payment_method = 'none' AND status = 'completed' AND order_total = 0 AND order_fee = 0 AND
            paypal_order_id IS NULL AND capture_id IS NULL AND approval_url IS NULL));
