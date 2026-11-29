-- Web sign-in moves from Notion OAuth to an external identity provider (WorkOS AuthKit).
-- A user's auth_subject is the provider's user id ("user_..."), or "dev:<bot id>" for local dev login.
-- Existing Notion-derived values never match a WorkOS id; an operator links accounts explicitly
-- (scripts/link-account.py). Renaming keeps NOT NULL UNIQUE without rebuilding users: dropping that
-- table would run its ON DELETE CASCADE actions against every user's data.
ALTER TABLE users RENAME COLUMN notion_user_id TO auth_subject;
-- The provider's session id, so signing out can also end the provider session.
ALTER TABLE sessions ADD COLUMN auth_session_id TEXT;
