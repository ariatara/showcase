-- Apply once after 019 with all application writers and reconciliation stopped.
-- Back up and rehearse first: MySQL DDL commits implicitly.
SET @carts=NULL, @settings=NULL, @event_fk=NULL, @membership_fk=NULL, @old_next=NULL;
SELECT REFERENCED_TABLE_NAME INTO @carts
FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='event_cart_items'
  AND COLUMN_NAME='cart_id' AND REFERENCED_TABLE_NAME IN ('order_carts','commerce_carts');
SET @settings=IF(@carts='commerce_carts','commerce_settings',IF(@carts='order_carts','order_settings',NULL));
SELECT CONSTRAINT_NAME INTO @event_fk FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='event_cart_items' AND COLUMN_NAME='id' AND REFERENCED_TABLE_NAME='cart_item_ids';
SELECT CONSTRAINT_NAME INTO @membership_fk FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='membership_cart_items' AND COLUMN_NAME='id' AND REFERENCED_TABLE_NAME='cart_item_ids';
SELECT AUTO_INCREMENT INTO @old_next FROM information_schema.TABLES
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='cart_item_ids';
SELECT GREATEST(COALESCE(@old_next,1)-1,COALESCE(MAX(id),0)) INTO @highest
FROM (SELECT id FROM cart_item_ids UNION ALL SELECT id FROM event_cart_items UNION ALL
    SELECT id FROM membership_cart_items UNION ALL SELECT cart_item_id FROM event_order_items UNION ALL
    SELECT cart_item_id FROM membership_order_items) used_ids;

SET @sql=CONCAT('SELECT COUNT(*) INTO @settings_found FROM ',@settings,' WHERE id=1');
PREPARE remove_cart_ids FROM @sql;
EXECUTE remove_cart_ids;
DEALLOCATE PREPARE remove_cart_ids;
CREATE TEMPORARY TABLE migration_020_preflight (
    settings_row_present INT NOT NULL,
    CONSTRAINT migration_020_requires_settings_row CHECK(settings_row_present=1)
);
INSERT INTO migration_020_preflight(settings_row_present) VALUES(@settings_found);
DROP TEMPORARY TABLE migration_020_preflight;

SET @sql=CONCAT('ALTER TABLE ',@settings,' ADD COLUMN last_cart_item_id INT UNSIGNED NOT NULL DEFAULT 0 CHECK(last_cart_item_id <= 2147483647)');
PREPARE remove_cart_ids FROM @sql;
EXECUTE remove_cart_ids;
DEALLOCATE PREPARE remove_cart_ids;
SET @sql=CONCAT('UPDATE ',@settings,' SET last_cart_item_id=',@highest,' WHERE id=1');
PREPARE remove_cart_ids FROM @sql;
EXECUTE remove_cart_ids;
DEALLOCATE PREPARE remove_cart_ids;

SET @sql=CONCAT('ALTER TABLE event_cart_items DROP FOREIGN KEY `',REPLACE(@event_fk,'`','``'),'`, DROP COLUMN item_type');
PREPARE remove_cart_ids FROM @sql;
EXECUTE remove_cart_ids;
DEALLOCATE PREPARE remove_cart_ids;
SET @sql=CONCAT('ALTER TABLE membership_cart_items DROP FOREIGN KEY `',REPLACE(@membership_fk,'`','``'),'`, DROP COLUMN item_type');
PREPARE remove_cart_ids FROM @sql;
EXECUTE remove_cart_ids;
DEALLOCATE PREPARE remove_cart_ids;
DROP TABLE cart_item_ids;
