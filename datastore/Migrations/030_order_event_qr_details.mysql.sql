-- Token-only images do not contain the order details required by the v2 payload.
ALTER TABLE order_event_qr_codes
    ADD COLUMN payload_version SMALLINT UNSIGNED NOT NULL DEFAULT 1 AFTER qr_png;

UPDATE order_event_qr_codes
SET state='pending', token_hash=NULL, qr_png=NULL, attempt_count=0, next_retry_at=NOW(6),
    generated_at=NULL, failure_code=NULL
WHERE payload_version < 2;
