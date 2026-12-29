-- Apply once after 009, after a verified backup and restored-copy rehearsal.
ALTER TABLE showcase.members
    DROP CHECK chk_member_status,
    RENAME COLUMN member_status TO membership_status,
    ADD CONSTRAINT chk_membership_status CHECK(membership_status IN ('active','inactive'));
