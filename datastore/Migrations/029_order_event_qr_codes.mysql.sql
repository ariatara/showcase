-- Apply after 028. Follow the actual event-line FK, not the presence of a table or view.
SET @qr_parent = (
    SELECT REFERENCED_TABLE_NAME FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='event_order_items' AND COLUMN_NAME='order_id'
      AND REFERENCED_TABLE_SCHEMA=DATABASE() AND REFERENCED_COLUMN_NAME='id'
);
SET @qr_id = (
    SELECT CONCAT(COLUMN_TYPE, ' CHARACTER SET ', CHARACTER_SET_NAME, ' COLLATE ', COLLATION_NAME)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=@qr_parent AND COLUMN_NAME='id'
      AND TABLE_NAME IN ('product_orders','commerce_orders') AND COLUMN_TYPE='char(36)'
);
-- Reject an unsupported layout before creating any table.
CREATE TEMPORARY TABLE migration_029_parent (valid INT NOT NULL, CHECK(valid=1));
INSERT INTO migration_029_parent VALUES (@qr_id IS NOT NULL);
DROP TEMPORARY TABLE migration_029_parent;
SET @qr_sql = CONCAT('
CREATE TABLE order_event_qr_codes (
    order_id ', @qr_id, ' PRIMARY KEY,
    token_hash BINARY(32) NULL UNIQUE,
    qr_png BLOB NULL,
    state ENUM(''pending'',''retry'',''failed'',''ready'') NOT NULL DEFAULT ''pending'',
    attempt_count INT UNSIGNED NOT NULL DEFAULT 0,
    next_retry_at DATETIME(6) NULL DEFAULT CURRENT_TIMESTAMP(6),
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    generated_at DATETIME(6) NULL,
    failure_code VARCHAR(32) NULL,
    INDEX(state,next_retry_at,order_id),
    FOREIGN KEY(order_id) REFERENCES ', @qr_parent, '(id),
    CHECK ((state=''ready'' AND token_hash IS NOT NULL AND qr_png IS NOT NULL AND OCTET_LENGTH(qr_png)>0
            AND generated_at IS NOT NULL AND failure_code IS NULL) OR
           (state IN (''pending'',''retry'',''failed'') AND token_hash IS NULL AND qr_png IS NULL AND generated_at IS NULL)),
    CHECK ((state IN (''pending'',''retry'')) = (next_retry_at IS NOT NULL))
) ENGINE=InnoDB');
PREPARE create_order_qr FROM @qr_sql;
EXECUTE create_order_qr;
DEALLOCATE PREPARE create_order_qr;
