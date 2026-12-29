-- Apply once after 021, with all writers and payment reconciliation stopped.
-- Back up before starting: MySQL DDL commits implicitly.
SET @carts=NULL;
SELECT REFERENCED_TABLE_NAME INTO @carts FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='event_cart_items' AND COLUMN_NAME='cart_id'
  AND REFERENCED_TABLE_NAME IN ('order_carts','commerce_carts');
CREATE TEMPORARY TABLE migration_022_preflight (
    valid INT NOT NULL, CONSTRAINT migration_022_requires_complete_cart_lines CHECK(valid=1)
);
INSERT INTO migration_022_preflight SELECT @carts IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM event_cart_items i LEFT JOIN event_cart_item_details d ON d.cart_item_id=i.id
    WHERE d.cart_item_id IS NULL
);
SET @sql=CONCAT('ALTER TABLE ',@carts,' ADD event_line_state JSON NOT NULL DEFAULT (JSON_OBJECT()), ADD CHECK(JSON_TYPE(event_line_state)=''OBJECT'')');
PREPARE cart_state FROM @sql;
EXECUTE cart_state;
DEALLOCATE PREPARE cart_state;
SET @sql=CONCAT('UPDATE ',@carts,' c JOIN (SELECT cart_id,JSON_OBJECTAGG(CAST(cart_item_id AS CHAR),',
    'JSON_OBJECT(''member_id'',member_id,''version'',item_version)) AS state ',
    'FROM event_cart_item_details GROUP BY cart_id) d ON d.cart_id=c.id SET c.event_line_state=d.state');
PREPARE cart_state FROM @sql;
EXECUTE cart_state;
DEALLOCATE PREPARE cart_state;

SET @sql=CONCAT('CREATE SQL SECURITY INVOKER VIEW event_cart_lines AS ',
    'SELECT id,cart_id,product_id,product_role,event_id,product_quantity,product_version,',
    'IF(JSON_TYPE(recipient)=''INTEGER'',CAST(recipient AS SIGNED),NULL) AS member_id,',
    'IF((JSON_TYPE(recipient)=''NULL'' OR (JSON_TYPE(recipient)=''INTEGER'' AND recipient BETWEEN 1 AND 2147483647)) ',
    'AND JSON_TYPE(revision)=''INTEGER'' AND revision BETWEEN -2147483648 AND 2147483647,CAST(revision AS SIGNED),NULL) AS item_version ',
    'FROM (SELECT i.*,JSON_EXTRACT(c.event_line_state,CONCAT(''$."'',i.id,''".member_id'')) AS recipient,',
    'JSON_EXTRACT(c.event_line_state,CONCAT(''$."'',i.id,''".version'')) AS revision ',
    'FROM event_cart_items i JOIN ',@carts,' c ON c.id=i.cart_id) line_state');
PREPARE cart_state FROM @sql;
EXECUTE cart_state;
DEALLOCATE PREPARE cart_state;
INSERT INTO migration_022_preflight SELECT NOT EXISTS(
    SELECT 1 FROM event_cart_item_details d LEFT JOIN event_cart_lines i ON i.id=d.cart_item_id
    WHERE i.id IS NULL OR NOT(i.member_id <=> d.member_id) OR NOT(i.item_version <=> d.item_version)
);
DROP TEMPORARY TABLE migration_022_preflight;

DELIMITER $$
CREATE TRIGGER check_event_cart_line AFTER INSERT ON event_cart_items FOR EACH ROW
BEGIN
    DECLARE recipient INT;
    DECLARE revision INT;
    SELECT member_id,item_version INTO recipient,revision FROM event_cart_lines WHERE id=NEW.id;
    IF revision IS NULL OR (recipient IS NULL AND NOT EXISTS(SELECT 1 FROM non_member_products WHERE id=NEW.product_id FOR SHARE))
       OR (recipient IS NOT NULL AND (NOT EXISTS(SELECT 1 FROM member_products WHERE id=NEW.product_id FOR SHARE)
           OR NOT EXISTS(SELECT 1 FROM members WHERE id=recipient FOR SHARE))) THEN
        SIGNAL SQLSTATE '23000' SET MYSQL_ERRNO=1452, MESSAGE_TEXT='Missing event cart recipient, revision or catalog reference';
    END IF;
    IF EXISTS(SELECT 1 FROM event_cart_lines WHERE cart_id=NEW.cart_id AND product_id=NEW.product_id AND member_id <=> recipient AND id<>NEW.id) THEN
        SIGNAL SQLSTATE '23000' SET MYSQL_ERRNO=1062, MESSAGE_TEXT='Duplicate event cart product and recipient';
    END IF;
END$$
CREATE TRIGGER protect_cart_member BEFORE DELETE ON members FOR EACH ROW
IF EXISTS(SELECT 1 FROM event_cart_lines WHERE member_id=OLD.id FOR SHARE) THEN
    SIGNAL SQLSTATE '23000' SET MYSQL_ERRNO=1451, MESSAGE_TEXT='Member is referenced by an event cart';
END IF$$
CREATE TRIGGER protect_cart_member_product BEFORE DELETE ON member_products FOR EACH ROW
IF EXISTS(SELECT 1 FROM event_cart_lines WHERE product_id=OLD.id AND member_id IS NOT NULL FOR SHARE) THEN
    SIGNAL SQLSTATE '23000' SET MYSQL_ERRNO=1451, MESSAGE_TEXT='Member product is referenced by an event cart';
END IF$$
CREATE TRIGGER protect_cart_public_product BEFORE DELETE ON non_member_products FOR EACH ROW
IF EXISTS(SELECT 1 FROM event_cart_lines WHERE product_id=OLD.id AND member_id IS NULL FOR SHARE) THEN
    SIGNAL SQLSTATE '23000' SET MYSQL_ERRNO=1451, MESSAGE_TEXT='Public product is referenced by an event cart';
END IF$$
DELIMITER ;

DROP TABLE event_cart_item_details;
ALTER TABLE event_cart_items DROP INDEX id, ADD INDEX(product_id);
