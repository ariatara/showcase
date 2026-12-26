-- MySQL 8.0.16+ fresh-install schema, including migrations 001 through 033.
-- For existing databases, apply only missing migrations in order instead of rerunning this script.
-- Do not apply included migrations after installing this consolidated schema.
-- Monetary values use order currency units (currently USD); percentage rates use whole basis points.

/*
showcase Accounts
*/

 CREATE TABLE IF NOT EXISTS showcase.accounts ( 
	id                   INT    NOT NULL AUTO_INCREMENT  PRIMARY KEY,
	first_name           VARCHAR(128)    NOT NULL   ,
	last_name            VARCHAR(128)    NOT NULL   ,
	account_email        VARCHAR(128)    NOT NULL   ,
	account_password     VARCHAR(256)    NULL,
	CONSTRAINT unq_accounts UNIQUE ( account_email ) 
 ) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE showcase.google_identities (
  account_id INT NOT NULL PRIMARY KEY,
  subject VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  CONSTRAINT fk_google_account FOREIGN KEY (account_id) REFERENCES showcase.accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE showcase.google_challenges (
  nonce CHAR(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  binding BINARY(32) NOT NULL,
  purpose ENUM('signin','link','signup') NOT NULL,
  subject VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
  email VARCHAR(128) NULL,
  expires_at DATETIME NOT NULL,
  INDEX idx_google_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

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
	price                DECIMAL(12,2) NOT NULL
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
    registration_cart_item_id INT NULL UNIQUE,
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
showcase Main Menu
*/

CREATE TABLE IF NOT EXISTS showcase.main_menu_state (
	id                   TINYINT UNSIGNED NOT NULL PRIMARY KEY,
	version              INT UNSIGNED NOT NULL DEFAULT 1,
	defaults_seeded      BOOLEAN NOT NULL DEFAULT FALSE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS showcase.main_menu_items (
	id                   INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
	title                VARCHAR(128) NOT NULL,
	display_order        SMALLINT UNSIGNED NOT NULL,
	page_id              INT NULL,
	page_title_snapshot  VARCHAR(64) NULL,
	CONSTRAINT unq_main_menu_items_order UNIQUE (display_order),
	INDEX idx_main_menu_items_page (page_id),
	CONSTRAINT fk_main_menu_items_page FOREIGN KEY (page_id)
		REFERENCES showcase.pages (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS showcase.main_menu_children (
	id                   INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
	parent_id            INT UNSIGNED NOT NULL,
	label                VARCHAR(128) NOT NULL,
	page_id              INT NULL,
	page_title_snapshot  VARCHAR(64) NULL,
	display_order        SMALLINT UNSIGNED NOT NULL,
	CONSTRAINT unq_main_menu_children_order UNIQUE (parent_id, display_order),
	INDEX idx_main_menu_children_page (page_id),
	CONSTRAINT fk_main_menu_children_parent FOREIGN KEY (parent_id)
		REFERENCES showcase.main_menu_items (id) ON DELETE CASCADE,
	CONSTRAINT fk_main_menu_children_page FOREIGN KEY (page_id)
		REFERENCES showcase.pages (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO showcase.main_menu_state (id, version, defaults_seeded)
VALUES (1, 1, TRUE);

INSERT IGNORE INTO showcase.main_menu_items (id, title, display_order) VALUES
	(1, 'Charter', 0),
	(2, 'Membership', 1),
	(3, 'Events', 2),
	(4, 'Youth of Uttoron (YOU)', 3),
	(5, 'Resources', 4),
	(6, 'Fund Raising', 5),
	(7, 'About Us', 6);

INSERT IGNORE INTO showcase.main_menu_children (id, parent_id, label, page_id, display_order) VALUES
	(1, 2, 'Membership Benefits', NULL, 0),
	(2, 2, 'Become A Member', NULL, 1),
	(3, 2, 'Membership Agreement', NULL, 2),
	(4, 2, 'Membership FAQ', NULL, 3),
	(5, 3, 'Event Calendar', NULL, 0),
	(6, 3, 'Summer Picnic', NULL, 1),
	(7, 3, 'Event FAQ', NULL, 2),
	(8, 4, 'Event Calendar', NULL, 0),
	(9, 4, 'Bangla School', NULL, 1),
	(10, 4, 'Submit Program Ideas', NULL, 2),
	(11, 4, 'YOU FAQ', NULL, 3),
	(12, 5, 'New To Seattle', NULL, 0),
	(13, 5, 'Publications', NULL, 1),
	(14, 5, 'Cultural Program Policy', NULL, 2),
	(15, 5, 'Communication FAQ', NULL, 3),
	(16, 6, 'Sponsor Events', NULL, 0),
	(17, 6, 'Donate to Uttoron', NULL, 1),
	(18, 7, 'Contact Us', NULL, 0),
	(19, 7, 'Organization', NULL, 1),
	(20, 7, 'Constitution', NULL, 2),
	(21, 7, 'By-Laws', NULL, 3),
	(22, 7, 'Amendments', NULL, 4),
	(23, 7, 'Past Executive Committees', NULL, 5);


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
showcase orders
*/

CREATE TABLE IF NOT EXISTS showcase.order_carts (
    id                   INT AUTO_INCREMENT PRIMARY KEY, 
	account_id           INT NOT NULL UNIQUE, 
	cart_version         INT NOT NULL DEFAULT 0,
    UNIQUE KEY uq_membership_cart_owner(id,account_id),
    event_line_state     JSON NOT NULL DEFAULT (JSON_OBJECT()),
    CHECK(JSON_TYPE(event_line_state)='OBJECT'),
    
	FOREIGN KEY (account_id) REFERENCES showcase.accounts(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS showcase.event_cart_items (
    id INT PRIMARY KEY,
    cart_id INT NOT NULL,
    product_id INT NOT NULL,
    product_role VARCHAR(64) NULL,
    event_id INT NOT NULL,
    product_quantity INT NOT NULL,
    item_version INT NOT NULL DEFAULT 1,
    product_version INT NOT NULL,
    INDEX(product_id),
    CHECK(product_quantity BETWEEN 1 AND 99),
    CHECK(product_id > 0),
    FOREIGN KEY(cart_id) REFERENCES showcase.order_carts(id) ON DELETE CASCADE,
    FOREIGN KEY(event_id) REFERENCES showcase.events(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS showcase.membership_cart_items (
    id INT PRIMARY KEY,
    cart_id INT NOT NULL,
    membership_price_id INT NOT NULL,
    account_id INT NOT NULL,
    product_quantity INT NOT NULL DEFAULT 1,
    item_version INT NOT NULL DEFAULT 1,
    CHECK(product_quantity=1),
    FOREIGN KEY(cart_id,account_id) REFERENCES showcase.order_carts(id,account_id) ON DELETE CASCADE,
    FOREIGN KEY(membership_price_id) REFERENCES showcase.membership_prices(id),
    FOREIGN KEY(account_id) REFERENCES showcase.accounts(id)
) ENGINE=InnoDB;

ALTER TABLE showcase.members ADD CONSTRAINT fk_member_registration_cart_item FOREIGN KEY(registration_cart_item_id)
    REFERENCES showcase.membership_cart_items(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS showcase.discount_coupons (
    id                   INT AUTO_INCREMENT PRIMARY KEY, 
	discount_code        VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    discount_kind        VARCHAR(16) NOT NULL, 
	discount_amount      DECIMAL(19,2) NOT NULL,
	discount_active      BOOLEAN NOT NULL DEFAULT TRUE,
    starts_at            DATETIME NULL, 
	ends_at              DATETIME NULL, 
	maximum_use          INT NULL, 
	per_account_use      INT NULL,
    discount_version     INT NOT NULL DEFAULT 1,

    CHECK(discount_kind IN ('percent','fixed')), CHECK(discount_amount > 0),
    CHECK(discount_kind <> 'percent' OR (discount_amount <= 10000 AND MOD(discount_amount,1) = 0)),
    CHECK(maximum_use IS NULL OR maximum_use > 0), CHECK(per_account_use IS NULL OR per_account_use > 0),
    CHECK(ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS showcase.order_settings (
    id                   INT PRIMARY KEY, 
	fee_enabled          BOOLEAN NOT NULL DEFAULT FALSE,
    fee_basis_points     INT NOT NULL DEFAULT 0, 
	fee_fixed_amount     DECIMAL(19,2) NOT NULL DEFAULT 0,
	last_cart_item_id    INT UNSIGNED NOT NULL DEFAULT 0 CHECK(last_cart_item_id <= 2147483647),
    settings_version     INT NOT NULL DEFAULT 1, CHECK(id = 1),

    CHECK(fee_basis_points BETWEEN 0 AND 10000), CHECK(fee_fixed_amount BETWEEN 0 AND 1000000.00)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS showcase.product_orders (
    id                   CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY, 
	account_id           INT NOT NULL,
    cart_version         INT NOT NULL, 
	order_status         VARCHAR(32) NOT NULL DEFAULT 'creating_payment',
    order_subtotal       DECIMAL(19,2) NOT NULL,
	order_discount       DECIMAL(19,2) NOT NULL,
	order_fee            DECIMAL(19,2) NOT NULL,
	order_total          DECIMAL(19,2) NOT NULL,
    order_currency       CHAR(3) NOT NULL DEFAULT 'USD', 
	order_pricing        JSON NOT NULL, 
	discount_coupon_id   INT NULL,
    idempotency_key      VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, 
	payload_hash         CHAR(64) NOT NULL,
    payment_order_id     VARCHAR(64) NULL UNIQUE,
	payment_id           VARCHAR(64) NULL UNIQUE,
    payment_approval_url TEXT NULL,
    order_created_at     DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
	checkout_expires_at  DATETIME(6) NOT NULL,
    order_updated_at     DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
	payment_method       VARCHAR(16) NOT NULL DEFAULT 'paypal',

    UNIQUE(account_id,idempotency_key), INDEX(order_status,checkout_expires_at),
    FOREIGN KEY(account_id) REFERENCES showcase.accounts(id), FOREIGN KEY(discount_coupon_id) REFERENCES showcase.discount_coupons(id),
    CHECK(order_currency = 'USD'), CHECK(order_subtotal >= 0 AND order_discount >= 0 AND order_fee >= 0),
    CHECK(order_status IN ('creating_payment','awaiting_approval','collection_pending','payment_pending','paid','cancelled','expired','failed','reconciliation_required','refunded','reversed','completed')),
    CHECK(order_total >= 0 AND order_total = order_subtotal - order_discount + order_fee),
    CONSTRAINT chk_order_payment_method CHECK (
        (payment_method = 'paypal' AND order_total > 0 AND order_status <> 'completed') OR
        (payment_method = 'none' AND order_status = 'completed' AND order_total = 0 AND order_fee = 0 AND
            payment_order_id IS NULL AND payment_id IS NULL AND payment_approval_url IS NULL))
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS showcase.order_event_qr_codes (
    order_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    token_hash BINARY(32) NULL UNIQUE,
    qr_png BLOB NULL,
    payload_version SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    state ENUM('pending','retry','failed','ready') NOT NULL DEFAULT 'pending',
    attempt_count INT UNSIGNED NOT NULL DEFAULT 0,
    next_retry_at DATETIME(6) NULL DEFAULT CURRENT_TIMESTAMP(6),
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    generated_at DATETIME(6) NULL,
    failure_code VARCHAR(32) NULL,
    INDEX(state,next_retry_at,order_id),
    FOREIGN KEY(order_id) REFERENCES showcase.product_orders(id),
    CHECK ((state='ready' AND token_hash IS NOT NULL AND qr_png IS NOT NULL AND OCTET_LENGTH(qr_png)>0
            AND generated_at IS NOT NULL AND failure_code IS NULL) OR
           (state IN ('pending','retry','failed') AND token_hash IS NULL AND qr_png IS NULL AND generated_at IS NULL)),
    CHECK ((state IN ('pending','retry')) = (next_retry_at IS NOT NULL))
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS showcase.event_order_items (
    id                   INT AUTO_INCREMENT PRIMARY KEY, 
	order_id             CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    product_id           INT NOT NULL,
	product_role         VARCHAR(64) NULL,
	event_id             INT NOT NULL,
    cart_item_id         INT NOT NULL, 
	cart_item_version    INT NOT NULL, 
	product_version      INT NOT NULL,
    product_quantity     INT NOT NULL, 
	unit_price           DECIMAL(19,2) NOT NULL,
	product_snapshot     JSON NOT NULL,

    INDEX(cart_item_id),
    FOREIGN KEY(order_id) REFERENCES showcase.product_orders(id),
    FOREIGN KEY(event_id) REFERENCES showcase.events(id),
    CHECK(product_quantity BETWEEN 1 AND 99), CHECK(unit_price >= 0), CHECK(product_id > 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS showcase.membership_order_items (
    id                   INT AUTO_INCREMENT PRIMARY KEY,
    order_id             CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    membership_price_id  INT NOT NULL,
    product_role         VARCHAR(64) NULL,
    cart_item_id         INT NOT NULL,
    cart_item_version    INT NOT NULL,
    product_quantity     INT NOT NULL DEFAULT 1,
    unit_price           DECIMAL(19,2) NOT NULL,
    product_snapshot     JSON NOT NULL,

    INDEX(cart_item_id),
    FOREIGN KEY(order_id) REFERENCES showcase.product_orders(id),
    FOREIGN KEY(membership_price_id) REFERENCES showcase.membership_prices(id),
    CHECK(product_quantity = 1), CHECK(unit_price >= 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS showcase.order_reservations (
    order_id             CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, 
	product_id           INT NULL,
    quantity             INT NOT NULL, 
	state                VARCHAR(16) NOT NULL DEFAULT 'active',

    INDEX(product_id,state), CHECK(quantity > 0),
    CHECK(state IN ('active','consumed','released')),
    FOREIGN KEY(order_id) REFERENCES showcase.product_orders(id), FOREIGN KEY(product_id) REFERENCES showcase.member_products(id),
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

CREATE TABLE IF NOT EXISTS showcase.coupon_redemptions (
    order_id             CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY, 
	coupon_id            INT NOT NULL, 
	account_id           INT NOT NULL,
    state                VARCHAR(16) NOT NULL DEFAULT 'reserved', 

	INDEX(coupon_id,state,account_id),
    CHECK(state IN ('reserved','consumed','released')),
    FOREIGN KEY(order_id) REFERENCES showcase.product_orders(id), FOREIGN KEY(coupon_id) REFERENCES showcase.discount_coupons(id),
    FOREIGN KEY(account_id) REFERENCES showcase.accounts(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS showcase.order_payments (
    id                   VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    order_id             CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL, 
	event_type           VARCHAR(100) NOT NULL,
    processed            BOOLEAN NOT NULL DEFAULT FALSE, 
	received_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY(order_id) REFERENCES showcase.product_orders(id)
) ENGINE=InnoDB;

/*
showcase Password Reset
*/

CREATE TABLE IF NOT EXISTS showcase.password_reset (
	id                   INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
	account_email        VARCHAR(128) NOT NULL,
	old_account_password VARCHAR(256),
	reset_code           INT NOT NULL,
	expiry_date          DATETIME DEFAULT (DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 15 MINUTE)) NOT NULL,
	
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

INSERT IGNORE INTO showcase.order_settings(id) VALUES(1);