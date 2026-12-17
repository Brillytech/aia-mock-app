import React, { useState, useEffect, useMemo } from 'react';
import AiaLogo from './AiaLogo';
import {
  RotateCcw,
  Share2,
  Bookmark,
  CheckCircle2,
  XCircle,
  ArrowLeft,
  Clock,
  Lock,
  Check,
  ChevronLeft,
  ChevronRight,
  Trophy,
  Medal,
  Award,
  Search,
  Link2,
  ShieldCheck,
  Sparkles,
  Layers
} from 'lucide-react';
import { calculateExamScore, isJambScoring, getCutOffScore, formatStandingScore } from '../lib/scoring';

export default function ResultView({
  result,
  user,
  sittings = [],
  standings = [],
  bookmarks = [],
  onToggleBookmark,
  onRetryMistakes,
  onReturnHome
}) {
  const [copiedSlip, setCopiedSlip] = useState(false);
  const [copiedExamLink, setCopiedExamLink] = useState(false);
  const [activeResultTab, setActiveResultTab] = useState('standings'); // 'standings' | 'review'
  const [reviewFilter, setReviewFilter] = useState('all');
  const [reviewSubject, setReviewSubject] = useState('ALL');
  const [reviewPage, setReviewPage] = useState(0);
  const [nowTick, setNowTick] = useState(Date.now());
  const [showConfetti, setShowConfetti] = useState(false);

  const [standingsSearch, setStandingsSearch] = useState('');
  const [standingsPage, setStandingsPage] = useState(0);

  const QUESTIONS_PER_PAGE = 3;
  const STANDINGS_PER_PAGE = 8;

  const resultQuestions = Array.isArray(result.questions) ? result.questions : [];
  const resultAnswers = result.answers || {};
  // Derive review status from the complete question list and saved answer map.
  // This avoids hiding questions when a stored missedQuestions list is incomplete.
  const missedQuestions = resultQuestions.filter((q) => {
    const selected = resultAnswers[q.id];
    return selected === undefined || selected === null || selected === '' || selected !== q.correctIndex;
  });
  const correctQuestionCount = resultQuestions.length - missedQuestions.length;

  const matchedSitting = sittings.find((s) => String(s.id) === String(result.sittingId));
  const passMark = matchedSitting?.passMark || result.passMark || 50;
  const releasePolicy =
    matchedSitting?.releaseMode ||
    (matchedSitting?.resultsReleased === false ? 'HELD' : result.releaseMode || 'INSTANT');
  const releaseTimestamp = matchedSitting?.releaseAt || result.releaseAt || null;

  const isHeldByAdmin =
    result.mode !== 'PRACTICE' &&
    (releasePolicy === 'HELD' ||
      (releasePolicy === 'SCHEDULED' &&
        releaseTimestamp &&
        new Date(releaseTimestamp).getTime() > nowTick));

  const scoringMode =
    isJambScoring(matchedSitting) || isJambScoring(result) ? 'JAMB' : 'STANDARD';

  const scoreSummary = useMemo(
    () => calculateExamScore(resultQuestions, resultAnswers, scoringMode),
    [resultQuestions, resultAnswers, scoringMode]
  );

  // ---------- COMBO: per-subject numbers ----------
  const subjectCodes = useMemo(
    () => Array.from(new Set(resultQuestions.map((q) => q.courseCode))),
    [resultQuestions]
  );
  const isComboResult = result.mode === 'BUNDLED' && subjectCodes.length > 1;

  const subjectStats = useMemo(() => {
    if (resultQuestions.length > 0) return scoreSummary.subjectScores;
    if (Array.isArray(result.subjectScores) && result.subjectScores.length > 0) {
      return result.subjectScores;
    }
    return [];
  }, [resultQuestions.length, scoreSummary.subjectScores, result.subjectScores]);

  const isJambResult =
    scoringMode === 'JAMB' && (subjectStats.length > 0 || Number(result.maxScore) > 0);
  const finalMaxScore = isJambResult
    ? Number(result.maxScore) || scoreSummary.maxScore || Math.max(1, subjectStats.length) * 100
    : null;
  const finalScaledScore = isJambResult
    ? result.scaledScore !== undefined && result.scaledScore !== null
      ? Number(result.scaledScore)
      : scoreSummary.scaledScore !== null
      ? scoreSummary.scaledScore
      : Math.round(((result.percentage || 0) / 100) * finalMaxScore)
    : null;
  const cutOffScore = isJambResult ? getCutOffScore(passMark, finalMaxScore) : null;
  const didPass = result.percentage >= passMark;

  const bestSubject = isComboResult
    ? subjectStats.reduce((a, b) => (b.pct > a.pct ? b : a), subjectStats[0])
    : null;
  const weakestSubject = isComboResult
    ? subjectStats.reduce((a, b) => (b.pct < a.pct ? b : a), subjectStats[0])
    : null;

  // Auto-unlock check when scheduled time arrives
  useEffect(() => {
    if (!isHeldByAdmin) return;
    const timer = setInterval(() => setNowTick(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [isHeldByAdmin]);

  // 3.2-second celebration confetti when the candidate passes and results are released
  useEffect(() => {
    if (!isHeldByAdmin && didPass) {
      setShowConfetti(true);
      const timer = setTimeout(() => setShowConfetti(false), 3200);
      return () => clearTimeout(timer);
    }
  }, [isHeldByAdmin, didPass]);

  const confettiPieces = useMemo(() => {
    const colors = ['#ea580c', '#14b8a6', '#f59e0b', '#10b981', '#fb923c', '#2dd4bf'];
    return Array.from({ length: 36 }).map((_, idx) => ({
      id: idx,
      left: `${(idx * 2.8 + (idx % 3) * 1.5) % 98}%`,
      delay: `${(idx % 7) * 0.12}s`,
      duration: `${2.1 + (idx % 5) * 0.22}s`,
      color: colors[idx % colors.length],
      size: idx % 2 === 0 ? 8 : 6,
      rotate: (idx * 47) % 360
    }));
  }, []);

  const formatDuration = (secs) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}m ${String(s).padStart(2, '0')}s`;
  };

  const shareableExamUrl = `${window.location.origin}/?exam=${encodeURIComponent(
    result.sittingId || 'sit-mock-1'
  )}`;

  const handleCopyExamLink = () => {
    navigator.clipboard.writeText(shareableExamUrl);
    setCopiedExamLink(true);
    setTimeout(() => setCopiedExamLink(false), 2200);
  };

  const handleNativeShareLink = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: result.title, url: shareableExamUrl });
        return;
      } catch (e) {}
    }
    handleCopyExamLink();
  };

  // ============================================================================
  // EMBARGO SCREEN: shown when the Organiser holds or schedules results release
  // ============================================================================
  if (isHeldByAdmin) {
    const formattedSchedule = releaseTimestamp
      ? new Date(releaseTimestamp).toLocaleString([], {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        })
      : null;

    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-8 sm:pt-14 pb-20 space-y-8 animate-view">
        <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 pb-4">
          <button
            onClick={onReturnHome}
            className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-zinc-600 dark:text-zinc-300 hover:text-orange-600"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Return to Dashboard</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              onClick={handleCopyExamLink}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs font-bold hover:border-orange-500 transition-colors"
            >
              {copiedExamLink ? (
                <>
                  <Check className="w-3.5 h-3.5 text-teal-500" />
                  <span>Copied!</span>
                </>
              ) : (
                <>
                  <Link2 className="w-3.5 h-3.5 text-orange-600" />
                  <span>Copy Link</span>
                </>
              )}
            </button>
            <button
              onClick={handleNativeShareLink}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-black text-xs font-bold transition-colors"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Share</span>
            </button>
          </div>
        </div>

        <div className="app-surface rounded-3xl p-6 sm:p-10 border border-zinc-200 dark:border-zinc-800 text-center space-y-6">
          <div className="w-16 h-16 rounded-2xl bg-orange-500/10 border border-orange-500/20 text-orange-600 flex items-center justify-center mx-auto">
            <Lock className="w-8 h-8" />
          </div>

          <div className="space-y-2 max-w-lg mx-auto">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-widest px-3 py-1 rounded-full bg-teal-500/10 text-teal-600 dark:text-teal-400 font-bold">
              <ShieldCheck className="w-3.5 h-3.5" /> Official Script Recorded
            </span>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">Submission Locked & Received</h1>
            <p className="text-xs sm:text-sm text-zinc-500 leading-relaxed">
              Your script for <strong className="text-zinc-900 dark:text-white">{result.title}</strong> has been
              securely saved. To protect exam integrity while other candidates are still writing, scores and
              question corrections are currently held by the Organiser.
            </p>
          </div>

          {releasePolicy === 'SCHEDULED' && formattedSchedule && (
            <div className="inline-flex items-center gap-2.5 px-4 py-2.5 rounded-2xl bg-orange-500/10 border border-orange-500/30 text-orange-600 dark:text-orange-400 font-mono text-xs font-bold">
              <Clock className="w-4 h-4" />
              <span>Scheduled Release: {formattedSchedule}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-zinc-200 dark:divide-zinc-800 border-y border-zinc-200 dark:border-zinc-800 py-4 text-left sm:text-center gap-y-3">
            <div className="px-4">
              <span className="text-[10px] font-mono uppercase text-zinc-400 block">Candidate</span>
              <span className="font-bold text-sm truncate block mt-0.5">{user.fullName}</span>
            </div>
            <div className="px-4 pt-3 sm:pt-0">
              <span className="text-[10px] font-mono uppercase text-zinc-400 block">Attempted</span>
              <span className="font-mono font-extrabold text-sm text-orange-600 block mt-0.5">
                {Object.keys(resultAnswers).length} / {result.totalQuestions} Qs
              </span>
            </div>
            <div className="px-4 pt-3 sm:pt-0">
              <span className="text-[10px] font-mono uppercase text-zinc-400 block">Finish Time</span>
              <span className="font-mono font-extrabold text-sm text-teal-600 dark:text-teal-400 block mt-0.5">
                {formatDuration(result.timeSpentSeconds)}
              </span>
            </div>
          </div>

          {/* Combo: how many questions were attempted per subject (no scores while held) */}
          {isComboResult && (
            <div className="space-y-2">
              <span className="text-[10px] font-mono uppercase tracking-widest text-zinc-400 flex items-center justify-center gap-1.5">
                <Layers className="w-3 h-3" /> Attempted per subject
              </span>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {subjectStats.map((s) => (
                  <span
                    key={s.code}
                    className="px-3 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 text-xs font-mono font-bold text-zinc-700 dark:text-zinc-200"
                  >
                    {s.code}: {s.attempted}/{s.total}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="pt-2">
            <button
              onClick={onReturnHome}
              className="px-6 py-3 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold transition-colors"
            >
              Back to Candidate Portal
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ---------- Leaderboard for THIS exam (1st attempt per student only) ----------
  const rawTestRows = standings.filter(
    (s) =>
      (result.sittingId && s.sittingId === result.sittingId) || s.sittingTitle === result.sittingTitle
  );
  const seenCandidates = new Set();
  const testStandings = [];
  for (const r of rawTestRows) {
    const k = (r.email || r.name || '').toLowerCase().trim();
    if (!seenCandidates.has(k)) {
      seenCandidates.add(k);
      testStandings.push(r);
    }
  }
  testStandings.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.timeSecs - b.timeSecs));

  const totalParticipants = Math.max(1, testStandings.length);
  const userRankIndex = testStandings.findIndex(
    (s) => s.id === result.entryId || (s.name || '').toLowerCase() === user.fullName.toLowerCase()
  );
  const userRank = userRankIndex !== -1 ? userRankIndex + 1 : 1;

  const avgScore = Math.round(testStandings.reduce((acc, s) => acc + s.score, 0) / totalParticipants);
  const avgJambScore = isJambResult
    ? Math.round(
        testStandings.reduce((acc, s) => {
          const fmt = formatStandingScore(s, matchedSitting || result);
          return acc + (fmt.isJamb ? fmt.scaledScore : Math.round((s.score / 100) * finalMaxScore));
        }, 0) / totalParticipants
      )
    : null;
  const fastestSecs =
    testStandings.length > 0 ? Math.min(...testStandings.map((s) => s.timeSecs)) : result.timeSpentSeconds;
  const percentile =
    totalParticipants > 1
      ? Math.max(1, Math.round(((totalParticipants - userRank) / (totalParticipants - 1)) * 100))
      : 100;

  const filteredTestStandings = testStandings.filter(
    (s) =>
      (s.name || '').toLowerCase().includes(standingsSearch.toLowerCase()) ||
      (s.dept || '').toLowerCase().includes(standingsSearch.toLowerCase())
  );
  const totalStandingPages = Math.max(1, Math.ceil(filteredTestStandings.length / STANDINGS_PER_PAGE));
  const paginatedTestStandings = filteredTestStandings.slice(
    standingsPage * STANDINGS_PER_PAGE,
    (standingsPage + 1) * STANDINGS_PER_PAGE
  );

  const handleShareBragCard = async () => {
    const subjectLine = isComboResult
      ? `\n📊 ${subjectStats
          .map((s) => (isJambResult ? `${s.code} ${s.scaled}/100` : `${s.code} ${s.pct}%`))
          .join(' • ')}`
      : '';
    const scoreLine = isJambResult
      ? `🎯 Score: ${finalScaledScore}/${finalMaxScore} (${result.percentage}% • Test Avg: ${avgJambScore}/${finalMaxScore})`
      : `🎯 Score: ${result.percentage}% (Test Avg: ${avgScore}%)`;
    const shareText = `🔥 AIA Academy Result — Ranked #${userRank} of ${totalParticipants}!\n👤 ${user.fullName} (${user.department})\n📚 ${result.title}\n${scoreLine}${subjectLine}\n⚡ Time: ${formatDuration(result.timeSpentSeconds)}\n\nTake this exact mock here: ${shareableExamUrl}`;

    if (navigator.share) {
      try {
        await navigator.share({ title: 'My AIA Academy Mock Result', text: shareText });
        return;
      } catch (e) {}
    }
    navigator.clipboard.writeText(shareText);
    setCopiedSlip(true);
    setTimeout(() => setCopiedSlip(false), 2500);
  };

  // ---------- Corrections (with subject filter + per-subject numbering for combos) ----------
  const filteredQuestions = resultQuestions.filter((q) => {
    const selected = resultAnswers[q.id];
    const isAnswered = selected !== undefined && selected !== null && selected !== '';
    const isCorrect = isAnswered && selected === q.correctIndex;
    if (isComboResult && reviewSubject !== 'ALL' && q.courseCode !== reviewSubject) return false;
    if (reviewFilter === 'missed') return !isCorrect;
    if (reviewFilter === 'correct') return isCorrect;
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filteredQuestions.length / QUESTIONS_PER_PAGE));
  const paginatedReview = filteredQuestions.slice(
    reviewPage * QUESTIONS_PER_PAGE,
    (reviewPage + 1) * QUESTIONS_PER_PAGE
  );

  const questionLabel = (q) => {
    if (!isComboResult) return `Q${resultQuestions.findIndex((item) => item.id === q.id) + 1}`;
    const inSubject = resultQuestions.filter((item) => item.courseCode === q.courseCode);
    return `Q${inSubject.findIndex((item) => item.id === q.id) + 1}`;
  };

  const topThreeInExam = testStandings.slice(0, 3);
  const podiumSlots = [
    { rank: 2, item: topThreeInExam[1] },
    { rank: 1, item: topThreeInExam[0] },
    { rank: 3, item: topThreeInExam[2] }
  ].filter((s) => Boolean(s.item));

  const podiumColsClass =
    podiumSlots.length === 1
      ? 'grid-cols-1 max-w-xs mx-auto'
      : podiumSlots.length === 2
      ? 'grid-cols-2'
      : 'grid-cols-3';

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-6 sm:pt-10 pb-20 space-y-8 animate-view relative">
      {showConfetti && (
        <>
          <style>{`
            @keyframes aiaConfettiFall {
              0% { transform: translate3d(0, -20px, 0) rotate(0deg); opacity: 1; }
              75% { opacity: 1; }
              100% { transform: translate3d(15px, 68vh, 0) rotate(540deg); opacity: 0; }
            }
          `}</style>
          <div className="fixed inset-x-0 top-0 h-[70vh] pointer-events-none z-50 overflow-hidden">
            {confettiPieces.map((p) => (
              <span
                key={p.id}
                style={{
                  position: 'absolute',
                  top: '-12px',
                  left: p.left,
                  width: `${p.size}px`,
                  height: `${p.size * 1.6}px`,
                  backgroundColor: p.color,
                  borderRadius: '2px',
                  animation: `aiaConfettiFall ${p.duration} cubic-bezier(0.22, 1, 0.36, 1) ${p.delay} forwards`
                }}
              />
            ))}
          </div>
        </>
      )}

      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 dark:border-zinc-800 pb-4">
        <button
          onClick={onReturnHome}
          className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-zinc-600 dark:text-zinc-300 hover:text-orange-600"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Return to Dashboard</span>
        </button>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={handleCopyExamLink}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs font-bold hover:border-orange-500 transition-colors"
            title="Copy Strict Exam Link Only"
          >
            {copiedExamLink ? (
              <>
                <Check className="w-3.5 h-3.5 text-teal-500" />
                <span>Link Copied!</span>
              </>
            ) : (
              <>
                <Link2 className="w-3.5 h-3.5 text-orange-600" />
                <span>Copy Link</span>
              </>
            )}
          </button>

          <button
            onClick={handleNativeShareLink}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs font-bold hover:border-orange-500 transition-colors"
            title="Share Exam"
          >
            <Share2 className="w-3.5 h-3.5 text-teal-500" />
            <span>Share</span>
          </button>

          {missedQuestions.length > 0 && (
            <button
              onClick={() => onRetryMistakes(missedQuestions, result.title)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold shadow-sm transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry {missedQuestions.length} Missed Qs</span>
            </button>
          )}
        </div>
      </div>

      {result.isFirstAttempt === false && (
        <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-4 h-4 text-amber-500 flex-shrink-0" />
            <span>
              <strong>Retake Practice Attempt (#{result.attemptNumber}):</strong> Your personal score is shown
              below. Note that the Official Leaderboard strictly preserves each candidate's{' '}
              <strong>1st attempt</strong>.
            </span>
          </div>
        </div>
      )}

      {/* Hero Breakdown + Brag Slip */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-7 flex flex-col justify-between space-y-6">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-mono uppercase tracking-widest px-2.5 py-1 rounded bg-teal-500/10 text-teal-600 dark:text-teal-400 font-bold">
                RANKED #{userRank} OF {totalParticipants} ON THIS TEST
              </span>
              <span
                className={`text-[11px] font-mono px-2.5 py-1 rounded font-bold ${
                  didPass
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'bg-red-500/15 text-red-500'
                }`}
              >
                {isJambResult
                  ? didPass
                    ? `PASSED (Cut-Off: ${cutOffScore}/${finalMaxScore})`
                    : `BELOW CUT-OFF (${cutOffScore}/${finalMaxScore})`
                  : didPass
                  ? `PASSED (Pass Mark: ${passMark}%)`
                  : `BELOW PASS MARK (${passMark}%)`}
              </span>
              {isComboResult && (
                <span className="text-[11px] font-mono px-2.5 py-1 rounded font-bold bg-orange-500/10 text-orange-600 dark:text-orange-400 inline-flex items-center gap-1">
                  <Layers className="w-3 h-3" /> {subjectCodes.length} SUBJECTS
                </span>
              )}
              {isJambResult && (
                <span className="text-[11px] font-mono px-2.5 py-1 rounded font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  JAMB /{finalMaxScore}
                </span>
              )}
            </div>

            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight mt-3">
              {result.percentage >= 85
                ? 'Distinction Performance! 🎉'
                : didPass
                ? 'Congratulations, You Passed! 👏'
                : 'Keep Pushing — Review & Retry.'}
            </h1>
            <p className="text-sm text-zinc-500 mt-1">{result.title}</p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-zinc-200 dark:divide-zinc-800 border-y border-zinc-200 dark:border-zinc-800 py-5 gap-y-4">
            <div className="pr-3">
              <span className="text-[10px] uppercase tracking-wider text-zinc-400 font-bold block">
                {isJambResult ? 'JAMB Aggregate' : isComboResult ? 'Overall Score' : 'Your Score'}
              </span>
              <span className="font-mono text-2xl sm:text-3xl font-extrabold text-orange-600 mt-1 block">
                {isJambResult ? `${finalScaledScore}/${finalMaxScore}` : `${result.percentage}%`}
              </span>
              <span className="text-[11px] text-zinc-500">
                {isJambResult ? (
                  <>
                    {result.percentage}% • Avg: <strong className="font-mono">{avgJambScore}/{finalMaxScore}</strong>
                  </>
                ) : (
                  <>
                    Test Avg: <strong className="font-mono">{avgScore}%</strong>
                  </>
                )}
              </span>
            </div>

            <div className="sm:px-3">
              <span className="text-[10px] uppercase tracking-wider text-zinc-400 font-bold block">
                1st-Try Rank
              </span>
              <span className="font-mono text-2xl sm:text-3xl font-extrabold mt-1 block">#{userRank}</span>
              <span className="text-[11px] text-zinc-500">of {totalParticipants} candidates</span>
            </div>

            <div className="sm:px-3 pt-3 sm:pt-0">
              <span className="text-[10px] uppercase tracking-wider text-zinc-400 font-bold block">
                Your Time
              </span>
              <span className="font-mono text-xl sm:text-2xl font-extrabold text-teal-600 dark:text-teal-400 mt-1 block">
                {formatDuration(result.timeSpentSeconds)}
              </span>
              <span className="text-[11px] text-zinc-500">
                Fastest: <strong className="font-mono">{formatDuration(fastestSecs)}</strong>
              </span>
            </div>

            <div className="sm:pl-3 pt-3 sm:pt-0">
              <span className="text-[10px] uppercase tracking-wider text-zinc-400 font-bold block">
                Raw Correct
              </span>
              <span className="font-mono text-2xl sm:text-3xl font-extrabold mt-1 block">
                {result.correctCount}/{result.totalQuestions}
              </span>
              <span className="text-[11px] text-zinc-500">Top {100 - percentile + 1}%</span>
            </div>
          </div>
        </div>

        {/* Shareable Brag Card */}
        <div className="lg:col-span-5 rounded-3xl p-6 bg-orange-600 text-white flex flex-col justify-between shadow-xl shadow-orange-600/20">
          <div className="flex items-center justify-between bg-black px-3.5 py-2.5 rounded-2xl">
            <AiaLogo className="h-6" forceWhiteInk={true} />
            <span className="font-mono text-[10px] font-bold text-teal-400">
              RANK #{userRank}/{totalParticipants}
            </span>
          </div>

          <div className="my-5 space-y-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-orange-100">{user.department}</p>
              <h3 className="text-2xl font-extrabold tracking-tight text-white">{user.fullName}</h3>
              <p className="text-xs text-orange-100 truncate mt-0.5">{result.title}</p>
            </div>

            <div className="p-4 rounded-2xl bg-black text-white flex items-center justify-between">
              <div>
                <span className="text-[10px] font-mono uppercase text-zinc-400 block">
                  {isJambResult ? 'JAMB Aggregate' : 'Verified Score'}
                </span>
                <span className="font-mono text-3xl font-extrabold text-orange-400">
                  {isJambResult ? `${finalScaledScore}/${finalMaxScore}` : `${result.percentage}%`}
                </span>
                {isJambResult && (
                  <span className="block text-[10px] font-mono text-zinc-400">{result.percentage}% accuracy</span>
                )}
              </div>
              <div className="text-right font-mono">
                <span className="text-[10px] uppercase text-zinc-400 block">Finish Time</span>
                <span className="text-base font-bold text-teal-400">{formatDuration(result.timeSpentSeconds)}</span>
              </div>
            </div>

            {isComboResult && (
              <div className="flex flex-wrap gap-1.5">
                {subjectStats.map((s) => (
                  <span
                    key={s.code}
                    className="px-2 py-1 rounded-lg bg-black/70 text-[10px] font-mono font-bold text-white"
                  >
                    {s.code}{' '}
                    <span className="text-orange-300">
                      {isJambResult ? `${s.scaled}/100` : `${s.pct}%`}
                    </span>
                  </span>
                ))}
              </div>
            )}
          </div>

          <button
            onClick={handleShareBragCard}
            className="w-full py-3 rounded-xl bg-white text-black hover:bg-zinc-100 font-bold text-xs uppercase tracking-wider transition-colors flex items-center justify-center gap-2"
          >
            {copiedSlip ? (
              <>
                <Check className="w-4 h-4 text-teal-600" />
                <span>Result + Exam Link Copied!</span>
              </>
            ) : (
              <>
                <Share2 className="w-4 h-4" />
                <span>Share Brag Slip & Challenge Link</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* COMBO: score per subject */}
      {isComboResult && (
        <section className="space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="font-extrabold text-base flex items-center gap-2">
              <Layers className="w-4 h-4 text-orange-600" /> Score by Subject
            </h2>
            <span className="text-[11px] font-mono text-zinc-400">
              Strongest: <strong className="text-teal-600 dark:text-teal-400">{bestSubject.code}</strong> • Needs
              work: <strong className="text-orange-600">{weakestSubject.code}</strong>
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {subjectStats.map((s) => {
              const passed = s.pct >= passMark;
              return (
                <button
                  key={s.code}
                  type="button"
                  onClick={() => {
                    setActiveResultTab('review');
                    setReviewSubject(s.code);
                    setReviewFilter('all');
                    setReviewPage(0);
                  }}
                  className="text-left p-4 rounded-2xl app-surface border border-zinc-200 dark:border-zinc-800 hover:border-orange-500/60 transition-colors space-y-2.5"
                  title="Open the corrections for this subject"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-extrabold">{s.code}</span>
                    <span
                      className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded ${
                        passed
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-red-500/15 text-red-500'
                      }`}
                    >
                      {passed ? 'PASS' : 'LOW'}
                    </span>
                  </div>

                  <div className="flex items-end justify-between">
                    <span className="font-mono text-3xl font-extrabold text-orange-600">
                      {isJambResult ? (
                        <>
                          {s.scaled}
                          <span className="text-base text-zinc-400 font-bold">/100</span>
                        </>
                      ) : (
                        `${s.pct}%`
                      )}
                    </span>
                    <span className="text-[11px] text-zinc-500 font-mono">
                      {s.correct}/{s.total} correct
                    </span>
                  </div>

                  <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${passed ? 'bg-teal-500' : 'bg-orange-500'}`}
                      style={{ width: `${s.pct}%` }}
                    />
                  </div>

                  <span className="text-[10px] font-mono text-zinc-400 block">
                    {s.attempted}/{s.total} attempted
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Switcher */}
      <div className="flex items-center justify-between flex-wrap gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-3">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setActiveResultTab('standings')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors ${
              activeResultTab === 'standings'
                ? 'bg-orange-600 text-white'
                : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-500'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" />
            <span>This Exam's Leaderboard ({testStandings.length})</span>
          </button>

          <button
            onClick={() => setActiveResultTab('review')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors ${
              activeResultTab === 'review'
                ? 'bg-orange-600 text-white'
                : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-500'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Question Corrections ({resultQuestions.length})</span>
          </button>
        </div>

        <span className="text-[11px] font-mono text-zinc-400">★ Official Leaderboard logs 1st attempts only</span>
      </div>

      {/* TAB 1: LEADERBOARD */}
      {activeResultTab === 'standings' ? (
        <section className="space-y-6">
          {standingsPage === 0 && !standingsSearch && podiumSlots.length > 0 && (
            <div className={`grid ${podiumColsClass} gap-2 sm:gap-4 items-end pt-2`}>
              {podiumSlots.map(({ rank, item }) => {
                const isMe = (item.name || '').toLowerCase() === user.fullName.toLowerCase();
                return (
                  <div
                    key={item.id}
                    className={`rounded-2xl sm:rounded-3xl p-2.5 sm:p-5 flex flex-col items-center justify-center text-center gap-1.5 sm:gap-2 min-w-0 max-w-full ${
                      rank === 1
                        ? 'bg-gradient-to-b from-amber-500/20 via-orange-500/10 to-transparent border-2 border-amber-500/60 py-4 sm:py-7 shadow-lg'
                        : rank === 2
                        ? 'bg-zinc-100/80 dark:bg-zinc-900/90 border border-zinc-300 dark:border-zinc-700 py-3 sm:py-5'
                        : 'bg-orange-950/10 dark:bg-orange-950/30 border border-orange-500/30 py-3 sm:py-5'
                    }`}
                  >
                    <div
                      className={`flex items-center justify-center rounded-xl sm:rounded-2xl flex-shrink-0 ${
                        rank === 1
                          ? 'w-11 h-11 sm:w-14 sm:h-14 bg-gradient-to-br from-amber-400 to-orange-600 text-white shadow-md'
                          : rank === 2
                          ? 'w-9 h-9 sm:w-11 sm:h-11 bg-zinc-300 dark:bg-zinc-700 text-zinc-900 dark:text-white'
                          : 'w-9 h-9 sm:w-10 sm:h-10 bg-amber-800 text-amber-100'
                      }`}
                    >
                      {rank === 1 ? (
                        <Trophy className="w-5 h-5 sm:w-7 sm:h-7" />
                      ) : rank === 2 ? (
                        <Medal className="w-4 h-4 sm:w-5 sm:h-5" />
                      ) : (
                        <Award className="w-4 h-4 sm:w-5 sm:h-5" />
                      )}
                    </div>

                    <div className="min-w-0 w-full px-0.5">
                      <span className="font-mono text-[9px] sm:text-[10px] uppercase font-extrabold text-orange-600 dark:text-amber-400 block">
                        #{rank} Place
                      </span>
                      <h4 className="font-extrabold text-xs sm:text-base truncate">
                        {item.name} {isMe && <span className="text-orange-600">(You)</span>}
                      </h4>
                      <span className="text-[10px] sm:text-xs text-zinc-500 block truncate">{item.dept}</span>
                    </div>

                    <div className="text-center font-mono flex-shrink-0">
                      <span className="text-base sm:text-xl font-extrabold text-orange-600 dark:text-amber-400 block">
                        {formatStandingScore(item, matchedSitting || result).primary}
                      </span>
                      <span className="text-[10px] sm:text-xs text-teal-600 dark:text-teal-400 whitespace-nowrap">
                        ⚡ {formatDuration(item.timeSecs)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-extrabold text-base">
                All Challengers — {result.sittingTitle || result.title}
              </h2>
              <p className="text-xs text-zinc-500">Ranked by 1st-attempt accuracy, then finish speed.</p>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative w-56">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={standingsSearch}
                  onChange={(e) => {
                    setStandingsSearch(e.target.value);
                    setStandingsPage(0);
                  }}
                  placeholder="Find candidate or course..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl app-surface text-xs"
                />
              </div>

              <div className="flex items-center gap-1 font-mono text-xs">
                <button
                  disabled={standingsPage === 0}
                  onClick={() => setStandingsPage((p) => Math.max(0, p - 1))}
                  className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 disabled:opacity-30"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-1.5">
                  {standingsPage + 1}/{totalStandingPages}
                </span>
                <button
                  disabled={standingsPage >= totalStandingPages - 1}
                  onClick={() => setStandingsPage((p) => Math.min(totalStandingPages - 1, p + 1))}
                  className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 disabled:opacity-30"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border-y border-zinc-200 dark:border-zinc-800">
            {paginatedTestStandings.map((row) => {
              const globalRank = testStandings.findIndex((item) => item.id === row.id) + 1;
              const isMe = row.id === result.entryId || (row.name || '').toLowerCase() === user.fullName.toLowerCase();

              return (
                <div
                  key={row.id}
                  className={`py-3.5 px-3 flex items-center justify-between text-xs sm:text-sm ${
                    isMe ? 'bg-orange-500/[0.06] font-semibold' : ''
                  }`}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <span
                      className={`w-7 h-7 rounded-xl font-mono text-xs font-bold flex items-center justify-center flex-shrink-0 ${
                        globalRank === 1
                          ? 'bg-amber-500 text-black'
                          : globalRank === 2
                          ? 'bg-zinc-300 dark:bg-zinc-700 text-zinc-900 dark:text-white'
                          : globalRank === 3
                          ? 'bg-orange-800 text-amber-100'
                          : 'bg-zinc-200 dark:bg-zinc-900 text-zinc-500'
                      }`}
                    >
                      {globalRank}
                    </span>
                    <div className="min-w-0">
                      <span className="font-bold block truncate">
                        {row.name} {isMe && <span className="text-orange-600">(You)</span>}
                      </span>
                      <span className="text-xs text-zinc-500 block truncate">{row.dept}</span>
                    </div>
                  </div>

                  <div className="text-right font-mono flex-shrink-0">
                    <span className="font-extrabold text-orange-600 dark:text-orange-400 block">
                      {formatStandingScore(row, matchedSitting || result).primary}
                    </span>
                    <span className="text-xs text-teal-600 dark:text-teal-400">{formatDuration(row.timeSecs)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        /* TAB 2: QUESTION CORRECTIONS */
        <section className="space-y-6">
          {/* Subject filter (combos only) */}
          {isComboResult && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <span className="text-[10px] font-mono uppercase text-zinc-400 flex items-center gap-1 flex-shrink-0">
                <Layers className="w-3 h-3 text-orange-500" /> Subject:
              </span>
              {['ALL', ...subjectCodes].map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => {
                    setReviewSubject(code);
                    setReviewPage(0);
                  }}
                  className={`px-3 py-1 rounded-lg text-xs font-mono font-bold whitespace-nowrap flex-shrink-0 transition-colors ${
                    reviewSubject === code
                      ? 'bg-orange-600 text-white'
                      : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-500 hover:text-zinc-900 dark:hover:text-white'
                  }`}
                >
                  {code === 'ALL' ? 'All subjects' : code}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              {[
                { id: 'all', label: `All (${resultQuestions.length})` },
                { id: 'missed', label: `Missed (${missedQuestions.length})` },
                { id: 'correct', label: `Correct (${correctQuestionCount})` }
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => {
                    setReviewFilter(tab.id);
                    setReviewPage(0);
                  }}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                    reviewFilter === tab.id
                      ? 'bg-zinc-900 dark:bg-white text-white dark:text-black'
                      : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-500'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-mono text-zinc-500 mr-1">
                Page {reviewPage + 1} of {totalPages}
              </span>
              <button
                disabled={reviewPage === 0}
                onClick={() => setReviewPage((p) => Math.max(0, p - 1))}
                className="px-3 py-1.5 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs font-semibold disabled:opacity-35 flex items-center gap-1"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Prev 3</span>
              </button>
              <button
                disabled={reviewPage >= totalPages - 1}
                onClick={() => setReviewPage((p) => Math.min(totalPages - 1, p + 1))}
                className="px-3 py-1.5 rounded-xl bg-orange-600 text-white text-xs font-semibold disabled:opacity-35 flex items-center gap-1"
              >
                <span>Next 3</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {filteredQuestions.length === 0 ? (
            <div className="py-12 text-center text-xs text-zinc-500 border-y border-zinc-200 dark:border-zinc-800">
              No questions match this filter.
            </div>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border-y border-zinc-200 dark:border-zinc-800">
              {paginatedReview.map((q) => {
                const userSelected = resultAnswers[q.id];
                const isAnswered = userSelected !== undefined && userSelected !== null && userSelected !== '';
                const isCorrect = isAnswered && userSelected === q.correctIndex;
                const isSaved = bookmarks.some((b) => b.id === q.id);
                const selectedOptionText = isAnswered ? q.options?.[userSelected] : null;
                const correctOptionText = q.options?.[q.correctIndex];

                return (
                  <div key={q.id} className="py-6 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-zinc-900 dark:bg-zinc-800 text-white">
                          {questionLabel(q)}
                        </span>
                        <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-500/20">
                          {q.courseCode}
                        </span>
                        {isCorrect ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/10 text-xs font-bold text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Correct
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-500/10 text-xs font-bold text-red-500">
                            <XCircle className="w-3.5 h-3.5" />{' '}
                            {isAnswered ? 'Incorrect' : 'Not Answered'}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-gradient-to-r from-orange-600/15 via-amber-500/15 to-orange-600/10 border border-orange-500/35 text-orange-700 dark:text-orange-300 font-mono text-[10px] font-extrabold tracking-widest uppercase">
                          <span className="w-1.5 h-1.5 rounded-full bg-orange-500" />
                          <span>AIA•ACADEMY</span>
                        </span>
                      </div>

                      <button
                        onClick={() => onToggleBookmark(q)}
                        className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 flex-shrink-0 ${
                          isSaved ? 'bg-orange-600 text-white' : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-500'
                        }`}
                      >
                        <Bookmark className="w-3.5 h-3.5" />
                        <span>{isSaved ? 'Saved' : 'Bookmark'}</span>
                      </button>
                    </div>

                    {q.passage && (
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 bg-teal-500/5 p-3 rounded-xl border-l-4 border-teal-500">
                        {q.passage}
                      </p>
                    )}

                    <p className="font-bold text-base">{q.question}</p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs sm:text-sm">
                      {q.options.map((opt, optIdx) => {
                        const isRightAnswer = optIdx === q.correctIndex;
                        const isUserWrongChoice = optIdx === userSelected && !isRightAnswer;

                        return (
                          <div
                            key={optIdx}
                            className={`p-3 rounded-xl border flex items-center gap-2.5 ${
                              isRightAnswer
                                ? 'bg-teal-500/10 border-teal-500 text-teal-800 dark:text-teal-300 font-semibold'
                                : isUserWrongChoice
                                ? 'bg-red-500/10 border-red-500 text-red-600 dark:text-red-400'
                                : 'border-zinc-200 dark:border-zinc-800 text-zinc-500'
                            }`}
                          >
                            <span className="font-mono font-bold">{['A', 'B', 'C', 'D', 'E'][optIdx]}.</span>
                            <span>{opt}</span>
                          </div>
                        );
                      })}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className={`rounded-xl border p-3 text-xs ${
                        isCorrect
                          ? 'border-emerald-500/40 bg-emerald-500/10'
                          : 'border-red-500/30 bg-red-500/5'
                      }`}>
                        <span className="block text-[10px] uppercase tracking-wider font-bold text-zinc-500 mb-1">
                          Your answer
                        </span>
                        <span className={`font-semibold ${
                          isCorrect ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600 dark:text-red-400'
                        }`}>
                          {isAnswered ? selectedOptionText ?? 'Selected option unavailable' : 'Not answered'}
                        </span>
                      </div>
                      <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs">
                        <span className="block text-[10px] uppercase tracking-wider font-bold text-zinc-500 mb-1">
                          Correct answer
                        </span>
                        <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                          {correctOptionText ?? 'Correct option unavailable'}
                        </span>
                      </div>
                    </div>

                    {q.explanation && (
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 bg-zinc-100/80 dark:bg-zinc-900/80 p-3.5 rounded-xl border-l-4 border-orange-600">
                        <strong className="text-zinc-900 dark:text-white">Rationale: </strong>
                        {q.explanation}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
