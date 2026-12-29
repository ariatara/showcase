-- Apply once after 016 in the selected database, with writers and reconciliation stopped.
SET @old_items = NULL, @orders = NULL;
SELECT TABLE_NAME, REFERENCED_TABLE_NAME INTO @old_items, @orders
FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('order_items', 'commerce_order_items')
  AND COLUMN_NAME = 'order_id' AND REFERENCED_TABLE_NAME IN ('product_orders', 'commerce_orders');

SET @sql = CONCAT('RENAME TABLE ', @old_items, ' TO event_order_items');
PREPARE split_items FROM @sql;
EXECUTE split_items;
DEALLOCATE PREPARE split_items;

CREATE TABLE membership_order_items (
    id INT AUTO_INCREMENT PRIMARY KEY,
    order_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    membership_price_id INT NOT NULL, product_role VARCHAR(64) NULL,
    cart_item_id INT NOT NULL, cart_item_version INT NOT NULL,
    product_quantity INT NOT NULL DEFAULT 1, unit_price DECIMAL(19,2) NOT NULL,
    product_snapshot JSON NOT NULL,
    INDEX(cart_item_id), FOREIGN KEY(membership_price_id) REFERENCES membership_prices(id),
    CHECK(product_quantity = 1), CHECK(unit_price >= 0)
) ENGINE=InnoDB;
SET @sql = CONCAT('ALTER TABLE membership_order_items ADD FOREIGN KEY(order_id) REFERENCES ', @orders, '(id)');
PREPARE split_items FROM @sql;
EXECUTE split_items;
DEALLOCATE PREPARE split_items;

-- Normalize the legacy quantity spelling before copying the two line types.
SET @sql = IF(@old_items = 'commerce_order_items',
    'ALTER TABLE event_order_items DROP CHECK chk_order_product, DROP CHECK event_order_items_chk_1, RENAME COLUMN quantity TO product_quantity, ADD CHECK(product_quantity BETWEEN 1 AND 99)',
    'ALTER TABLE event_order_items DROP CHECK chk_order_product');
PREPARE split_items FROM @sql;
EXECUTE split_items;
DEALLOCATE PREPARE split_items;

START TRANSACTION;
INSERT INTO membership_order_items(id,order_id,membership_price_id,product_role,cart_item_id,cart_item_version,
    product_quantity,unit_price,product_snapshot)
SELECT id,order_id,membership_price_id,product_role,cart_item_id,cart_item_version,product_quantity,unit_price,product_snapshot
FROM event_order_items WHERE membership_price_id IS NOT NULL;
DELETE e FROM event_order_items e JOIN membership_order_items m ON m.id=e.id AND m.order_id=e.order_id
WHERE e.membership_price_id IS NOT NULL;
COMMIT;

ALTER TABLE event_order_items DROP FOREIGN KEY fk_order_membership, DROP COLUMN membership_price_id,
    MODIFY product_id INT NOT NULL, MODIFY event_id INT NOT NULL, MODIFY product_version INT NOT NULL;
