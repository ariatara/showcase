-- Apply once after 005. Back up first; MySQL DDL implicitly commits.
-- Zero is a free price, not a missing price. PayPal totals must remain positive.
ALTER TABLE showcase.member_products
    DROP CHECK chk_product_price,
    ADD CONSTRAINT chk_product_price CHECK (price >= 0);

ALTER TABLE showcase.non_member_products
    DROP CHECK chk_non_member_product_price,
    ADD CONSTRAINT chk_non_member_product_price CHECK (price >= 0);

ALTER TABLE showcase.commerce_order_items
    DROP CHECK commerce_order_items_chk_2,
    ADD CONSTRAINT commerce_order_items_chk_2 CHECK (unit_cents >= 0);

ALTER TABLE showcase.commerce_orders
    DROP CHECK commerce_orders_chk_2,
    ADD CONSTRAINT commerce_orders_chk_2 CHECK (subtotal_cents >= 0 AND discount_cents >= 0 AND fee_cents >= 0);
