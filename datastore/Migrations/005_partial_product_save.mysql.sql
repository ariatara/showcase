-- Apply once after 004. Back up first; MySQL DDL implicitly commits.
-- Missing fields are drafts, never purchasable products. Existing rows and IDs are retained.
ALTER TABLE showcase.member_products
    MODIFY name VARCHAR(512) NULL,
    MODIFY type VARCHAR(256) NULL,
    MODIFY target VARCHAR(128) NULL,
    MODIFY price DECIMAL(12,2) NULL,
    MODIFY inventory INT NULL,
    MODIFY event_date DATE NULL,
    ADD COLUMN is_draft BOOLEAN GENERATED ALWAYS AS (
        NULLIF(TRIM(name), '') IS NULL OR NULLIF(TRIM(type), '') IS NULL OR
        NULLIF(TRIM(target), '') IS NULL OR price IS NULL OR inventory IS NULL OR event_date IS NULL
    ) STORED;

ALTER TABLE showcase.non_member_products
    MODIFY name VARCHAR(512) NULL,
    MODIFY type VARCHAR(256) NULL,
    MODIFY price DECIMAL(12,2) NULL,
    MODIFY inventory INT NULL,
    MODIFY event_date DATE NULL,
    ADD COLUMN is_draft BOOLEAN GENERATED ALWAYS AS (
        NULLIF(TRIM(name), '') IS NULL OR NULLIF(TRIM(type), '') IS NULL OR
        price IS NULL OR inventory IS NULL OR event_date IS NULL
    ) STORED;
