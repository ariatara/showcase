-- Select the target database and stop writers before applying. Resolve the member FK
-- on either the consolidated order_items table or its legacy commerce-prefixed form.
SET @items_table = NULL, @member_fk = NULL;
SELECT TABLE_NAME, CONSTRAINT_NAME INTO @items_table, @member_fk
FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('order_items', 'commerce_order_items')
  AND COLUMN_NAME = 'member_id' AND REFERENCED_TABLE_NAME = 'members' AND REFERENCED_COLUMN_NAME = 'id';

-- Untyped legacy member tickets keep their original numeric PayPal SKU. Public
-- tickets must be distinguishable from those tickets after the recipient is gone.
SET @sql = CONCAT('UPDATE `', @items_table, '` SET product_snapshot = JSON_SET(product_snapshot, ''$.product_kind'', ''non-member'') ',
    'WHERE product_id IS NOT NULL AND member_id IS NULL ',
    'AND COALESCE(JSON_TYPE(JSON_EXTRACT(product_snapshot, ''$.product_kind'')), ''NULL'') = ''NULL''');
PREPARE migrate_items FROM @sql;
EXECUTE migrate_items;
DEALLOCATE PREPARE migrate_items;

SET @sql = CONCAT('ALTER TABLE `', @items_table, '` DROP FOREIGN KEY `', REPLACE(@member_fk, '`', '``'), '`, DROP COLUMN member_id');
PREPARE migrate_items FROM @sql;
EXECUTE migrate_items;
DEALLOCATE PREPARE migrate_items;
