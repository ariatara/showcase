-- Apply after migration 030. Seed the current menu only once; never reset edits.
CREATE TABLE IF NOT EXISTS showcase.main_menu_state (
	id                   TINYINT UNSIGNED NOT NULL PRIMARY KEY,
	version              INT UNSIGNED NOT NULL DEFAULT 1,
	defaults_seeded      BOOLEAN NOT NULL DEFAULT FALSE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS showcase.main_menu_items (
	id                   INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
	title                VARCHAR(128) NOT NULL,
	display_order        SMALLINT UNSIGNED NOT NULL,
	CONSTRAINT unq_main_menu_items_order UNIQUE (display_order)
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

START TRANSACTION;

INSERT IGNORE INTO showcase.main_menu_state (id, version, defaults_seeded)
VALUES (1, 1, FALSE);

INSERT INTO showcase.main_menu_items (id, title, display_order)
SELECT seed.id, seed.title, seed.menu_order
FROM (
	SELECT 1 AS id, 'Charter' AS title, 0 AS menu_order
	UNION ALL SELECT 2, 'Membership', 1
	UNION ALL SELECT 3, 'Events', 2
	UNION ALL SELECT 4, 'Youth of Uttoron (YOU)', 3
	UNION ALL SELECT 5, 'Resources', 4
	UNION ALL SELECT 6, 'Fund Raising', 5
	UNION ALL SELECT 7, 'About Us', 6
) AS seed
JOIN showcase.main_menu_state AS state
	ON state.id = 1 AND state.defaults_seeded = FALSE;

INSERT INTO showcase.main_menu_children (id, parent_id, label, page_id, display_order)
SELECT seed.id, seed.parent_id, seed.label, NULL, seed.child_order
FROM (
	SELECT 1 AS id, 2 AS parent_id, 'Membership Benefits' AS label, 0 AS child_order
	UNION ALL SELECT 2, 2, 'Become A Member', 1
	UNION ALL SELECT 3, 2, 'Membership Agreement', 2
	UNION ALL SELECT 4, 2, 'Membership FAQ', 3
	UNION ALL SELECT 5, 3, 'Event Calendar', 0
	UNION ALL SELECT 6, 3, 'Summer Picnic', 1
	UNION ALL SELECT 7, 3, 'Event FAQ', 2
	UNION ALL SELECT 8, 4, 'Event Calendar', 0
	UNION ALL SELECT 9, 4, 'Bangla School', 1
	UNION ALL SELECT 10, 4, 'Submit Program Ideas', 2
	UNION ALL SELECT 11, 4, 'YOU FAQ', 3
	UNION ALL SELECT 12, 5, 'New To Seattle', 0
	UNION ALL SELECT 13, 5, 'Publications', 1
	UNION ALL SELECT 14, 5, 'Cultural Program Policy', 2
	UNION ALL SELECT 15, 5, 'Communication FAQ', 3
	UNION ALL SELECT 16, 6, 'Sponsor Events', 0
	UNION ALL SELECT 17, 6, 'Donate to Uttoron', 1
	UNION ALL SELECT 18, 7, 'Contact Us', 0
	UNION ALL SELECT 19, 7, 'Organization', 1
	UNION ALL SELECT 20, 7, 'Constitution', 2
	UNION ALL SELECT 21, 7, 'By-Laws', 3
	UNION ALL SELECT 22, 7, 'Amendments', 4
	UNION ALL SELECT 23, 7, 'Past Executive Committees', 5
) AS seed
JOIN showcase.main_menu_state AS state
	ON state.id = 1 AND state.defaults_seeded = FALSE;

UPDATE showcase.main_menu_state
SET defaults_seeded = TRUE
WHERE id = 1 AND defaults_seeded = FALSE;

COMMIT;
