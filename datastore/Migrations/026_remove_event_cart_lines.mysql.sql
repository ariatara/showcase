-- Apply once after 025 with writers and reconciliation stopped. For order_carts use
-- the consolidated variant instead. Check the actual FK before dropping any triggers.
CREATE TEMPORARY TABLE migration_026_parent (valid INT NOT NULL, CHECK(valid=1));
INSERT INTO migration_026_parent SELECT EXISTS(SELECT 1 FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='event_cart_items' AND COLUMN_NAME='cart_id' AND REFERENCED_TABLE_NAME='commerce_carts');
DROP TEMPORARY TABLE migration_026_parent;

DROP TRIGGER check_event_cart_line;
DROP TRIGGER protect_cart_member;
DROP TRIGGER protect_cart_member_product;
DROP TRIGGER protect_cart_public_product;
DELIMITER $$
CREATE TRIGGER check_event_cart_line AFTER INSERT ON event_cart_items FOR EACH ROW
BEGIN
    DECLARE cart_state JSON;
    DECLARE recipient JSON;
    SELECT event_line_state INTO cart_state FROM commerce_carts WHERE id=NEW.cart_id FOR UPDATE;
    SET recipient=JSON_EXTRACT(cart_state,CONCAT('$."',NEW.id,'".member_id'));
    IF recipient IS NULL OR NOT (JSON_TYPE(recipient)='NULL' OR (JSON_TYPE(recipient)='INTEGER' AND recipient BETWEEN 1 AND 2147483647))
       OR (JSON_TYPE(recipient)='NULL' AND NOT EXISTS(SELECT 1 FROM non_member_products WHERE id=NEW.product_id FOR SHARE))
       OR (JSON_TYPE(recipient)='INTEGER' AND (NOT EXISTS(SELECT 1 FROM member_products WHERE id=NEW.product_id FOR SHARE)
           OR NOT EXISTS(SELECT 1 FROM members WHERE id=recipient FOR SHARE))) THEN
        SIGNAL SQLSTATE '23000' SET MYSQL_ERRNO=1452, MESSAGE_TEXT='Missing event cart recipient or catalog reference';
    END IF;
    IF EXISTS(SELECT 1 FROM event_cart_items WHERE cart_id=NEW.cart_id AND product_id=NEW.product_id AND id<>NEW.id
        AND JSON_EXTRACT(cart_state,CONCAT('$."',id,'".member_id'))=recipient) THEN
        SIGNAL SQLSTATE '23000' SET MYSQL_ERRNO=1062, MESSAGE_TEXT='Duplicate event cart product and recipient';
    END IF;
END$$
CREATE TRIGGER protect_cart_member BEFORE DELETE ON members FOR EACH ROW
IF EXISTS(SELECT 1 FROM event_cart_items i JOIN commerce_carts c ON c.id=i.cart_id
    WHERE JSON_EXTRACT(c.event_line_state,CONCAT('$."',i.id,'".member_id'))=CAST(OLD.id AS JSON) FOR SHARE) THEN
    SIGNAL SQLSTATE '23000' SET MYSQL_ERRNO=1451, MESSAGE_TEXT='Member is referenced by an event cart';
END IF$$
CREATE TRIGGER protect_cart_member_product BEFORE DELETE ON member_products FOR EACH ROW
IF EXISTS(SELECT 1 FROM event_cart_items i JOIN commerce_carts c ON c.id=i.cart_id
    WHERE i.product_id=OLD.id AND JSON_TYPE(JSON_EXTRACT(c.event_line_state,CONCAT('$."',i.id,'".member_id')))='INTEGER' FOR SHARE) THEN
    SIGNAL SQLSTATE '23000' SET MYSQL_ERRNO=1451, MESSAGE_TEXT='Member product is referenced by an event cart';
END IF$$
CREATE TRIGGER protect_cart_public_product BEFORE DELETE ON non_member_products FOR EACH ROW
IF EXISTS(SELECT 1 FROM event_cart_items i JOIN commerce_carts c ON c.id=i.cart_id
    WHERE i.product_id=OLD.id AND NOT (JSON_TYPE(JSON_EXTRACT(c.event_line_state,CONCAT('$."',i.id,'".member_id'))) <=> 'INTEGER') FOR SHARE) THEN
    SIGNAL SQLSTATE '23000' SET MYSQL_ERRNO=1451, MESSAGE_TEXT='Public product is referenced by an event cart';
END IF$$
DELIMITER ;
DROP VIEW event_cart_lines;
