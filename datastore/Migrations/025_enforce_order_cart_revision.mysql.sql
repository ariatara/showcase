-- Apply once after 024, with writers and reconciliation stopped.
-- Do not backfill historical order lines: their source may have been edited or deleted.
SET @orders=(SELECT REFERENCED_TABLE_NAME FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='event_order_items' AND COLUMN_NAME='order_id'
      AND REFERENCED_TABLE_NAME IN ('product_orders','commerce_orders'));
SET @carts=(SELECT REFERENCED_TABLE_NAME FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='event_cart_items' AND COLUMN_NAME='cart_id'
      AND REFERENCED_TABLE_NAME IN ('order_carts','commerce_carts'));
SET @sql=CONCAT('CREATE SQL SECURITY INVOKER VIEW order_source_carts AS SELECT o.id AS order_id,c.id AS cart_id FROM ',
    @orders,' o JOIN ',@carts,' c ON c.account_id=o.account_id');
PREPARE order_cart_source FROM @sql;
EXECUTE order_cart_source;
DEALLOCATE PREPARE order_cart_source;

DELIMITER $$
CREATE TRIGGER check_event_order_revision BEFORE INSERT ON event_order_items FOR EACH ROW
IF NOT EXISTS(SELECT 1 FROM event_cart_items i JOIN order_source_carts s ON s.cart_id=i.cart_id
    WHERE s.order_id=NEW.order_id AND i.id=NEW.cart_item_id AND i.item_version=NEW.cart_item_version FOR SHARE) THEN
    SIGNAL SQLSTATE '23000' SET MYSQL_ERRNO=1452, MESSAGE_TEXT='Event cart item revision does not match the order source';
END IF$$
CREATE TRIGGER check_membership_order_revision BEFORE INSERT ON membership_order_items FOR EACH ROW
IF NOT EXISTS(SELECT 1 FROM membership_cart_items i JOIN order_source_carts s ON s.cart_id=i.cart_id
    WHERE s.order_id=NEW.order_id AND i.id=NEW.cart_item_id AND i.item_version=NEW.cart_item_version FOR SHARE) THEN
    SIGNAL SQLSTATE '23000' SET MYSQL_ERRNO=1452, MESSAGE_TEXT='Membership cart item revision does not match the order source';
END IF$$
CREATE TRIGGER keep_event_order_revision BEFORE UPDATE ON event_order_items FOR EACH ROW
IF NEW.order_id<>OLD.order_id OR NEW.cart_item_id<>OLD.cart_item_id OR NEW.cart_item_version<>OLD.cart_item_version THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Order cart item reference is immutable';
END IF$$
CREATE TRIGGER keep_membership_order_revision BEFORE UPDATE ON membership_order_items FOR EACH ROW
IF NEW.order_id<>OLD.order_id OR NEW.cart_item_id<>OLD.cart_item_id OR NEW.cart_item_version<>OLD.cart_item_version THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Order cart item reference is immutable';
END IF$$
DELIMITER ;
