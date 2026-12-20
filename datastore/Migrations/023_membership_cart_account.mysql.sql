-- Apply once after 022, with application writers and reconciliation stopped.
-- Back up before starting: MySQL DDL commits implicitly.
SET @carts=NULL;
SELECT REFERENCED_TABLE_NAME INTO @carts FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='membership_cart_items' AND COLUMN_NAME='cart_id'
  AND REFERENCED_TABLE_NAME IN ('order_carts','commerce_carts');
CREATE TEMPORARY TABLE migration_023_preflight (
    valid INT NOT NULL, CONSTRAINT migration_023_requires_one_fee_per_profile CHECK(valid=1)
);
INSERT INTO migration_023_preflight SELECT @carts IS NOT NULL AND NOT EXISTS(
    SELECT member_id FROM membership_cart_items GROUP BY member_id HAVING COUNT(*)>1
);
SET @sql=CONCAT('ALTER TABLE ',@carts,' ADD UNIQUE KEY uq_membership_cart_owner(id,account_id)');
PREPARE membership_owner FROM @sql;
EXECUTE membership_owner;
DEALLOCATE PREPARE membership_owner;

CREATE TABLE membership_cart_items_023 (
    id INT PRIMARY KEY,
    cart_id INT NOT NULL,
    membership_price_id INT NOT NULL,
    account_id INT NOT NULL,
    product_quantity INT NOT NULL DEFAULT 1,
    item_version INT NOT NULL DEFAULT 1,
    CHECK(product_quantity=1),
    FOREIGN KEY(membership_price_id) REFERENCES membership_prices(id),
    FOREIGN KEY(account_id) REFERENCES accounts(id)
) ENGINE=InnoDB;
SET @sql=CONCAT('ALTER TABLE membership_cart_items_023 ADD FOREIGN KEY(cart_id,account_id) REFERENCES ',@carts,'(id,account_id) ON DELETE CASCADE');
PREPARE membership_owner FROM @sql;
EXECUTE membership_owner;
DEALLOCATE PREPARE membership_owner;
SET @sql=CONCAT('INSERT INTO membership_cart_items_023(id,cart_id,membership_price_id,account_id,product_quantity,item_version) ',
    'SELECT i.id,i.cart_id,i.membership_price_id,c.account_id,i.product_quantity,i.item_version ',
    'FROM membership_cart_items i LEFT JOIN ',@carts,' c ON c.id=i.cart_id');
PREPARE membership_owner FROM @sql;
EXECUTE membership_owner;
DEALLOCATE PREPARE membership_owner;

ALTER TABLE members ADD registration_cart_item_id INT NULL UNIQUE,
    ADD CONSTRAINT fk_member_registration_cart_item FOREIGN KEY(registration_cart_item_id)
    REFERENCES membership_cart_items_023(id) ON DELETE SET NULL;
UPDATE members m JOIN membership_cart_items i ON i.member_id=m.id SET m.registration_cart_item_id=i.id;
INSERT INTO migration_023_preflight SELECT NOT EXISTS(
    SELECT 1 FROM membership_cart_items i LEFT JOIN members m ON m.registration_cart_item_id=i.id
    WHERE m.id IS NULL OR m.id<>i.member_id
);
DROP TEMPORARY TABLE migration_023_preflight;
DELIMITER $$
CREATE TRIGGER protect_unpaid_registration BEFORE DELETE ON members FOR EACH ROW
IF OLD.registration_cart_item_id IS NOT NULL THEN
    SIGNAL SQLSTATE '23000' SET MYSQL_ERRNO=1451, MESSAGE_TEXT='Member is referenced by a membership cart';
END IF$$
DELIMITER ;
RENAME TABLE membership_cart_items TO membership_cart_items_022_old, membership_cart_items_023 TO membership_cart_items;
DROP TABLE membership_cart_items_022_old;
