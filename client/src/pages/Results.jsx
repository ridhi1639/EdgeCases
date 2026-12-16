// Edge Cases — Battle Results Screen
import React from 'react';
import { useParams, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  Swords,
  LayoutDashboard,
  Flame,
  Code2,
} from 'lucide-react';
import Button from '../components/Button';
import '../styles/results.css';

export default function Results() {
  const { matchId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();

  const isPractice = location.state?.isPractice || String(matchId || '').startsWith('practice_');

  const matchState = location.state || {
    outcome: 'victory',
    verdict: 'Accepted',
    userRating: user?.rating || 1840,
    newElo: (user?.rating || 1840) + 24,
    ratingDelta: 24,
    opponentUsername: 'algo_rythm',
    opponentRating: 1825,
    opponentDelta: -18,
    streak: user?.streak ?? 1,
    runtime: '42 ms',
    memory: '15.1 MB',
    duration: '06:14',
    problemTitle: 'Longest Substring Without Repeating Characters',
    passedTests: 6,
    totalTests: 6,
    coinsEarned: 25,
    xpEarned: 100,
  };

  const isVictory = matchState.outcome === 'victory';
  const isDefeat = matchState.outcome === 'defeat';
  const isDraw = matchState.outcome === 'draw';

  const delta = Number(matchState.ratingDelta ?? 0);
  const updatedRating = matchState.newElo ?? Math.max(0, (matchState.userRating ?? user?.rating ?? 1400) + delta);
  const oppDelta = Number(matchState.opponentDelta ?? (delta > 0 ? -18 : delta < 0 ? 18 : 0));
  const oppUpdatedRating = Math.max(0, (matchState.opponentRating ?? 1800) + oppDelta);
  const updatedStreak = matchState.streak ?? (isVictory ? (user?.streak || 0) : 0);

  return (
    <div className="results-container">
      <div className="results-card">
        {/* Outcome Header Banner */}
        <div className="results-banner">
          <div
            className={`outcome-title ${
              isVictory ? 'victory' : isDefeat ? 'defeat' : 'draw'
            }`}
          >
            {isVictory ? (isPractice ? 'Accepted' : 'Victory') : isDefeat ? 'Defeat' : 'Draw'}
          </div>
          <p className="outcome-sub">
            {isVictory
              ? isPractice
                ? 'All sample and hidden edge cases passed.'
                : 'All edge cases passed ahead of your opponent.'
              : isDefeat
              ? matchState.forfeit
                ? 'Match forfeited.'
                : 'Opponent solved all edge cases first.'
              : 'Match concluded within time boundaries.'}
          </p>
        </div>

        {/* Head-to-Head Comparison */}
        <div className="results-players-grid" style={isPractice ? { gridTemplateColumns: '1fr' } : undefined}>
          {/* Player (You) */}
          <div className="result-player-box">
            <div className="result-avatar">
              {user?.username?.slice(0, 2).toUpperCase() || 'YOU'}
            </div>
            <div className="result-username">@{user?.username || 'you'}</div>
            <div className="result-rating-row">
              <span className="result-current-rating tabular-nums">
                {updatedRating}
              </span>
              <span
                className={`result-rating-delta tabular-nums ${
                  delta >= 0 ? 'positive' : 'negative'
                }`}
              >
                {delta >= 0 ? `+${delta} Elo` : `${delta} Elo`}
              </span>
            </div>
          </div>

          {!isPractice && (
            <>
              <div className="result-vs-divider">VS</div>

              <div className="result-player-box">
                <div className="result-avatar">
                  {(matchState.opponentUsername || 'OP').slice(0, 2).toUpperCase()}
                </div>
                <div className="result-username">@{matchState.opponentUsername || 'opponent'}</div>
                <div className="result-rating-row">
                  <span className="result-current-rating tabular-nums">
                    {oppUpdatedRating}
                  </span>
                  <span
                    className={`result-rating-delta tabular-nums ${
                      oppDelta >= 0 ? 'positive' : 'negative'
                    }`}
                  >
                    {oppDelta >= 0 ? `+${oppDelta} Elo` : `${oppDelta} Elo`}
                  </span>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Statistics Breakdown */}
        <div className="results-stats-list">
          <div className="stat-row-item">
            <span className="stat-row-label">Judge Verdict</span>
            <span
              className="stat-row-val"
              style={{ color: isVictory ? '#10B981' : isDefeat ? '#FF4D4D' : '#FFB340' }}
            >
              {matchState.verdict || (isVictory ? 'Accepted' : isDefeat ? 'Defeat' : 'Draw')}
            </span>
          </div>

          <div className="stat-row-item">
            <span className="stat-row-label">Problem</span>
            <span className="stat-row-val">{matchState.problemTitle || 'Coding Challenge'}</span>
          </div>

          {matchState.totalTests > 0 && (
            <div className="stat-row-item">
              <span className="stat-row-label">Test Cases Passed</span>
              <span className="stat-row-val tabular-nums">
                {matchState.passedTests ?? matchState.totalTests} / {matchState.totalTests}
              </span>
            </div>
          )}

          {matchState.runtime && (
            <div className="stat-row-item">
              <span className="stat-row-label">Execution Time</span>
              <span className="stat-row-val tabular-nums">
                {matchState.runtime}{matchState.memory ? ` • ${matchState.memory}` : ''}
              </span>
            </div>
          )}

          <div className="stat-row-item">
            <span className="stat-row-label">Battle Duration</span>
            <span className="stat-row-val tabular-nums">
              {matchState.duration || '06:14'}
            </span>
          </div>

          <div className="stat-row-item">
            <span className="stat-row-label">Updated Win Streak</span>
            <span className="stat-row-val tabular-nums" style={{ color: '#FFB340', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <Flame size={13} /> {updatedStreak} {updatedStreak === 1 ? 'win' : 'wins'}
            </span>
          </div>

          <div className="stat-row-item">
            <span className="stat-row-label">Rewards Earned</span>
            <span className="stat-row-val tabular-nums" style={{ color: '#EAB308' }}>
              +{matchState.coinsEarned ?? 0} Coins{matchState.xpEarned ? ` • +${matchState.xpEarned} XP` : ''}
            </span>
          </div>
        </div>

        {/* Action Buttons */}
        <div style={{ padding: '20px 24px', backgroundColor: 'var(--bg-surface-subtle)', borderTop: '1px solid var(--border-subtle)' }}>
          <div className="results-actions">
            <Button
              variant="secondary"
              size="md"
              onClick={() => navigate('/dashboard')}
            >
              <LayoutDashboard size={14} />
              <span>Return to Dashboard</span>
            </Button>

            {isPractice ? (
              <Button
                variant="primary"
                size="md"
                onClick={() => navigate('/practice')}
              >
                <Code2 size={14} />
                <span>Back to Practice</span>
              </Button>
            ) : (
              <Button
                variant="primary"
                size="md"
                onClick={() => navigate('/arena')}
              >
                <Swords size={14} />
                <span>Rematch / New Battle</span>
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
