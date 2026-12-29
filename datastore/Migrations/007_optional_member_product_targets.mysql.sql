-- Apply once after 006. Back up first; MySQL DDL implicitly commits.
-- A NULL target means no membership-category restriction, not an unfinished product.
ALTER TABLE showcase.member_products
    MODIFY COLUMN is_draft BOOLEAN GENERATED ALWAYS AS (
        NULLIF(TRIM(name), '') IS NULL OR NULLIF(TRIM(type), '') IS NULL OR
        price IS NULL OR inventory IS NULL OR event_date IS NULL
    ) STORED;
