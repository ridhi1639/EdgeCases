import { Router } from 'express';
import { z } from 'zod';
import { optionalAuth } from '../auth.js';
import { isDatabaseConfigured } from '../config.js';
import { HttpError } from '../errors.js';
import { executeCode } from '../../services/compiler.js';
import { runSampleTests, evaluateFullSubmission } from '../../services/testRunner.js';
import { processSubmissionOutcome } from '../../services/rewards.js';

const router = Router();

const executeSchema = z.object({
  language: z.string().trim().min(1, 'Language is required.'),
  code: z.string().min(1, 'Code is required.').max(65536),
  stdin: z.string().max(65536).optional().default(''),
});

const runSchema = z.object({
  problemId: z.string().trim().min(1, 'problemId is required.'),
  language: z.string().trim().min(1, 'Language is required.'),
  code: z.string().min(1, 'Code is required.').max(65536),
});

const submitSchema = z.object({
  matchId: z.string().trim().optional().nullable(),
  userId: z.string().trim().optional().nullable(),
  problemId: z.string().trim().min(1, 'problemId is required.'),
  language: z.string().trim().min(1, 'Language is required.'),
  code: z.string().min(1, 'Code is required.').max(65536),
});

// POST /api/execute — Direct sandboxed code execution
router.post('/execute', async (req, res, next) => {
  try {
    const { language, code, stdin } = executeSchema.parse(req.body);
    try {
      const result = await executeCode({ language, code, stdin });
      return res.json({
        stdout: result.stdout,
        stderr: result.stderr,
        runtime: result.runtime,
        memory: result.memory,
        status: result.status,
      });
    } catch (execErr) {
      if (execErr instanceof HttpError) throw execErr;
      console.error('[judge] /execute error:', execErr);
      return res.json({
        stdout: '',
        stderr: execErr?.message || 'Execution failed.',
        runtime: '0 ms',
        memory: '0.0 MB',
        status: 'Runtime Error',
      });
    }
  } catch (err) {
    next(err);
  }
});

// POST /api/run — Run visible sample test cases (Cases 1-3)
router.post('/run', async (req, res, next) => {
  try {
    const { problemId, language, code } = runSchema.parse(req.body);
    try {
      const result = await runSampleTests({ problemId, language, code });
      return res.json(result);
    } catch (runErr) {
      if (runErr instanceof HttpError) throw runErr;
      console.error('[judge] /run execution fallback:', runErr);
      return res.json({
        allPassed: false,
        status: 'Runtime Error',
        passedCount: 0,
        totalCount: 0,
        runtime: '0 ms',
        memory: '0.0 MB',
        stdout: '',
        stderr: runErr?.message || 'Runner execution failed.',
        results: [],
      });
    }
  } catch (err) {
    next(err);
  }
});

// POST /api/submit — Full judge evaluation (sample + hidden) & player rewards
router.post('/submit', optionalAuth, async (req, res, next) => {
  try {
    const parsed = submitSchema.parse(req.body);
    const effectiveUserId = req.userId || parsed.userId || null;

    let evaluation;
    try {
      evaluation = await evaluateFullSubmission({
        problemId: parsed.problemId,
        language: parsed.language,
        code: parsed.code,
      });
    } catch (evalErr) {
      if (evalErr instanceof HttpError) throw evalErr;
      console.error('[judge] /submit evaluation fallback:', evalErr);
      return res.json({
        status: 'Runtime Error',
        passedCount: 0,
        totalCount: 0,
        passedTests: 0,
        totalTests: 0,
        testCasesPassed: '0/0 test cases passed',
        runtime: '0 ms',
        memory: '0.0 MB',
        stderr: evalErr?.message || 'Judge evaluation failed.',
        failedCase: null,
        summary: 'Judge encountered an error while evaluating your submission.',
        outcome: null,
        ratingDelta: 0,
        eloDelta: 0,
        coinsEarned: 0,
        xpEarned: 0,
        dbPersisted: false,
      });
    }

    let rewards;
    try {
      rewards = await processSubmissionOutcome({
        matchId: parsed.matchId,
        userId: isDatabaseConfigured ? effectiveUserId : null,
        problem: evaluation.problem,
        language: evaluation.language,
        code: parsed.code,
        evaluation,
      });
    } catch (rewardErr) {
      console.warn('[judge] Rewards fallback:', rewardErr.message);
      const isAccepted = evaluation.status === 'Accepted';
      rewards = {
        eloDelta: isAccepted ? 24 : 0,
        loserEloDelta: isAccepted ? -18 : 0,
        newElo: null,
        loserNewElo: null,
        tier: null,
        streak: null,
        bestStreak: null,
        wins: null,
        losses: null,
        totalBattles: null,
        solvedCount: null,
        coinsEarned: isAccepted ? 25 : 0,
        xpEarned: isAccepted ? 100 : 0,
        newlySolved: false,
        badges: [],
        duration: '00:00',
        opponentRating: 1825,
        loserUsername: null,
      };
    }

    const isAccepted = evaluation.status === 'Accepted';

    res.json({
      status: evaluation.status,
      passedCount: evaluation.passedCount,
      totalCount: evaluation.totalCount,
      passedTests: evaluation.passedCount,
      totalTests: evaluation.totalCount,
      testCasesPassed: evaluation.testCasesPassed,
      runtime: evaluation.runtime,
      memory: evaluation.memory,
      stderr: evaluation.stderr,
      failedCase: evaluation.failedCase,
      summary: isAccepted
        ? `Passed ${evaluation.testCasesPassed} including all hidden edge cases.`
        : `Stopped at Case ${evaluation.failedCase?.caseNumber || 1}: ${evaluation.status} (${evaluation.testCasesPassed}).`,
      outcome: isAccepted ? 'victory' : null,
      ratingDelta: rewards.eloDelta,
      eloDelta: rewards.eloDelta,
      newElo: rewards.newElo,
      tier: rewards.tier,
      streak: rewards.streak,
      bestStreak: rewards.bestStreak,
      wins: rewards.wins,
      losses: rewards.losses,
      totalBattles: rewards.totalBattles,
      solvedCount: rewards.solvedCount,
      coinsEarned: rewards.coinsEarned,
      xpEarned: rewards.xpEarned,
      newlySolved: rewards.newlySolved,
      badges: rewards.badges,
      duration: rewards.duration,
      problemId: evaluation.problem.id,
      problemTitle: evaluation.problem.title,
      opponentRating: rewards.opponentRating,
      loserUsername: rewards.loserUsername,
      loserEloDelta: rewards.loserEloDelta,
      loserNewElo: rewards.loserNewElo,
      dbPersisted: isDatabaseConfigured,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
