import { withTransaction, query } from '../src/db.js';
import { tierForRating } from '../src/user.js';
import { getActiveMatch, markMatchCompleted } from '../src/socket/matchmaking.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value) {
  return typeof value === 'string' && UUID_REGEX.test(value);
}

/**
 * Standard Elo calculation (K = 48 so equal-rating win gives +24 Elo).
 */
export function calculateEloDelta(playerRating, opponentRating, won = true) {
  const k = 48;
  const expected = 1 / (1 + Math.pow(10, (opponentRating - playerRating) / 400));
  if (won) {
    return Math.max(8, Math.round(k * (1 - expected)));
  }
  return -Math.max(8, Math.round(k * expected));
}

function difficultyRewards(difficulty) {
  switch (difficulty) {
    case 'Hard':
      return { xp: 150, coins: 40, practiceElo: 8 };
    case 'Medium':
      return { xp: 100, coins: 25, practiceElo: 5 };
    case 'Easy':
    default:
      return { xp: 50, coins: 15, practiceElo: 3 };
  }
}

function computeBadges(existingBadges, stats) {
  const badges = new Set(Array.isArray(existingBadges) ? existingBadges : []);
  if (stats.solvedCount >= 1) badges.add('First Solve');
  if (stats.solvedCount >= 5) badges.add('Edge Case Hunter');
  if (stats.solvedCount >= 10) badges.add('Algorithm Architect');
  if (stats.wins >= 1) badges.add('First Blood');
  if (stats.currentStreak >= 3) badges.add('Hot Streak (3+)');
  if (stats.currentStreak >= 5) badges.add('Unstoppable (5+)');
  if (stats.rating >= 1700) badges.add('Specialist');
  if (stats.rating >= 2200) badges.add('Master');
  if (stats.rating >= 2400) badges.add('Grandmaster');
  return [...badges];
}

function formatDuration(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

/**
 * Record a submission in PostgreSQL (both accepted and failed) and, on Accepted,
 * compute & persist Elo rating changes, streaks, solved status, coins, XP, badges,
 * and broadcast Socket.IO match completion for active 1v1 rooms.
 */
export async function processSubmissionOutcome({
  matchId,
  userId,
  problem,
  language,
  code,
  evaluation,
}) {
  const isPractice = !matchId || String(matchId).startsWith('practice_');
  const activeMatch = !isPractice ? getActiveMatch(matchId) : null;
  const isAccepted = evaluation.status === 'Accepted';

  // Determine opponent if in a 1v1 match
  const opponent = activeMatch?.players?.find((p) => {
    if (userId && p.id) return p.id !== userId;
    return true;
  }) || null;

  const baseDiff = difficultyRewards(problem.difficulty);
  const durationSeconds = activeMatch?.startedAt
    ? Math.max(1, Math.round((Date.now() - activeMatch.startedAt) / 1000))
    : 180;

  let rewardSummary = {
    eloDelta: isAccepted ? (isPractice ? baseDiff.practiceElo : 24) : 0,
    loserEloDelta: isAccepted && !isPractice ? -18 : 0,
    newElo: null,
    loserNewElo: null,
    streak: null,
    bestStreak: null,
    wins: null,
    losses: null,
    totalBattles: null,
    solvedCount: null,
    coinsEarned: isAccepted ? baseDiff.coins : 0,
    xpEarned: isAccepted ? baseDiff.xp : 0,
    newlySolved: false,
    badges: [],
    winnerId: userId || null,
    winnerUsername: null,
    loserId: opponent?.id || null,
    loserUsername: opponent?.username || null,
    opponentRating: opponent?.rating || 1825,
    durationSeconds,
    duration: formatDuration(durationSeconds),
  };

  // Attempt DB persistence if userId is a valid UUID and DB is reachable
  if (isUuid(userId)) {
    try {
      const dbResult = await withTransaction(async (db) => {
        // Ensure problem row exists if DB wasn't seeded yet (or skip FK errors safely)
        const probCheck = await db.query('SELECT id FROM problems WHERE id = $1', [problem.id]);
        if (probCheck.rows.length === 0) {
          throw new Error(`Problem ${problem.id} not yet seeded in PostgreSQL`);
        }

        const userRes = await db.query(
          `SELECT u.id, u.username, s.rating, s.wins, s.losses, s.draws,
                  s.current_streak, s.best_streak, s.virtual_coins,
                  COALESCE(s.solved_count, 0) AS solved_count,
                  COALESCE(s.xp, 0) AS xp,
                  COALESCE(s.badges, '[]'::jsonb) AS badges
             FROM users u
             JOIN user_stats s ON s.user_id = u.id
            WHERE u.id = $1
            FOR UPDATE`,
          [userId]
        );
        if (userRes.rows.length === 0) {
          throw new Error(`User ${userId} not found in database`);
        }
        const winnerRow = userRes.rows[0];

        // Load opponent row if UUID
        let loserRow = null;
        if (!isPractice && isUuid(opponent?.id)) {
          const oppRes = await db.query(
            `SELECT u.id, u.username, s.rating, s.wins, s.losses, s.draws,
                    s.current_streak, s.best_streak
               FROM users u
               JOIN user_stats s ON s.user_id = u.id
              WHERE u.id = $1
              FOR UPDATE`,
            [opponent.id]
          );
          loserRow = oppRes.rows[0] || null;
        }

        // Ensure active match exists in DB before inserting submission FK
        let dbMatchId = null;
        if (matchId) {
          const matchCheck = await db.query('SELECT id, status FROM matches WHERE id = $1', [matchId]);
          if (matchCheck.rows.length === 0) {
            await db.query(
              `INSERT INTO matches (id, mode, problem_id, difficulty, language, status)
               VALUES ($1, $2, $3, $4, $5, $6)
               ON CONFLICT (id) DO NOTHING`,
              [matchId, isPractice ? 'practice' : 'battle', problem.id, problem.difficulty, language, 'active']
            );
          }
          dbMatchId = matchId;
        }

        // 1. Insert submission record
        const subInsert = await db.query(
          `INSERT INTO submissions (
            user_id, problem_id, match_id, language, code, status,
            passed_count, total_count, runtime_ms, memory_kb
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
          RETURNING id`,
          [
            userId,
            problem.id,
            dbMatchId,
            language,
            code,
            evaluation.status,
            evaluation.passedCount,
            evaluation.totalCount,
            evaluation.runtimeMs || 0,
            evaluation.memoryKb || 0,
          ]
        );
        const submissionId = subInsert.rows[0].id;

        for (const cr of evaluation.caseResults) {
          if (cr.testCaseDbId) {
            await db.query(
              `INSERT INTO submission_case_results (submission_id, test_case_id, status, runtime_ms, memory_kb)
               VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (submission_id, test_case_id) DO NOTHING`,
              [submissionId, cr.testCaseDbId, cr.status, cr.runtimeMs || 0, cr.memoryKb || 0]
            );
          }
        }

        if (!isAccepted) {
          return {
            ...rewardSummary,
            newElo: winnerRow.rating,
            streak: winnerRow.current_streak,
            bestStreak: winnerRow.best_streak,
            wins: winnerRow.wins,
            losses: winnerRow.losses,
            totalBattles: winnerRow.wins + winnerRow.losses + winnerRow.draws,
            solvedCount: winnerRow.solved_count,
            badges: winnerRow.badges,
            winnerUsername: winnerRow.username,
          };
        }

        // 2. Mark problem solved
        const solvedInsert = await db.query(
          `INSERT INTO solved_problems (user_id, problem_id)
           VALUES ($1, $2)
           ON CONFLICT (user_id, problem_id) DO NOTHING
           RETURNING problem_id`,
          [userId, problem.id]
        );
        const newlySolved = solvedInsert.rows.length > 0;
        const newSolvedCount = winnerRow.solved_count + (newlySolved ? 1 : 0);

        // 3. Calculate Elo delta & streak updates
        const oppRating = loserRow ? loserRow.rating : (opponent?.rating || winnerRow.rating);
        const eloDelta = isPractice
          ? (newlySolved ? baseDiff.practiceElo : 0)
          : calculateEloDelta(winnerRow.rating, oppRating, true);
        const loserEloDelta = !isPractice
          ? calculateEloDelta(oppRating, winnerRow.rating, false)
          : 0;

        const newElo = Math.max(0, winnerRow.rating + eloDelta);
        const loserNewElo = loserRow ? Math.max(0, loserRow.rating + loserEloDelta) : Math.max(0, oppRating + loserEloDelta);

        const newWins = isPractice ? winnerRow.wins : winnerRow.wins + 1;
        const newStreak = winnerRow.current_streak + 1;
        const newBestStreak = Math.max(winnerRow.best_streak, newStreak);
        const newCoins = winnerRow.virtual_coins + baseDiff.coins;
        const newXp = winnerRow.xp + baseDiff.xp;
        const updatedBadges = computeBadges(winnerRow.badges, {
          solvedCount: newSolvedCount,
          wins: newWins,
          currentStreak: newStreak,
          rating: newElo,
        });

        await db.query(
          `UPDATE user_stats
              SET rating = $2,
                  wins = $3,
                  current_streak = $4,
                  best_streak = $5,
                  virtual_coins = $6,
                  solved_count = $7,
                  xp = $8,
                  badges = $9::jsonb,
                  last_active_date = CURRENT_DATE
            WHERE user_id = $1`,
          [
            userId,
            newElo,
            newWins,
            newStreak,
            newBestStreak,
            newCoins,
            newSolvedCount,
            newXp,
            JSON.stringify(updatedBadges),
          ]
        );

        if (eloDelta !== 0 || !isPractice) {
          await db.query(
            `INSERT INTO rating_history (user_id, match_id, rating_after, delta)
             VALUES ($1, $2, $3, $4)`,
            [userId, dbMatchId, newElo, eloDelta]
          );
        }

        await db.query(
          `INSERT INTO daily_activity (user_id, day, problems_solved, battles_played, rating_delta)
           VALUES ($1, CURRENT_DATE, $2, $3, $4)
           ON CONFLICT (user_id, day) DO UPDATE SET
             problems_solved = daily_activity.problems_solved + EXCLUDED.problems_solved,
             battles_played = daily_activity.battles_played + EXCLUDED.battles_played,
             rating_delta = daily_activity.rating_delta + EXCLUDED.rating_delta`,
          [userId, newlySolved ? 1 : 0, isPractice ? 0 : 1, eloDelta]
        );

        // Update loser stats in 1v1 match
        if (loserRow) {
          await db.query(
            `UPDATE user_stats
                SET rating = $2,
                    losses = losses + 1,
                    current_streak = 0,
                    last_active_date = CURRENT_DATE
              WHERE user_id = $1`,
            [loserRow.id, loserNewElo]
          );

          await db.query(
            `INSERT INTO rating_history (user_id, match_id, rating_after, delta)
             VALUES ($1, $2, $3, $4)`,
            [loserRow.id, dbMatchId, loserNewElo, loserEloDelta]
          );

          await db.query(
            `INSERT INTO daily_activity (user_id, day, problems_solved, battles_played, rating_delta)
             VALUES ($1, CURRENT_DATE, 0, 1, $2)
             ON CONFLICT (user_id, day) DO UPDATE SET
               battles_played = daily_activity.battles_played + 1,
               rating_delta = daily_activity.rating_delta + EXCLUDED.rating_delta`,
            [loserRow.id, loserEloDelta]
          );
        }

        // Complete match record in DB
        if (dbMatchId) {
          await db.query(
            `UPDATE matches SET status = 'finished', ended_at = now() WHERE id = $1`,
            [dbMatchId]
          );

          await db.query(
            `INSERT INTO match_participants (match_id, user_id, rating_before, rating_after, result, best_passed, total_tests, finished_at)
             VALUES ($1, $2, $3, $4, 'win', $5, $6, now())
             ON CONFLICT (match_id, user_id) DO UPDATE SET
               rating_after = EXCLUDED.rating_after,
               result = 'win',
               best_passed = EXCLUDED.best_passed,
               total_tests = EXCLUDED.total_tests,
               finished_at = now()`,
            [dbMatchId, userId, winnerRow.rating, newElo, evaluation.passedCount, evaluation.totalCount]
          );

          if (loserRow) {
            await db.query(
              `INSERT INTO match_participants (match_id, user_id, rating_before, rating_after, result, best_passed, total_tests, finished_at)
               VALUES ($1, $2, $3, $4, 'loss', 0, $5, now())
               ON CONFLICT (match_id, user_id) DO UPDATE SET
                 rating_after = EXCLUDED.rating_after,
                 result = 'loss',
                 finished_at = now()`,
              [dbMatchId, loserRow.id, loserRow.rating, loserNewElo, evaluation.totalCount]
            );
          }

          await db.query(
            `INSERT INTO match_results (match_id, winner_id, outcome, duration_seconds)
             VALUES ($1, $2, 'solved', $3)
             ON CONFLICT (match_id) DO NOTHING`,
            [dbMatchId, userId, durationSeconds]
          );
        }

        return {
          eloDelta,
          loserEloDelta,
          newElo,
          loserNewElo,
          tier: tierForRating(newElo),
          streak: newStreak,
          bestStreak: newBestStreak,
          wins: newWins,
          losses: winnerRow.losses,
          totalBattles: newWins + winnerRow.losses + winnerRow.draws,
          solvedCount: newSolvedCount,
          coinsEarned: baseDiff.coins,
          xpEarned: baseDiff.xp,
          newlySolved,
          badges: updatedBadges,
          winnerId: userId,
          winnerUsername: winnerRow.username,
          loserId: loserRow?.id || opponent?.id || null,
          loserUsername: loserRow?.username || opponent?.username || null,
          opponentRating: oppRating,
          durationSeconds,
          duration: formatDuration(durationSeconds),
        };
      });

      rewardSummary = dbResult;
    } catch (err) {
      console.warn(`[rewards] DB persistence skipped/fallback: ${err.message}`);
    }
  }

  // Emit real-time Socket.IO match-completion event if in an active 1v1 match
  if (isAccepted && !isPractice && matchId) {
    const completionPayload = {
      matchId,
      winnerId: rewardSummary.winnerId,
      winnerUsername: rewardSummary.winnerUsername,
      loserId: rewardSummary.loserId,
      loserUsername: rewardSummary.loserUsername,
      eloDelta: rewardSummary.eloDelta,
      loserEloDelta: rewardSummary.loserEloDelta,
      newElo: rewardSummary.newElo,
      loserNewElo: rewardSummary.loserNewElo,
      opponentRating: rewardSummary.opponentRating,
      streak: rewardSummary.streak,
      runtime: evaluation.runtime,
      memory: evaluation.memory,
      testCasesPassed: evaluation.testCasesPassed,
      passedTests: evaluation.passedCount,
      totalTests: evaluation.totalCount,
      coinsEarned: rewardSummary.coinsEarned,
      xpEarned: rewardSummary.xpEarned,
      problemId: problem.id,
      problemTitle: problem.title,
      duration: rewardSummary.duration,
    };
    markMatchCompleted(matchId, completionPayload);
  }

  return rewardSummary;
}
