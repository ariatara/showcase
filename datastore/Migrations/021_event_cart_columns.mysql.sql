-- Apply once after 020 with application writers and reconciliation stopped.
-- Back up and rehearse first: MySQL DDL commits implicitly.
SET @carts=NULL;
SELECT REFERENCED_TABLE_NAME INTO @carts
FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='event_cart_items'
  AND COLUMN_NAME='cart_id' AND REFERENCED_TABLE_NAME IN ('order_carts','commerce_carts');
CREATE TEMPORARY TABLE migration_021_preflight (
    known_cart_parent INT NOT NULL,
    CONSTRAINT migration_021_requires_known_cart_parent CHECK(known_cart_parent=1)
);
INSERT INTO migration_021_preflight VALUES(IF(@carts IS NULL,0,1));
DROP TEMPORARY TABLE migration_021_preflight;

CREATE TABLE event_cart_items_021 (
    id INT PRIMARY KEY,
    cart_id INT NOT NULL,
    product_id INT NOT NULL,
    product_role VARCHAR(64) NULL,
    event_id INT NOT NULL,
    product_quantity INT NOT NULL,
    product_version INT NOT NULL,
    UNIQUE(id,cart_id,product_id),
    CHECK(product_quantity BETWEEN 1 AND 99),
    CHECK(product_id > 0),
    FOREIGN KEY(event_id) REFERENCES events(id)
) ENGINE=InnoDB;
SET @sql=CONCAT('ALTER TABLE event_cart_items_021 ADD FOREIGN KEY(cart_id) REFERENCES ',@carts,'(id) ON DELETE CASCADE');
PREPARE event_cart FROM @sql;
EXECUTE event_cart;
DEALLOCATE PREPARE event_cart;

CREATE TABLE event_cart_item_details (
    cart_item_id INT PRIMARY KEY,
    cart_id INT NOT NULL,
    product_id INT NOT NULL,
    member_id INT NULL,
    item_version INT NOT NULL DEFAULT 1,
    member_catalog_id INT NULL,
    public_catalog_id INT NULL,
    UNIQUE(cart_id,member_catalog_id,member_id),
    UNIQUE(cart_id,public_catalog_id),
    CHECK((member_id IS NOT NULL AND member_catalog_id IS NOT NULL AND member_catalog_id=product_id AND public_catalog_id IS NULL)
       OR (member_id IS NULL AND member_catalog_id IS NULL AND public_catalog_id IS NOT NULL AND public_catalog_id=product_id)),
    FOREIGN KEY(cart_item_id,cart_id,product_id) REFERENCES event_cart_items_021(id,cart_id,product_id) ON DELETE CASCADE,
    FOREIGN KEY(member_catalog_id) REFERENCES member_products(id),
    FOREIGN KEY(public_catalog_id) REFERENCES non_member_products(id),
    FOREIGN KEY(member_id) REFERENCES members(id)
) ENGINE=InnoDB;

INSERT INTO event_cart_items_021(id,cart_id,product_id,product_role,event_id,product_quantity,product_version)
SELECT id,cart_id,product_id,NULL,event_id,product_quantity,product_version
FROM event_cart_items;
INSERT INTO event_cart_item_details(cart_item_id,cart_id,product_id,member_id,item_version,member_catalog_id,public_catalog_id)
SELECT id,cart_id,product_id,member_id,item_version,member_catalog_id,public_catalog_id FROM event_cart_items;
RENAME TABLE event_cart_items TO event_cart_items_020_old, event_cart_items_021 TO event_cart_items;
DROP TABLE event_cart_items_020_old;
