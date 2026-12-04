/**
 * Shared dynamic scoring engine for AIA Academy.
 *
 * STANDARD mode:
 *   percentage = Math.round((correctCount / totalQuestions) * 100)
 *
 * JAMB mode (zero hardcoding):
 *   Every distinct subject in the paper is scaled to 100 marks regardless of how
 *   many questions it has (e.g., 60 Qs for English + 40 Qs for 3 other subjects,
 *   or 25/20/20/20).
 *     subjectScaled = Math.round((subjectCorrect / subjectTotal) * 100)
 *     scaledScore   = sum(subjectScaled)
 *     maxScore      = subjectCount * 100  (e.g., 4 subjects -> 400)
 *     percentage    = Math.round((scaledScore / maxScore) * 100)
 */

export function normalizeScoringMode(mode) {
  return String(mode || 'STANDARD').toUpperCase() === 'JAMB' ? 'JAMB' : 'STANDARD';
}

export function isJambScoring(item) {
  if (!item) return false;
  return normalizeScoringMode(item.scoringMode ?? item.scoring_mode) === 'JAMB';
}

export function calculateExamScore(questions = [], answers = {}, scoringMode = 'STANDARD') {
  const safeQuestions = Array.isArray(questions) ? questions : [];
  const safeAnswers =
    answers && typeof answers === 'object' && !Array.isArray(answers) ? answers : {};
  const mode = normalizeScoringMode(scoringMode);

  const totalQuestions = safeQuestions.length;
  let correctCount = 0;
  const bySubject = new Map();

  for (const q of safeQuestions) {
    const code = q?.courseCode || q?.courseId || 'GENERAL';
    if (!bySubject.has(code)) {
      bySubject.set(code, { code, total: 0, correct: 0, attempted: 0 });
    }
    const bucket = bySubject.get(code);
    bucket.total += 1;

    const picked = safeAnswers[q.id];
    const hasAnswer = picked !== undefined && picked !== null && picked !== '';
    if (hasAnswer) {
      bucket.attempted += 1;
      if (Number(picked) === Number(q.correctIndex)) {
        bucket.correct += 1;
        correctCount += 1;
      }
    }
  }

  const subjectScores = Array.from(bySubject.values()).map((s) => {
    const scaled = s.total > 0 ? Math.round((s.correct / s.total) * 100) : 0;
    return {
      code: s.code,
      total: s.total,
      correct: s.correct,
      attempted: s.attempted,
      pct: scaled,
      scaled
    };
  });

  if (mode === 'JAMB' && subjectScores.length > 0) {
    const maxScore = subjectScores.length * 100;
    const scaledScore = subjectScores.reduce((sum, s) => sum + s.scaled, 0);
    const percentage = maxScore > 0 ? Math.round((scaledScore / maxScore) * 100) : 0;
    return {
      totalQuestions,
      correctCount,
      percentage,
      scoringMode: 'JAMB',
      scaledScore,
      maxScore,
      subjectScores
    };
  }

  const percentage = totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0;
  return {
    totalQuestions,
    correctCount,
    percentage,
    scoringMode: 'STANDARD',
    scaledScore: null,
    maxScore: null,
    subjectScores
  };
}

export function getSubjectCountForSitting(sit, fallback = 4) {
  if (!sit) return fallback;
  if (Array.isArray(sit.comboSittingIds) && sit.comboSittingIds.length > 1) {
    return sit.comboSittingIds.length;
  }
  if (Array.isArray(sit.comboSubjects) && sit.comboSubjects.length > 1) {
    return sit.comboSubjects.length;
  }
  if (Array.isArray(sit.allowedCourses) && sit.allowedCourses.length > 1) {
    return sit.allowedCourses.length;
  }
  return fallback;
}

export function getJambMaxForSitting(sit) {
  return Math.max(1, getSubjectCountForSitting(sit, 4)) * 100;
}

export function getCutOffScore(passMarkPct = 50, maxScore = 400) {
  return Math.round((Number(passMarkPct || 50) / 100) * Number(maxScore || 400));
}

export function formatStandingScore(row, sitting = null) {
  const pct = Number(row?.score ?? row?.percentage ?? 0);
  const jamb =
    row?.scaledScore !== undefined &&
    row?.scaledScore !== null &&
    Number(row?.maxScore) > 0 &&
    (isJambScoring(row) || isJambScoring(sitting));

  if (jamb) {
    return {
      isJamb: true,
      primary: `${row.scaledScore}/${row.maxScore}`,
      secondary: `${pct}%`,
      scaledScore: Number(row.scaledScore),
      maxScore: Number(row.maxScore),
      pct
    };
  }

  // Fallback for a JAMB sitting whose older row only has percentage
  if (isJambScoring(sitting)) {
    const maxScore = getJambMaxForSitting(sitting);
    const est = Math.round((pct / 100) * maxScore);
    return {
      isJamb: true,
      primary: `${est}/${maxScore}`,
      secondary: `${pct}%`,
      scaledScore: est,
      maxScore,
      pct
    };
  }

  return {
    isJamb: false,
    primary: `${pct}%`,
    secondary: null,
    scaledScore: null,
    maxScore: null,
    pct
  };
}
