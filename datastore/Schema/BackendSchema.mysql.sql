-- MySQL 8.0.16+ fresh-install schema, including migrations 001 through 010.
-- For existing databases, apply only missing migrations in order instead of rerunning this script.
-- Do not apply migrations 001-009 after installing this consolidated schema.

/*
showcase Accounts
*/

 CREATE TABLE IF NOT EXISTS showcase.accounts ( 
	id                   INT    NOT NULL AUTO_INCREMENT  PRIMARY KEY,
	first_name           VARCHAR(128)    NOT NULL   ,
	last_name            VARCHAR(128)    NOT NULL   ,
	account_email        VARCHAR(128)    NOT NULL   ,
	account_password     VARCHAR(256)    NOT NULL   ,
	CONSTRAINT unq_accounts UNIQUE ( account_email ) 
 ) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

/*
showcase Account Role Types
*/

CREATE TABLE IF NOT EXISTS showcase.role_types ( 
	id                   INT    NOT NULL AUTO_INCREMENT   PRIMARY KEY,
	role                 VARCHAR(64)    NOT NULL   ,
	CONSTRAINT unq_account_roles UNIQUE ( role ) 
 ) engine=InnoDB;

/*
showcase Membership Categories
*/

CREATE TABLE IF NOT EXISTS showcase.membership_categories ( 
	id                   INT    NOT NULL AUTO_INCREMENT   PRIMARY KEY,
	category             VARCHAR(64)    NOT NULL   ,
	CONSTRAINT unq_membership_categories UNIQUE ( category ) 
 ) engine=InnoDB;

/*
showcase Membership Prices
*/

CREATE TABLE IF NOT EXISTS showcase.membership_prices ( 
	id                   INT    NOT NULL AUTO_INCREMENT   PRIMARY KEY,
	category             VARCHAR(64)    NOT NULL   ,
	price                INT    NOT NULL   
 ) engine=InnoDB;

ALTER TABLE showcase.membership_prices ADD CONSTRAINT unq_membership_prices_membership_categories UNIQUE (category);

ALTER TABLE showcase.membership_prices ADD CONSTRAINT fk_membership_prices_membership_categories FOREIGN KEY ( category ) REFERENCES showcase.membership_categories( category ) ON DELETE NO ACTION ON UPDATE NO ACTION;

/*
showcase Membership Age Groups
*/

CREATE TABLE IF NOT EXISTS showcase.age_groups ( 
	id                   INT    NOT NULL AUTO_INCREMENT   PRIMARY KEY,
	`group`              VARCHAR(64)    NOT NULL   ,
	CONSTRAINT unq_age_groups UNIQUE ( `group` ) 
 ) engine=InnoDB;

/*
showcase Account Roles
*/

CREATE TABLE IF NOT EXISTS showcase.account_roles ( 
	id                   INT    NOT NULL AUTO_INCREMENT   PRIMARY KEY,
	account_email        VARCHAR(128)    NOT NULL   ,
	account_role         VARCHAR(64)    NOT NULL   
 ) engine=InnoDB;

ALTER TABLE showcase.account_roles  ADD CONSTRAINT unq_account_roles UNIQUE ( account_email, account_role );

ALTER TABLE showcase.account_roles ADD CONSTRAINT fk_account_roles_accounts FOREIGN KEY ( account_email ) REFERENCES showcase.accounts( account_email ) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE showcase.account_roles ADD CONSTRAINT fk_account_roles_role_types FOREIGN KEY ( account_role ) REFERENCES showcase.role_types( role ) ON DELETE NO ACTION ON UPDATE NO ACTION;

/*
showcase Members
*/

CREATE TABLE IF NOT EXISTS showcase.members ( 
	id                   INT    NOT NULL AUTO_INCREMENT  PRIMARY KEY,
	account_email        VARCHAR(128)    NOT NULL   ,
	first_name           VARCHAR(128)    NOT NULL   ,
	last_name            VARCHAR(128)    NOT NULL   ,
	age_group            VARCHAR(32)    NOT NULL   ,
	member_email         VARCHAR(128)    NOT NULL   ,
	membership_category  VARCHAR(64)    NOT NULL   ,
	membership_date      DATETIME  DEFAULT (CURRENT_TIMESTAMP)  NOT NULL   ,
	membership_status    VARCHAR(16) NOT NULL DEFAULT 'active',
	CONSTRAINT chk_membership_status CHECK(membership_status IN ('active','inactive')),
	CONSTRAINT unq_members UNIQUE ( member_email ) 
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE showcase.members ADD CONSTRAINT fk_members_membership_categories FOREIGN KEY ( membership_category ) REFERENCES showcase.membership_categories( category ) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE showcase.members ADD CONSTRAINT fk_members_age_groups FOREIGN KEY ( age_group ) REFERENCES showcase.age_groups( `group` ) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE showcase.members ADD CONSTRAINT fk_members_accounts FOREIGN KEY ( account_email ) REFERENCES showcase.accounts( account_email ) ON DELETE NO ACTION ON UPDATE NO ACTION;

/*
showcase Events
*/

CREATE TABLE IF NOT EXISTS showcase.events ( 
	id                   INT    NOT NULL AUTO_INCREMENT  PRIMARY KEY,
	url                  VARCHAR(64)    NOT NULL   ,
	page_title           VARCHAR(64)    NOT NULL   ,
	view_template        VARCHAR(64) NOT NULL DEFAULT 'signature',
	event_title          VARCHAR(128)       ,
	start_date           DATE       ,
	start_time           TIME       ,
	end_date             DATE       ,
	end_time             TIME       ,
	venue_address        VARCHAR(256)       ,
	map_link             VARCHAR(128)       ,
	banner_background_image_name VARCHAR(128)       ,
	upper_hub_content    TEXT       ,
	upper_hub_background_image_name VARCHAR(1024)       ,
	upper_hub_event_image_names TEXT       ,
	lower_hub_content    TEXT       ,
	lower_hub_background_image_name VARCHAR(128)       ,
	lower_hub_event_image_names TEXT       ,
	published            BOOLEAN NOT NULL DEFAULT FALSE,
	created_by           VARCHAR(128)       ,
	created_date         DATETIME  DEFAULT (now())     ,
	modified_by          VARCHAR(128)       ,
	modified_date        DATETIME  DEFAULT (now())     ,
	products_version     INT NOT NULL DEFAULT 1,
	non_member_products_version INT NOT NULL DEFAULT 1,
	CONSTRAINT unq_events_urls UNIQUE ( url ) ,
	CONSTRAINT unq_events_page_title UNIQUE ( page_title ),
	CONSTRAINT chk_events_publish_complete CHECK (
		published = FALSE OR (
			NULLIF(TRIM(page_title), '') IS NOT NULL AND
			NULLIF(TRIM(event_title), '') IS NOT NULL AND
			start_date IS NOT NULL AND start_time IS NOT NULL AND
			end_date IS NOT NULL AND end_time IS NOT NULL AND
			NULLIF(TRIM(venue_address), '') IS NOT NULL AND
			NULLIF(TRIM(banner_background_image_name), '') IS NOT NULL
		)
	)
 ) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

/*
showcase Pages
*/

CREATE TABLE IF NOT EXISTS showcase.pages ( 
	id                   INT    NOT NULL AUTO_INCREMENT   PRIMARY KEY,
	url                  VARCHAR(64)    NOT NULL   ,
	page_title           VARCHAR(64)    NOT NULL   ,
	page_background_image_name VARCHAR(1024)       ,
	page_content         TEXT    NOT NULL   ,
	published            BOOLEAN    NOT NULL   ,
	created_by           VARCHAR(128)       ,
	created_date         DATETIME  DEFAULT (CURRENT_TIMESTAMP)     ,
	modified_by          VARCHAR(128)       ,
	modified_date        DATETIME  DEFAULT (CURRENT_TIMESTAMP)     ,
	CONSTRAINT unq_pages_page_title UNIQUE ( page_title ) ,
	CONSTRAINT unq_pages_url UNIQUE ( url ) 
 ) engine=InnoDB;


/*
showcase Products
*/

CREATE TABLE IF NOT EXISTS showcase.product_types ( 
	id                   INT    NOT NULL AUTO_INCREMENT  PRIMARY KEY,
	`type`               VARCHAR(256)    NOT NULL   ,
	CONSTRAINT unq_product_type_name UNIQUE ( `type` ) 
 ) ENGINE=InnoDB AUTO_INCREMENT=1 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;


 CREATE TABLE IF NOT EXISTS showcase.member_products ( 
	id                   INT    NOT NULL AUTO_INCREMENT  PRIMARY KEY,
	name                 VARCHAR(512)    NULL   ,
	`type`               VARCHAR(256)    NULL   ,
	image_name           VARCHAR(128)       ,
	target               VARCHAR(128)    NULL   ,
	price                DECIMAL(12,2)    NULL   ,
	inventory            INT    NULL   ,
	event_url            VARCHAR(64)    NOT NULL   ,
	event_date           DATE    NULL   ,
	active               BOOLEAN NOT NULL DEFAULT TRUE,
	version              INT NOT NULL DEFAULT 1,
	is_draft BOOLEAN GENERATED ALWAYS AS (
		NULLIF(TRIM(name), '') IS NULL OR NULLIF(TRIM(type), '') IS NULL OR
		price IS NULL OR inventory IS NULL OR event_date IS NULL
	) STORED,
	CONSTRAINT chk_product_inventory CHECK (inventory >= 0),
	CONSTRAINT chk_product_price CHECK (price >= 0)
 ) ENGINE=InnoDB AUTO_INCREMENT=9 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE INDEX fk_member_products_events_event_url ON showcase.member_products ( event_url );

CREATE INDEX fk_member_products_type_product_types_name ON showcase.member_products ( `type` );

CREATE INDEX fk_member_products_target_membership_categories_category ON showcase.member_products ( target );

ALTER TABLE showcase.member_products ADD CONSTRAINT fk_member_products_events_event_url FOREIGN KEY ( event_url ) REFERENCES showcase.events( url ) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE showcase.member_products ADD CONSTRAINT fk_member_products_target_membership_categories_category FOREIGN KEY ( target ) REFERENCES showcase.membership_categories( category ) ON DELETE NO ACTION ON UPDATE NO ACTION;

ALTER TABLE showcase.member_products ADD CONSTRAINT fk_member_products_type_product_types_name FOREIGN KEY ( `type` ) REFERENCES showcase.product_types( `type` ) ON DELETE NO ACTION ON UPDATE NO ACTION;


CREATE TABLE IF NOT EXISTS showcase.non_member_products ( 
	id                   INT    NOT NULL AUTO_INCREMENT  PRIMARY KEY,
	name                 VARCHAR(512)    NULL   ,
	`type`               VARCHAR(256)    NULL   ,
	image_name           VARCHAR(128)       ,
	price                DECIMAL(12,2)    NULL   ,
	inventory            INT    NULL   ,
	event_url            VARCHAR(64)    NOT NULL   ,
	event_date           DATE    NULL   ,
	active               BOOLEAN NOT NULL DEFAULT TRUE,
	version              INT NOT NULL DEFAULT 1,
	is_draft BOOLEAN GENERATED ALWAYS AS (
		NULLIF(TRIM(name), '') IS NULL OR NULLIF(TRIM(type), '') IS NULL OR
		price IS NULL OR inventory IS NULL OR event_date IS NULL
	) STORED,
	CONSTRAINT chk_non_member_product_inventory CHECK (inventory >= 0),
	CONSTRAINT chk_non_member_product_price CHECK (price >= 0)
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE INDEX fk_non_member_products_events_event_url ON showcase.non_member_products ( event_url );

CREATE INDEX fk_non_member_products_type_product_types_name ON showcase.non_member_products ( `type` );

ALTER TABLE showcase.non_member_products ADD CONSTRAINT fk_non_member_products_events_event_url FOREIGN KEY ( event_url ) REFERENCES showcase.events( url ) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE showcase.non_member_products ADD CONSTRAINT fk_non_member_products_type_product_types_name FOREIGN KEY ( `type` ) REFERENCES showcase.product_types( `type` ) ON DELETE NO ACTION ON UPDATE NO ACTION;

/*
showcase Commerce
*/

CREATE TABLE IF NOT EXISTS showcase.commerce_carts (
    id INT AUTO_INCREMENT PRIMARY KEY, account_id INT NOT NULL UNIQUE, version INT NOT NULL DEFAULT 0,
    FOREIGN KEY (account_id) REFERENCES showcase.accounts(id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS showcase.commerce_cart_items (
    id INT AUTO_INCREMENT PRIMARY KEY, cart_id INT NOT NULL, product_id INT NULL, member_id INT NULL,
    quantity INT NOT NULL, version INT NOT NULL DEFAULT 1, product_version INT NULL,
    UNIQUE(cart_id,product_id,member_id), CHECK(quantity BETWEEN 1 AND 99),
    FOREIGN KEY(cart_id) REFERENCES showcase.commerce_carts(id) ON DELETE CASCADE,
    FOREIGN KEY(product_id) REFERENCES showcase.member_products(id),
    FOREIGN KEY(member_id) REFERENCES showcase.members(id),
    non_member_product_id INT NULL,
    CONSTRAINT unq_cart_non_member UNIQUE(cart_id,non_member_product_id),
    CONSTRAINT fk_cart_non_member_product FOREIGN KEY(non_member_product_id) REFERENCES showcase.non_member_products(id),
    membership_price_id INT NULL,
    CONSTRAINT unq_cart_membership UNIQUE(cart_id,membership_price_id,member_id),
    CONSTRAINT fk_cart_membership FOREIGN KEY(membership_price_id) REFERENCES showcase.membership_prices(id),
    CONSTRAINT chk_cart_product CHECK (
        (membership_price_id IS NULL AND product_version IS NOT NULL AND
            ((product_id IS NOT NULL AND non_member_product_id IS NULL AND member_id IS NOT NULL) OR
             (product_id IS NULL AND non_member_product_id IS NOT NULL AND member_id IS NULL))) OR
        (membership_price_id IS NOT NULL AND product_id IS NULL AND non_member_product_id IS NULL AND
            member_id IS NOT NULL AND quantity=1 AND product_version IS NULL))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS showcase.commerce_coupons (
    id INT AUTO_INCREMENT PRIMARY KEY, code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    kind VARCHAR(16) NOT NULL, amount BIGINT NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE,
    starts_at DATETIME NULL, ends_at DATETIME NULL, max_uses INT NULL, per_account INT NULL,
    version INT NOT NULL DEFAULT 1,
    CHECK(kind IN ('percent','fixed')), CHECK(amount > 0),
    CHECK(kind <> 'percent' OR amount <= 10000),
    CHECK(max_uses IS NULL OR max_uses > 0), CHECK(per_account IS NULL OR per_account > 0),
    CHECK(ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS showcase.commerce_settings (
    id INT PRIMARY KEY, fee_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    fee_basis_points INT NOT NULL DEFAULT 0, fee_fixed_cents BIGINT NOT NULL DEFAULT 0,
    version INT NOT NULL DEFAULT 1, CHECK(id = 1),
    CHECK(fee_basis_points BETWEEN 0 AND 10000), CHECK(fee_fixed_cents BETWEEN 0 AND 100000000)
) ENGINE=InnoDB;
INSERT IGNORE INTO showcase.commerce_settings(id) VALUES(1);
CREATE TABLE IF NOT EXISTS showcase.commerce_orders (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY, account_id INT NOT NULL,
    cart_version INT NOT NULL, status VARCHAR(32) NOT NULL DEFAULT 'creating_payment',
    subtotal_cents BIGINT NOT NULL, discount_cents BIGINT NOT NULL, fee_cents BIGINT NOT NULL, total_cents BIGINT NOT NULL,
    currency CHAR(3) NOT NULL DEFAULT 'USD', pricing JSON NOT NULL, coupon_id INT NULL,
    idempotency_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, payload_hash CHAR(64) NOT NULL,
    paypal_order_id VARCHAR(64) NULL UNIQUE, capture_id VARCHAR(64) NULL UNIQUE, approval_url TEXT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), expires_at DATETIME(6) NOT NULL,
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    UNIQUE(account_id,idempotency_key), INDEX(status,expires_at),
    FOREIGN KEY(account_id) REFERENCES showcase.accounts(id), FOREIGN KEY(coupon_id) REFERENCES showcase.commerce_coupons(id),
    CHECK(currency = 'USD'), CHECK(subtotal_cents >= 0 AND discount_cents >= 0 AND fee_cents >= 0),
    CHECK(status IN ('creating_payment','awaiting_approval','capture_in_progress','payment_pending','paid','cancelled','expired','failed','reconciliation_required','refunded','reversed','completed')),
    CHECK(total_cents >= 0 AND total_cents = subtotal_cents - discount_cents + fee_cents),
    payment_method VARCHAR(16) NOT NULL DEFAULT 'paypal',
    CONSTRAINT chk_order_payment_method CHECK (
        (payment_method = 'paypal' AND total_cents > 0 AND status <> 'completed') OR
        (payment_method = 'none' AND status = 'completed' AND total_cents = 0 AND fee_cents = 0 AND
            paypal_order_id IS NULL AND capture_id IS NULL AND approval_url IS NULL))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS showcase.commerce_order_items (
    id INT AUTO_INCREMENT PRIMARY KEY, order_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    product_id INT NULL, event_id INT NULL, member_id INT NULL,
    cart_item_id INT NOT NULL, cart_item_version INT NOT NULL, product_version INT NULL,
    quantity INT NOT NULL, unit_cents BIGINT NOT NULL, snapshot JSON NOT NULL,
    INDEX(cart_item_id),
    FOREIGN KEY(order_id) REFERENCES showcase.commerce_orders(id), FOREIGN KEY(product_id) REFERENCES showcase.member_products(id),
    FOREIGN KEY(event_id) REFERENCES showcase.events(id), FOREIGN KEY(member_id) REFERENCES showcase.members(id),
    CHECK(quantity BETWEEN 1 AND 99), CHECK(unit_cents >= 0),
    non_member_product_id INT NULL,
    CONSTRAINT fk_order_non_member_product FOREIGN KEY(non_member_product_id) REFERENCES showcase.non_member_products(id),
    membership_price_id INT NULL,
    CONSTRAINT fk_order_membership FOREIGN KEY(membership_price_id) REFERENCES showcase.membership_prices(id),
    CONSTRAINT chk_order_product CHECK (
        (membership_price_id IS NULL AND product_version IS NOT NULL AND event_id IS NOT NULL AND
            ((product_id IS NOT NULL AND non_member_product_id IS NULL AND member_id IS NOT NULL) OR
             (product_id IS NULL AND non_member_product_id IS NOT NULL AND member_id IS NULL))) OR
        (membership_price_id IS NOT NULL AND product_id IS NULL AND non_member_product_id IS NULL AND
            event_id IS NULL AND quantity=1 AND product_version IS NULL))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS showcase.commerce_reservations (
    order_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, product_id INT NULL,
    quantity INT NOT NULL, state VARCHAR(16) NOT NULL DEFAULT 'active',
    INDEX(product_id,state), CHECK(quantity > 0),
    CHECK(state IN ('active','consumed','released')),
    FOREIGN KEY(order_id) REFERENCES showcase.commerce_orders(id), FOREIGN KEY(product_id) REFERENCES showcase.member_products(id),
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    non_member_product_id INT NULL,
    CONSTRAINT unq_reservation_member UNIQUE(order_id,product_id),
    CONSTRAINT unq_reservation_non_member UNIQUE(order_id,non_member_product_id),
    INDEX idx_reservation_non_member(non_member_product_id,state),
    CONSTRAINT fk_reservation_non_member_product FOREIGN KEY(non_member_product_id) REFERENCES showcase.non_member_products(id),
    CONSTRAINT chk_reservation_product CHECK (
        (product_id IS NOT NULL AND non_member_product_id IS NULL) OR
        (product_id IS NULL AND non_member_product_id IS NOT NULL))
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS showcase.commerce_coupon_redemptions (
    order_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY, coupon_id INT NOT NULL, account_id INT NOT NULL,
    state VARCHAR(16) NOT NULL DEFAULT 'reserved', INDEX(coupon_id,state,account_id),
    CHECK(state IN ('reserved','consumed','released')),
    FOREIGN KEY(order_id) REFERENCES showcase.commerce_orders(id), FOREIGN KEY(coupon_id) REFERENCES showcase.commerce_coupons(id),
    FOREIGN KEY(account_id) REFERENCES showcase.accounts(id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS showcase.commerce_payment_events (
    id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    order_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL, event_type VARCHAR(100) NOT NULL,
    processed BOOLEAN NOT NULL DEFAULT FALSE, received_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(order_id) REFERENCES showcase.commerce_orders(id)
) ENGINE=InnoDB;

/*
showcase Password Reset
*/

CREATE TABLE IF NOT EXISTS showcase.password_reset (
	id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
	account_email VARCHAR(128) NOT NULL,
	old_account_password VARCHAR(256),
	reset_code INT NOT NULL,
	expiry_date DATETIME  DEFAULT (DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 15 MINUTE)) NOT NULL,
	CONSTRAINT unq_accounts UNIQUE ( account_email )
);

CREATE INDEX idx_account_email ON showcase.password_reset ( account_email );

ALTER TABLE showcase.password_reset ADD CONSTRAINT fk_accounts_account_email FOREIGN KEY ( account_email ) REFERENCES showcase.accounts ( account_email ) ON DELETE CASCADE ON UPDATE CASCADE;

/*
Initial Table Values
*/

INSERT IGNORE INTO showcase.role_types
	(role) VALUES ("Administrator"), ("Member"), ("Non-member"), ("Volunteer");
	
INSERT IGNORE INTO showcase.age_groups
	(`group`) VALUES ("11-18"), ("18-45"), ("45-60"), ("5-11"), ("60+");
	
INSERT IGNORE INTO showcase.membership_categories
	(category) VALUES ("Adult"), ("Kid"), ("Senior"), ("Student"), ("Youth");
		
INSERT IGNORE INTO showcase.membership_prices
	(category, price) VALUES ("Adult", 100), ("Kid", 30), ("Senior", 75), ("Student", 50), ("Youth", 50);