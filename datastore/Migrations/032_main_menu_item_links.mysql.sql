-- Apply once after 031, before deploying top-level menu links.
ALTER TABLE showcase.main_menu_items
	ADD COLUMN page_id INT NULL,
	ADD COLUMN page_title_snapshot VARCHAR(64) NULL,
	ADD INDEX idx_main_menu_items_page (page_id),
	ADD CONSTRAINT fk_main_menu_items_page FOREIGN KEY (page_id)
		REFERENCES showcase.pages (id) ON DELETE SET NULL;
