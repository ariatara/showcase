-- Apply once after 018 with all application writers and reconciliation stopped.
-- Back up and rehearse first: MySQL DDL commits implicitly.
SET @carts = NULL;
SELECT REFERENCED_TABLE_NAME INTO @carts
FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='event_cart_items'
  AND COLUMN_NAME='cart_id' AND REFERENCED_TABLE_NAME IN ('order_carts','commerce_carts');

CREATE TABLE event_cart_items_019 (
    id INT PRIMARY KEY,
    item_type TINYINT GENERATED ALWAYS AS (1) STORED,
    cart_id INT NOT NULL,
    product_id INT NOT NULL,
    event_id INT NOT NULL,
    member_id INT NULL,
    member_catalog_id INT GENERATED ALWAYS AS (IF(member_id IS NOT NULL,product_id,NULL)) STORED,
    public_catalog_id INT GENERATED ALWAYS AS (IF(member_id IS NULL,product_id,NULL)) STORED,
    product_quantity INT NOT NULL,
    item_version INT NOT NULL DEFAULT 1,
    product_version INT NOT NULL,
    UNIQUE(cart_id,member_catalog_id,member_id),
    UNIQUE(cart_id,public_catalog_id),
    CHECK(product_quantity BETWEEN 1 AND 99),
    CHECK(product_id > 0),
    FOREIGN KEY(id,item_type) REFERENCES cart_item_ids(id,item_type),
    FOREIGN KEY(member_catalog_id) REFERENCES member_products(id),
    FOREIGN KEY(public_catalog_id) REFERENCES non_member_products(id),
    FOREIGN KEY(event_id) REFERENCES events(id),
    FOREIGN KEY(member_id) REFERENCES members(id)
) ENGINE=InnoDB;
SET @sql=CONCAT('ALTER TABLE event_cart_items_019 ADD FOREIGN KEY(cart_id) REFERENCES ',@carts,'(id) ON DELETE CASCADE');
PREPARE align_cart FROM @sql;
EXECUTE align_cart;
DEALLOCATE PREPARE align_cart;

INSERT INTO event_cart_items_019(id,cart_id,product_id,event_id,member_id,product_quantity,item_version,product_version)
SELECT c.id,c.cart_id,COALESCE(c.product_id,c.non_member_product_id),e.id,c.member_id,
    c.product_quantity,c.item_version,c.product_version
FROM event_cart_items c
LEFT JOIN member_products p ON p.id=c.product_id
LEFT JOIN non_member_products n ON n.id=c.non_member_product_id
LEFT JOIN events e ON e.url=COALESCE(p.event_url,n.event_url);

RENAME TABLE event_cart_items TO event_cart_items_018_old, event_cart_items_019 TO event_cart_items;
DROP TABLE event_cart_items_018_old;
