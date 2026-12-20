-- Apply after 010 with checkout and reconciliation workers stopped until the updated backend is deployed.
ALTER TABLE showcase.commerce_orders
    DROP CHECK commerce_orders_chk_3,
    ADD CONSTRAINT chk_order_status_transition CHECK(status IN ('creating_payment','awaiting_approval','capture_in_progress','collection_pending','payment_pending','paid','cancelled','expired','failed','reconciliation_required','refunded','reversed','completed'));

UPDATE showcase.commerce_orders SET status='collection_pending', updated_at=updated_at WHERE status='capture_in_progress';

ALTER TABLE showcase.commerce_orders
    DROP CHECK chk_order_status_transition,
    ADD CONSTRAINT commerce_orders_chk_3 CHECK(status IN ('creating_payment','awaiting_approval','collection_pending','payment_pending','paid','cancelled','expired','failed','reconciliation_required','refunded','reversed','completed'));
