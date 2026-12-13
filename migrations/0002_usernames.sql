-- Login by username (e.g. "Admin") instead of email
ALTER TABLE users ADD COLUMN username TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users (username COLLATE NOCASE);
UPDATE users SET username = 'Admin' WHERE id = 'usr_owner' AND username IS NULL;
