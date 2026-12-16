import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { optionalAuth } from '../auth.js';
import { tierForRating } from '../user.js';
import { isUuid, calculateEloDelta } from '../../services/rewards.js';
import { getActiveMatch, markMatchCompleted } from '../socket/matchmaking.js';
import {
  MOCK_LEADERBOARD,
  MOCK_BATTLES_HISTORY,
  MOCK_RATING_TIMELINE,
} from '../../../client/src/services/mockData.js';

const router = Router();

function formatRelativeDate(dateValue) {
  if (!dateValue) return 'Recently';
  const d = new Date(dateValue);
  const diffDays = Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return `Today, ${d.toTimeString().slice(0, 5)}`;
  if (diffDays === 1) return 'Yesterday';
  return `${diffDays} days ago`;
}

function formatDuration(seconds) {
  if (seconds === null || seconds === undefined) return '05:00';
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

// GET /api/leaderboard
router.get('/leaderboard', optionalAuth, async (req, res) => {
  try {
    const { timeframe = 'all-time' } = req.query;
    const { rows } = await query(
      `SELECT u.id, u.username, s.rating, s.wins, s.losses, s.draws, s.current_streak
         FROM users u
         JOIN user_stats s ON s.user_id = u.id
        ORDER BY s.rating DESC, s.wins DESC
        LIMIT 50`
    );

    if (rows.length === 0) {
      return res.json(MOCK_LEADERBOARD);
    }

    const leaderboard = rows.map((r, idx) => {
      const total = r.wins + r.losses + r.draws;
      return {
        rank: idx + 1,
        id: r.id,
        username: r.username,
        rating: r.rating,
        wins: r.wins,
        losses: r.losses,
        streak: r.current_streak,
        winRate: total ? `${((r.wins / total) * 100).toFixed(1)}%` : '0%',
        avatar: r.username.slice(0, 2).toUpperCase(),
        tier: tierForRating(r.rating),
        isCurrentUser: req.userId ? r.id === req.userId : false,
        timeframe,
      };
    });

    res.json(leaderboard);
  } catch (err) {
    console.warn('[stats] Leaderboard DB fallback:', err.message);
    res.json(MOCK_LEADERBOARD);
  }
});

// GET /api/matches/recent
router.get('/matches/recent', optionalAuth, async (req, res) => {
  const userId = req.userId || req.query.userId;
  if (!isUuid(userId)) {
    return res.json(MOCK_BATTLES_HISTORY);
  }

  try {
    const { rows } = await query(
      `SELECT m.id, m.problem_id AS "problemId", m.started_at AS "startedAt",
              p.title AS "problemTitle",
              mp.rating_before AS "ratingBefore", mp.rating_after AS "ratingAfter",
              mp.result,
              mr.duration_seconds AS "durationSeconds",
              opp_u.username AS opponent,
              opp_mp.rating_before AS "opponentRating"
         FROM match_participants mp
         JOIN matches m ON m.id = mp.match_id
         JOIN problems p ON p.id = m.problem_id
         LEFT JOIN match_results mr ON mr.match_id = m.id
         LEFT JOIN match_participants opp_mp ON opp_mp.match_id = m.id AND opp_mp.user_id <> mp.user_id
         LEFT JOIN users opp_u ON opp_u.id = opp_mp.user_id
        WHERE mp.user_id = $1
          AND m.mode = 'battle'
          AND mp.result IS NOT NULL
        ORDER BY m.started_at DESC
        LIMIT 20`,
      [userId]
    );

    if (rows.length === 0) {
      return res.json([]);
    }

    const formatted = rows.map((r) => {
      const delta = (r.ratingAfter ?? r.ratingBefore) - r.ratingBefore;
      return {
        id: r.id,
        opponent: r.opponent || 'arena_bot',
        opponentRating: r.opponentRating || 1400,
        problemId: r.problemId,
        problemTitle: r.problemTitle,
        result: r.result,
        ratingDelta: `${delta >= 0 ? '+' : ''}${delta}`,
        duration: formatDuration(r.durationSeconds),
        date: formatRelativeDate(r.startedAt),
      };
    });

    res.json(formatted);
  } catch (err) {
    console.warn('[stats] Recent matches DB fallback:', err.message);
    res.json(MOCK_BATTLES_HISTORY);
  }
});

// GET /api/matches/rating-history
router.get('/matches/rating-history', optionalAuth, async (req, res) => {
  const userId = req.userId || req.query.userId;
  if (!isUuid(userId)) {
    return res.json(MOCK_RATING_TIMELINE);
  }

  try {
    const { rows } = await query(
      `SELECT rating_after, delta, created_at
         FROM rating_history
        WHERE user_id = $1
        ORDER BY created_at ASC, id ASC
        LIMIT 20`,
      [userId]
    );

    if (rows.length === 0) {
      const statRes = await query('SELECT rating FROM user_stats WHERE user_id = $1', [userId]);
      const cur = statRes.rows[0]?.rating ?? 1400;
      return res.json([
        { match: 1, rating: cur },
        { match: 2, rating: cur },
      ]);
    }

    const timeline = rows.map((r, idx) => ({
      match: idx + 1,
      rating: r.rating_after,
      delta: r.delta,
    }));

    if (timeline.length === 1) {
      const first = timeline[0];
      const before = Math.max(0, first.rating - first.delta);
      return res.json([
        { match: 1, rating: before },
        { match: 2, rating: first.rating },
      ]);
    }

    res.json(timeline);
  } catch (err) {
    console.warn('[stats] Rating history DB fallback:', err.message);
    res.json(MOCK_RATING_TIMELINE);
  }
});

// POST /api/matches/:matchId/forfeit
router.post('/matches/:matchId/forfeit', optionalAuth, async (req, res, next) => {
  try {
    const { matchId } = req.params;
    const userId = req.userId || req.body?.userId || null;
    const isPractice = !matchId || String(matchId).startsWith('practice_');
    const activeMatch = !isPractice ? getActiveMatch(matchId) : null;

    const opponent = activeMatch?.players?.find((p) => (userId && p.id ? p.id !== userId : true)) || null;
    const durationSeconds = activeMatch?.startedAt
      ? Math.max(1, Math.round((Date.now() - activeMatch.startedAt) / 1000))
      : 60;

    let eloDelta = -18;
    let newElo = null;

    if (!isPractice && isUuid(userId)) {
      try {
        const result = await withTransaction(async (db) => {
          const loserRes = await db.query(
            `SELECT u.username, s.rating FROM users u JOIN user_stats s ON s.user_id = u.id WHERE u.id = $1 FOR UPDATE`,
            [userId]
          );
          if (loserRes.rows.length > 0) {
            const loserRating = loserRes.rows[0].rating;
            const oppRating = opponent?.rating || loserRating;
            const delta = calculateEloDelta(loserRating, oppRating, false);
            const updatedRating = Math.max(0, loserRating + delta);

            await db.query(
              `UPDATE user_stats SET rating = $2, losses = losses + 1, current_streak = 0, last_active_date = CURRENT_DATE WHERE user_id = $1`,
              [userId, updatedRating]
            );
            await db.query(
              `INSERT INTO rating_history (user_id, match_id, rating_after, delta) VALUES ($1, $2, $3, $4)`,
              [userId, matchId, updatedRating, delta]
            );
            await db.query(
              `UPDATE matches SET status = 'finished', ended_at = now() WHERE id = $1`,
              [matchId]
            );
            return { delta, updatedRating, username: loserRes.rows[0].username };
          }
          return null;
        });

        if (result) {
          eloDelta = result.delta;
          newElo = result.updatedRating;
        }
      } catch (err) {
        console.warn('[stats] Forfeit DB update skipped:', err.message);
      }
    }

    if (!isPractice && matchId) {
      markMatchCompleted(matchId, {
        matchId,
        winnerId: opponent?.id || null,
        winnerUsername: opponent?.username || 'Opponent',
        loserId: userId,
        loserEloDelta: eloDelta,
        eloDelta: Math.abs(eloDelta),
        loserNewElo: newElo,
        forfeit: true,
        duration: formatDuration(durationSeconds),
      });
    }

    res.json({ ok: true, matchId, eloDelta, newElo });
  } catch (err) {
    next(err);
  }
});

export default router;
