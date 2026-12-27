ALTER TABLE users ADD COLUMN email_verified_at TEXT;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS email_verification_codes (
  email TEXT PRIMARY KEY NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
