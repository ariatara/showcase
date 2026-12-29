-- Apply once after 017 with all application writers and reconciliation stopped.
-- Back up and rehearse first: MySQL DDL commits implicitly.
SET @old_cart_items = NULL, @carts = NULL, @old_next = NULL;
SELECT TABLE_NAME, REFERENCED_TABLE_NAME INTO @old_cart_items, @carts
FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('cart_items','commerce_cart_items')
  AND COLUMN_NAME='cart_id' AND REFERENCED_TABLE_NAME IN ('order_carts','commerce_carts');
SELECT AUTO_INCREMENT INTO @old_next FROM information_schema.TABLES
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=@old_cart_items;

CREATE TABLE cart_item_ids (
    id INT AUTO_INCREMENT PRIMARY KEY,
    item_type TINYINT NOT NULL,
    UNIQUE(id,item_type),
    CHECK(item_type IN (1,2))
) ENGINE=InnoDB;
CREATE TABLE event_cart_items (
    id INT PRIMARY KEY,
    item_type TINYINT GENERATED ALWAYS AS (1) STORED,
    cart_id INT NOT NULL, product_id INT NULL, non_member_product_id INT NULL, member_id INT NULL,
    product_quantity INT NOT NULL, item_version INT NOT NULL DEFAULT 1, product_version INT NOT NULL,
    UNIQUE(cart_id,product_id,member_id), UNIQUE(cart_id,non_member_product_id),
    CHECK(product_quantity BETWEEN 1 AND 99),
    CHECK((product_id IS NOT NULL AND non_member_product_id IS NULL AND member_id IS NOT NULL) OR
          (product_id IS NULL AND non_member_product_id IS NOT NULL AND member_id IS NULL)),
    FOREIGN KEY(id,item_type) REFERENCES cart_item_ids(id,item_type),
    FOREIGN KEY(product_id) REFERENCES member_products(id),
    FOREIGN KEY(non_member_product_id) REFERENCES non_member_products(id),
    FOREIGN KEY(member_id) REFERENCES members(id)
) ENGINE=InnoDB;
CREATE TABLE membership_cart_items (
    id INT PRIMARY KEY,
    item_type TINYINT GENERATED ALWAYS AS (2) STORED,
    cart_id INT NOT NULL, membership_price_id INT NOT NULL, member_id INT NOT NULL,
    product_quantity INT NOT NULL DEFAULT 1, item_version INT NOT NULL DEFAULT 1,
    UNIQUE(cart_id,membership_price_id,member_id),
    CHECK(product_quantity=1),
    FOREIGN KEY(id,item_type) REFERENCES cart_item_ids(id,item_type),
    FOREIGN KEY(membership_price_id) REFERENCES membership_prices(id),
    FOREIGN KEY(member_id) REFERENCES members(id)
) ENGINE=InnoDB;

SET @sql=CONCAT('ALTER TABLE event_cart_items ADD FOREIGN KEY(cart_id) REFERENCES ',@carts,'(id) ON DELETE CASCADE');
PREPARE split_cart FROM @sql;
EXECUTE split_cart;
DEALLOCATE PREPARE split_cart;
SET @sql=CONCAT('ALTER TABLE membership_cart_items ADD FOREIGN KEY(cart_id) REFERENCES ',@carts,'(id) ON DELETE CASCADE');
PREPARE split_cart FROM @sql;
EXECUTE split_cart;
DEALLOCATE PREPARE split_cart;

SET @quantity=IF(@old_cart_items='commerce_cart_items','quantity','product_quantity');
SET @version=IF(@old_cart_items='commerce_cart_items','version','item_version');
SET @sql=CONCAT('INSERT INTO cart_item_ids(id,item_type) SELECT id,IF(membership_price_id IS NULL,1,2) FROM ',@old_cart_items);
PREPARE split_cart FROM @sql;
EXECUTE split_cart;
DEALLOCATE PREPARE split_cart;
SET @sql=CONCAT('INSERT INTO event_cart_items(id,cart_id,product_id,non_member_product_id,member_id,product_quantity,item_version,product_version) ',
    'SELECT id,cart_id,product_id,non_member_product_id,member_id,',@quantity,',',@version,',product_version FROM ',@old_cart_items,' WHERE membership_price_id IS NULL');
PREPARE split_cart FROM @sql;
EXECUTE split_cart;
DEALLOCATE PREPARE split_cart;
SET @sql=CONCAT('INSERT INTO membership_cart_items(id,cart_id,membership_price_id,member_id,product_quantity,item_version) ',
    'SELECT id,cart_id,membership_price_id,member_id,',@quantity,',',@version,' FROM ',@old_cart_items,' WHERE membership_price_id IS NOT NULL');
PREPARE split_cart FROM @sql;
EXECUTE split_cart;
DEALLOCATE PREPARE split_cart;

-- Never reuse IDs from deleted cart lines or historical orders.
SELECT GREATEST(COALESCE(@old_next,1),COALESCE(MAX(cart_item_id),0)+1) INTO @next_id
FROM (SELECT cart_item_id FROM event_order_items UNION ALL SELECT cart_item_id FROM membership_order_items) history;
SET @sql=CONCAT('ALTER TABLE cart_item_ids AUTO_INCREMENT=',@next_id);
PREPARE split_cart FROM @sql;
EXECUTE split_cart;
DEALLOCATE PREPARE split_cart;
SET @sql=CONCAT('DROP TABLE ',@old_cart_items);
PREPARE split_cart FROM @sql;
EXECUTE split_cart;
DEALLOCATE PREPARE split_cart;
