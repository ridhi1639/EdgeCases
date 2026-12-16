-- Add reward tracking columns (solved_count, xp, badges) to user_stats
ALTER TABLE user_stats
  ADD COLUMN IF NOT EXISTS solved_count INTEGER NOT NULL DEFAULT 0 CHECK (solved_count >= 0),
  ADD COLUMN IF NOT EXISTS xp INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0),
  ADD COLUMN IF NOT EXISTS badges JSONB NOT NULL DEFAULT '[]';
