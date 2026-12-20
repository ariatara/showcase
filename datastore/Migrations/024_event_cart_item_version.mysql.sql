-- Apply once after 023 with all writers and payment reconciliation stopped.
-- Back up before starting: MySQL DDL commits implicitly.
SET @carts=(SELECT REFERENCED_TABLE_NAME FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='event_cart_items' AND COLUMN_NAME='cart_id'
      AND REFERENCED_TABLE_NAME IN ('order_carts','commerce_carts'));
CREATE TEMPORARY TABLE migration_024_versions (
    id INT PRIMARY KEY, cart_id INT NOT NULL, item_version INT,
    CONSTRAINT migration_024_requires_valid_event_line CHECK(item_version IS NOT NULL)
);
INSERT INTO migration_024_versions
SELECT i.id,i.cart_id,l.item_version FROM event_cart_items i LEFT JOIN event_cart_lines l ON l.id=i.id;

-- Remove only the migrated version keys; keep recipients (including JSON null) and other metadata.
SET @sql=CONCAT('UPDATE ',@carts,' c JOIN (SELECT cart_id,JSON_OBJECTAGG(CAST(id AS CHAR),',
    'JSON_OBJECT(''version'',NULL)) AS patch FROM migration_024_versions GROUP BY cart_id) v ON v.cart_id=c.id ',
    'SET c.event_line_state=JSON_MERGE_PATCH(c.event_line_state,v.patch)');
PREPARE clear_event_versions FROM @sql;
ALTER TABLE event_cart_items ADD item_version INT NOT NULL DEFAULT 1 AFTER product_quantity;
UPDATE event_cart_items i JOIN migration_024_versions v ON v.id=i.id SET i.item_version=v.item_version;

SET @sql=CONCAT('CREATE OR REPLACE SQL SECURITY INVOKER VIEW event_cart_lines AS ',
    'SELECT id,cart_id,product_id,product_role,event_id,product_quantity,product_version,',
    'IF(JSON_TYPE(recipient)=''INTEGER'',CAST(recipient AS SIGNED),NULL) AS member_id,',
    'IF(JSON_TYPE(recipient)=''NULL'' OR (JSON_TYPE(recipient)=''INTEGER'' AND recipient BETWEEN 1 AND 2147483647),item_version,NULL) AS item_version ',
    'FROM (SELECT i.*,JSON_EXTRACT(c.event_line_state,CONCAT(''$."'',i.id,''".member_id'')) AS recipient ',
    'FROM event_cart_items i JOIN ',@carts,' c ON c.id=i.cart_id) line_state');
PREPARE event_lines_view FROM @sql;
EXECUTE event_lines_view;
DEALLOCATE PREPARE event_lines_view;
EXECUTE clear_event_versions;
DEALLOCATE PREPARE clear_event_versions;
DROP TEMPORARY TABLE migration_024_versions;
