// Edge Cases — 1v1 Live Battle & Practice Coding IDE
import React, { useState, useEffect, useRef } from 'react';
import { useParams, useLocation, useNavigate, Link } from 'react-router-dom';
import Editor from '@monaco-editor/react';
import { useAuth } from '../context/AuthContext';
import {
  Terminal,
  Play,
  Send,
  RotateCcw,
  Clock,
  Wifi,
  ChevronDown,
  ChevronRight,
  LogOut,
  CheckCircle,
  XCircle,
  AlertTriangle,
  FileCode,
} from 'lucide-react';
import Button from '../components/Button';
import Badge from '../components/Badge';
import Modal from '../components/Modal';
import { problemsApi, matchApi, runSampleTests, submitSolution } from '../services/api';
import { battleSocket } from '../services/socket';
import '../styles/battle.css';

export default function Battle() {
  const { matchId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, updateUser, refreshUser } = useAuth();

  const isPractice = !matchId || matchId.startsWith('practice_');

  // Match and opponent state
  const opponentData = location.state?.opponent || {
    username: 'algo_rythm',
    rating: 1825,
    avatar: 'AR',
  };
  const derivedProblemId =
    location.state?.problemId ||
    (isPractice && matchId ? matchId.replace(/^practice_/, '') : 'longest-unique-substring');
  const initialLanguage = location.state?.language || user?.preferredLanguage || 'python';

  // Problem data
  const [problem, setProblem] = useState(null);
  const [activeProblemTab, setActiveProblemTab] = useState('statement');
  const [hintsExpanded, setHintsExpanded] = useState(false);

  // Editor configuration
  const [language, setLanguage] = useState(initialLanguage);
  const [code, setCode] = useState('');
  const [fontSize, setFontSize] = useState(user?.editorPreferences?.fontSize || 14);
  const [editorTheme] = useState('vs-dark');
  const editorRef = useRef(null);
  const lastTypingEmitRef = useRef(0);
  const hasNavigatedRef = useRef(false);

  // Live Timer (15 minutes countdown)
  const [secondsRemaining, setSecondsRemaining] = useState(15 * 60);
  const [isTimerActive] = useState(true);

  // Live Opponent Status
  const [opponentStatus, setOpponentStatus] = useState('Connected • Typing solution...');

  // Output console & tests state
  const [activeOutputTab, setActiveOutputTab] = useState('testcases'); // 'testcases' | 'stdout' | 'result'
  const [selectedCaseIndex, setSelectedCaseIndex] = useState(0);
  const [isExecuting, setIsExecuting] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [executionResult, setExecutionResult] = useState(null);
  const [executionError, setExecutionError] = useState('');
  const [submissionResult, setSubmissionResult] = useState(null);

  // Exit Confirmation Modal
  const [showExitModal, setShowExitModal] = useState(false);

  // Load Problem Details
  useEffect(() => {
    async function fetchProblem() {
      try {
        const data = await problemsApi.getProblemById(derivedProblemId);
        setProblem(data);
        const starter = data.starterCode?.[language] || data.starterCode?.python || '';
        setCode(starter);
      } catch (err) {
        console.error('Failed to load problem:', err);
      }
    }
    fetchProblem();
  }, [derivedProblemId]);

  // Handle Language Change
  const handleLanguageChange = (newLang) => {
    setLanguage(newLang);
    if (problem?.starterCode?.[newLang]) {
      setCode(problem.starterCode[newLang]);
    }
  };

  // Countdown timer interval
  useEffect(() => {
    if (!isTimerActive || isPractice) return;
    const interval = setInterval(() => {
      setSecondsRemaining((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          handleTimeExpired();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [isTimerActive, isPractice]);

  // Helper to apply local rewards & refresh backend user state
  const syncUserAfterAcceptance = async (rewardData) => {
    const prevSolved = user?.solvedProblemIds || [];
    const problemKey = rewardData.problemId || derivedProblemId;
    const nextSolved = prevSolved.includes(problemKey) ? prevSolved : [...prevSolved, problemKey];
    const nextRating = rewardData.newElo ?? Math.max(0, (user?.rating || 1400) + (rewardData.ratingDelta || 0));
    const nextWins = isPractice ? (user?.wins || 0) : (rewardData.wins ?? (user?.wins || 0) + 1);
    const nextLosses = user?.losses || 0;
    const nextDraws = user?.draws || 0;
    const nextBattles = rewardData.totalBattles ?? nextWins + nextLosses + nextDraws;

    updateUser({
      rating: nextRating,
      ratingChange: `${(rewardData.ratingDelta || 0) >= 0 ? '+' : ''}${rewardData.ratingDelta || 0}`,
      tier: rewardData.tier || user?.tier,
      streak: rewardData.streak ?? (user?.streak || 0) + 1,
      bestStreak: rewardData.bestStreak ?? Math.max(user?.bestStreak || 0, (user?.streak || 0) + 1),
      wins: nextWins,
      battlesCount: nextBattles,
      winRate: nextBattles ? `${((nextWins / nextBattles) * 100).toFixed(1)}%` : user?.winRate || '0%',
      virtualCoins: (user?.virtualCoins || 0) + (rewardData.coinsEarned || 0),
      solvedCount: rewardData.solvedCount ?? nextSolved.length,
      solvedProblemIds: nextSolved,
    });

    await refreshUser();
  };

  // Subscribe to Opponent Event Bus & Match Completion Socket.IO Events
  useEffect(() => {
    if (!matchId) return undefined;

    const unsubscribeOpponent = battleSocket.subscribeToMatch(
      matchId,
      (event) => {
        if (event?.type === 'status' && event.text) {
          setOpponentStatus(event.text);
        }
      },
      { user, problemId: derivedProblemId }
    );

    const unsubscribeCompletion = battleSocket.subscribeToMatchCompletion(matchId, async (payload) => {
      if (isPractice || hasNavigatedRef.current) return;
      hasNavigatedRef.current = true;

      const isWinner =
        (payload.winnerId && user?.id && payload.winnerId === user.id) ||
        (payload.winnerUsername && user?.username && payload.winnerUsername === user.username);

      const userStartRating = user?.rating || 1400;
      const delta = isWinner ? (payload.eloDelta ?? 24) : (payload.loserEloDelta ?? -18);
      const updatedElo = isWinner
        ? (payload.newElo ?? Math.max(0, userStartRating + delta))
        : (payload.loserNewElo ?? Math.max(0, userStartRating + delta));

      if (isWinner) {
        await syncUserAfterAcceptance({
          ...payload,
          ratingDelta: delta,
          newElo: updatedElo,
        });
      } else {
        updateUser({
          rating: updatedElo,
          ratingChange: `${delta >= 0 ? '+' : ''}${delta}`,
          losses: (user?.losses || 0) + 1,
          battlesCount: (user?.battlesCount || 0) + 1,
          streak: 0,
        });
        await refreshUser();
      }

      navigate(`/results/${matchId}`, {
        state: {
          outcome: isWinner ? 'victory' : 'defeat',
          verdict: isWinner ? 'Accepted' : payload.forfeit ? 'Opponent Forfeited' : 'Opponent Solved First',
          userRating: userStartRating,
          newElo: updatedElo,
          ratingDelta: delta,
          opponentUsername: opponentData.username,
          opponentRating: opponentData.rating,
          opponentDelta: isWinner ? (payload.loserEloDelta ?? -18) : (payload.eloDelta ?? 24),
          streak: isWinner ? (payload.streak ?? (user?.streak || 0) + 1) : 0,
          runtime: payload.runtime,
          memory: payload.memory,
          duration: payload.duration || formatTimer(15 * 60 - secondsRemaining),
          problemTitle: payload.problemTitle || problem?.title,
          passedTests: payload.passedTests,
          totalTests: payload.totalTests,
          coinsEarned: isWinner ? (payload.coinsEarned ?? 25) : 0,
          xpEarned: isWinner ? (payload.xpEarned ?? 100) : 0,
          forfeit: Boolean(payload.forfeit && !isWinner),
        },
      });
    });

    return () => {
      unsubscribeOpponent();
      unsubscribeCompletion();
    };
  }, [matchId, derivedProblemId, user?.id, user?.username, problem?.title]);

  // Time format helper
  const formatTimer = (secs) => {
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    return `${mins.toString().padStart(2, '0')}:${rem.toString().padStart(2, '0')}`;
  };

  const handleTimeExpired = () => {
    if (hasNavigatedRef.current) return;
    hasNavigatedRef.current = true;
    navigate(`/results/${matchId}`, {
      state: {
        outcome: 'draw',
        verdict: 'Time Expired',
        userRating: user?.rating || 1400,
        newElo: user?.rating || 1400,
        opponentUsername: opponentData.username,
        opponentRating: opponentData.rating,
        opponentDelta: 0,
        ratingDelta: 0,
        streak: user?.streak || 0,
        duration: '15:00',
        problemTitle: problem?.title,
        coinsEarned: 0,
      },
    });
  };

  // Emit throttled typing status
  const handleCodeChange = (value) => {
    setCode(value || '');
    if (!isPractice && matchId) {
      const now = Date.now();
      if (now - lastTypingEmitRef.current > 2500) {
        lastTypingEmitRef.current = now;
        battleSocket.emitBattleEvent(matchId, {
          type: 'status',
          text: 'Connected • Typing solution...',
        });
      }
    }
  };

  // Run Sample Test Cases Action (POST /api/run)
  const handleRunCode = async () => {
    try {
      setIsExecuting(true);
      setExecutionError('');
      setActiveOutputTab('testcases');

      if (!isPractice && matchId) {
        battleSocket.emitBattleEvent(matchId, {
          type: 'status',
          text: 'Running tests...',
        });
      }

      const res = await runSampleTests(derivedProblemId, language, code);
      setExecutionResult(res);

      if (!isPractice && matchId) {
        battleSocket.emitBattleEvent(matchId, {
          type: 'status',
          text: res.allPassed
            ? `Passed ${res.passedCount}/${res.totalCount} sample tests`
            : `Testing (${res.passedCount}/${res.totalCount} passed)`,
        });
      }
    } catch (err) {
      console.error('Run failed:', err);
      setExecutionError(err.message || 'Execution failed. Please check your code or server connection.');
    } finally {
      setIsExecuting(false);
    }
  };

  // Submit Final Solution Action (POST /api/submit)
  const handleSubmitCode = async () => {
    try {
      setIsSubmitting(true);
      setExecutionError('');
      setActiveOutputTab('result');

      if (!isPractice && matchId) {
        battleSocket.emitBattleEvent(matchId, {
          type: 'status',
          text: 'Submitting final solution...',
        });
      }

      const res = await submitSolution({
        matchId,
        userId: user?.id || null,
        problemId: derivedProblemId,
        language,
        code,
      });
      setSubmissionResult(res);

      if (res.status === 'Accepted') {
        await syncUserAfterAcceptance(res);

        setTimeout(() => {
          if (hasNavigatedRef.current) return;
          hasNavigatedRef.current = true;
          const startRating = user?.rating || 1400;
          const delta = res.ratingDelta ?? 24;
          navigate(`/results/${matchId}`, {
            state: {
              outcome: 'victory',
              verdict: res.status,
              isPractice,
              userRating: startRating,
              newElo: res.newElo ?? startRating + delta,
              ratingDelta: delta,
              opponentUsername: isPractice ? 'Solo Judge' : opponentData.username,
              opponentRating: isPractice ? null : opponentData.rating,
              opponentDelta: isPractice ? 0 : (res.loserEloDelta ?? -18),
              streak: res.streak ?? (user?.streak || 0) + 1,
              runtime: res.runtime,
              memory: res.memory,
              duration: isPractice ? 'Practice' : (res.duration || formatTimer(15 * 60 - secondsRemaining)),
              problemTitle: res.problemTitle || problem?.title,
              passedTests: res.passedTests ?? res.passedCount,
              totalTests: res.totalTests ?? res.totalCount,
              coinsEarned: res.coinsEarned ?? 25,
              xpEarned: res.xpEarned ?? 100,
            },
          });
        }, 1200);
      } else if (!isPractice && matchId) {
        battleSocket.emitBattleEvent(matchId, {
          type: 'status',
          text: `Submission failed (${res.status}) • Editing...`,
        });
      }
    } catch (err) {
      console.error('Submission failed:', err);
      setExecutionError(err.message || 'Submission failed. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Reset editor to starter template
  const handleResetStarter = () => {
    if (confirm('Reset editor to initial template? Any unsaved edits will be discarded.')) {
      if (problem?.starterCode?.[language]) {
        setCode(problem.starterCode[language]);
      }
    }
  };

  // Confirm Forfeit / Exit
  const handleConfirmExit = async () => {
    setShowExitModal(false);
    if (isPractice) {
      navigate('/practice');
      return;
    }

    const forfeitRes = await matchApi.forfeitMatch(matchId, user?.id);
    if (hasNavigatedRef.current) return;
    hasNavigatedRef.current = true;

    const startRating = user?.rating || 1400;
    const delta = forfeitRes?.eloDelta ?? -18;
    const updatedElo = forfeitRes?.newElo ?? Math.max(0, startRating + delta);

    updateUser({
      rating: updatedElo,
      ratingChange: `${delta}`,
      losses: (user?.losses || 0) + 1,
      battlesCount: (user?.battlesCount || 0) + 1,
      streak: 0,
    });
    await refreshUser();

    navigate(`/results/${matchId}`, {
      state: {
        outcome: 'defeat',
        verdict: 'Forfeit',
        userRating: startRating,
        newElo: updatedElo,
        ratingDelta: delta,
        opponentUsername: opponentData.username,
        opponentRating: opponentData.rating,
        opponentDelta: Math.abs(delta),
        streak: 0,
        duration: formatTimer(15 * 60 - secondsRemaining),
        problemTitle: problem?.title,
        coinsEarned: 0,
        forfeit: true,
      },
    });
  };

  if (!problem) {
    return (
      <div style={{ height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#111315', color: '#ECEEEF' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <span className="spinner" />
          <span>Provisioning sandboxed battle environment...</span>
        </div>
      </div>
    );
  }

  const publicCases = (problem.testCases || []).filter((c) => !c.isHidden);
  const runResults = executionResult?.results || [];
  const activeCase = publicCases[selectedCaseIndex];
  const activeRunCase = runResults[selectedCaseIndex] || runResults.find((r) => r.caseNumber === selectedCaseIndex + 1);

  return (
    <div className="battle-viewport">
      {/* 1. Dense Top Status Bar */}
      <header className="battle-topbar">
        <div className="battle-topbar-left">
          <Link to="/dashboard" className="brand-logo" title="Back to Dashboard">
            <span className="brand-icon">
              <Terminal size={14} />
            </span>
            <span className="brand-wordmark">
              edge<span>cases</span>
            </span>
          </Link>

          <span className="battle-match-id">{isPractice ? 'SOLO PRACTICE' : matchId}</span>

          <div className="battle-players-status">
            <div className="battle-player-pill">
              <span className="status-dot status-dot-online" />
              <span>{user?.username || 'you'}</span>
              <span className="tabular-nums" style={{ color: '#C5F467' }}>
                {user?.rating || 1400}
              </span>
            </div>

            {!isPractice && (
              <>
                <span style={{ fontSize: '11px', color: '#484E55' }}>vs</span>

                <div className="battle-player-pill player-opponent-pill">
                  <span className="status-dot status-dot-online" />
                  <span>@{opponentData.username}</span>
                  <span className="tabular-nums" style={{ color: '#969DA5' }}>
                    {opponentData.rating}
                  </span>
                  <span className="player-status-tag">
                    ({opponentStatus})
                  </span>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="battle-topbar-center">
          {!isPractice && (
            <div
              className={`battle-countdown-badge tabular-nums ${
                secondsRemaining < 120 ? 'warning' : ''
              }`}
            >
              <Clock size={15} />
              <span>{formatTimer(secondsRemaining)}</span>
            </div>
          )}
        </div>

        <div className="battle-topbar-right">
          <div className="network-ping">
            <Wifi size={13} style={{ color: '#86C98B' }} />
            <span>22ms</span>
          </div>

          <Button
            variant="ghost"
            size="sm"
            onClick={() => (isPractice ? navigate('/practice') : setShowExitModal(true))}
            style={{ color: '#F87171' }}
          >
            <LogOut size={13} />
            <span>{isPractice ? 'Exit' : 'Forfeit'}</span>
          </Button>
        </div>
      </header>

      {/* 2. Main Split Workspace */}
      <main className="battle-workspace">
        {/* Left Panel: Problem Statement */}
        <section className="problem-panel">
          <div className="problem-panel-tabs">
            <button
              className={`problem-tab ${activeProblemTab === 'statement' ? 'active' : ''}`}
              onClick={() => setActiveProblemTab('statement')}
            >
              <FileCode size={13} />
              <span>Problem Statement</span>
            </button>
          </div>

          <div className="problem-content-scroll">
            <div className="problem-header-block">
              <div className="problem-title-row">
                <h2 className="problem-title-text">{problem.title}</h2>
                <Badge variant={problem.difficulty}>{problem.difficulty}</Badge>
              </div>
              <div style={{ display: 'flex', gap: '8px', fontSize: '11px', color: '#68707B', fontFamily: 'var(--font-mono)' }}>
                <span>Topic: {problem.topic}</span>
                <span>•</span>
                <span>Time Limit: {problem.timeLimit}</span>
                <span>•</span>
                <span>Memory: {problem.memoryLimit}</span>
              </div>
            </div>

            <div className="problem-statement-body">
              <p>{problem.description}</p>
            </div>

            <div>
              <div className="problem-section-title">Input Format</div>
              <p style={{ fontSize: '12px', color: '#969DA5', marginBottom: '12px' }}>
                {problem.inputFormat}
              </p>

              <div className="problem-section-title">Output Format</div>
              <p style={{ fontSize: '12px', color: '#969DA5' }}>
                {problem.outputFormat}
              </p>
            </div>

            <div>
              <div className="problem-section-title">Examples</div>
              {(problem.examples || []).map((ex, i) => (
                <div key={i} className="example-box">
                  <div className="example-box-header">Example {i + 1}</div>
                  <div className="example-io-row">
                    <span className="io-label">Input: </span>
                    <span className="io-val">{ex.input}</span>
                  </div>
                  <div className="example-io-row">
                    <span className="io-label">Output: </span>
                    <span className="io-val">{ex.output}</span>
                  </div>
                  {ex.explanation && (
                    <div style={{ marginTop: '4px', color: '#68707B', fontSize: '11px' }}>
                      <span className="io-label">Explanation: </span>
                      {ex.explanation}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div>
              <div className="problem-section-title">Constraints</div>
              <ul className="constraints-list">
                {(problem.constraints || []).map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>

            {problem.hints && problem.hints.length > 0 && (
              <div className="hint-disclosure">
                <div
                  className="hint-summary"
                  onClick={() => setHintsExpanded(!hintsExpanded)}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {hintsExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    <span>Algorithmic Hints ({problem.hints.length})</span>
                  </div>
                </div>
                {hintsExpanded && (
                  <div className="hint-body">
                    {problem.hints.map((h, i) => (
                      <p key={i} style={{ marginBottom: i < problem.hints.length - 1 ? '8px' : 0 }}>
                        {i + 1}. {h}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Right Panel: Editor and Output */}
        <section className="editor-panel">
          <div className="editor-toolbar">
            <div className="editor-toolbar-left">
              <select
                className="lang-select"
                value={language}
                onChange={(e) => handleLanguageChange(e.target.value)}
              >
                <option value="python">Python 3.11</option>
                <option value="javascript">JavaScript (Node.js)</option>
                <option value="cpp">C++20 (GCC 14)</option>
                <option value="java">Java 17 (OpenJDK)</option>
              </select>

              <button
                className="btn btn-ghost btn-sm"
                onClick={handleResetStarter}
                title="Reset starter template"
              >
                <RotateCcw size={12} />
                <span>Reset</span>
              </button>
            </div>

            <div className="editor-toolbar-right">
              <select
                className="lang-select"
                style={{ width: '80px' }}
                value={fontSize}
                onChange={(e) => setFontSize(Number(e.target.value))}
              >
                <option value={12}>12 px</option>
                <option value={14}>14 px</option>
                <option value={16}>16 px</option>
              </select>

              <Button
                variant="secondary"
                size="sm"
                onClick={handleRunCode}
                isLoading={isExecuting}
                disabled={isSubmitting}
              >
                <Play size={12} />
                <span>Run</span>
              </Button>

              <Button
                variant="primary"
                size="sm"
                onClick={handleSubmitCode}
                isLoading={isSubmitting}
                disabled={isExecuting}
              >
                <Send size={12} />
                <span>Submit</span>
              </Button>
            </div>
          </div>

          <div className="monaco-wrapper">
            <Editor
              height="100%"
              language={language === 'cpp' ? 'cpp' : language === 'python' ? 'python' : language}
              theme={editorTheme}
              value={code}
              onChange={handleCodeChange}
              onMount={(editor) => {
                editorRef.current = editor;
              }}
              options={{
                fontSize: fontSize,
                fontFamily: '"JetBrains Mono", monospace',
                minimap: { enabled: false },
                scrollBeyondLastLine: false,
                lineNumbers: 'on',
                renderWhitespace: 'selection',
                tabSize: 4,
                padding: { top: 12, bottom: 12 },
                cursorBlinking: 'smooth',
                automaticLayout: true,
              }}
            />
          </div>

          {/* Bottom Output Console & Test Cases Panel */}
          <div className="output-panel">
            <div className="output-tabs">
              <div className="output-tab-group">
                <button
                  className={`output-tab-btn ${activeOutputTab === 'testcases' ? 'active' : ''}`}
                  onClick={() => setActiveOutputTab('testcases')}
                >
                  <span>Test Cases</span>
                  {executionResult && (
                    <span className={`badge ${executionResult.allPassed ? 'badge-easy' : 'badge-hard'}`}>
                      Passed {executionResult.passedCount}/{executionResult.totalCount}
                    </span>
                  )}
                </button>
                <button
                  className={`output-tab-btn ${activeOutputTab === 'stdout' ? 'active' : ''}`}
                  onClick={() => setActiveOutputTab('stdout')}
                >
                  <span>Standard Output</span>
                </button>
                {submissionResult && (
                  <button
                    className={`output-tab-btn ${activeOutputTab === 'result' ? 'active' : ''}`}
                    onClick={() => setActiveOutputTab('result')}
                  >
                    <span>Submission</span>
                    <span className={`badge ${submissionResult.status === 'Accepted' ? 'badge-easy' : 'badge-hard'}`}>
                      {submissionResult.status}
                    </span>
                  </button>
                )}
              </div>

              <div style={{ fontSize: '11px', color: '#68707B', fontFamily: 'var(--font-mono)' }}>
                Sandboxed Judge0 Runner • {language.toUpperCase()}
              </div>
            </div>

            <div className="output-body">
              {executionError && (
                <div className="test-result-status rejected" style={{ marginBottom: '10px' }}>
                  <AlertTriangle size={14} />
                  <span>{executionError}</span>
                </div>
              )}

              {activeOutputTab === 'testcases' && (
                <div>
                  <div className="testcase-selector">
                    {publicCases.map((tc, idx) => {
                      const caseRes = runResults[idx] || runResults.find((r) => r.caseNumber === idx + 1);
                      const statusClass = caseRes ? (caseRes.passed ? 'passed' : 'failed') : '';
                      return (
                        <button
                          key={tc.id || idx}
                          type="button"
                          className={`testcase-chip ${statusClass} ${selectedCaseIndex === idx ? 'active' : ''}`}
                          onClick={() => setSelectedCaseIndex(idx)}
                        >
                          {caseRes && (caseRes.passed ? <CheckCircle size={12} /> : <XCircle size={12} />)}
                          <span>Case {idx + 1}</span>
                        </button>
                      );
                    })}
                  </div>

                  {isExecuting ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#9FA2B4', padding: '12px 0' }}>
                      <span className="spinner" />
                      <span>Executing sample test cases in sandbox...</span>
                    </div>
                  ) : activeCase ? (
                    <div>
                      {activeRunCase && (
                        <div className={`test-result-status ${activeRunCase.passed ? 'accepted' : 'rejected'}`}>
                          {activeRunCase.passed ? <CheckCircle size={14} /> : <XCircle size={14} />}
                          <span>
                            {activeRunCase.status} • Runtime: {activeRunCase.runtime}
                          </span>
                        </div>
                      )}

                      <div className="test-io-box">
                        <div className="test-io-label">Input (stdin)</div>
                        <div>{activeRunCase?.input ?? activeCase.input}</div>
                      </div>

                      <div className="test-io-box">
                        <div className="test-io-label">Expected Output</div>
                        <div>{activeRunCase?.expectedOutput ?? activeCase.expectedOutput}</div>
                      </div>

                      {activeRunCase && (
                        <div className="test-io-box">
                          <div className="test-io-label">Actual Output</div>
                          <div style={{ color: activeRunCase.passed ? '#10B981' : '#FF4D4D' }}>
                            {activeRunCase.actualOutput || '(empty)'}
                          </div>
                        </div>
                      )}

                      {activeRunCase?.stdout && activeRunCase.stdout.trim() && (
                        <div className="test-io-box">
                          <div className="test-io-label">Stdout</div>
                          <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{activeRunCase.stdout}</pre>
                        </div>
                      )}

                      {activeRunCase?.stderr && activeRunCase.stderr.trim() && (
                        <div className="test-io-box" style={{ borderColor: 'rgba(255, 77, 77, 0.35)' }}>
                          <div className="test-io-label" style={{ color: '#FF4D4D' }}>Stderr / Compiler Output</div>
                          <pre style={{ margin: 0, whiteSpace: 'pre-wrap', color: '#FF4D4D' }}>
                            {activeRunCase.stderr}
                          </pre>
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              )}

              {activeOutputTab === 'stdout' && (
                <div style={{ color: '#969DA5' }}>
                  {executionResult ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      {executionResult.stdout ? (
                        <div className="test-io-box">
                          <div className="test-io-label">Standard Output</div>
                          <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{executionResult.stdout}</pre>
                        </div>
                      ) : (
                        <span style={{ color: '#666E77' }}>Program produced no debug standard output.</span>
                      )}
                      {executionResult.stderr && (
                        <div className="test-io-box" style={{ borderColor: 'rgba(255, 77, 77, 0.35)' }}>
                          <div className="test-io-label" style={{ color: '#FF4D4D' }}>Standard Error</div>
                          <pre style={{ margin: 0, whiteSpace: 'pre-wrap', color: '#FF4D4D' }}>
                            {executionResult.stderr}
                          </pre>
                        </div>
                      )}
                    </div>
                  ) : (
                    <span style={{ color: '#666E77' }}>
                      No standard output yet. Click 'Run' to execute code against sample tests.
                    </span>
                  )}
                </div>
              )}

              {activeOutputTab === 'result' && (
                <div>
                  {isSubmitting ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#9FA2B4', padding: '12px 0' }}>
                      <span className="spinner" />
                      <span>Judging solution against all sample & hidden edge cases...</span>
                    </div>
                  ) : submissionResult ? (
                    <div>
                      <div className={`test-result-status ${submissionResult.status === 'Accepted' ? 'accepted' : 'rejected'}`}>
                        {submissionResult.status === 'Accepted' ? <CheckCircle size={16} /> : <XCircle size={16} />}
                        <span>
                          Verdict: {submissionResult.status} ({submissionResult.testCasesPassed || `${submissionResult.passedTests}/${submissionResult.totalTests}`})
                        </span>
                      </div>
                      <p style={{ color: '#969DA5', marginBottom: '10px' }}>
                        {submissionResult.summary}
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', color: '#9FA2B4', marginBottom: '10px' }}>
                        <span>Runtime: <strong style={{ color: '#FFFFFF' }}>{submissionResult.runtime}</strong></span>
                        <span>Memory: <strong style={{ color: '#FFFFFF' }}>{submissionResult.memory}</strong></span>
                        {submissionResult.status === 'Accepted' && (
                          <>
                            <span style={{ color: '#10B981' }}>
                              Elo: +{submissionResult.ratingDelta ?? submissionResult.eloDelta ?? 0}
                            </span>
                            <span style={{ color: '#FFB340' }}>
                              +{submissionResult.coinsEarned ?? 0} Coins • +{submissionResult.xpEarned ?? 0} XP
                            </span>
                          </>
                        )}
                      </div>

                      {submissionResult.failedCase && (
                        <div className="test-io-box" style={{ borderColor: 'rgba(255, 77, 77, 0.35)' }}>
                          <div className="test-io-label" style={{ color: '#FF4D4D' }}>
                            Failing Case #{submissionResult.failedCase.caseNumber} ({submissionResult.failedCase.status})
                          </div>
                          {!submissionResult.failedCase.isHidden && (
                            <>
                              <div>Input: {submissionResult.failedCase.input}</div>
                              <div>Expected: {submissionResult.failedCase.expectedOutput}</div>
                              <div>Actual: {submissionResult.failedCase.actualOutput || '(empty)'}</div>
                            </>
                          )}
                          {submissionResult.failedCase.stderr && (
                            <pre style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap', color: '#FF4D4D' }}>
                              {submissionResult.failedCase.stderr}
                            </pre>
                          )}
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        </section>
      </main>

      {/* Forfeit Confirmation Modal */}
      <Modal
        isOpen={showExitModal}
        onClose={() => setShowExitModal(false)}
        title="Forfeit Match?"
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => setShowExitModal(false)}>
              Continue Battle
            </Button>
            <Button variant="danger" size="sm" onClick={handleConfirmExit}>
              Forfeit & Concede
            </Button>
          </>
        }
      >
        <p>
          Exiting an ongoing battle will count as a forfeit defeat and deduct Elo rating points. Are you sure you wish to concede?
        </p>
      </Modal>
    </div>
  );
}
