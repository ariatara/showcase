-- Apply once after migration 032. Existing password hashes are unchanged.
ALTER TABLE showcase.accounts MODIFY account_password VARCHAR(256) NULL;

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
