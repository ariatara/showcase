CREATE TABLE order_items (
    id INT AUTO_INCREMENT PRIMARY KEY, order_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    product_id INT NULL, product_role VARCHAR(64) NULL, membership_price_id INT NULL, event_id INT NULL, member_id INT NULL,
    cart_item_id INT NOT NULL, cart_item_version INT NOT NULL, product_version INT NULL,
    product_quantity INT NOT NULL, unit_price DECIMAL(19,2) NOT NULL, product_snapshot JSON NOT NULL,
    INDEX(cart_item_id),
    FOREIGN KEY(order_id) REFERENCES product_orders(id), FOREIGN KEY(event_id) REFERENCES events(id),
    FOREIGN KEY(member_id) REFERENCES members(id),
    CHECK(product_quantity BETWEEN 1 AND 99), CHECK(unit_price >= 0),
    CONSTRAINT fk_order_membership FOREIGN KEY(membership_price_id) REFERENCES membership_prices(id),
    CHECK(product_id > 0),
    CONSTRAINT chk_order_product CHECK (
        (membership_price_id IS NULL AND product_id IS NOT NULL AND product_version IS NOT NULL AND event_id IS NOT NULL) OR
        (membership_price_id IS NOT NULL AND product_id IS NULL AND event_id IS NULL AND product_quantity=1 AND product_version IS NULL))
) ENGINE=InnoDB;
