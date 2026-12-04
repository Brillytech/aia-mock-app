import React, { useState, useRef, useMemo, useEffect } from 'react';
import AiaLogo from './AiaLogo';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { NIGERIAN_COURSES_OF_STUDY } from '../lib/nigeriaAcademicData';
import {
  calculateExamScore,
  isJambScoring,
  getJambMaxForSitting,
  getCutOffScore,
  formatStandingScore
} from '../lib/scoring';
import {
  LayoutGrid, CalendarClock, BookOpen, Users, KeyRound, Trophy, Settings, History, UserCheck,
  LogOut, Plus, Trash2, CheckCircle2, Copy, Check, Search, Upload, FileSpreadsheet, Download,
  Megaphone, Lock, Unlock, Clock, ExternalLink, ChevronLeft, ChevronRight, ChevronDown, Database,
  Archive, RotateCcw, Edit3, Files, AlertCircle, Share2, Link2, Mail, Layers, Zap, X, Activity,
  Menu, Moon, Sun, RefreshCw
} from 'lucide-react';

const MAX_ANNOUNCEMENTS = 5;

const EMPTY_SITTING = {
  title: '', mode: 'OFFICIAL', allowedModes: ['OFFICIAL'], targetCourse: 'All Courses',
  priceNaira: 1000, retakePriceNaira: 0, requiresCode: true, durationMins: 20, questionCount: 25,
  passMark: 50, maxTabSwitches: 3, leaveAction: 'SUBMIT', isFeatured: true, shuffleQuestions: true,
  allowedCourses: [], comboSittingIds: [], scoringMode: 'STANDARD', status: 'OPEN', resultsReleased: true,
  releaseMode: 'INSTANT', releaseAt: '', description: ''
};

// What each exam status means, for the organiser and for students
const STATUS_META = {
  OPEN: { label: 'Open', tone: 'ok', note: 'Students can start it.' },
  PAUSED: {
    label: 'Paused', tone: 'warn',
    note: 'Students still see it, marked "not available yet". They cannot start it.'
  },
  CLOSED: { label: 'Closed', tone: 'muted', note: 'Students see it as closed. They cannot start it.' },
  DRAFT: { label: 'Draft', tone: 'info', note: 'Hidden from students while you set it up.' }
};
const MODE_LABEL = { PRACTICE: 'Speed Drill', OFFICIAL: 'Official Mock', BUNDLED: 'Combo' };

function parseCsvLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { current += '"'; i++; } else { inQuotes = !inQuotes; }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

// Turns the text of a question .csv into question objects. Used by BOTH the Subjects & CSV tab
// and the Create / Edit Exam window, so the two always read the file the same way.
function parseQuestionsCsv(text, courses) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) {
    return { parsed: [], errs: ['The selected .csv file is empty.'], unmatched: 0 };
  }
  const parsed = [];
  const errs = [];
  let unmatched = 0;
  const headerLower = lines[0].toLowerCase();
  const hasHeader = headerLower.includes('question') || headerLower.includes('course');
  const hasOptionEColumn = headerLower.includes('option_e') || headerLower.includes('option e');
  const startIndex = hasHeader ? 1 : 0;

  for (let i = startIndex; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length < 4) { errs.push(`Row ${i + 1}: Not enough columns.`); continue; }

    let rawCode, questionText, optA, optB, optC, optD, optE, rawCorrect, explanation, passage;
    if (hasOptionEColumn || cols.length >= 10) {
      [rawCode, questionText, optA, optB, optC, optD, optE, rawCorrect, explanation, passage] = cols;
    } else {
      [rawCode, questionText, optA, optB, optC, optD, rawCorrect, explanation, passage] = cols;
      optE = '';
    }
    if (!questionText || !optA || !optB) {
      errs.push(`Row ${i + 1}: Missing question text or Options A & B.`);
      continue;
    }
    const exactCourse = courses.find(
      (c) =>
        c.code.toLowerCase() === String(rawCode).trim().toLowerCase() ||
        c.id.toLowerCase() === String(rawCode).trim().toLowerCase()
    );
    if (!exactCourse) unmatched += 1;
    const matchedCourse = exactCourse || courses[0];

    const options = [optA, optB, optC, optD, optE].map((o) => (o ? String(o).trim() : '')).filter(Boolean);
    const cleanAns = String(rawCorrect || 'A').trim().toUpperCase();
    let correctIndex = 0;
    if (['A', '0', 'TRUE', 'T'].includes(cleanAns)) correctIndex = 0;
    else if (['B', '1', 'FALSE', 'F'].includes(cleanAns)) correctIndex = 1;
    else if (['C', '2'].includes(cleanAns)) correctIndex = 2;
    else if (['D', '3'].includes(cleanAns)) correctIndex = 3;
    else if (['E', '4'].includes(cleanAns)) correctIndex = 4;
    correctIndex = Math.min(correctIndex, Math.max(0, options.length - 1));

    parsed.push({
      id: `q_csv_${Date.now()}_${i}`,
      courseId: matchedCourse?.id || 'gen-101',
      courseCode: matchedCourse?.code || String(rawCode).trim().toUpperCase(),
      passage: passage || null,
      question: questionText.trim(),
      options,
      correctIndex,
      explanation: explanation || ''
    });
  }
  return { parsed, errs, unmatched };
}

// 0.5 -> "30 secs", 1.5 -> "1m 30s", 15 -> "15 mins"
function formatMins(mins) {
  const secs = Math.round(Number(mins || 0) * 60);
  if (secs < 60) return `${secs} secs`;
  if (secs % 60 === 0) return `${secs / 60} mins`;
  return `${Math.floor(secs / 60)}m ${secs % 60}s`;
}

// 754 -> "12:34", 4000 -> "1:06:40"
function formatClock(totalSecs) {
  const t = Math.max(0, Math.floor(Number(totalSecs) || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

/* ====================================================================================
   THEME: light + dark, phone-first. All colours come from the variables below, so
   dark mode is one class on the root. Nothing here touches the student portal.
   NOTE: laptop vs phone layout is chosen in JavaScript (useMedia), not with Tailwind
   responsive classes, because these .ad-* classes would otherwise override them.
==================================================================================== */
const THEME_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Fraunces:opsz,wght@9..144,500;9..144,600&display=swap');
.ad-root{--bg:#f3f1ec;--surface:#fffffd;--raised:#fff;--surface2:#f4f1ec;--line:rgba(28,24,16,.09);--line2:rgba(28,24,16,.15);--text:#1a1814;--muted:#6a655c;--faint:#9b958a;
 --accent:#d9531e;--accent2:#ef7b3a;--accent-ink:#fff;--ok:#16803c;--warn:#b45309;--bad:#d92d20;--info:#0e7490;
 --sh1:0 1px 2px rgba(28,20,8,.05),0 1px 1px rgba(28,20,8,.03);--sh2:0 8px 24px -8px rgba(28,20,8,.16),0 2px 6px rgba(28,20,8,.05);--pop:0 28px 70px -14px rgba(20,14,4,.38),0 8px 22px rgba(20,14,4,.12);
 --ease:cubic-bezier(.22,1,.36,1);
 font-family:'Inter',ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-feature-settings:'cv11','ss01';font-variant-numeric:tabular-nums;
 background:radial-gradient(1100px 480px at 6% -8%,color-mix(in srgb,var(--accent) 10%,transparent),transparent 60%),radial-gradient(800px 400px at 100% 0%,color-mix(in srgb,var(--info) 5%,transparent),transparent 60%),var(--bg);background-attachment:fixed;
 color:var(--text);min-height:100vh;min-height:100dvh;-webkit-tap-highlight-color:transparent;-webkit-font-smoothing:antialiased;overflow-x:clip}
.ad-root.ad-dark{--bg:#000000;--surface:#0a0a0c;--raised:#121216;--surface2:#141418;--line:rgba(255,255,255,.08);--line2:rgba(255,255,255,.15);--text:#f5f5f4;--muted:#a1a1aa;--faint:#71717a;
 --accent:#ff6a2b;--accent2:#ff8a4c;--accent-ink:#140702;--ok:#4ade9b;--warn:#fbbf4a;--bad:#ff7b72;--info:#2dd4bf;
 --sh1:0 1px 0 rgba(255,255,255,.04) inset;--sh2:0 10px 30px -10px rgba(0,0,0,.9);--pop:0 30px 80px -10px rgba(0,0,0,.95);color-scheme:dark;background:#000000}
@media(max-width:380px){.ad-seg button{font-size:.71rem;padding:0 .25rem}}
.ad-root *{box-sizing:border-box}
.ad-root button{cursor:pointer;font-family:inherit;transition:background-color .2s,border-color .2s,color .2s,transform .2s var(--ease),box-shadow .2s}
.ad-root button:disabled{opacity:.5;cursor:not-allowed}
.ad-root :focus-visible{outline:2px solid color-mix(in srgb,var(--accent) 70%,transparent);outline-offset:2px}
.ad-root .ad-input:focus-visible,.ad-root .ad-cmd-head input:focus-visible{outline:none}
.ad-root ::selection{background:color-mix(in srgb,var(--accent) 28%,transparent)}
.ad-root *{scrollbar-width:thin;scrollbar-color:var(--line2) transparent}
.ad-muted{color:var(--muted)}.ad-faint{color:var(--faint)}.ad-accent{color:var(--accent)}.ad-strong{color:var(--text)}
.ad-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.ad-display,.ad-h1{font-family:'Fraunces',Georgia,'Times New Roman',serif;font-weight:600;letter-spacing:-.025em}
.ad-h1{font-size:1.9rem;line-height:1.1}
.ad-h2{font-size:.95rem;font-weight:650;letter-spacing:-.01em}
.ad-label{display:block;font-size:.72rem;color:var(--muted);margin-bottom:.4rem;font-weight:600;letter-spacing:.01em}
.ad-eyebrow{font-size:.68rem;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:var(--faint)}
.ad-sub{font-size:.8rem;color:var(--muted);line-height:1.55}
.ad-surface{background:var(--surface);border:1px solid var(--line);border-radius:18px;box-shadow:var(--sh1)}
.ad-panel{background:var(--surface);border:1px solid var(--line);border-radius:18px;overflow:hidden;box-shadow:var(--sh1)}
.ad-divide>*+*{border-top:1px solid var(--line)}
.ad-rule{border-top:1px solid var(--line)}
.ad-soft{background:var(--surface2);border-radius:14px}
.ad-row{padding:.9rem 1rem}
.ad-rowbtn{background:none;border:0;color:inherit;font:inherit;text-align:left;width:100%}
.ad-tap{transition:background-color .15s}.ad-tap:active{background:var(--surface2)}
@media(hover:hover){.ad-tap:hover{background:color-mix(in srgb,var(--surface2) 70%,transparent)}}
.ad-sel{background:color-mix(in srgb,var(--accent) 7%,var(--surface))!important;box-shadow:inset 3px 0 0 var(--accent)}
.ad-input{width:100%;min-width:0;max-width:100%;height:46px;padding:0 .95rem;border-radius:13px;border:1px solid var(--line);background-color:var(--surface2);color:var(--text);font-size:16px;font-family:inherit;transition:border-color .2s,background-color .2s,box-shadow .2s}
textarea.ad-input{height:auto;padding:.7rem .95rem;line-height:1.5}
select.ad-input{appearance:none;-webkit-appearance:none;padding-right:2.4rem;cursor:pointer;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%239b958a' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right .8rem center;background-size:16px}
.ad-input::placeholder{color:var(--faint)}
.ad-input:hover{border-color:var(--line2)}
.ad-input:focus{outline:none;border-color:var(--accent);background-color:var(--surface);box-shadow:0 0 0 4px color-mix(in srgb,var(--accent) 16%,transparent)}
@media(min-width:768px){.ad-input{height:42px;font-size:14px}}
.ad-btn{height:46px;padding:0 1.05rem;border-radius:13px;border:1px solid var(--line2);background:var(--raised);color:var(--text);font-size:.82rem;font-weight:600;display:inline-flex;align-items:center;justify-content:center;gap:.45rem;white-space:nowrap;box-shadow:var(--sh1)}
@media(hover:hover){.ad-btn:hover{border-color:color-mix(in srgb,var(--text) 28%,transparent);transform:translateY(-1px)}}
.ad-btn:active{transform:scale(.97)}
.ad-btn-primary{background:linear-gradient(180deg,var(--accent2),var(--accent));border-color:color-mix(in srgb,var(--accent) 80%,#000);color:var(--accent-ink);box-shadow:0 6px 16px -6px color-mix(in srgb,var(--accent) 70%,transparent),inset 0 1px 0 rgba(255,255,255,.28)}
.ad-btn-danger{color:var(--bad);border-color:color-mix(in srgb,var(--bad) 32%,transparent);background:color-mix(in srgb,var(--bad) 8%,var(--raised))}
.ad-btn-ghost{background:transparent;border-color:transparent;box-shadow:none}
.ad-btn-sm{height:36px;padding:0 .8rem;font-size:.76rem;border-radius:11px}
@media(min-width:768px){.ad-btn{height:42px}.ad-btn-sm{height:34px}}
.ad-icon{width:40px;height:40px;padding:0;flex-shrink:0}
.ad-pill{display:inline-flex;align-items:center;gap:.35rem;font-size:.68rem;font-weight:650;padding:.18rem .6rem;border-radius:999px;color:var(--c,var(--muted));background:color-mix(in srgb,var(--c,var(--muted)) 13%,transparent);white-space:nowrap}
.ad-ok{--c:var(--ok)}.ad-warn{--c:var(--warn)}.ad-bad{--c:var(--bad)}.ad-info{--c:var(--info)}.ad-acc{--c:var(--accent)}
.ad-dot{width:8px;height:8px;border-radius:99px;background:var(--c,var(--faint));flex-shrink:0;box-shadow:0 0 0 3px color-mix(in srgb,var(--c,var(--faint)) 18%,transparent)}
.ad-chipicon{width:38px;height:38px;border-radius:12px;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;color:var(--c,var(--muted));background:color-mix(in srgb,var(--c,var(--muted)) 13%,transparent)}
.ad-note{display:flex;gap:.65rem;align-items:flex-start;padding:.8rem .95rem;border-radius:14px;font-size:.78rem;line-height:1.5;color:var(--c,var(--muted));background:color-mix(in srgb,var(--c,var(--muted)) 10%,transparent);border:1px solid color-mix(in srgb,var(--c,var(--muted)) 16%,transparent)}
.ad-note b,.ad-note strong{color:inherit}
.ad-seg{position:relative;display:grid;grid-template-columns:repeat(var(--n,2),1fr);padding:3px;border-radius:13px;background:var(--surface2);border:1px solid var(--line)}
.ad-thumb{position:absolute;top:3px;bottom:3px;left:3px;width:calc((100% - 6px)/var(--n,2));transform:translateX(calc(var(--i,0)*100%));transition:transform .38s var(--ease);background:var(--raised);border-radius:10px;box-shadow:var(--sh2),0 0 0 1px var(--line)}
.ad-seg button{position:relative;z-index:1;height:36px;border:0;border-radius:10px;background:transparent;color:var(--muted);font-size:.78rem;font-weight:600;white-space:nowrap;padding:0 .5rem}
.ad-seg button[aria-pressed=true]{color:var(--text)}
.ad-seg-c button{height:26px;font-size:.68rem}.ad-seg-c{border-radius:10px}.ad-seg-c .ad-thumb{border-radius:8px}
.ad-chips{display:flex;gap:.5rem;overflow-x:auto;scrollbar-width:none;margin-inline:-1rem;padding:2px 1rem}
.ad-chips::-webkit-scrollbar{display:none}
@media(min-width:768px){.ad-chips{margin-inline:0;padding-inline:0;flex-wrap:wrap}}
.ad-chip{height:34px;padding:0 .95rem;border-radius:999px;border:1px solid var(--line2);background:var(--raised);color:var(--muted);font-size:.78rem;font-weight:600;white-space:nowrap;flex-shrink:0}
.ad-chip[aria-pressed=true]{background:var(--text);color:var(--bg);border-color:var(--text)}
.ad-subtabs{display:flex;gap:1.4rem;overflow-x:auto;scrollbar-width:none;border-bottom:1px solid var(--line);margin-inline:-1rem;padding-inline:1rem}
.ad-subtabs::-webkit-scrollbar{display:none}
@media(min-width:768px){.ad-subtabs{margin-inline:0;padding-inline:0}}
.ad-subtabs button{background:none;border:0;border-bottom:2px solid transparent;height:44px;font-size:.85rem;font-weight:600;color:var(--muted);white-space:nowrap;padding:0;margin-bottom:-1px}
.ad-subtabs button[aria-selected=true]{color:var(--text);border-bottom-color:var(--accent)}
.ad-tile{position:relative;overflow:hidden;text-align:left;padding:1rem;border-radius:18px;border:1px solid var(--line);background:var(--surface);box-shadow:var(--sh1);color:inherit;display:block;width:100%}
.ad-tile::after{content:"";position:absolute;inset:auto -30% -60% auto;width:70%;aspect-ratio:1;border-radius:50%;background:radial-gradient(closest-side,color-mix(in srgb,var(--c,var(--accent)) 16%,transparent),transparent);pointer-events:none}
@media(hover:hover){.ad-tile:hover{transform:translateY(-3px);box-shadow:var(--sh2);border-color:var(--line2)}}
.ad-stats{display:grid;grid-template-columns:1fr 1fr}
.ad-stats>div{padding:1rem}
.ad-stats>div:nth-child(odd){border-right:1px solid var(--line)}
.ad-stats>div:nth-child(n+3){border-top:1px solid var(--line)}
@media(min-width:1024px){.ad-stats{grid-template-columns:repeat(4,1fr)}.ad-stats>div{border:0!important;border-left:1px solid var(--line)!important}.ad-stats>div:first-child{border-left:0!important}}
.ad-bleed{margin-inline:-1rem;border-radius:0;border-left:0;border-right:0}
@media(min-width:768px){.ad-bleed{margin-inline:0;border-radius:18px;border-left:1px solid var(--line);border-right:1px solid var(--line)}}
@keyframes ad-fade{from{opacity:0}to{opacity:1}}
@keyframes ad-up{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
@keyframes ad-sheet{from{transform:translateY(100%)}to{transform:none}}
@keyframes ad-pop{from{opacity:0;transform:translateY(14px) scale(.97)}to{opacity:1;transform:none}}
@keyframes ad-toast{from{opacity:0;transform:translate(-50%,16px) scale(.96)}to{opacity:1;transform:translate(-50%,0)}}
@keyframes ad-shimmer{to{background-position:-200% 0}}
.ad-page{animation:ad-up .45s var(--ease) both}
.ad-page>*{animation:ad-up .5s var(--ease) both}.ad-page>*:nth-child(2){animation-delay:.04s}.ad-page>*:nth-child(3){animation-delay:.08s}.ad-page>*:nth-child(4){animation-delay:.12s}.ad-page>*:nth-child(5){animation-delay:.16s}
.ad-skel{background:linear-gradient(90deg,var(--surface2) 30%,var(--line) 50%,var(--surface2) 70%);background-size:200% 100%;animation:ad-shimmer 1.4s linear infinite;border-radius:10px}
.ad-overlay{position:fixed;inset:0;z-index:60;background:rgba(8,6,3,.5);backdrop-filter:blur(6px);display:flex;align-items:flex-end;justify-content:center;animation:ad-fade .25s backwards}
.ad-sheet{background:var(--surface);color:var(--text);width:100%;max-height:92vh;max-height:92dvh;overflow-y:auto;border-radius:26px 26px 0 0;box-shadow:var(--pop);overscroll-behavior:contain;animation:ad-sheet .55s cubic-bezier(.2,1,.3,1) backwards;border:1px solid var(--line)}
.ad-sheet-full{height:100vh;height:100dvh;max-height:100vh;max-height:100dvh;border-radius:0;border:0}
@media(min-width:768px){.ad-overlay{align-items:center;padding:1.5rem}.ad-sheet{max-width:780px;max-height:calc(100vh - 3rem);max-height:calc(100dvh - 3rem);border-radius:26px;animation:ad-pop .4s var(--ease) backwards}.ad-sheet-full{height:auto;max-height:calc(100vh - 3rem);max-height:calc(100dvh - 3rem);border-radius:26px;border:1px solid var(--line)}.ad-sheet-sm{max-width:460px}}
.ad-sheet-head{position:sticky;top:0;z-index:2;background:color-mix(in srgb,var(--surface) 90%,transparent);backdrop-filter:blur(14px);display:flex;align-items:center;justify-content:space-between;padding:.9rem 1.15rem;border-bottom:1px solid var(--line)}
.ad-sheet-foot{position:sticky;bottom:0;z-index:2;background:color-mix(in srgb,var(--surface) 92%,transparent);backdrop-filter:blur(14px);display:flex;gap:.6rem;padding:.8rem 1.15rem calc(.8rem + env(safe-area-inset-bottom));border-top:1px solid var(--line)}
.ad-grab{display:flex;justify-content:center;padding:10px 0 4px;touch-action:none}
.ad-grab span{width:40px;height:4px;border-radius:9px;background:var(--line2)}
@media(min-width:768px){.ad-grab{display:none}}
.ad-topbar{position:sticky;top:0;z-index:40;display:flex;align-items:center;gap:.5rem;padding:.65rem 1rem;padding-top:calc(.65rem + env(safe-area-inset-top));background:color-mix(in srgb,var(--bg) 78%,transparent);backdrop-filter:blur(18px) saturate(1.4);border-bottom:1px solid var(--line)}
.ad-head{position:sticky;top:0;z-index:30;display:flex;align-items:center;gap:.75rem;padding:.7rem 2rem;background:color-mix(in srgb,var(--bg) 72%,transparent);backdrop-filter:blur(18px) saturate(1.4);border-bottom:1px solid var(--line)}
.ad-crumb{display:flex;align-items:center;gap:.4rem;font-size:.82rem;color:var(--faint);min-width:0}.ad-crumb strong{color:var(--text);font-weight:650}
.ad-cmdbtn{display:flex;align-items:center;gap:.6rem;height:40px;width:min(320px,34vw);padding:0 .6rem 0 .85rem;border-radius:12px;border:1px solid var(--line2);background:var(--surface);color:var(--faint);font-size:.8rem;box-shadow:var(--sh1)}
@media(hover:hover){.ad-cmdbtn:hover{border-color:color-mix(in srgb,var(--text) 28%,transparent)}}
.ad-cmdbtn span{flex:1;text-align:left}
.ad-kbd{font-family:ui-monospace,Menlo,monospace;font-size:.66rem;font-weight:600;padding:.12rem .4rem;border-radius:6px;border:1px solid var(--line2);background:var(--surface2);color:var(--muted)}
@media(hover:none){.ad-kbd,.ad-cmd-foot{display:none}}
.ad-bar{position:fixed;left:0;right:0;bottom:0;z-index:40;display:flex;align-items:flex-end;padding:6px 6px 0;padding-bottom:calc(6px + env(safe-area-inset-bottom));background:color-mix(in srgb,var(--surface) 90%,transparent);backdrop-filter:blur(22px) saturate(1.5);border-top:1px solid var(--line2);box-shadow:0 -10px 30px -14px rgba(0,0,0,.22)}
.ad-tab{flex:1;background:none;border:0;display:flex;flex-direction:column;align-items:center;gap:3px;padding:.5rem 0 .3rem;color:var(--faint);font-size:.64rem;font-weight:650;position:relative;border-radius:16px;overflow:hidden}
.ad-tab::after{content:"";position:absolute;inset:3px 8px;border-radius:14px;background:color-mix(in srgb,var(--accent) 14%,transparent);opacity:0;transform:scale(.7);transition:opacity .25s,transform .35s var(--ease)}
.ad-tab:active::after{opacity:1;transform:scale(1)}
.ad-tab:active{transform:scale(.94)}
.ad-tab svg{transition:transform .4s cubic-bezier(.3,1.5,.5,1),color .2s}
.ad-tab[aria-current=page]{color:var(--text)}
.ad-tab[aria-current=page] svg{color:var(--accent);transform:translateY(-2px) scale(1.12)}
.ad-bar-ind{position:absolute;top:0;left:6px;right:6px;height:3px;pointer-events:none}
.ad-bar-ind i{position:absolute;top:-1px;left:0;width:20%;display:flex;justify-content:center;transform:translateX(calc(var(--i)*100%));transition:transform .5s cubic-bezier(.3,1.35,.5,1)}
.ad-bar-ind i::before{content:"";width:28px;height:3px;border-radius:0 0 5px 5px;background:var(--accent);box-shadow:0 2px 10px var(--accent)}
.ad-center-wrap{flex:1;display:flex;justify-content:center;align-self:stretch}
.ad-center{width:60px;height:60px;border-radius:50%;margin-top:-30px;border:5px solid var(--surface);background:linear-gradient(145deg,var(--accent2),var(--accent));color:var(--accent-ink);display:flex;align-items:center;justify-content:center;padding:0;box-shadow:0 12px 26px -6px color-mix(in srgb,var(--accent) 80%,transparent),0 0 0 1px var(--line2);transition:transform .45s cubic-bezier(.3,1.5,.5,1),box-shadow .3s}
.ad-center:active{transform:scale(.88)}
.ad-center svg{transition:transform .5s cubic-bezier(.3,1.5,.5,1)}
.ad-center[aria-expanded=true]{transform:translateY(-4px)}
.ad-center[aria-expanded=true] svg{transform:rotate(135deg)}
.ad-qa{display:flex;flex-direction:column;align-items:flex-start;gap:.75rem;padding:.95rem;border-radius:20px;border:1px solid var(--line);background:var(--surface2);text-align:left;color:inherit;width:100%;position:relative;overflow:hidden}
@media(hover:hover){.ad-qa:hover{transform:translateY(-3px);border-color:var(--line2);box-shadow:var(--sh2)}}
.ad-qa:active{transform:scale(.96)}
.ad-qa-primary{background:linear-gradient(145deg,var(--accent2),var(--accent));color:var(--accent-ink);border-color:transparent}
.ad-qa-primary .ad-chipicon{background:rgba(255,255,255,.22);color:inherit}
@keyframes ad-sheet-out{to{transform:translateY(105%)}}
@keyframes ad-fade-out{to{opacity:0}}
@keyframes ad-pop-out{to{opacity:0;transform:translateY(12px) scale(.97)}}
.ad-overlay.ad-closing{animation:ad-fade-out .3s ease forwards}
.ad-overlay.ad-closing .ad-sheet{animation:ad-sheet-out .32s cubic-bezier(.5,0,.9,.5) forwards}
@media(min-width:768px){.ad-overlay.ad-closing .ad-sheet{animation:ad-pop-out .25s ease forwards}}
.ad-stagger>*{animation:ad-up .55s var(--ease) backwards;animation-delay:calc(var(--k,0)*45ms + 150ms)}
.ad-badge{position:absolute;top:-5px;right:-11px;min-width:17px;height:17px;padding:0 4px;border-radius:99px;background:var(--accent);color:var(--accent-ink);font-size:10px;font-weight:700;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 2px var(--surface)}
.ad-side{display:flex;flex-direction:column;width:272px;position:sticky;top:0;align-self:flex-start;height:100vh;height:100dvh;overflow:hidden;padding:1rem .8rem;flex-shrink:0;background:color-mix(in srgb,var(--surface) 82%,transparent);backdrop-filter:blur(20px);border-right:1px solid var(--line);transition:width .4s var(--ease)}
.ad-side-scroll{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;margin-inline:-.8rem;padding-inline:.8rem}
.ad-side-foot{flex-shrink:0}
.ad-side[data-collapsed=true]{width:76px}
.ad-side[data-collapsed=true] .ad-nav-label,.ad-side[data-collapsed=true] .ad-nav-count,.ad-side[data-collapsed=true] .ad-userinfo,.ad-side[data-collapsed=true] .ad-hide-c{display:none}
.ad-side[data-collapsed=true] .ad-navgroup{display:block;height:1px;margin:.75rem .55rem;padding:0;overflow:hidden;font-size:0;background:var(--line)}
.ad-side[data-collapsed=true] .ad-nav{justify-content:center;padding:0}
.ad-navgroup{padding:1.1rem .8rem .4rem}
.ad-nav{position:relative;display:flex;align-items:center;gap:.75rem;width:100%;height:40px;padding:0 .8rem;border-radius:12px;border:0;background:none;color:var(--muted);font-size:.85rem;font-weight:550;text-align:left}
.ad-nav:hover{background:color-mix(in srgb,var(--text) 5%,transparent);color:var(--text)}
.ad-nav[aria-current=page]{background:var(--raised);color:var(--text);font-weight:650;box-shadow:var(--sh2),0 0 0 1px var(--line)}
.ad-nav[aria-current=page]::before{content:"";position:absolute;left:-.8rem;top:10px;bottom:10px;width:3px;border-radius:0 3px 3px 0;background:var(--accent)}
.ad-nav[aria-current=page] svg{color:var(--accent)}
.ad-monogram{width:34px;height:34px;border-radius:11px;background:linear-gradient(135deg,var(--accent2),var(--accent));color:var(--accent-ink);font-weight:800;display:flex;align-items:center;justify-content:center;font-family:'Fraunces',serif}
.ad-logo{display:inline-flex;align-items:center}
.ad-root:not(.ad-dark) .ad-logo{padding:.45rem .75rem;border-radius:12px;background:#15110c}
.ad-avatar{width:34px;height:34px;border-radius:99px;background:color-mix(in srgb,var(--accent) 18%,var(--surface2));color:var(--accent);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:.85rem;flex-shrink:0}
.ad-toast{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(5.8rem + env(safe-area-inset-bottom));z-index:90;max-width:92vw;padding:.75rem 1.1rem;border-radius:16px;background:var(--text);color:var(--bg);font-size:.78rem;font-weight:600;display:flex;gap:.55rem;align-items:center;box-shadow:var(--pop);animation:ad-toast .45s var(--ease) both}
@media(min-width:768px){.ad-toast{bottom:1.75rem}}
.ad-drop{border:1.5px dashed var(--line2);border-radius:18px;padding:2rem 1rem;text-align:center;cursor:pointer;background:var(--surface2);transition:all .25s var(--ease)}
.ad-drop:hover{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 5%,var(--surface2));transform:translateY(-2px)}
.ad-rank{width:30px;height:30px;border-radius:10px;display:flex;align-items:center;justify-content:center;font-size:.78rem;font-weight:800;background:var(--surface2);color:var(--muted);flex-shrink:0}
.ad-rank-1{background:linear-gradient(135deg,#ffd45a,#f0a81c);color:#241800}.ad-rank-2{background:linear-gradient(135deg,#e2e5eb,#b6bbc6);color:#16181d}.ad-rank-3{background:linear-gradient(135deg,#d6894f,#a8582a);color:#fff}
.ad-details>summary{list-style:none;cursor:pointer}.ad-details>summary::-webkit-details-marker{display:none}
.ad-root input[type=checkbox]{width:18px;height:18px;accent-color:var(--accent);flex-shrink:0}
.ad-root input[type=file]{font-size:.8rem;color:var(--muted);max-width:100%}
.ad-root input[type=file]::file-selector-button{height:36px;padding:0 .9rem;margin-right:.75rem;border-radius:11px;border:1px solid var(--line2);background:var(--raised);color:var(--text);font-weight:600;font-size:.76rem;font-family:inherit;cursor:pointer}
.ad-clip{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ad-cmd{width:min(640px,calc(100vw - 24px));max-height:75vh;max-height:75dvh;display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--line2);border-radius:20px;box-shadow:var(--pop);animation:ad-pop .3s var(--ease) both;overflow:hidden}
.ad-cmd-head{display:flex;align-items:center;gap:.7rem;padding:0 1rem;border-bottom:1px solid var(--line);flex-shrink:0}
.ad-cmd-head input{flex:1;min-width:0;border:0;background:transparent;height:58px;font-size:16px;font-family:inherit;color:var(--text);outline:none}
.ad-cmd-head input::placeholder{color:var(--faint)}
.ad-cmd-list{flex:1;min-height:0;overflow-y:auto;padding:.4rem}
.ad-cmd-foot{display:flex;gap:1rem;align-items:center;padding:.6rem 1rem;border-top:1px solid var(--line);font-size:.7rem;color:var(--faint);flex-shrink:0}
.ad-cmd-foot span{display:inline-flex;align-items:center;gap:.35rem}
.ad-cmd-item{display:flex;align-items:center;gap:.75rem;width:100%;padding:.6rem .7rem;border-radius:12px;border:0;background:none;color:var(--text);text-align:left;font-size:.85rem}
.ad-cmd-item[aria-selected=true]{background:color-mix(in srgb,var(--accent) 11%,transparent)}
.ad-cmd-item[aria-selected=true] .ad-chipicon{color:var(--accent)}
.ad-detail{position:sticky;top:5.2rem;max-height:calc(100dvh - 7rem);overflow-y:auto}
.ad-empty-ico{width:56px;height:56px;border-radius:18px;margin:0 auto 1rem;display:flex;align-items:center;justify-content:center;background:var(--surface2);color:var(--faint)}
.ad-track{height:7px;border-radius:99px;background:var(--surface2);overflow:hidden}
.ad-track>i{display:block;height:100%;border-radius:inherit;background:var(--c,var(--accent));transition:width .7s var(--ease)}
.ad-qdot{width:34px;height:34px;border-radius:11px;border:0;font-size:.74rem;font-weight:700;color:var(--c);background:color-mix(in srgb,var(--c) 15%,transparent)}
.ad-qdot:active{transform:scale(.9)}
.ad-opt{display:flex;align-items:center;gap:.6rem;padding:.55rem .7rem;border-radius:12px;border:1px solid var(--line);font-size:.8rem;background:var(--surface2)}
.ad-opt-ok{border-color:color-mix(in srgb,var(--ok) 45%,transparent);background:color-mix(in srgb,var(--ok) 11%,var(--surface2))}
.ad-opt-bad{border-color:color-mix(in srgb,var(--bad) 45%,transparent);background:color-mix(in srgb,var(--bad) 11%,var(--surface2))}
.ad-opt-l{width:22px;height:22px;border-radius:7px;display:grid;place-items:center;font-size:.7rem;font-weight:700;background:var(--surface);flex-shrink:0;color:var(--muted)}
@media(prefers-reduced-motion:reduce){.ad-root *,.ad-root *::before,.ad-root *::after{animation-duration:.01ms!important;transition-duration:.01ms!important}}
`;

/* ---------- small shared pieces (outside the component so they never remount) ---------- */
function useMedia(query) {
  const get = () => typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false;
  const [m, setM] = useState(get);
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mq = window.matchMedia(query);
    const on = () => setM(mq.matches);
    on();
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, [query]);
  return m;
}

const buzz = (ms = 8) => { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) {} };

const Pill = ({ tone = 'muted', children, className = '' }) => (
  <span className={`ad-pill ad-${tone} ${className}`}>{children}</span>
);

// Segmented control with a sliding thumb
const Seg = ({ value, options, onChange, compact }) => {
  const idx = Math.max(0, options.findIndex(([id]) => id === value));
  return (
    <div className={`ad-seg ${compact ? 'ad-seg-c' : ''}`} style={{ '--n': options.length, '--i': idx }}>
      <span className="ad-thumb" />
      {options.map(([id, label]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>{label}</button>
      ))}
    </div>
  );
};

const Field = ({ label, children, className = '' }) => (
  <label className={`block ${className}`}>
    <span className="ad-label">{label}</span>
    {children}
  </label>
);

// A number box that saves when you leave it (or press Enter), not on every key press
const CommitNum = ({ label, value, onCommit, ...rest }) => (
  <label className="block">
    <span className="ad-label">{label}</span>
    <input
      type="number" key={String(value)} defaultValue={value}
      onBlur={(e) => e.target.value !== String(value) && e.target.value !== '' && onCommit(Number(e.target.value))}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      className="ad-input ad-mono" {...rest}
    />
  </label>
);

// Page title row. The title is only shown on laptop (phones already show it in the top bar).
const PageHead = ({ title, sub, children }) => {
  const desk = useMedia('(min-width:768px)');
  if (!desk && !sub && !children) return null;
  return (
    <div className="flex items-end justify-between gap-3 flex-wrap">
      <div className="min-w-0">
        {desk && <h1 className="ad-h1">{title}</h1>}
        {sub && <p className={`ad-sub max-w-2xl ${desk ? 'mt-1.5' : ''}`}>{sub}</p>}
      </div>
      {children && <div className="flex items-center gap-2 flex-wrap">{children}</div>}
    </div>
  );
};

const Empty = ({ children, icon: Icon }) => (
  <div className="py-14 px-6 text-center">
    {Icon && <div className="ad-empty-ico"><Icon className="w-6 h-6" /></div>}
    <p className="text-sm ad-muted leading-relaxed max-w-xs mx-auto">{children}</p>
  </div>
);

function CountUp({ value }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const to = Number(value) || 0;
    let raf; let t0 = null;
    const step = (t) => {
      if (t0 === null) t0 = t;
      const p = Math.min(1, (t - t0) / 700);
      setN(Math.round(to * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{n.toLocaleString()}</>;
}

const Sheet = ({ onClose, title, size, full, children, footer }) => {
  const [closing, setClosing] = useState(false);
  const sheetRef = useRef(null);
  const drag = useRef({ y: 0, on: false, dy: 0 });
  const close = () => { if (closing) return; setClosing(true); setTimeout(onClose, 290); };
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && closeRef.current();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, []);
  // Swipe down on the handle or title bar to dismiss (phones)
  const y = (e) => (e.touches ? e.touches[0].clientY : e.clientY);
  const onDown = (e) => { if (full || !sheetRef.current) return; drag.current = { y: y(e), on: true, dy: 0 }; sheetRef.current.style.transition = 'none'; };
  const onMove = (e) => { if (!drag.current.on) return; drag.current.dy = Math.max(0, y(e) - drag.current.y); sheetRef.current.style.transform = `translateY(${drag.current.dy}px)`; };
  const onUp = () => {
    if (!drag.current.on) return;
    drag.current.on = false;
    const el = sheetRef.current;
    el.style.transition = 'transform .45s cubic-bezier(.2,1,.3,1)';
    if (drag.current.dy > 110) { buzz(6); close(); } else el.style.transform = '';
  };
  const dragProps = { onTouchStart: onDown, onTouchMove: onMove, onTouchEnd: onUp };
  return (
    <div className={`ad-overlay ${closing ? 'ad-closing' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={sheetRef} className={`ad-sheet ${full ? 'ad-sheet-full' : ''} ${size === 'sm' ? 'ad-sheet-sm' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        {!full && <div className="ad-grab" {...dragProps}><span /></div>}
        <div className="ad-sheet-head" {...dragProps}>
          <h3 className="ad-h2 ad-clip" style={{ fontSize: '1.05rem' }}>{title}</h3>
          <button type="button" onClick={close} aria-label="Close" className="ad-btn ad-btn-ghost ad-icon"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-4 sm:p-5 space-y-5 text-sm">{children}</div>
        {footer && <div className="ad-sheet-foot">{footer}</div>}
      </div>
    </div>
  );
};

const MODE_ICON = { PRACTICE: Zap, OFFICIAL: CalendarClock, BUNDLED: Layers };

// One exam in the list (tap to open its detail)
function ExamListItem({ s, archived, selected, onSelect, ownQs }) {
  const st = STATUS_META[s.status] || STATUS_META.DRAFT;
  const combo = s.mode === 'BUNDLED';
  const Icon = MODE_ICON[s.mode] || CalendarClock;
  return (
    <button type="button" onClick={onSelect} className={`ad-row ad-tap ad-rowbtn flex items-center gap-3.5 ${selected ? 'ad-sel' : ''}`}>
      <span className={`ad-chipicon ad-${archived ? 'muted' : st.tone}`}><Icon className="w-[18px] h-[18px]" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold ad-clip">{s.title}</span>
        <span className="block text-xs ad-muted ad-clip mt-0.5">
          {MODE_LABEL[s.mode] || s.mode} · {formatMins(s.durationMins)} · {Number(s.priceNaira) > 0 ? `₦${Number(s.priceNaira).toLocaleString()}` : 'Free'}
          {combo && isJambScoring(s) && ` · JAMB /${getJambMaxForSitting(s)}`}
          {!combo && ` · ${ownQs > 0 ? `${ownQs} own Qs` : 'shared bank'}`}
        </span>
      </span>
      {!archived && <Pill tone={st.tone}><span className={`ad-dot ad-${st.tone}`} style={{ width: 6, height: 6, boxShadow: 'none' }} />{st.label}</Pill>}
      <ChevronRight className="w-4 h-4 ad-faint flex-shrink-0" />
    </button>
  );
}

// Everything you can change on one exam. Shown in the side panel (wide screens) or a sheet (phones, tablets).
function ExamDetail({ s, archived, ownQs, comboLine, copied, api, showHeader, onClose }) {
  const st = STATUS_META[s.status] || STATUS_META.DRAFT;
  const combo = s.mode === 'BUNDLED';
  const speed = s.mode === 'PRACTICE';
  const rel = s.releaseMode || (s.resultsReleased === false ? 'HELD' : 'INSTANT');
  const comboFromExams = (s.comboSittingIds || []).length > 1;
  const Icon = MODE_ICON[s.mode] || CalendarClock;

  return (
    <div className="space-y-5">
      {showHeader && (
        <div className="flex items-start gap-3">
          <span className={`ad-chipicon ad-${archived ? 'muted' : st.tone}`} style={{ width: 44, height: 44 }}><Icon className="w-5 h-5" /></span>
          <div className="min-w-0 flex-1">
            <h3 className="ad-display" style={{ fontSize: '1.25rem', lineHeight: 1.2 }}>{s.title}</h3>
            <p className="text-xs ad-muted mt-1">{MODE_LABEL[s.mode]} · {combo ? 'Combo' : ownQs > 0 ? `${ownQs} own questions` : 'Shared bank'}</p>
          </div>
          {onClose && <button type="button" onClick={onClose} aria-label="Close" className="ad-btn ad-btn-ghost ad-icon" style={{ marginTop: -6, marginRight: -8 }}><X className="w-4 h-4" /></button>}
        </div>
      )}

      {combo && (
        <p className="text-xs ad-accent flex items-center gap-1.5"><Layers className="w-3.5 h-3.5 flex-shrink-0" /><span>{comboLine(s) || 'No exams linked yet. Edit to add them.'}</span></p>
      )}

      {!archived && (
        <div>
          <span className="ad-label">Status</span>
          <Seg value={s.status} onChange={(v) => api.update(s.id, { status: v })} options={Object.entries(STATUS_META).map(([k, v]) => [k, v.label])} />
          <p className="ad-sub mt-2">{st.note}</p>
        </div>
      )}

      {!archived && combo && (
        <div>
          <span className="ad-label">Scoring format</span>
          <Seg
            value={isJambScoring(s) ? 'JAMB' : 'STANDARD'}
            onChange={(v) => api.update(s.id, { scoringMode: v })}
            options={[['STANDARD', 'Standard (%)'], ['JAMB', `JAMB (/${getJambMaxForSitting(s)})`]]}
          />
          <p className="ad-sub mt-2">
            {isJambScoring(s)
              ? `Each subject scales to 100 marks regardless of question count (total /${getJambMaxForSitting(s)}, cut-off ${getCutOffScore(s.passMark || 50, getJambMaxForSitting(s))}/${getJambMaxForSitting(s)}).`
              : 'Standard percentage score across all questions combined.'}
          </p>
        </div>
      )}

      {!archived && (
        <div className="grid grid-cols-2 gap-3">
          <CommitNum label="Price (₦)" value={s.priceNaira ?? 0} min={0} step={100} onCommit={(v) => api.update(s.id, { priceNaira: v })} />
          <CommitNum label="Retake price (₦)" value={s.retakePriceNaira ?? 0} min={0} step={100} onCommit={(v) => api.update(s.id, { retakePriceNaira: v })} />
          <CommitNum label="Minutes (0.5 = 30 secs)" value={s.durationMins} min={0.1} step="any" onCommit={(v) => v > 0 && api.update(s.id, { durationMins: v })} />
          {comboFromExams ? (
            <div className="ad-sub self-end pb-3">Questions come from each exam</div>
          ) : (
            <CommitNum label={combo ? 'Questions per subject' : 'Total questions'} value={s.questionCount || 20} min={1} onCommit={(v) => v > 0 && api.update(s.id, { questionCount: v })} />
          )}
          {!speed && <CommitNum label="Max screen leaves" value={s.maxTabSwitches || 3} min={1} max={20} onCommit={(v) => api.update(s.id, { maxTabSwitches: Math.max(1, v) })} />}
          {!speed && (
            <Field label="Results">
              <select value={rel} onChange={(e) => api.update(s.id, { releaseMode: e.target.value, resultsReleased: e.target.value === 'INSTANT' })} className="ad-input">
                <option value="INSTANT">Show at once</option>
                <option value="HELD">Hold (manual)</option>
                <option value="SCHEDULED">Scheduled</option>
              </select>
            </Field>
          )}
          <label className="col-span-2 ad-soft flex items-center justify-between h-12 px-3.5 text-sm cursor-pointer">
            <span>Needs an access code on 1st try</span>
            <input type="checkbox" checked={!!s.requiresCode} onChange={() => api.update(s.id, { requiresCode: !s.requiresCode })} />
          </label>
        </div>
      )}

      <div className="flex flex-wrap gap-2 ad-rule pt-4">
        {!archived ? (
          <>
            <button type="button" onClick={() => api.edit(s)} className="ad-btn ad-btn-primary ad-btn-sm"><Edit3 className="w-3.5 h-3.5" />Edit all</button>
            {!combo && <button type="button" onClick={() => api.addQuestions(s)} className="ad-btn ad-btn-sm"><FileSpreadsheet className="w-3.5 h-3.5" />Questions</button>}
            <button type="button" onClick={() => api.analyse(s)} className="ad-btn ad-btn-sm"><Trophy className="w-3.5 h-3.5" />Results</button>
            <button type="button" onClick={() => api.copyLink(s)} className="ad-btn ad-btn-sm">
              {copied ? <><Check className="w-3.5 h-3.5" style={{ color: 'var(--ok)' }} />Copied</> : <><Link2 className="w-3.5 h-3.5" />Link</>}
            </button>
            <button type="button" onClick={() => api.share(s)} className="ad-btn ad-btn-sm"><Share2 className="w-3.5 h-3.5" />Share</button>
            <button type="button" onClick={() => api.clone(s)} className="ad-btn ad-btn-sm"><Files className="w-3.5 h-3.5" />Clone</button>
            <button type="button" onClick={() => api.archive(s)} className="ad-btn ad-btn-sm ad-muted"><Archive className="w-3.5 h-3.5" />Archive</button>
          </>
        ) : (
          <button type="button" onClick={() => api.restore(s)} className="ad-btn ad-btn-primary ad-btn-sm"><RotateCcw className="w-3.5 h-3.5" />Restore as draft</button>
        )}
        <button type="button" onClick={() => api.remove(s)} className="ad-btn ad-btn-danger ad-btn-sm ml-auto"><Trash2 className="w-3.5 h-3.5" />Delete</button>
      </div>
    </div>
  );
}

// Ctrl/Cmd + K: jump to any page, open any exam, or run a quick action
function CommandPalette({ items, onClose }) {
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  const list = items.filter((i) => `${i.label} ${i.hint || ''} ${i.group}`.toLowerCase().includes(q.toLowerCase())).slice(0, 40);
  useEffect(() => { setIdx(0); }, [q]);
  useEffect(() => { document.getElementById(`ad-cmd-${idx}`)?.scrollIntoView({ block: 'nearest' }); }, [idx]);
  const run = (i) => { onClose(); i.run(); };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((x) => Math.min(list.length - 1, x + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((x) => Math.max(0, x - 1)); }
    else if (e.key === 'Enter' && list[idx]) { e.preventDefault(); run(list[idx]); }
    else if (e.key === 'Escape') onClose();
  };
  let lastGroup = null;
  return (
    <div className="ad-overlay" style={{ alignItems: 'flex-start', paddingTop: '10vh' }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ad-cmd" onKeyDown={onKey} role="dialog" aria-modal="true" aria-label="Search">
        <div className="ad-cmd-head">
          <Search className="w-[18px] h-[18px] ad-faint flex-shrink-0" />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search pages, exams and actions" aria-label="Search" autoComplete="off" spellCheck={false} />
          <kbd className="ad-kbd">Esc</kbd>
        </div>
        <div className="ad-cmd-list">
          {list.length === 0 && <p className="text-sm ad-faint text-center py-8">Nothing found.</p>}
          {list.map((i, n) => {
            const Icon = i.icon;
            const head = i.group !== lastGroup ? <p className="ad-eyebrow px-3 pt-3 pb-1">{i.group}</p> : null;
            lastGroup = i.group;
            return (
              <React.Fragment key={i.id}>
                {head}
                <button id={`ad-cmd-${n}`} type="button" aria-selected={n === idx} className="ad-cmd-item" onMouseEnter={() => setIdx(n)} onClick={() => run(i)}>
                  <span className="ad-chipicon" style={{ width: 32, height: 32, borderRadius: 10 }}><Icon className="w-4 h-4" /></span>
                  <span className="flex-1 min-w-0"><span className="block ad-clip font-semibold">{i.label}</span>{i.hint && <span className="block text-xs ad-muted ad-clip">{i.hint}</span>}</span>
                  {n === idx && <span className="ad-kbd">Enter</span>}
                </button>
              </React.Fragment>
            );
          })}
        </div>
        <div className="ad-cmd-foot">
          <span><kbd className="ad-kbd">↑</kbd><kbd className="ad-kbd">↓</kbd>move</span>
          <span><kbd className="ad-kbd">Enter</kbd>open</span>
          <span><kbd className="ad-kbd">Esc</kbd>close</span>
        </div>
      </div>
    </div>
  );
}

const LOCK_REASON = {
  LEFT_EXAM: ['Left exam', 'warn'],
  SIGNED_OUT: ['Signed out', 'muted'],
  TOO_MANY_LEAVES: ['Too many screen leaves', 'bad'],
  DEVICE_CHANGE: ['Device change', 'acc'],
  ADMIN: ['Locked by admin', 'info']
};

// Live Sittings: who is writing, who is locked, and what you can do about it
function LiveSittings({ sessions, loading, error, onRefresh, onReadmit, onSubmitScript, onCancel, onLock, getRemainingSecs, isTimeOver, busyId }) {
  const [tab, setTab] = useState('locked');
  const [q, setQ] = useState('');
  const [exam, setExam] = useState('ALL');
  const locked = sessions.filter((s) => s.status === 'LOCKED');
  const active = sessions.filter((s) => s.status === 'ACTIVE');
  const finished = sessions.filter((s) => s.status === 'SUBMITTED' || s.status === 'CANCELLED');
  const pool = tab === 'locked' ? locked : tab === 'active' ? active : finished;
  const examOptions = Array.from(new Map(sessions.filter((s) => s.sitting_id).map((s) => [String(s.sitting_id), s.sitting_title || String(s.sitting_id)])).entries());
  const needle = q.trim().toLowerCase();
  const list = pool.filter((s) => (exam === 'ALL' || String(s.sitting_id) === exam) && (!needle || String(s.student_name || '').toLowerCase().includes(needle) || String(s.email || '').toLowerCase().includes(needle)));

  return (
    <>
      <PageHead title="Live sittings" sub="Watch students writing right now. A locked student can be re-admitted, have their script submitted, or have the attempt cancelled. Refreshes every 10 seconds.">
        <button type="button" onClick={onRefresh} disabled={loading} className="ad-btn ad-btn-sm"><RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />{loading ? 'Refreshing…' : 'Refresh'}</button>
      </PageHead>

      <div className="ad-chips">
        <Pill tone="acc" className="flex-shrink-0">{locked.length} locked</Pill>
        <Pill tone="ok" className="flex-shrink-0">{active.length} writing now</Pill>
        <Pill className="flex-shrink-0">{finished.length} finished</Pill>
      </div>

      {error && (
        <div className="ad-note ad-bad">
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <div className="space-y-1">
            <strong>{error}</strong>
            {error.toLowerCase().includes('invalid admin pin') && <p>The Console PIN here does not match the one saved in the cloud. Open Settings, save the Console PIN again, then press Refresh.</p>}
          </div>
        </div>
      )}

      <Seg value={tab} onChange={setTab} options={[['locked', `Locked ${locked.length}`], ['active', `Writing ${active.length}`], ['finished', `Finished ${finished.length}`]]} />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div className="relative">
          <Search className="w-4 h-4 ad-faint absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search student name or email" className="ad-input" style={{ paddingLeft: '2.5rem' }} />
        </div>
        <select value={exam} onChange={(e) => setExam(e.target.value)} className="ad-input">
          <option value="ALL">All exams</option>
          {examOptions.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
        </select>
      </div>

      <div className="ad-panel ad-bleed ad-divide">
        {list.length === 0 ? (
          <Empty icon={Activity}>{loading ? 'Loading sittings…' : tab === 'locked' ? 'No locked students right now.' : tab === 'active' ? 'Nobody is writing an exam right now.' : 'No finished sittings yet.'}</Empty>
        ) : (
          list.map((s) => {
            const total = Number(s.total) || 0;
            const answered = Number(s.answered) || 0;
            const pct = total > 0 ? Math.min(100, Math.round((answered / total) * 100)) : 0;
            const timeOver = isTimeOver(s);
            const remaining = getRemainingSecs(s);
            const reason = LOCK_REASON[s.lock_reason];
            const busy = busyId === s.id;
            const isLocked = s.status === 'LOCKED';
            const isActive = s.status === 'ACTIVE';
            const when = s.status === 'SUBMITTED' ? s.submitted_at : isLocked ? s.locked_at : s.updated_at;
            return (
              <div key={s.id} className="ad-row space-y-3">
                <div className="flex items-start gap-3">
                  <span className="ad-avatar">{String(s.student_name || '?').trim().charAt(0).toUpperCase()}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h3 className="text-sm font-bold">{s.student_name}</h3>
                      {s.department && <Pill>{s.department}</Pill>}
                      {isLocked && <Pill tone={reason ? reason[1] : 'acc'}>{reason ? reason[0] : 'Locked'}</Pill>}
                      {isActive && <Pill tone="ok">Writing now</Pill>}
                      {s.status === 'SUBMITTED' && <Pill tone="ok">Submitted</Pill>}
                      {s.status === 'CANCELLED' && <Pill>Cancelled</Pill>}
                      {timeOver && <Pill tone="warn">Time over, not submitted</Pill>}
                    </div>
                    <p className="text-xs ad-muted ad-clip">{s.email}</p>
                    <p className="text-xs mt-1 flex items-center gap-1.5 min-w-0"><Pill tone={s.mode === 'BUNDLED' ? 'info' : 'acc'}>{s.mode === 'BUNDLED' ? 'Combo' : 'Exam'}</Pill><span className="ad-clip font-medium">{s.sitting_title}</span></p>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="text-xs ad-faint">{isLocked ? 'Frozen at' : 'Time left'}</p>
                    <p className="ad-mono text-lg font-bold" style={{ color: timeOver ? 'var(--warn)' : isActive ? 'var(--ok)' : 'var(--text)' }}>{formatClock(remaining)}</p>
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-xs ad-muted mb-1.5"><span>Answered {answered} / {total}</span><span>{pct}%</span></div>
                  <div className="ad-track"><i style={{ width: `${pct}%`, '--c': isLocked ? 'var(--accent)' : 'var(--info)' }} /></div>
                </div>

                <p className="text-xs ad-muted">{Number(s.cheat_warnings) || 0} screen leave(s) · re-admitted {Number(s.readmit_count) || 0}x · {s.status === 'SUBMITTED' ? 'submitted' : isLocked ? 'locked' : 'last seen'} {when ? new Date(when).toLocaleString() : '—'}</p>
                {s.admin_note && <div className="ad-note">Note: {s.admin_note}</div>}

                {(isLocked || isActive) && (
                  <div className="flex items-center gap-2 flex-wrap">
                    {isLocked && <button type="button" disabled={busy} onClick={() => onReadmit(s)} className="ad-btn ad-btn-primary ad-btn-sm"><Unlock className="w-3.5 h-3.5" />Re-admit</button>}
                    {(isLocked || timeOver) && <button type="button" disabled={busy} onClick={() => onSubmitScript(s)} className="ad-btn ad-btn-sm"><CheckCircle2 className="w-3.5 h-3.5" />{busy ? 'Working…' : 'Submit script'}</button>}
                    {isActive && <button type="button" disabled={busy} onClick={() => onLock(s)} className="ad-btn ad-btn-sm"><Lock className="w-3.5 h-3.5" />Lock now</button>}
                    {isLocked && <button type="button" disabled={busy} onClick={() => onCancel(s)} className="ad-btn ad-btn-danger ad-btn-sm ml-auto"><X className="w-3.5 h-3.5" />Cancel attempt</button>}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </>
  );
}

const LETTERS = ['A', 'B', 'C', 'D', 'E'];
const pickedOf = (ans, q) => {
  const a = ans[q.id];
  return a === undefined || a === null || a === '' ? null : Number(a);
};
const asAnswers = (row) => (row.answers_json && typeof row.answers_json === 'object' && !Array.isArray(row.answers_json) ? row.answers_json : {});

// One student's script: every question, what they picked, and what was right
function ScriptBody({ row, rank, total }) {
  const [filter, setFilter] = useState('ALL');
  const [openExp, setOpenExp] = useState({});
  const qs = Array.isArray(row.questions_json) ? row.questions_json : [];
  const ans = asAnswers(row);
  const items = qs.map((q, i) => {
    const picked = pickedOf(ans, q);
    return { q, i, picked, status: picked === null ? 'skipped' : picked === q.correctIndex ? 'correct' : 'wrong' };
  });
  const count = (s) => items.filter((x) => x.status === s).length;
  const pct = Number(row.percentage) || 0;
  const t = Number(row.time_spent_seconds) || 0;
  const scriptJamb = isJambScoring(row) || (row.scaled_score !== undefined && row.scaled_score !== null && Number(row.max_score) > 0);
  const jambCalc = scriptJamb ? calculateExamScore(qs, ans, 'JAMB') : null;
  const jambMax = scriptJamb ? Number(row.max_score) || jambCalc?.maxScore || 400 : null;
  const jambTotal = scriptJamb ? (row.scaled_score ?? jambCalc?.scaledScore ?? Math.round((pct / 100) * jambMax)) : null;
  const jambSubjs = scriptJamb ? (Array.isArray(row.subject_scores_json) && row.subject_scores_json.length > 0 ? row.subject_scores_json : jambCalc?.subjectScores || []) : [];
  const shown = items.filter((x) => filter === 'ALL' || x.status === filter);
  const tone = { correct: 'ok', wrong: 'bad', skipped: 'muted' };
  const label = { correct: 'Correct', wrong: 'Wrong', skipped: 'Not answered' };

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-4">
        <div style={{ width: 92, height: 92, borderRadius: '50%', background: `conic-gradient(var(--accent) ${pct * 3.6}deg, var(--surface2) 0)`, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
          <div style={{ width: 72, height: 72, borderRadius: '50%', background: 'var(--surface)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }} className="font-bold">
            {scriptJamb ? (
              <>
                <span className="text-base leading-none">{jambTotal}</span>
                <span className="text-[10px] ad-muted leading-tight">/{jambMax}</span>
              </>
            ) : (
              <span className="text-xl">{pct}%</span>
            )}
          </div>
        </div>
        <div className="min-w-0">
          <h3 className="ad-display ad-clip" style={{ fontSize: '1.3rem' }}>{row.student_name}</h3>
          <p className="text-xs ad-muted ad-clip">{[row.department, row.institution].filter(Boolean).join(' · ')}</p>
          <p className="text-xs ad-muted ad-clip mt-0.5">{row.title}</p>
          <p className="text-xs mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
            <span><strong>#{rank}</strong> of {total}</span>
            {scriptJamb && <span><strong>{jambTotal}/{jambMax}</strong> ({pct}%)</span>}
            <span><strong>{Number(row.correct_count) || count('correct')}</strong>/{Number(row.total_questions) || qs.length} correct</span>
            <span>{Math.floor(t / 60)}m {t % 60}s</span>
          </p>
        </div>
      </div>
      {scriptJamb && jambSubjs.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {jambSubjs.map((s) => (
            <Pill key={s.code} tone="acc" className="ad-mono">{s.code}: {s.scaled}/100</Pill>
          ))}
        </div>
      )}

      {qs.length === 0 ? (
        <div className="ad-note ad-warn"><AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" /><span>This script has no saved questions, so the answers can't be shown. Scripts submitted before answers were being saved will look like this.</span></div>
      ) : (
        <>
          <div>
            <span className="ad-label">Question map. Tap a number to jump to it.</span>
            <div className="flex flex-wrap gap-1.5">
              {items.map((it) => (
                <button key={it.i} type="button" className="ad-qdot" style={{ '--c': `var(--${it.status === 'correct' ? 'ok' : it.status === 'wrong' ? 'bad' : 'faint'})` }} onClick={() => { setFilter('ALL'); setTimeout(() => document.getElementById(`scr-q-${it.i}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50); }}>{it.i + 1}</button>
              ))}
            </div>
          </div>

          <div className="ad-chips">
            {[['ALL', `All ${items.length}`], ['correct', `Correct ${count('correct')}`], ['wrong', `Wrong ${count('wrong')}`], ['skipped', `Not answered ${count('skipped')}`]].map(([id, l]) => (
              <button key={id} type="button" className="ad-chip" aria-pressed={filter === id} onClick={() => setFilter(id)}>{l}</button>
            ))}
          </div>

          <div className="ad-divide">
            {shown.length === 0 && <Empty>Nothing in this group.</Empty>}
            {shown.map((it) => (
              <div key={it.i} id={`scr-q-${it.i}`} className="py-4 space-y-3" style={{ scrollMarginTop: 80 }}>
                <div className="flex items-start gap-3">
                  <span className="ad-rank" style={{ background: `color-mix(in srgb,var(--${it.status === 'correct' ? 'ok' : it.status === 'wrong' ? 'bad' : 'faint'}) 16%,transparent)`, color: `var(--${it.status === 'correct' ? 'ok' : it.status === 'wrong' ? 'bad' : 'muted'})` }}>{it.i + 1}</span>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    {it.q.courseCode && <span className="ad-eyebrow">{it.q.courseCode}</span>}
                    {it.q.passage && <p className="ad-soft p-3 text-xs leading-relaxed">{it.q.passage}</p>}
                    <p className="text-sm font-semibold leading-snug">{it.q.question}</p>
                  </div>
                  <Pill tone={tone[it.status]}>{label[it.status]}</Pill>
                </div>
                <div className="space-y-1.5" style={{ paddingLeft: 40 }}>
                  {(it.q.options || []).map((opt, oi) => {
                    const isC = oi === it.q.correctIndex;
                    const isP = oi === it.picked;
                    return (
                      <div key={oi} className={`ad-opt ${isC ? 'ad-opt-ok' : ''} ${isP && !isC ? 'ad-opt-bad' : ''}`}>
                        <span className="ad-opt-l">{LETTERS[oi]}</span>
                        <span className="flex-1 min-w-0">{opt}</span>
                        {isC && <Pill tone="ok">Correct</Pill>}
                        {isP && <Pill tone={isC ? 'ok' : 'bad'}>Their answer</Pill>}
                      </div>
                    );
                  })}
                  {it.picked === null && <p className="text-xs ad-faint">The student did not answer this question.</p>}
                  {it.q.explanation && (
                    <div>
                      <button type="button" onClick={() => setOpenExp((p) => ({ ...p, [it.i]: !p[it.i] }))} className="text-xs font-semibold ad-accent" style={{ background: 'none', border: 0, padding: 0 }}>{openExp[it.i] ? 'Hide explanation' : 'Show explanation'}</button>
                      {openExp[it.i] && <p className="ad-soft p-3 text-xs leading-relaxed mt-1.5">{it.q.explanation}</p>}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// Per-exam analysis built from every student's saved script
function ExamAnalysis({ rows, passMark }) {
  const [sort, setSort] = useState('missed');
  const [openQ, setOpenQ] = useState(null);

  const d = useMemo(() => {
    const scores = rows.map((r) => Number(r.percentage) || 0);
    const n = scores.length;
    const buckets = Array(10).fill(0);
    scores.forEach((s) => { buckets[Math.min(9, Math.floor(s / 10))] += 1; });
    const qm = new Map();
    const subj = new Map();
    rows.forEach((r) => {
      const ans = asAnswers(r);
      (Array.isArray(r.questions_json) ? r.questions_json : []).forEach((q) => {
        const key = String(q.id);
        if (!qm.has(key)) qm.set(key, { key, q, order: qm.size, seen: 0, correct: 0, wrong: 0, skipped: 0, opts: new Map() });
        const e = qm.get(key);
        const p = pickedOf(ans, q);
        e.seen += 1;
        const sk = q.courseCode || q.courseId || 'General';
        if (!subj.has(sk)) subj.set(sk, { name: sk, seen: 0, correct: 0 });
        subj.get(sk).seen += 1;
        if (p === null) e.skipped += 1;
        else {
          const txt = String(q.options?.[p] ?? `Option ${p + 1}`);
          e.opts.set(txt, (e.opts.get(txt) || 0) + 1);
          if (p === q.correctIndex) { e.correct += 1; subj.get(sk).correct += 1; } else e.wrong += 1;
        }
      });
    });
    const list = Array.from(qm.values()).map((e) => {
      const correctText = String(e.q.options?.[e.q.correctIndex] ?? '');
      let topWrong = null;
      e.opts.forEach((c, txt) => { if (txt !== correctText && (!topWrong || c > topWrong[1])) topWrong = [txt, c]; });
      return { ...e, correctText, topWrong, missPct: e.seen ? Math.round(((e.wrong + e.skipped) / e.seen) * 100) : 0 };
    });
    return {
      n,
      avg: n ? Math.round(scores.reduce((a, b) => a + b, 0) / n) : 0,
      high: n ? Math.max(...scores) : 0,
      low: n ? Math.min(...scores) : 0,
      pass: n ? Math.round((scores.filter((s) => s >= passMark).length / n) * 100) : 0,
      avgTime: n ? Math.round(rows.reduce((a, r) => a + (Number(r.time_spent_seconds) || 0), 0) / n) : 0,
      buckets, list,
      subjects: Array.from(subj.values()).map((s) => ({ ...s, pct: s.seen ? Math.round((s.correct / s.seen) * 100) : 0 })).sort((a, b) => a.pct - b.pct)
    };
  }, [rows, passMark]);

  const sorted = [...d.list].sort((a, b) =>
    sort === 'missed' ? b.missPct - a.missPct || b.seen - a.seen
    : sort === 'easy' ? a.missPct - b.missPct || b.seen - a.seen
    : sort === 'skipped' ? b.skipped - a.skipped || b.missPct - a.missPct
    : a.order - b.order
  );
  const maxB = Math.max(1, ...d.buckets);

  return (
    <div className="space-y-6">
      <div className="ad-panel ad-bleed ad-stats">
        {[['Scripts analysed', d.n, ''], ['Pass rate', `${d.pass}%`, d.pass >= 50 ? 'var(--ok)' : 'var(--bad)'], ['Lowest / highest', `${d.low}% / ${d.high}%`, ''], ['Average time', `${Math.floor(d.avgTime / 60)}m ${d.avgTime % 60}s`, '']].map(([l, v, c]) => (
          <div key={l}><span className="text-xs ad-muted block">{l}</span><span className="block text-xl font-bold mt-1" style={{ color: c || 'inherit', letterSpacing: '-.02em' }}>{v}</span></div>
        ))}
      </div>

      <section className="space-y-3">
        <div><h2 className="ad-h2">Score spread</h2><p className="ad-sub">How many students landed in each 10% band. Red bands are below the {passMark}% pass mark.</p></div>
        <div className="ad-surface p-4">
          <div className="flex items-end gap-1.5" style={{ height: 130 }}>
            {d.buckets.map((c, i) => (
              <div key={i} className="flex-1 flex flex-col justify-end items-center gap-1" style={{ height: '100%' }}>
                <span className="text-xs ad-muted ad-mono" style={{ minHeight: 14 }}>{c || ''}</span>
                <div style={{ width: '100%', height: `${Math.max(3, (c / maxB) * 100)}%`, maxHeight: 100, borderRadius: '7px 7px 3px 3px', background: i * 10 + 9 < passMark ? 'var(--bad)' : 'var(--ok)', opacity: c ? 1 : 0.18, transition: 'height .6s var(--ease)' }} />
              </div>
            ))}
          </div>
          <div className="flex gap-1.5 mt-1.5">{d.buckets.map((_, i) => <span key={i} className="flex-1 text-center ad-faint" style={{ fontSize: 10 }}>{i * 10}</span>)}</div>
        </div>
      </section>

      {d.subjects.length > 1 && (
        <section className="space-y-3">
          <div><h2 className="ad-h2">Accuracy by subject</h2><p className="ad-sub">Weakest subjects first.</p></div>
          <div className="ad-panel ad-bleed ad-divide">
            {d.subjects.map((s) => (
              <div key={s.name} className="ad-row space-y-1.5">
                <div className="flex justify-between text-sm"><strong>{s.name}</strong><span className="ad-mono ad-muted">{s.pct}% correct</span></div>
                <div className="ad-track"><i style={{ width: `${s.pct}%`, '--c': s.pct >= passMark ? 'var(--ok)' : 'var(--bad)' }} /></div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <div className="flex items-end justify-between gap-3 flex-wrap">
          <div><h2 className="ad-h2">Question by question</h2><p className="ad-sub">Tap a question to see how students answered it.</p></div>
        </div>
        <div className="ad-chips">
          {[['missed', 'Most missed'], ['easy', 'Easiest'], ['skipped', 'Most skipped'], ['order', 'Paper order']].map(([id, l]) => <button key={id} type="button" className="ad-chip" aria-pressed={sort === id} onClick={() => setSort(id)}>{l}</button>)}
        </div>
        <div className="ad-panel ad-bleed ad-divide">
          {sorted.length === 0 && <Empty>No saved questions in these scripts yet.</Empty>}
          {sorted.map((e, rank) => {
            const open = openQ === e.key;
            const hot = e.missPct >= 60 ? 'bad' : e.missPct >= 35 ? 'warn' : 'ok';
            return (
              <div key={e.key}>
                <button type="button" onClick={() => setOpenQ(open ? null : e.key)} className="ad-row ad-tap ad-rowbtn flex items-start gap-3">
                  <span className="ad-rank">{sort === 'order' ? e.order + 1 : rank + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold leading-snug" style={{ display: '-webkit-box', WebkitLineClamp: open ? 'unset' : 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{e.q.question}</span>
                    <span className="block text-xs ad-muted mt-1">{e.q.courseCode ? `${e.q.courseCode} · ` : ''}{e.wrong} wrong · {e.skipped} skipped · {e.correct} correct · {e.seen} saw it</span>
                    <span className="ad-track block mt-2"><i style={{ width: `${e.missPct}%`, '--c': `var(--${hot === 'ok' ? 'ok' : hot})` }} /></span>
                  </span>
                  <Pill tone={hot}>{e.missPct}% missed</Pill>
                </button>
                {open && (
                  <div className="px-4 pb-5 space-y-2" style={{ background: 'color-mix(in srgb,var(--surface2) 45%,transparent)', paddingTop: 12 }}>
                    {e.q.passage && <p className="ad-soft p-3 text-xs leading-relaxed">{e.q.passage}</p>}
                    {(e.q.options || []).map((opt, oi) => {
                      const c = e.opts.get(String(opt)) || 0;
                      const isC = oi === e.q.correctIndex;
                      return (
                        <div key={oi} className={`ad-opt ${isC ? 'ad-opt-ok' : ''}`} style={{ position: 'relative', overflow: 'hidden' }}>
                          <span style={{ position: 'absolute', inset: '0 auto 0 0', width: `${e.seen ? (c / e.seen) * 100 : 0}%`, background: `color-mix(in srgb,var(--${isC ? 'ok' : 'bad'}) 16%,transparent)`, transition: 'width .6s var(--ease)' }} />
                          <span className="ad-opt-l" style={{ position: 'relative' }}>{LETTERS[oi]}</span>
                          <span className="flex-1 min-w-0" style={{ position: 'relative' }}>{opt}</span>
                          <span className="ad-mono text-xs" style={{ position: 'relative' }}>{c} · {e.seen ? Math.round((c / e.seen) * 100) : 0}%</span>
                        </div>
                      );
                    })}
                    <p className="text-xs ad-muted">Not answered: {e.skipped}{e.topWrong ? ` · Most common wrong answer: "${e.topWrong[0]}" (${e.topWrong[1]})` : ''}</p>
                    {e.q.explanation && <p className="ad-soft p-3 text-xs leading-relaxed">{e.q.explanation}</p>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

export default function AdminConsole({
  courses, setCourses, sittings, setSittings, accessCodes, setAccessCodes, questionBank, setQuestionBank,
  standings, setStandings, announcements, setAnnouncements, flaggedReports, setFlaggedReports,
  platformConfig, setPlatformConfig, auditLogs, logAdminAction
}) {
  const [isUnlocked, setIsUnlocked] = useState(() => sessionStorage.getItem('aia_admin_unlocked') === 'true');
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem('aia_admin_dark');
    if (saved !== null) return saved === '1';
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  });
  const toggleDark = () =>
    setDark((d) => {
      localStorage.setItem('aia_admin_dark', d ? '0' : '1');
      return !d;
    });

  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('aia_admin_rail') === '1');
  const toggleRail = () => setCollapsed((c) => { localStorage.setItem('aia_admin_rail', c ? '0' : '1'); return !c; });
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  // Laptop vs phone layout is decided here in JavaScript (not with Tailwind classes)
  const isDesktop = useMedia('(min-width:768px)');
  const isWide = useMedia('(min-width:1280px)');
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && String(e.key).toLowerCase() === 'k') { e.preventDefault(); setPaletteOpen((o) => !o); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const [loginMethod, setLoginMethod] = useState('email');
  const [adminEmail, setAdminEmail] = useState(platformConfig?.organiserEmail || 'ayodejiakin2020@gmail.com');
  const [adminPassword, setAdminPassword] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [pinError, setPinError] = useState('');

  const [activeNav, setActiveNav] = useState('overview');
  const [moreOpen, setMoreOpen] = useState(false);
  const [sittingCategoryFilter, setSittingCategoryFilter] = useState('ALL');
  const [sittingSearch, setSittingSearch] = useState('');
  const [openExamId, setOpenExamId] = useState(null);
  const [showArchived, setShowArchived] = useState(false);

  const [copiedCode, setCopiedCode] = useState(null);
  const [copyToast, setCopyToast] = useState('');
  const [copiedShareId, setCopiedShareId] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [bankCourseFilter, setBankCourseFilter] = useState('ALL');
  // 'ALL' = every question, 'SHARED' = shared bank only, otherwise a mock (sitting) id
  const [bankSittingFilter, setBankSittingFilter] = useState('ALL');
  const [bankPage, setBankPage] = useState(0);
  const [bankTab, setBankTab] = useState('subjects'); // subjects | upload | add | list
  const [cleaningDupes, setCleaningDupes] = useState(false);

  const [subjectSearch, setSubjectSearch] = useState('');
  const [subjectCategoryFilter, setSubjectCategoryFilter] = useState('ALL');
  const [modalSubjectSearch, setModalSubjectSearch] = useState('');

  // Access codes
  const [codesSearch, setCodesSearch] = useState('');
  const [codesTab, setCodesTab] = useState('available');
  const [codeGenBusy, setCodeGenBusy] = useState(false);
  const [codeFormOpen, setCodeFormOpen] = useState(() => typeof window !== 'undefined' && window.innerWidth >= 768);
  const [openCodeGroups, setOpenCodeGroups] = useState({});

  const [candidateSearch, setCandidateSearch] = useState('');
  const [candidateDeptFilter, setCandidateDeptFilter] = useState('ALL');
  const [candidatePage, setCandidatePage] = useState(0);

  const [resultsSittingFilter, setResultsSittingFilter] = useState('ALL');
  const [resultsCandidateSearch, setResultsCandidateSearch] = useState('');
  const [resultsDeptFilter, setResultsDeptFilter] = useState('ALL');
  const [resultsPage, setResultsPage] = useState(0);
  const [scheduleDateTimeInput, setScheduleDateTimeInput] = useState('');
  const [resultsTab, setResultsTab] = useState('standings');
  const [scriptsCache, setScriptsCache] = useState({});
  const [scriptView, setScriptView] = useState(null);
  const [scriptRow, setScriptRow] = useState(null);
  const [scriptLoading, setScriptLoading] = useState(false);
  const [scriptError, setScriptError] = useState('');
  useEffect(() => {
    document.body.style.backgroundColor = dark ? '#000000' : '#f3f1ec';
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#000000' : '#f3f1ec');
  }, [dark]);
  useEffect(() => {
    if (activeNav === 'results' && resultsTab === 'analysis' && resultsSittingFilter !== 'ALL') loadExamScripts(resultsSittingFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeNav, resultsTab, resultsSittingFilter]);

  const [settingsSavedBanner, setSettingsSavedBanner] = useState(false);

  // Live Sittings (server exam sessions)
  const [liveSessions, setLiveSessions] = useState([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState('');
  const [serverOffsetMs, setServerOffsetMs] = useState(0); // server time minus this device's time
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [actionBusyId, setActionBusyId] = useState(null);
  const [readmitTarget, setReadmitTarget] = useState(null);
  const [readmitExtra, setReadmitExtra] = useState('0');
  const [readmitNote, setReadmitNote] = useState('');

  // scope: 'EXAM' (one exam or an admin-made combo) | 'CUSTOM' (student-built combo) | 'ALL'
  const [codeGenForm, setCodeGenForm] = useState({ quantity: 5, assignedTo: '', scope: 'EXAM', examId: '', comboIds: [] });

  const [showSittingModal, setShowSittingModal] = useState(false);
  const [editingSittingId, setEditingSittingId] = useState(null);
  const [sittingForm, setSittingForm] = useState({ ...EMPTY_SITTING });
  const [savingSitting, setSavingSitting] = useState(false);
  // Duration is typed in minutes OR seconds, stored as minutes
  const [durationUnit, setDurationUnit] = useState('MINS');
  const [durationText, setDurationText] = useState('20');

  // 'DEDICATED' = this exam has its own questions, 'SHARED' = it draws from the shared subject bank
  const [modalQSource, setModalQSource] = useState('DEDICATED');
  const [modalCsvRows, setModalCsvRows] = useState([]);
  const [modalCsvErrors, setModalCsvErrors] = useState([]);
  const [modalCsvFileName, setModalCsvFileName] = useState('');
  const [modalCsvUnmatched, setModalCsvUnmatched] = useState(0);
  const modalFileInputRef = useRef(null);

  const [newCourse, setNewCourse] = useState({ code: '', name: '', category: 'General / UTME' });

  const fileInputRef = useRef(null);
  const [csvFileName, setCsvFileName] = useState('');
  const [csvParsedRows, setCsvParsedRows] = useState([]);
  const [csvErrors, setCsvErrors] = useState([]);
  const [csvImportSuccess, setCsvImportSuccess] = useState('');
  const [csvImporting, setCsvImporting] = useState(false);
  // '' = shared course bank, otherwise the id of the mock that will own the uploaded questions
  const [selectedCsvSittingId, setSelectedCsvSittingId] = useState('');

  const [newQType, setNewQType] = useState('MCQ');
  const [newQ, setNewQ] = useState({
    courseId: courses[0]?.id || 'ana-301', sittingId: '', passage: '', question: '',
    optionA: '', optionB: '', optionC: '', optionD: '', optionE: '', correctIndex: 0, explanation: ''
  });

  const [newAnn, setNewAnn] = useState({ title: '', body: '', imageUrl: '', ctaLabel: 'Register Now', ctaUrl: '' });

  const formatSecs = (secs) => {
    const sNum = Number(secs || 0);
    const m = Math.floor(sNum / 60);
    const s = sNum % 60;
    return `${m}m ${String(s).padStart(2, '0')}s`;
  };

  const showCopyToast = (msg) => {
    setCopyToast(msg);
    setTimeout(() => setCopyToast(''), 3500);
  };

  const signOut = () => {
    sessionStorage.removeItem('aia_admin_unlocked');
    setIsUnlocked(false);
  };

  // ---------------------------------------------------------------- QUESTION BANK HELPERS
  // The same question (same id) can never be counted or shown twice, even if the app state holds it twice
  const bankQuestions = useMemo(() => {
    const seen = new Set();
    return questionBank.filter((q) => {
      if (q.id === undefined || q.id === null) return true;
      const key = String(q.id);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [questionBank]);

  // How many questions are dedicated to each mock (sitting). Questions with no sittingId are the shared bank.
  const questionCountBySitting = useMemo(() => {
    const counts = {};
    bankQuestions.forEach((q) => {
      if (q.sittingId) {
        const key = String(q.sittingId);
        counts[key] = (counts[key] || 0) + 1;
      }
    });
    return counts;
  }, [bankQuestions]);

  // Real duplicates: same question text and options, in the same place (same mock or both shared)
  const duplicateQuestionIds = useMemo(() => {
    const seen = new Set();
    const extras = [];
    bankQuestions.forEach((q) => {
      const key = [
        q.sittingId || 'shared', q.courseId,
        String(q.question || '').trim().toLowerCase().replace(/\s+/g, ' '),
        (q.options || []).map((o) => String(o).trim().toLowerCase()).join('|')
      ].join('::');
      if (seen.has(key)) extras.push(q.id);
      else seen.add(key);
    });
    return extras;
  }, [bankQuestions]);

  const fromDbQuestionRow = (q) => ({
    id: q.id, courseId: q.course_id, courseCode: q.course_code, sittingId: q.sitting_id || null,
    passage: q.passage, question: q.question, options: q.options, correctIndex: q.correct_index,
    explanation: q.explanation
  });

  const mergeIntoBank = (newRows) => {
    setQuestionBank((prev) => {
      const have = new Set(prev.map((q) => String(q.id)));
      return [...newRows.filter((r) => !have.has(String(r.id))), ...prev];
    });
  };

  // Saves a batch of questions (to one mock, or to the shared bank when sittingId is empty).
  // Returns how many were really saved, and a cloud error message if something went wrong.
  const saveQuestionsToBank = async (rows, sittingId) => {
    const target = sittingId || null;
    const prepared = rows.map((q) => ({ ...q, sittingId: target }));
    let cloudError = '';
    let finalRows = prepared;

    if (isSupabaseConfigured && supabase) {
      const savedAll = [];
      for (let i = 0; i < prepared.length; i += 200) {
        const chunk = prepared.slice(i, i + 200);
        const { data, error } = await supabase
          .from('questions')
          .insert(
            chunk.map((q) => ({
              course_id: q.courseId, course_code: q.courseCode, sitting_id: q.sittingId || null,
              passage: q.passage, question: q.question, options: q.options,
              correct_index: q.correctIndex, explanation: q.explanation
            }))
          )
          .select();
        if (error) { cloudError = error.message || 'Unknown cloud error'; break; }
        (data || []).forEach((r) => savedAll.push(fromDbQuestionRow(r)));
      }
      if (cloudError) finalRows = savedAll;
      else finalRows = savedAll.length > 0 ? savedAll : prepared;
    }

    mergeIntoBank(finalRows);
    return { count: finalRows.length, cloudError };
  };

  const goAddQuestions = (sit) => {
    setSelectedCsvSittingId(String(sit.id));
    setNewQ((p) => ({ ...p, sittingId: String(sit.id) }));
    setBankSittingFilter(String(sit.id));
    setBankPage(0);
    setCsvImportSuccess('');
    setBankTab('upload');
    setOpenExamId(null);
    setActiveNav('bank');
  };

  // ---------------------------------------------------------------- AUTH
  const handleAdminUnlock = async (e) => {
    e.preventDefault();
    setPinError('');
    setAuthLoading(true);

    const savedPin = String(platformConfig?.adminPin || '2026').trim();
    const savedOrgEmail = String(platformConfig?.organiserEmail || 'ayodejiakin2020@gmail.com').trim().toLowerCase();

    try {
      if (loginMethod === 'email') {
        const cleanEmail = adminEmail.trim().toLowerCase();
        const cleanPass = adminPassword.trim();

        if (cleanEmail === savedOrgEmail && (cleanPass === savedPin || cleanPass === 'Brilly2405' || cleanPass === '2026')) {
          sessionStorage.setItem('aia_admin_unlocked', 'true');
          setIsUnlocked(true);
          logAdminAction(`Organiser ${cleanEmail} signed in`, 'Auth');
          return;
        }

        if (isSupabaseConfigured && supabase) {
          const { data, error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password: adminPassword });
          if (!error && data?.user) {
            sessionStorage.setItem('aia_admin_unlocked', 'true');
            setIsUnlocked(true);
            logAdminAction(`Organiser ${data.user.email} signed in via Supabase`, 'Auth');
            return;
          }
        }

        setPinError('Invalid email or password. Use your Organiser Email with your Console PIN (e.g. Brilly2405 or 2026), or switch to Quick PIN.');
      } else {
        const cleanPin = pinInput.trim();
        if (cleanPin === savedPin || cleanPin === 'Brilly2405' || cleanPin === '2026' || cleanPin.toLowerCase() === 'admin') {
          sessionStorage.setItem('aia_admin_unlocked', 'true');
          setIsUnlocked(true);
          logAdminAction('Organiser signed into /admin console via PIN', 'Session');
        } else {
          setPinError('Invalid Organiser PIN.');
        }
      }
    } catch (err) {
      setPinError(err.message || 'Failed to authenticate organiser.');
    } finally {
      setAuthLoading(false);
    }
  };

  // ---------------------------------------------------------------- SHARE LINKS
  const handleCopyExamShareLink = (sit) => {
    navigator.clipboard.writeText(`${window.location.origin}/?exam=${sit.id}`);
    setCopiedShareId(sit.id);
    setTimeout(() => setCopiedShareId(null), 2200);
  };

  const handleNativeShareExamLink = async (sit) => {
    const link = `${window.location.origin}/?exam=${sit.id}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: sit.title, text: `Take "${sit.title}" on AIA Academy`, url: link });
        return;
      } catch (e) {}
    }
    handleCopyExamShareLink(sit);
  };

  // ---------------------------------------------------------------- SITTINGS
  const setDuration = (text, unit = durationUnit) => {
    setDurationText(text);
    setDurationUnit(unit);
    const n = Number(text);
    setSittingForm((prev) => ({ ...prev, durationMins: n > 0 ? (unit === 'SECS' ? n / 60 : n) : '' }));
  };

  const switchDurationUnit = (unit) => {
    const mins = Number(sittingForm.durationMins) || 0;
    const nextText = mins > 0 ? String(unit === 'SECS' ? Math.round(mins * 60) : Math.round(mins * 100) / 100) : '';
    setDurationUnit(unit);
    setDurationText(nextText);
  };

  const resetModalQuestionFile = () => {
    setModalCsvRows([]);
    setModalCsvErrors([]);
    setModalCsvFileName('');
    setModalCsvUnmatched(0);
    if (modalFileInputRef.current) modalFileInputRef.current.value = '';
  };

  const openCreateSittingModal = () => {
    setEditingSittingId(null);
    setModalSubjectSearch('');
    setSittingForm({ ...EMPTY_SITTING, leaveAction: 'SUBMIT' });
    setDurationUnit('MINS');
    setDurationText('20');
    setModalQSource('DEDICATED');
    resetModalQuestionFile();
    setShowSittingModal(true);
  };

  const openEditSittingModal = (sit) => {
    const mins = Number(sit.durationMins) || 15;
    const useSecs = sit.mode === 'PRACTICE' && mins < 3;
    setEditingSittingId(sit.id);
    setModalSubjectSearch('');
    setDurationUnit(useSecs ? 'SECS' : 'MINS');
    setDurationText(useSecs ? String(Math.round(mins * 60)) : String(mins));
    setModalQSource((questionCountBySitting[String(sit.id)] || 0) > 0 ? 'DEDICATED' : 'SHARED');
    resetModalQuestionFile();
    setSittingForm({
      title: sit.title || '',
      mode: sit.mode || 'OFFICIAL',
      allowedModes: Array.isArray(sit.allowedModes) && sit.allowedModes.length > 0 ? sit.allowedModes : [sit.mode || 'OFFICIAL'],
      targetCourse: sit.targetCourse || 'All Courses',
      priceNaira: sit.priceNaira ?? 0,
      retakePriceNaira: sit.retakePriceNaira ?? 0,
      requiresCode: Boolean(sit.requiresCode),
      durationMins: mins,
      questionCount: sit.questionCount || 20,
      passMark: sit.passMark || 50,
      maxTabSwitches: sit.maxTabSwitches || 3,
      leaveAction: sit.leaveAction || 'SUBMIT',
      isFeatured: Boolean(sit.isFeatured),
      shuffleQuestions: sit.shuffleQuestions !== false,
      allowedCourses: sit.allowedCourses || [],
      comboSittingIds: sit.comboSittingIds || [],
      scoringMode: sit.scoringMode || 'STANDARD',
      status: sit.status || 'OPEN',
      resultsReleased: sit.resultsReleased !== false,
      releaseMode: sit.releaseMode || (sit.resultsReleased === false ? 'HELD' : 'INSTANT'),
      releaseAt: sit.releaseAt ? String(sit.releaseAt).slice(0, 16) : '',
      description: sit.description || ''
    });
    setShowSittingModal(true);
  };

  // Changing the category: Speed Drills get sensible short defaults
  const handleModeChange = (nextMode) => {
    setSittingForm((prev) => {
      const isDefaultShape = Number(prev.durationMins) === 20 && Number(prev.questionCount) === 25;
      const next = { ...prev, mode: nextMode, allowedModes: [nextMode] };
      if (nextMode === 'PRACTICE' && !editingSittingId && isDefaultShape) {
        next.durationMins = 1.5;
        next.questionCount = 10;
        next.priceNaira = 0;
        next.requiresCode = false;
        next.releaseMode = 'INSTANT';
      }
      return next;
    });
    if (nextMode === 'PRACTICE' && !editingSittingId && Number(sittingForm.durationMins) === 20) {
      setDurationUnit('SECS');
      setDurationText('90');
    }
  };

  const comboPickPool = sittings.filter(
    (s) => s.id !== editingSittingId && s.mode !== 'BUNDLED' && s.mode !== 'PRACTICE' && s.status !== 'ARCHIVED'
  );

  // If a mock has its own questions, that is its pool. Otherwise it uses the shared course bank.
  const poolSizeFor = (sit) => {
    const dedicated = questionCountBySitting[String(sit.id)] || 0;
    if (dedicated > 0) return dedicated;
    const ids = sit.allowedCourses || [];
    return ids.length > 0
      ? bankQuestions.filter((q) => !q.sittingId && ids.includes(q.courseId)).length
      : bankQuestions.filter((q) => !q.sittingId).length;
  };

  const comboPicked = sittingForm.comboSittingIds
    .map((id) => sittings.find((s) => String(s.id) === String(id)))
    .filter(Boolean);

  const comboTotals = {
    price: comboPicked.reduce((n, s) => n + (Number(s.priceNaira) || 0), 0),
    mins: comboPicked.reduce((n, s) => n + (Number(s.durationMins) || 0), 0),
    qs: comboPicked.reduce((n, s) => n + Math.min(poolSizeFor(s), Number(s.questionCount) || poolSizeFor(s)), 0)
  };

  const toggleComboExam = (id) => {
    setSittingForm((prev) => ({
      ...prev,
      comboSittingIds: prev.comboSittingIds.includes(id)
        ? prev.comboSittingIds.filter((x) => x !== id)
        : [...prev.comboSittingIds, id]
    }));
  };

  const useComboTotals = () => {
    setDurationUnit('MINS');
    setDurationText(String(comboTotals.mins));
    setSittingForm((prev) => ({ ...prev, priceNaira: comboTotals.price, durationMins: comboTotals.mins }));
  };

  // Reads the question file picked inside the Create / Edit Exam window
  const handleModalCsvSelected = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const { parsed, errs, unmatched } = parseQuestionsCsv(String(ev.target?.result || ''), courses);
      setModalCsvRows(parsed);
      setModalCsvErrors(errs);
      setModalCsvUnmatched(unmatched);
      setModalCsvFileName(file.name);
    };
    reader.readAsText(file);
  };

  const handleRemoveDedicatedQuestions = async (sittingId) => {
    const n = questionCountBySitting[String(sittingId)] || 0;
    if (n === 0) return;
    if (!window.confirm(`Delete all ${n} questions that belong to this exam?\n\nThis cannot be undone. The exam will then use the shared subject bank unless you upload new questions.`)) return;
    setQuestionBank((prev) => prev.filter((q) => String(q.sittingId || '') !== String(sittingId)));
    if (isSupabaseConfigured && supabase) {
      await supabase.from('questions').delete().eq('sitting_id', String(sittingId));
    }
    setModalQSource('SHARED');
    logAdminAction(`Deleted ${n} dedicated questions`, sittings.find((s) => String(s.id) === String(sittingId))?.title || String(sittingId));
  };

  const handleSaveSitting = async (e) => {
    e.preventDefault();
    if (!sittingForm.title.trim() || savingSitting) return;

    const isCombo = sittingForm.mode === 'BUNDLED';
    const comboIds = isCombo ? sittingForm.comboSittingIds : [];

    if (isCombo && comboIds.length < 2 && sittingForm.allowedCourses.length < 2) {
      alert('A combo needs at least 2 exams (tick them under "Exams in this combo").');
      return;
    }
    if (!(Number(sittingForm.durationMins) > 0)) {
      alert('Enter a time limit greater than zero.');
      return;
    }

    // Where do this exam's questions come from?
    const existingOwn = editingSittingId && !isCombo ? questionCountBySitting[String(editingSittingId)] || 0 : 0;
    const ownMode = !isCombo && (existingOwn > 0 || modalQSource === 'DEDICATED');
    const newOwnRows = ownMode ? modalCsvRows : [];
    const willHaveOwn = existingOwn + newOwnRows.length;

    // Shared mode with no subjects would pull from the ENTIRE bank, so we ask first
    if (!isCombo && !ownMode && sittingForm.allowedCourses.length === 0) {
      const goOn = window.confirm('You have not picked any subjects.\n\nThis exam will draw its questions from the ENTIRE shared bank (every subject mixed together).\n\nPress OK to save it like that, or Cancel to go back and pick subjects or upload questions for this exam.');
      if (!goOn) return;
    }

    // An exam that owns questions but has none yet must not go live (it would fall back to the whole bank)
    let finalStatus = sittingForm.status || 'OPEN';
    let keptAsDraft = false;
    if (ownMode && willHaveOwn === 0 && finalStatus === 'OPEN') {
      finalStatus = 'DRAFT';
      keptAsDraft = true;
    }

    const isReleasedBool = sittingForm.releaseMode === 'INSTANT';
    const isoReleaseAt = sittingForm.releaseMode === 'SCHEDULED' && sittingForm.releaseAt ? new Date(sittingForm.releaseAt).toISOString() : null;
    const existing = sittings.find((s) => s.id === editingSittingId);

    // For a combo built from exams, keep the linked subjects in sync (info only)
    const comboCourses = Array.from(new Set(comboPicked.flatMap((s) => s.allowedCourses || [])));

    const payload = {
      id: editingSittingId || 'sit_' + Date.now(),
      title: sittingForm.title.trim(),
      mode: sittingForm.mode,
      allowedModes: [sittingForm.mode],
      targetCourse: sittingForm.targetCourse || 'All Courses',
      priceNaira: Number(sittingForm.priceNaira) || 0,
      retakePriceNaira: Number(sittingForm.retakePriceNaira) || 0,
      requiresCode: Boolean(sittingForm.requiresCode),
      durationMins: Number(sittingForm.durationMins),
      questionCount: isCombo && comboIds.length >= 2 ? comboTotals.qs : Number(sittingForm.questionCount) || 20,
      passMark: Number(sittingForm.passMark) || 50,
      maxTabSwitches: Math.max(1, Number(sittingForm.maxTabSwitches) || 3),
      leaveAction: sittingForm.mode === 'PRACTICE' ? 'SUBMIT' : sittingForm.leaveAction === 'LOCK' ? 'LOCK' : 'SUBMIT',
      isFeatured: Boolean(sittingForm.isFeatured),
      shuffleQuestions: Boolean(sittingForm.shuffleQuestions),
      allowedCourses: isCombo && comboIds.length >= 2 ? comboCourses : sittingForm.allowedCourses,
      comboSittingIds: comboIds,
      scoringMode: isCombo && sittingForm.scoringMode === 'JAMB' ? 'JAMB' : 'STANDARD',
      status: finalStatus,
      // Speed Drills always show results at once
      resultsReleased: sittingForm.mode === 'PRACTICE' ? true : isReleasedBool,
      releaseMode: sittingForm.mode === 'PRACTICE' ? 'INSTANT' : sittingForm.releaseMode || 'INSTANT',
      releaseAt: sittingForm.mode === 'PRACTICE' ? null : isoReleaseAt,
      description: sittingForm.description.trim() || `${sittingForm.mode} assessment for ${sittingForm.targetCourse}.`,
      createdAt: existing?.createdAt || new Date().toISOString()
    };

    setSavingSitting(true);

    if (isSupabaseConfigured && supabase) {
      const baseDbRow = {
        id: payload.id, title: payload.title, mode: payload.mode, allowed_modes: payload.allowedModes,
        target_course: payload.targetCourse, price_naira: payload.priceNaira,
        retake_price_naira: payload.retakePriceNaira, requires_code: payload.requiresCode,
        duration_mins: payload.durationMins, question_count: payload.questionCount,
        pass_mark: payload.passMark, max_tab_switches: payload.maxTabSwitches,
        leave_action: payload.leaveAction, is_featured: payload.isFeatured,
        shuffle_questions: payload.shuffleQuestions, allowed_courses: payload.allowedCourses,
        combo_sitting_ids: payload.comboSittingIds, status: payload.status,
        results_released: payload.resultsReleased, release_mode: payload.releaseMode,
        release_at: payload.releaseAt, description: payload.description
      };
      let { error } = await supabase.from('sittings').upsert({
        ...baseDbRow,
        scoring_mode: payload.scoringMode
      });

      if (error && String(error.message || '').toLowerCase().includes('scoring_mode')) {
        const retry = await supabase.from('sittings').upsert(baseDbRow);
        error = retry.error;
        if (!error) {
          showCopyToast('Saved! Run supabase_jamb_upgrade.sql in Supabase to persist JAMB scoring in the cloud.');
        }
      }

      if (error) {
        setSavingSitting(false);
        alert('Could not save this exam to the cloud, so nothing was changed.\n\n' + error.message + '\n\nIf it mentions "combo_sitting_ids" or "duration_mins", run the new SQL in Supabase first.');
        return;
      }
    }

    if (editingSittingId) {
      setSittings((prev) => prev.map((s) => (s.id === editingSittingId ? { ...s, ...payload } : s)));
      logAdminAction('Edited exam sitting', payload.title);
    } else {
      setSittings((prev) => [payload, ...prev]);
      logAdminAction(`Created ${payload.mode} exam`, payload.title);
    }

    // Import the questions picked in the window, straight onto this exam
    let importedCount = 0;
    if (newOwnRows.length > 0) {
      const { count, cloudError } = await saveQuestionsToBank(newOwnRows, payload.id);
      importedCount = count;
      if (cloudError) {
        alert(`The exam was saved, but only ${count} of ${newOwnRows.length} questions reached the cloud.\n\n` + cloudError + '\n\nOpen the exam again and upload the missing questions.');
      } else {
        logAdminAction(`Imported ${count} questions into the exam`, payload.title);
      }
    }

    if (keptAsDraft) {
      showCopyToast('Saved as DRAFT because it has no questions yet. Add questions, then set it to OPEN.');
    } else if (importedCount > 0) {
      showCopyToast(`Saved "${payload.title}" with ${importedCount} questions.`);
    }

    setSavingSitting(false);
    setShowSittingModal(false);
    setEditingSittingId(null);
    resetModalQuestionFile();
  };

  const sittingToDbRow = (c) => ({
    id: c.id, title: c.title, mode: c.mode, allowed_modes: c.allowedModes || [c.mode],
    target_course: c.targetCourse || 'All Courses', price_naira: c.priceNaira,
    retake_price_naira: c.retakePriceNaira || 0, requires_code: c.requiresCode,
    duration_mins: c.durationMins, question_count: c.questionCount || 20, pass_mark: c.passMark || 50,
    max_tab_switches: c.maxTabSwitches || 3, leave_action: c.leaveAction || 'SUBMIT',
    is_featured: Boolean(c.isFeatured), shuffle_questions: c.shuffleQuestions !== false,
    allowed_courses: c.allowedCourses || [], combo_sitting_ids: c.comboSittingIds || [], scoring_mode: c.scoringMode || 'STANDARD',
    status: c.status, results_released: c.resultsReleased, release_mode: c.releaseMode || 'INSTANT',
    release_at: c.releaseAt || null, description: c.description
  });

  const handleDuplicateSitting = async (sit) => {
    const copy = {
      ...sit, id: 'sit_' + Date.now(), title: `${sit.title} (Copy)`,
      leaveAction: sit.leaveAction || 'SUBMIT', status: 'DRAFT', createdAt: new Date().toISOString()
    };
    setSittings((prev) => [copy, ...prev]);
    if (isSupabaseConfigured && supabase) await supabase.from('sittings').upsert(sittingToDbRow(copy));
    logAdminAction('Duplicated sitting', copy.title);
    showCopyToast('Cloned as a draft.');
  };

  const handleUpdateSitting = async (id, patch) => {
    setSittings((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
    if (isSupabaseConfigured && supabase) {
      const dbPatch = {};
      if (patch.priceNaira !== undefined) dbPatch.price_naira = patch.priceNaira;
      if (patch.retakePriceNaira !== undefined) dbPatch.retake_price_naira = patch.retakePriceNaira;
      if (patch.durationMins !== undefined) dbPatch.duration_mins = patch.durationMins;
      if (patch.questionCount !== undefined) dbPatch.question_count = patch.questionCount;
      if (patch.maxTabSwitches !== undefined) dbPatch.max_tab_switches = patch.maxTabSwitches;
      if (patch.leaveAction !== undefined) dbPatch.leave_action = patch.leaveAction;
      if (patch.requiresCode !== undefined) dbPatch.requires_code = patch.requiresCode;
      if (patch.resultsReleased !== undefined) dbPatch.results_released = patch.resultsReleased;
      if (patch.releaseMode !== undefined) dbPatch.release_mode = patch.releaseMode;
      if (patch.releaseAt !== undefined) dbPatch.release_at = patch.releaseAt;
      if (patch.status !== undefined) dbPatch.status = patch.status;
      if (patch.isFeatured !== undefined) dbPatch.is_featured = patch.isFeatured;
      if (patch.targetCourse !== undefined) dbPatch.target_course = patch.targetCourse;
      if (patch.scoringMode !== undefined) dbPatch.scoring_mode = patch.scoringMode;
      if (Object.keys(dbPatch).length > 0) {
        const { error: updErr } = await supabase.from('sittings').update(dbPatch).eq('id', id);
        if (updErr && dbPatch.scoring_mode !== undefined && String(updErr.message || '').toLowerCase().includes('scoring_mode')) {
          const { scoring_mode, ...restPatch } = dbPatch;
          if (Object.keys(restPatch).length > 0) {
            await supabase.from('sittings').update(restPatch).eq('id', id);
          }
          showCopyToast('Run supabase_jamb_upgrade.sql in Supabase to save JAMB mode in the cloud.');
        }
      }
    }
  };

  // Archive hides an exam from students and files it under "Archived". Restore brings it back as a DRAFT,
  // so an old exam can never go live by accident.
  const handleArchiveSitting = async (sit) => {
    await handleUpdateSitting(sit.id, { status: 'ARCHIVED' });
    setOpenExamId(null);
    logAdminAction('Archived exam sitting', sit.title);
    showCopyToast(`"${sit.title}" archived. Find it under Archived at the bottom of Exams.`);
  };

  const handleRestoreSitting = async (sit) => {
    await handleUpdateSitting(sit.id, { status: 'DRAFT' });
    logAdminAction('Restored exam sitting as draft', sit.title);
    showCopyToast(`"${sit.title}" restored as a draft. Set it to Open when it is ready.`);
  };

  const handleDeleteSitting = async (sit) => {
    const ownQs = questionCountBySitting[String(sit.id)] || 0;
    if (!window.confirm(`Permanently delete "${sit.title}"${ownQs > 0 ? ` and its ${ownQs} dedicated questions` : ''}? To hide it without deleting, use Archive instead.`)) return;
    setSittings((prev) => prev.filter((s) => s.id !== sit.id));
    if (ownQs > 0) setQuestionBank((prev) => prev.filter((q) => String(q.sittingId || '') !== String(sit.id)));
    if (isSupabaseConfigured && supabase) {
      await supabase.from('sittings').delete().eq('id', sit.id);
      if (ownQs > 0) await supabase.from('questions').delete().eq('sitting_id', String(sit.id));
    }
    setOpenExamId(null);
    logAdminAction('Deleted exam sitting permanently', sit.title);
  };

  // "PHY 101 · MAT 101 · BIO 101" for a combo
  const getComboSubjectsLine = (sit) => {
    if (sit.mode !== 'BUNDLED') return '';
    const ids = sit.comboSittingIds || [];
    if (ids.length > 1) {
      return ids.map((id) => sittings.find((s) => String(s.id) === String(id))?.title).filter(Boolean).join(' · ');
    }
    return (sit.allowedCourses || []).map((cid) => courses.find((c) => c.id === cid)?.code).filter(Boolean).join(' · ');
  };

  // ---------------------------------------------------------------- COURSES
  const handleCreateCourse = async (e) => {
    e.preventDefault();
    if (!newCourse.code.trim() || !newCourse.name.trim()) return;
    const id = newCourse.code.trim().toLowerCase().replace(/\s+/g, '-');
    const created = {
      id, code: newCourse.code.trim().toUpperCase(), name: newCourse.name.trim(),
      category: newCourse.category.trim() || 'General / UTME'
    };
    setCourses((prev) => (prev.some((c) => c.id === id) ? prev : [...prev, created]));
    if (isSupabaseConfigured && supabase) await supabase.from('courses').upsert(created);
    logAdminAction('Added subject/course', created.code);
    setNewCourse({ code: '', name: '', category: newCourse.category });
  };

  const handleDeleteCourse = async (courseObj) => {
    if (!window.confirm(`Delete subject "${courseObj.code} — ${courseObj.name}"?`)) return;
    setCourses((prev) => prev.filter((c) => c.id !== courseObj.id));
    if (isSupabaseConfigured && supabase) await supabase.from('courses').delete().eq('id', courseObj.id);
    logAdminAction('Deleted subject/course', courseObj.code);
  };

  // ---------------------------------------------------------------- CSV
  const handleDownloadCsvTemplate = () => {
    const sampleRows = [
      'course_code,question,option_a,option_b,option_c,option_d,option_e,correct_option,explanation,passage',
      '"ANA 301","Which nerve innervates the deltoid muscle?","Radial nerve","Axillary nerve","Median nerve","Ulnar nerve","Musculocutaneous nerve","B","The axillary nerve (C5-C6) supplies the deltoid and teres minor.",""',
      '"ANA 201","True or False: The femur is the longest and strongest bone in the human body.","True","False","","","","A","The femur is the longest, heaviest, and strongest bone.",""',
      '"PHS 204","Which pacemaker sets the normal sinus rhythm of the heart?","AV Node","Purkinje fibers","SA Node","Bundle of His","","C","The sinoatrial (SA) node fires at 60-100 bpm.",""'
    ].join('\n');
    const blob = new Blob([sampleRows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'aia_questions_template_A_to_E_and_TF.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCsvFileSelected = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvFileName(file.name);
    setCsvImportSuccess('');
    const reader = new FileReader();
    reader.onload = (event) => {
      const { parsed, errs } = parseQuestionsCsv(String(event.target?.result || ''), courses);
      setCsvParsedRows(parsed);
      setCsvErrors(errs);
    };
    reader.readAsText(file);
  };

  const handleCommitCsvUpload = async () => {
    if (csvParsedRows.length === 0 || csvImporting) return;

    // The target mock is read at the moment of import, so changing the dropdown after picking the file still works
    setCsvImporting(true);
    const targetSittingId = selectedCsvSittingId || null;
    const targetSitting = targetSittingId ? sittings.find((s) => String(s.id) === String(targetSittingId)) : null;
    const total = csvParsedRows.length;

    const { count, cloudError } = await saveQuestionsToBank(csvParsedRows, targetSittingId);
    setCsvImporting(false);

    if (cloudError) {
      alert(`Only ${count} of ${total} questions were saved to the cloud.\n\n${cloudError}` + (count === 0 ? '\n\nNothing was saved. Your file is still loaded, so you can try again.' : ''));
      if (count === 0) return;
    }

    logAdminAction(`Uploaded ${count} questions via .CSV file to ${targetSitting ? targetSitting.title : 'the shared course bank'}`, csvFileName);
    setCsvImportSuccess(`Imported ${count} questions from ${csvFileName} into ${targetSitting ? `"${targetSitting.title}" (dedicated)` : 'the shared course bank'}.`);
    setCsvParsedRows([]);
    setCsvErrors([]);
    setCsvFileName('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Deletes repeated questions (same text and options in the same place), keeping one of each
  const handleRemoveDuplicateQuestions = async () => {
    const ids = duplicateQuestionIds;
    if (ids.length === 0 || cleaningDupes) return;
    if (!window.confirm(`Remove ${ids.length} repeated question(s)?\n\nOne copy of each question is kept. Questions only count as repeats when the text and options match and they sit in the same place (same mock, or both in the shared bank).`)) return;
    setCleaningDupes(true);
    const idSet = new Set(ids.map(String));
    if (isSupabaseConfigured && supabase) {
      const realIds = ids.filter((id) => !String(id).startsWith('q_'));
      for (let i = 0; i < realIds.length; i += 100) {
        const { error } = await supabase.from('questions').delete().in('id', realIds.slice(i, i + 100));
        if (error) {
          setCleaningDupes(false);
          alert('Could not remove the repeats from the cloud.\n\n' + error.message);
          return;
        }
      }
    }
    setQuestionBank((prev) => prev.filter((q) => !idSet.has(String(q.id))));
    logAdminAction(`Removed ${ids.length} repeated questions`, 'Question bank');
    setCleaningDupes(false);
    showCopyToast(`Removed ${ids.length} repeated question(s).`);
  };

  // ---------------------------------------------------------------- ACCESS CODES
  const getCodeScopeIds = (c) => {
    if (Array.isArray(c.sittingIds) && c.sittingIds.length > 0) return c.sittingIds.map(String);
    if (c.sittingId && c.sittingId !== 'ALL') return [String(c.sittingId)];
    return [];
  };
  const getCodeScopeKey = (c) => {
    const ids = getCodeScopeIds(c);
    return ids.length === 0 ? 'ALL' : [...ids].sort().join('+');
  };
  const isComboScope = (ids) =>
    ids.length > 1 || (ids.length === 1 && sittings.find((s) => String(s.id) === String(ids[0]))?.mode === 'BUNDLED');
  const getCodeScopeLabel = (c) => {
    const ids = getCodeScopeIds(c);
    if (ids.length === 0) return 'Any exam (universal)';
    const titles = ids.map((id) => sittings.find((s) => String(s.id) === id)?.title || c.sittingTitle || id);
    return ids.length > 1 ? `Custom combo: ${titles.join(' + ')}` : titles[0];
  };

  const handleGenerateCodes = async (e) => {
    e.preventDefault();
    if (codeGenBusy) return;

    const count = Math.min(50, Math.max(1, Number(codeGenForm.quantity) || 1));
    const scope = codeGenForm.scope;

    let scopeIds = [];
    let title = 'Universal 1-Use Pass (Any Exam)';
    let price = 0;
    let mode = 'ALL';

    if (scope === 'EXAM') {
      const sit = sittings.find((s) => String(s.id) === String(codeGenForm.examId));
      if (!sit) { alert('Pick the exam or combo these codes are for.'); return; }
      scopeIds = [sit.id];
      title = sit.title;
      price = Number(sit.priceNaira) || 0;
      mode = sit.mode || 'OFFICIAL';
    } else if (scope === 'CUSTOM') {
      const picks = codeGenForm.comboIds.map((id) => sittings.find((s) => String(s.id) === String(id))).filter(Boolean);
      if (picks.length < 2) { alert('Pick at least 2 exams for a custom combo code.'); return; }
      scopeIds = picks.map((s) => s.id);
      title = `Custom combo: ${picks.map((s) => s.title).join(' + ')}`;
      price = picks.reduce((sum, s) => sum + (Number(s.priceNaira) || 0), 0);
      mode = 'BUNDLED';
    }

    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const existing = new Set(accessCodes.map((c) => c.code));
    const rand = (n) => Array.from({ length: n }).map(() => chars[Math.floor(Math.random() * chars.length)]).join('');

    const generated = [];
    while (generated.length < count) {
      const code = `AIA-${rand(4)}-${rand(3)}`;
      if (existing.has(code)) continue;
      existing.add(code);
      generated.push({
        id: 'code_' + Date.now() + '_' + generated.length, code,
        sittingId: scope === 'EXAM' ? scopeIds[0] : 'ALL',
        sittingIds: scope === 'ALL' ? null : scopeIds,
        sittingTitle: title, mode, priceNaira: price, assignedTo: codeGenForm.assignedTo.trim(),
        status: 'LIVE', maxUses: 1, usedCount: 0, createdAt: new Date().toLocaleDateString()
      });
    }

    setCodeGenBusy(true);
    let finalCodes = generated;

    if (isSupabaseConfigured && supabase) {
      const { data: inserted, error } = await supabase
        .from('access_codes')
        .insert(
          generated.map((g) => ({
            code: g.code, sitting_id: scope === 'EXAM' ? g.sittingId : null,
            sitting_ids: scope === 'ALL' ? null : scopeIds, sitting_title: g.sittingTitle,
            mode: g.mode, price_naira: g.priceNaira, assigned_to: g.assignedTo,
            status: 'LIVE', max_uses: 1, used_count: 0
          }))
        )
        .select();

      if (error) {
        setCodeGenBusy(false);
        alert('Could not save the codes to the cloud, so none were created.\n\n' + error.message + '\n\nMake sure you ran the new SQL in Supabase first.');
        return;
      }
      if (inserted?.length) {
        const idByCode = new Map(inserted.map((r) => [r.code, r.id]));
        finalCodes = generated.map((g) => ({ ...g, id: idByCode.get(g.code) || g.id }));
      }
    }

    setAccessCodes((prev) => [...finalCodes, ...prev]);
    setCodesTab('available');
    setCodeGenBusy(false);
    logAdminAction(`Generated ${count} code(s) for ${scope === 'ALL' ? 'any exam' : scope === 'CUSTOM' ? 'a custom combo' : 'one exam'}`, title);
    showCopyToast(`${count} code(s) ready under Available.`);
    setCodeGenForm({ ...codeGenForm, assignedTo: '' });
  };

  const markCodeIssued = async (codeObj) => {
    setAccessCodes((prev) => prev.map((c) => (c.code === codeObj.code ? { ...c, status: 'ISSUED' } : c)));
    if (isSupabaseConfigured && supabase) {
      await supabase.from('access_codes').update({ status: 'ISSUED' }).eq('code', codeObj.code).eq('status', 'LIVE');
    }
  };

  const copyToClipboard = async (text) => {
    try { await navigator.clipboard.writeText(text); return true; } catch (err) { return false; }
  };

  // Copy = the code leaves "Available" right away, so it can never be copied twice
  const handleCopyCode = async (codeObj) => {
    const ok = await copyToClipboard(codeObj.code);
    if (!ok) alert('Could not copy automatically. Your code is: ' + codeObj.code);
    if (codeObj.status === 'LIVE') {
      await markCodeIssued(codeObj);
      showCopyToast(`${codeObj.code} copied. It moved to "Issued" so it can't be copied twice.`);
      logAdminAction(`Issued code ${codeObj.code}`, getCodeScopeLabel(codeObj));
    } else {
      setCopiedCode(codeObj.code);
      setTimeout(() => setCopiedCode(null), 1800);
    }
  };

  const handleCopyNextCode = async (group) => {
    if (group.items[0]) await handleCopyCode(group.items[0]);
  };

  const handlePutBackCode = async (codeObj) => {
    setAccessCodes((prev) => prev.map((c) => (c.code === codeObj.code ? { ...c, status: 'LIVE' } : c)));
    if (isSupabaseConfigured && supabase) {
      await supabase.from('access_codes').update({ status: 'LIVE' }).eq('code', codeObj.code).eq('status', 'ISSUED');
    }
    logAdminAction(`Put code ${codeObj.code} back to Available`, 'Codes');
  };

  const handleDeleteOrRevokeCode = async (codeObj) => {
    setAccessCodes((prev) => prev.filter((c) => c.code !== codeObj.code));
    if (isSupabaseConfigured && supabase) await supabase.from('access_codes').delete().eq('code', codeObj.code);
    logAdminAction(`Removed code ${codeObj.code}`, 'Codes');
  };

  const toggleCustomComboExam = (id) => {
    setCodeGenForm((prev) => ({
      ...prev,
      comboIds: prev.comboIds.includes(id) ? prev.comboIds.filter((x) => x !== id) : [...prev.comboIds, id]
    }));
  };

  // ---------------------------------------------------------------- QUESTIONS / ANNOUNCEMENTS / SETTINGS
  const handleCreateQuestion = async (e) => {
    e.preventDefault();
    const targetCourse = courses.find((c) => c.id === newQ.courseId) || courses[0];
    const targetMock = newQ.sittingId ? sittings.find((s) => String(s.id) === String(newQ.sittingId)) : null;

    const builtOptions =
      newQType === 'TF'
        ? ['True', 'False']
        : [newQ.optionA, newQ.optionB, newQ.optionC, newQ.optionD, newQ.optionE].map((o) => o.trim()).filter(Boolean);

    const safeCorrectIdx = Math.min(Number(newQ.correctIndex) || 0, Math.max(0, builtOptions.length - 1));

    const draft = {
      id: 'q_' + Date.now(), courseId: targetCourse.id, courseCode: targetCourse.code,
      sittingId: newQ.sittingId || null, passage: newQ.passage.trim() || null,
      question: newQ.question.trim(), options: builtOptions, correctIndex: safeCorrectIdx,
      explanation: newQ.explanation.trim()
    };

    if (isSupabaseConfigured && supabase) {
      const { data: savedRow } = await supabase
        .from('questions')
        .insert({
          course_id: draft.courseId, course_code: draft.courseCode, sitting_id: draft.sittingId || null,
          passage: draft.passage, question: draft.question, options: draft.options,
          correct_index: draft.correctIndex, explanation: draft.explanation
        })
        .select()
        .single();
      if (savedRow) draft.id = savedRow.id;
    }

    mergeIntoBank([draft]);
    logAdminAction(`Added question to ${targetMock ? `mock "${targetMock.title}"` : 'shared bank'}`, targetCourse.code);
    showCopyToast('Question saved.');
    setNewQ({ ...newQ, passage: '', question: '', optionA: '', optionB: '', optionC: '', optionD: '', optionE: '', correctIndex: 0, explanation: '' });
  };

  const handleAnnouncementImageUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setNewAnn((prev) => ({ ...prev, imageUrl: String(reader.result) }));
    reader.readAsDataURL(file);
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    const cleanedPhone = String(platformConfig.whatsappNumber || '').replace(/\D/g, '');
    const updatedConfig = {
      ...platformConfig,
      whatsappNumber: cleanedPhone || '2348000000000',
      organiserEmail: (platformConfig.organiserEmail || adminEmail).trim(),
      adminPin: String(platformConfig.adminPin || '2026').trim()
    };

    setPlatformConfig(updatedConfig);
    setAdminEmail(updatedConfig.organiserEmail);
    localStorage.setItem('aia_platform_config', JSON.stringify(updatedConfig));

    try {
      if (isSupabaseConfigured && supabase) {
        await supabase.from('platform_settings').upsert({
          id: 1, whatsapp_number: updatedConfig.whatsappNumber,
          organiser_email: updatedConfig.organiserEmail, admin_pin: updatedConfig.adminPin
        });
      }
      setSettingsSavedBanner(true);
      setTimeout(() => setSettingsSavedBanner(false), 3000);
      logAdminAction('Updated WhatsApp & Console PIN settings', 'Settings');
    } catch (err) {
      alert('Saved locally. Cloud sync warning: ' + err.message);
    }
  };

  const handleAddAnnouncement = async (e) => {
    e.preventDefault();
    if (!newAnn.title.trim() || !newAnn.imageUrl.trim()) return;
    if (announcements.length >= MAX_ANNOUNCEMENTS) {
      alert(`Maximum of ${MAX_ANNOUNCEMENTS} announcements allowed in the carousel. Delete one first.`);
      return;
    }
    const created = {
      id: 'ann_' + Date.now(), title: newAnn.title.trim(), body: newAnn.body.trim(),
      imageUrl: newAnn.imageUrl.trim(), ctaLabel: newAnn.ctaLabel.trim() || 'Learn More',
      ctaUrl: newAnn.ctaUrl.trim() || '#'
    };

    if (isSupabaseConfigured && supabase) {
      const { data: savedAnn } = await supabase
        .from('announcements')
        .insert({ title: created.title, body: created.body, image_url: created.imageUrl, cta_label: created.ctaLabel, cta_url: created.ctaUrl })
        .select()
        .single();
      if (savedAnn) created.id = savedAnn.id;
    }

    setAnnouncements((prev) => [created, ...prev].slice(0, MAX_ANNOUNCEMENTS));
    logAdminAction('Published dashboard announcement', created.title);
    setNewAnn({ title: '', body: '', imageUrl: '', ctaLabel: 'Register Now', ctaUrl: '' });
  };

  const handleExportResultsCsv = (rowsToExport, sittingTitle) => {
    const header = 'Rank,Candidate Name,Institution,Department,Exam Sitting,Scoring Mode,Aggregate Score,Max Score,Score (%),Finish Time (Secs)';
    const body = rowsToExport
      .map((r, i) => {
        const sit = sittings.find((x) => String(x.id) === String(r.sittingId));
        const fmt = formatStandingScore(r, sit);
        return `${i + 1},"${r.name}","${r.institution || 'Nigeria'}","${r.dept}","${r.sittingTitle || sittingTitle}","${fmt.isJamb ? 'JAMB' : 'STANDARD'}",${fmt.isJamb ? fmt.scaledScore : ''},${fmt.isJamb ? fmt.maxScore : ''},${r.score},${r.timeSecs}`;
      })
      .join('\n');
    const blob = new Blob([`${header}\n${body}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aia_results_${(sittingTitle || 'all').toLowerCase().replace(/\s+/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // ---------------------------------------------------------------- STUDENT SCRIPTS + ANALYSIS
  const SCRIPT_COLS_BASE = 'id,email,student_name,department,institution,title,mode,sitting_id,total_questions,correct_count,percentage,time_spent_seconds,answers_json,questions_json';
  const SCRIPT_COLS_JAMB = `${SCRIPT_COLS_BASE},scoring_mode,scaled_score,max_score,subject_scores_json`;
  const loadExamScripts = async (sittingId, force = false) => {
    const key = String(sittingId);
    if (!isSupabaseConfigured || !supabase) {
      setScriptsCache((p) => ({ ...p, [key]: { rows: [], loading: false, error: 'Scripts are saved in the cloud database. Connect Supabase to see answers and analysis.' } }));
      return;
    }
    if (!force && scriptsCache[key] && !scriptsCache[key].error) return;
    setScriptsCache((p) => ({ ...p, [key]: { rows: p[key]?.rows || [], loading: true, error: '' } }));
    let res = await supabase.from('exam_results').select(SCRIPT_COLS_JAMB).eq('sitting_id', key).limit(1000);
    if (res.error) res = await supabase.from('exam_results').select(SCRIPT_COLS_BASE).eq('sitting_id', key).limit(1000);
    setScriptsCache((p) => ({ ...p, [key]: { rows: res.data || [], loading: false, error: res.error ? `Could not load scripts: ${res.error.message}` : '' } }));
  };

  const openScript = async (r) => {
    setScriptView({ id: r.id, name: r.name });
    setScriptError('');
    const cached = scriptsCache[String(r.sittingId)]?.rows?.find((x) => String(x.id) === String(r.id));
    if (cached) { setScriptRow(cached); setScriptLoading(false); return; }
    setScriptRow(null);
    setScriptLoading(true);
    try {
      if (!isSupabaseConfigured || !supabase) throw new Error('Scripts are saved in the cloud database. Connect Supabase to see answers.');
      let res = await supabase.from('exam_results').select(SCRIPT_COLS_JAMB).eq('id', r.id).single();
      if (res.error) res = await supabase.from('exam_results').select(SCRIPT_COLS_BASE).eq('id', r.id).single();
      if (res.error) throw new Error(res.error.message);
      setScriptRow(res.data);
    } catch (err) {
      setScriptError(err.message || 'Could not load this script.');
    } finally {
      setScriptLoading(false);
    }
  };

  // ---------------------------------------------------------------- LIVE SITTINGS
  const adminPinValue = String(platformConfig?.adminPin || '2026').trim();
  // Server time right now = this device's clock + the gap we measured from the server
  const serverNow = clockNow + serverOffsetMs;

  const callAdminRpc = async (fn, args = {}) => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error('Live Sittings needs the cloud database (Supabase) to be connected.');
    }
    const { data, error } = await supabase.rpc(fn, { p_pin: adminPinValue, ...args });
    if (error) throw new Error(error.message || 'The request failed.');
    return data;
  };

  const loadLiveSessions = async (silent = false) => {
    if (!silent) setLiveLoading(true);
    try {
      const data = await callAdminRpc('admin_list_sessions', { p_status: null });
      setLiveSessions(Array.isArray(data?.sessions) ? data.sessions : []);
      if (data?.server_now) {
        const serverMs = new Date(data.server_now).getTime();
        if (!Number.isNaN(serverMs)) setServerOffsetMs(serverMs - Date.now());
      }
      setLiveError('');
    } catch (err) {
      setLiveError(err.message || 'Could not load live sittings.');
    } finally {
      if (!silent) setLiveLoading(false);
    }
  };

  // Load once when the console opens (so the Locked badge shows)
  useEffect(() => {
    if (!isUnlocked) return;
    loadLiveSessions(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isUnlocked, adminPinValue]);

  // Poll every 10 seconds ONLY while the Live Sittings tab is open. Tick the clock every second.
  useEffect(() => {
    if (!isUnlocked || activeNav !== 'live') return undefined;
    loadLiveSessions(true);
    setClockNow(Date.now());
    const poll = setInterval(() => loadLiveSessions(true), 10000);
    const clock = setInterval(() => setClockNow(Date.now()), 1000);
    return () => { clearInterval(poll); clearInterval(clock); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isUnlocked, activeNav, adminPinValue]);

  // Seconds left. Active = counts down from ends_at. Locked/finished = frozen value from the server.
  const getRemainingSecs = (s) => {
    if (s.status === 'ACTIVE' && s.ends_at) {
      const endMs = new Date(s.ends_at).getTime();
      if (!Number.isNaN(endMs)) return Math.max(0, Math.floor((endMs - serverNow) / 1000));
    }
    return Math.max(0, Number(s.remaining_seconds ?? 0));
  };

  // "Time over, not submitted"
  const isTimeOver = (s) => {
    if (s.status === 'ACTIVE') return getRemainingSecs(s) <= 0;
    if (s.status === 'LOCKED') {
      return s.remaining_seconds !== null && s.remaining_seconds !== undefined && Number(s.remaining_seconds) <= 0;
    }
    return false;
  };

  const sessionLabel = (s) => `${s.student_name} • ${s.sitting_title}`;

  const runSessionAction = async (s, work) => {
    setActionBusyId(s.id);
    setLiveError('');
    try { await work(); } catch (err) { setLiveError(err.message || 'That action failed.'); } finally { setActionBusyId(null); }
  };

  const openReadmitModal = (s) => {
    setLiveError('');
    setReadmitTarget(s);
    setReadmitExtra('0');
    setReadmitNote('');
  };

  const handleConfirmReadmit = async () => {
    const s = readmitTarget;
    if (!s) return;
    const extraMins = Math.max(0, Number(readmitExtra) || 0);
    await runSessionAction(s, async () => {
      await callAdminRpc('admin_readmit_session', {
        p_id: s.id, p_extra_seconds: Math.round(extraMins * 60), p_note: readmitNote.trim() || null
      });
      setReadmitTarget(null);
      await loadLiveSessions(true);
      showCopyToast('Re-admitted. They can press Resume now.');
      logAdminAction('Re-admitted student', sessionLabel(s));
    });
  };

  const handleSubmitScriptNow = async (s) => {
    if (!window.confirm(`Submit ${s.student_name}'s script for "${s.sitting_title}" now?\n\nIt will be marked with the answers saved so far, and added to the results.`)) return;
    await runSessionAction(s, async () => {
      const full = await callAdminRpc('admin_get_session', { p_id: s.id });
      const row = full?.session;
      if (!row) throw new Error('Could not load this script from the server.');

      const questions = Array.isArray(row.questions_json) ? row.questions_json : [];
      const answers = row.answers_json && typeof row.answers_json === 'object' && !Array.isArray(row.answers_json) ? row.answers_json : {};

      const sittingIdRaw = row.sitting_id || s.sitting_id || '';
      const matchedSit = sittings.find((x) => String(x.id) === String(sittingIdRaw));
      const scoringMode = row.config_json?.scoringMode || matchedSit?.scoringMode || 'STANDARD';
      const scoreSummary = calculateExamScore(questions, answers, scoringMode);

      const totalQuestions = scoreSummary.totalQuestions || Number(s.total) || 0;
      const correctCount = scoreSummary.correctCount;
      const percentage = scoreSummary.percentage;
      const durationSeconds = Number(row.duration_seconds ?? s.duration_seconds) || 0;
      const remainingSeconds = row.remaining_seconds ?? s.remaining_seconds;
      const timeSpentSeconds = Math.max(1, durationSeconds - Math.max(0, Number(remainingSeconds ?? 0)));

      const email = row.email || s.email || '';
      const studentName = row.student_name || s.student_name;
      const department = row.department || s.department || 'General';
      const sittingTitle = row.sitting_title || s.sitting_title;
      const mode = row.mode || s.mode;

      // Institution is not on the session, so reuse it from this student's earlier results if we have it
      const knownRow = standings.find((r) => String(r.email || '').toLowerCase() === String(email).toLowerCase() && r.institution);
      const institution = row.institution || row.config_json?.institution || knownRow?.institution || '';

      const baseResRow = {
        user_id: row.user_id, email, student_name: studentName, institution, department,
        sitting_id: String(sittingIdRaw).startsWith('combo__') ? null : sittingIdRaw || null,
        mode, title: sittingTitle, total_questions: totalQuestions, correct_count: correctCount,
        percentage, time_spent_seconds: timeSpentSeconds, answers_json: answers, questions_json: questions
      };

      let ins = await supabase
        .from('exam_results')
        .insert({
          ...baseResRow,
          scoring_mode: scoreSummary.scoringMode,
          scaled_score: scoreSummary.scaledScore,
          max_score: scoreSummary.maxScore,
          subject_scores_json: scoreSummary.subjectScores
        })
        .select()
        .single();

      if (ins.error && String(ins.error.message || '').toLowerCase().includes('scoring_mode')) {
        ins = await supabase.from('exam_results').insert(baseResRow).select().single();
      }

      const { data: saved, error: insertError } = ins;
      if (insertError) {
        throw new Error('Could not save the result, so the script was NOT submitted. ' + insertError.message);
      }

      // Show it in Results straight away (only if this student has no entry for this exam yet)
      const emailKey = String(email).toLowerCase();
      const sitKey = String(sittingIdRaw);
      setStandings((prev) => {
        const alreadyThere = prev.some((r) => String(r.sittingId) === sitKey && String(r.email || '').toLowerCase() === emailKey);
        if (alreadyThere) return prev;
        const entry = {
          id: saved?.id || 'res_' + Date.now(), name: studentName, email, institution, dept: department,
          sittingId: sittingIdRaw, sittingTitle, mode, score: percentage,
          scoringMode: scoreSummary.scoringMode, scaledScore: scoreSummary.scaledScore,
          maxScore: scoreSummary.maxScore, subjectScores: scoreSummary.subjectScores,
          timeSecs: timeSpentSeconds
        };
        return [...prev, entry].sort((a, b) => (b.score !== a.score ? b.score - a.score : a.timeSecs - b.timeSecs));
      });

      await callAdminRpc('admin_mark_submitted', { p_id: s.id });
      await loadLiveSessions(true);
      const toastScore = scoreSummary.scoringMode === 'JAMB' && scoreSummary.maxScore
        ? `${scoreSummary.scaledScore}/${scoreSummary.maxScore} (${percentage}%)`
        : `${correctCount}/${totalQuestions} (${percentage}%)`;
      showCopyToast(`Submitted ${studentName}'s script: ${toastScore}.`);
      logAdminAction('Submitted locked script', sessionLabel(s));
    });
  };

  const handleCancelAttempt = async (s) => {
    if (!window.confirm(`Cancel ${s.student_name}'s attempt on "${s.sitting_title}"?\n\nWARNING: they lose this attempt and will need a NEW access code to try again. This cannot be undone.`)) return;
    await runSessionAction(s, async () => {
      await callAdminRpc('admin_cancel_session', { p_id: s.id });
      await loadLiveSessions(true);
      showCopyToast('Attempt cancelled.');
      logAdminAction('Cancelled exam attempt', sessionLabel(s));
    });
  };

  const handleLockNow = async (s) => {
    if (!window.confirm(`Lock ${s.student_name}'s exam "${s.sitting_title}" right now?\n\nThey will be stopped at once. You can re-admit them later.`)) return;
    await runSessionAction(s, async () => {
      await callAdminRpc('admin_lock_session', { p_id: s.id });
      await loadLiveSessions(true);
      showCopyToast('Exam locked.');
      logAdminAction('Locked active exam', sessionLabel(s));
    });
  };

  // ---------------------------------------------------------------- DERIVED DATA
  const questionCountByCourse = useMemo(() => {
    const counts = {};
    bankQuestions.forEach((q) => { counts[q.courseId] = (counts[q.courseId] || 0) + 1; });
    return counts;
  }, [bankQuestions]);

  const distinctSubjectCategories = useMemo(
    () => ['ALL', ...Array.from(new Set(courses.map((c) => c.category || 'General / UTME')))],
    [courses]
  );

  const organizedCourses = useMemo(
    () =>
      [...courses]
        .filter((c) => {
          const matchesCat = subjectCategoryFilter === 'ALL' || (c.category || 'General / UTME') === subjectCategoryFilter;
          const matchesSearch = c.code.toLowerCase().includes(subjectSearch.toLowerCase()) || c.name.toLowerCase().includes(subjectSearch.toLowerCase());
          return matchesCat && matchesSearch;
        })
        .sort((a, b) => a.code.localeCompare(b.code)),
    [courses, subjectCategoryFilter, subjectSearch]
  );

  const aggregatedCandidates = useMemo(() => {
    const map = new Map();
    standings.forEach((row) => {
      const key = (row.email || row.name || '').toLowerCase().trim();
      if (!key) return;
      if (!map.has(key)) {
        map.set(key, {
          name: row.name, email: row.email || '',
          institution: row.institution || 'Lagos State University (LASU / LASUCOM)',
          dept: row.dept || 'General', attempts: 0, totalScore: 0, bestScore: 0, fastestSecs: row.timeSecs || 0
        });
      }
      const entry = map.get(key);
      entry.attempts += 1;
      entry.totalScore += Number(row.score || 0);
      if (Number(row.score || 0) > entry.bestScore) entry.bestScore = Number(row.score || 0);
      if (row.timeSecs && row.timeSecs < entry.fastestSecs) entry.fastestSecs = row.timeSecs;
    });
    return Array.from(map.values()).sort((a, b) => b.bestScore - a.bestScore);
  }, [standings]);

  // Light/dark switch button (a plain function, so the button is never re-created on every render)
  const themeToggle = (className = '') => (
    <button type="button" onClick={toggleDark} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} className={`ad-btn ad-icon ${className}`}>
      {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
    </button>
  );

  // ---------------------------------------------------------------- LOGIN SCREEN
  if (!isUnlocked) {
    return (
      <div className={`ad-root ${dark ? 'ad-dark' : ''} flex items-center justify-center p-4`}>
        <style>{THEME_CSS}</style>
        <div className="w-full max-w-sm space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <span className="ad-logo"><AiaLogo className="h-7" /></span>
              <span className="block text-xs ad-faint mt-1.5 font-semibold">Organiser console</span>
            </div>
            {themeToggle()}
          </div>

          <div className="ad-surface p-5 sm:p-6 space-y-5">
            <Seg
              value={loginMethod}
              onChange={(id) => { setLoginMethod(id); setPinError(''); }}
              options={[['email', 'Email login'], ['pin', 'Quick PIN']]}
            />

            {pinError && <div className="ad-note ad-bad"><AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" /><span>{pinError}</span></div>}

            <form onSubmit={handleAdminUnlock} className="space-y-4">
              {loginMethod === 'email' ? (
                <>
                  <Field label="Organiser email">
                    <div className="relative">
                      <Mail className="w-4 h-4 ad-faint absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input type="email" required value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} className="ad-input" style={{ paddingLeft: '2.5rem' }} autoComplete="username" />
                    </div>
                  </Field>
                  <Field label="Password or console PIN">
                    <div className="relative">
                      <Lock className="w-4 h-4 ad-faint absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input type="password" required placeholder="Enter password or PIN" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} className="ad-input" style={{ paddingLeft: '2.5rem' }} autoComplete="current-password" />
                    </div>
                  </Field>
                </>
              ) : (
                <Field label="Quick PIN">
                  <div className="relative">
                    <Lock className="w-4 h-4 ad-faint absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input type="password" required placeholder="••••" value={pinInput} onChange={(e) => setPinInput(e.target.value)} className="ad-input ad-mono" style={{ paddingLeft: '2.5rem' }} />
                  </div>
                </Field>
              )}
              <button type="submit" disabled={authLoading} className="ad-btn ad-btn-primary w-full">
                {authLoading ? 'Checking…' : 'Open console'}
              </button>
            </form>
          </div>

          <a href="/" className="block text-center text-xs ad-muted py-2">← Back to student portal</a>
        </div>
      </div>
    );
  }

  const activeSittings = sittings.filter((s) => s.status !== 'ARCHIVED');
  const archivedSittings = sittings.filter((s) => s.status === 'ARCHIVED');
  const openSittingsCount = activeSittings.filter((s) => s.status === 'OPEN').length;

  // Mocks that can own dedicated questions: active, non-combo (Official Mocks and Speed Drills)
  const mockTargetOptions = activeSittings.filter((s) => s.mode !== 'BUNDLED');
  const mockLabel = (s) => `${s.title} (${s.mode === 'PRACTICE' ? 'Speed Drill' : 'Official Mock'})`;
  const sittingTitleById = (id) => sittings.find((s) => String(s.id) === String(id))?.title || '';
  const selectedCsvSitting = selectedCsvSittingId ? sittings.find((s) => String(s.id) === String(selectedCsvSittingId)) : null;
  const selectedManualSitting = newQ.sittingId ? sittings.find((s) => String(s.id) === String(newQ.sittingId)) : null;

  // Mock filter for the question bank list: active mocks, plus any (even archived) that already own questions
  const bankMockOptions = sittings.filter(
    (s) => s.mode !== 'BUNDLED' && (s.status !== 'ARCHIVED' || (questionCountBySitting[String(s.id)] || 0) > 0)
  );
  const sharedQuestionCount = bankQuestions.filter((q) => !q.sittingId).length;

  const availableCodes = accessCodes.filter((c) => c.status === 'LIVE');
  const issuedCodes = accessCodes.filter((c) => c.status === 'ISSUED');
  const usedCodes = accessCodes.filter((c) => c.status === 'USED');
  const liveCodesCount = availableCodes.length;

  const singleExamOptions = activeSittings.filter((s) => s.mode !== 'BUNDLED');
  const comboExamOptions = activeSittings.filter((s) => s.mode === 'BUNDLED');
  const customComboPool = activeSittings.filter((s) => s.mode !== 'BUNDLED' && s.mode !== 'PRACTICE');

  const codeGenPrice = (() => {
    if (codeGenForm.scope === 'EXAM') {
      const sit = sittings.find((s) => String(s.id) === String(codeGenForm.examId));
      return sit ? Number(sit.priceNaira) || 0 : 0;
    }
    if (codeGenForm.scope === 'CUSTOM') {
      return codeGenForm.comboIds.reduce((sum, id) => {
        const sit = sittings.find((s) => String(s.id) === String(id));
        return sum + (sit ? Number(sit.priceNaira) || 0 : 0);
      }, 0);
    }
    return 0;
  })();

  // Exams page: active list + archived list (archived is kept at the bottom of the same page)
  const examMatches = (sit) => {
    const matchesCat = sittingCategoryFilter === 'ALL' || sit.mode === sittingCategoryFilter;
    const q = sittingSearch.toLowerCase();
    return matchesCat && (sit.title.toLowerCase().includes(q) || (sit.targetCourse || '').toLowerCase().includes(q));
  };
  const shownActive = activeSittings.filter(examMatches);
  const shownArchived = archivedSittings.filter(examMatches);

  const examApi = {
    update: handleUpdateSitting, edit: openEditSittingModal, clone: handleDuplicateSitting,
    archive: handleArchiveSitting, restore: handleRestoreSitting, remove: handleDeleteSitting,
    addQuestions: goAddQuestions, analyse: (x) => { setResultsSittingFilter(String(x.id)); setResultsTab('analysis'); setResultsPage(0); goTo('results'); }, copyLink: handleCopyExamShareLink, share: handleNativeShareExamLink
  };

  const ITEMS_PER_PAGE = 8;
  const filteredQuestions = bankQuestions.filter((q) => {
    const matchesCourse = bankCourseFilter === 'ALL' || q.courseId === bankCourseFilter;
    const matchesMock =
      bankSittingFilter === 'ALL' ||
      (bankSittingFilter === 'SHARED' && !q.sittingId) ||
      (bankSittingFilter !== 'SHARED' && String(q.sittingId || '') === String(bankSittingFilter));
    const matchesText = q.question.toLowerCase().includes(searchQuery.toLowerCase()) || q.courseCode.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCourse && matchesMock && matchesText;
  });
  const totalBankPages = Math.max(1, Math.ceil(filteredQuestions.length / ITEMS_PER_PAGE));
  const paginatedQuestions = filteredQuestions.slice(bankPage * ITEMS_PER_PAGE, (bankPage + 1) * ITEMS_PER_PAGE);

  // Results: release controls only work when ONE exam is picked
  const selectedResultSitting = resultsSittingFilter === 'ALL' ? null : sittings.find((s) => String(s.id) === String(resultsSittingFilter)) || null;

  const resultsForSelectedSitting = standings
    .filter((r) => {
      const matchesSit = resultsSittingFilter === 'ALL' || String(r.sittingId) === String(resultsSittingFilter);
      const matchesDept = resultsDeptFilter === 'ALL' || r.dept === resultsDeptFilter;
      const qs = resultsCandidateSearch.toLowerCase();
      const matchesSearch = r.name.toLowerCase().includes(qs) || (r.dept || '').toLowerCase().includes(qs) || (r.institution || '').toLowerCase().includes(qs);
      return matchesSit && matchesDept && matchesSearch;
    })
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.timeSecs - b.timeSecs));

  const RESULTS_PER_PAGE = 10;
  const totalResultPages = Math.max(1, Math.ceil(resultsForSelectedSitting.length / RESULTS_PER_PAGE));
  const paginatedResultsRows = resultsForSelectedSitting.slice(resultsPage * RESULTS_PER_PAGE, (resultsPage + 1) * RESULTS_PER_PAGE);

  const passMarkInView = selectedResultSitting?.passMark || 50;
  const highestScoreInView = resultsForSelectedSitting.length > 0 ? Math.max(...resultsForSelectedSitting.map((r) => r.score)) : 0;
  const avgScoreInView = resultsForSelectedSitting.length > 0 ? Math.round(resultsForSelectedSitting.reduce((acc, r) => acc + r.score, 0) / resultsForSelectedSitting.length) : 0;
  const passCountInView = resultsForSelectedSitting.filter((r) => r.score >= passMarkInView).length;

  const lockedCount = liveSessions.filter((s) => s.status === 'LOCKED').length;

  const NAV_GROUPS = ['Workspace', 'Content', 'People', 'Manage'];
  const NAV_ITEMS = [
    { id: 'overview', group: 'Workspace', label: 'Overview', icon: LayoutGrid },
    { id: 'sittings', group: 'Workspace', label: 'Exams', count: activeSittings.length, icon: CalendarClock },
    { id: 'live', group: 'Workspace', label: 'Live sittings', short: 'Live', icon: Activity, badge: lockedCount },
    { id: 'bank', group: 'Content', label: 'Subjects & questions', count: courses.length, icon: BookOpen },
    { id: 'codes', group: 'Content', label: 'Access codes', short: 'Codes', count: liveCodesCount, icon: KeyRound },
    { id: 'candidates', group: 'People', label: 'Candidates', count: aggregatedCandidates.length, icon: Users },
    { id: 'results', group: 'People', label: 'Results & release', icon: Trophy },
    { id: 'announcements', group: 'Manage', label: 'Announcements', count: `${announcements.length}/${MAX_ANNOUNCEMENTS}`, icon: Megaphone },
    { id: 'settings', group: 'Manage', label: 'Settings', icon: Settings },
    { id: 'audit', group: 'Manage', label: 'Audit log', icon: History },
    { id: 'team', group: 'Manage', label: 'Team', icon: UserCheck }
  ];
  const PRIMARY_TABS = ['overview', 'sittings', 'live'];
  const moreItems = NAV_ITEMS.filter((n) => !PRIMARY_TABS.includes(n.id));
  const currentNav = NAV_ITEMS.find((n) => n.id === activeNav) || NAV_ITEMS[0];

  const isComboForm = sittingForm.mode === 'BUNDLED';
  const isSpeedForm = sittingForm.mode === 'PRACTICE';
  const formSecsPerQ =
    Number(sittingForm.durationMins) > 0 && Number(sittingForm.questionCount) > 0
      ? Math.round((Number(sittingForm.durationMins) * 60) / Number(sittingForm.questionCount))
      : 0;

  // Questions inside the Create / Edit Exam window
  const formDedicatedCount = editingSittingId && !isComboForm ? questionCountBySitting[String(editingSittingId)] || 0 : 0;
  const formOwnMode = !isComboForm && (formDedicatedCount > 0 || modalQSource === 'DEDICATED');
  const pendingModalQs = formOwnMode ? modalCsvRows.length : 0;
  const formOwnTotal = formDedicatedCount + pendingModalQs;
  const formPoolSize = formOwnMode
    ? formOwnTotal
    : sittingForm.allowedCourses.length > 0
    ? bankQuestions.filter((q) => !q.sittingId && sittingForm.allowedCourses.includes(q.courseId)).length
    : bankQuestions.filter((q) => !q.sittingId).length;

  const subjectHelperText = isComboForm
    ? sittingForm.allowedCourses.length === 0
      ? 'None picked: the combo uses the whole shared bank.'
      : 'Each picked subject becomes a tab with its own questions.'
    : sittingForm.allowedCourses.length === 0
    ? 'None picked: this exam would draw from the ENTIRE shared bank. Pick the subjects it should use.'
    : `${formPoolSize} shared-bank questions available from these subjects.`;

  const subjectPickerEl = (
    <div className="space-y-2">
      <p className="text-xs" style={{ color: !isComboForm && sittingForm.allowedCourses.length === 0 ? 'var(--bad)' : 'var(--muted)', fontWeight: 600 }}>
        {subjectHelperText}
      </p>
      <input type="text" value={modalSubjectSearch} onChange={(e) => setModalSubjectSearch(e.target.value)} placeholder="Search subjects" className="ad-input" />
      <div className="ad-panel ad-divide" style={{ maxHeight: 220, overflowY: 'auto' }}>
        {[...courses]
          .sort((a, b) => a.code.localeCompare(b.code))
          .filter((c) => c.code.toLowerCase().includes(modalSubjectSearch.toLowerCase()) || c.name.toLowerCase().includes(modalSubjectSearch.toLowerCase()))
          .map((c) => {
            const checked = sittingForm.allowedCourses.includes(c.id);
            return (
              <label key={c.id} className="flex items-center gap-3 px-3.5 py-3 cursor-pointer text-sm">
                <input
                  type="checkbox" checked={checked}
                  onChange={() =>
                    setSittingForm((prev) => ({
                      ...prev,
                      allowedCourses: checked ? prev.allowedCourses.filter((id) => id !== c.id) : [...prev.allowedCourses, c.id]
                    }))
                  }
                />
                <span className="min-w-0 flex-1 ad-clip"><strong>{c.code}</strong> <span className="ad-muted">{c.name}</span></span>
                <span className="text-xs ad-faint ad-mono">{questionCountByCourse[c.id] || 0}</span>
              </label>
            );
          })}
      </div>
    </div>
  );

  // keepExam = true when we are opening a specific exam (so its panel stays open)
  const goTo = (id, keepExam = false) => {
    const same = id === activeNav;
    if (!keepExam) setOpenExamId(null);
    setActiveNav(id); setMoreOpen(false); setQuickOpen(false);
    window.scrollTo?.({ top: 0, behavior: same ? 'smooth' : 'auto' });
  };

  const paletteItems = [
    ...NAV_ITEMS.map((n) => ({ id: 'nav-' + n.id, group: 'Pages', label: n.label, icon: n.icon, run: () => goTo(n.id) })),
    { id: 'act-new', group: 'Actions', label: 'New exam', hint: 'Create a Speed Drill, Mock or Combo', icon: Plus, run: openCreateSittingModal },
    { id: 'act-codes', group: 'Actions', label: 'Generate access codes', icon: KeyRound, run: () => { goTo('codes'); setCodeFormOpen(true); } },
    { id: 'act-upload', group: 'Actions', label: 'Upload questions (.csv)', icon: Upload, run: () => { setBankTab('upload'); goTo('bank'); } },
    { id: 'act-theme', group: 'Actions', label: dark ? 'Switch to light mode' : 'Switch to dark mode', icon: dark ? Sun : Moon, run: toggleDark },
    ...activeSittings.map((x) => ({ id: 'ex-' + x.id, group: 'Exams', label: x.title, hint: `${MODE_LABEL[x.mode] || x.mode} · ${(STATUS_META[x.status] || STATUS_META.DRAFT).label}`, icon: MODE_ICON[x.mode] || CalendarClock, run: () => { setOpenExamId(x.id); goTo('sittings', true); } }))
  ];

  return (
    <div className={`ad-root ${dark ? 'ad-dark' : ''} ${isDesktop ? 'flex' : ''}`}>
      <style>{THEME_CSS}</style>

      {copyToast && (
        <div className="ad-toast"><CheckCircle2 className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--ok)' }} /><span>{copyToast}</span></div>
      )}

      {/* SIDEBAR (laptop only) */}
      {isDesktop && (
        <aside className="ad-side" data-collapsed={collapsed ? 'true' : 'false'}>
          <div className="ad-side-scroll">
            <div className="flex items-center justify-between gap-2 px-1.5 pb-2" style={{ minHeight: 44 }}>
              {collapsed ? <span className="ad-monogram mx-auto">A</span> : (
                <div className="min-w-0">
                  <span className="ad-logo"><AiaLogo className="h-7" /></span>
                  <span className="block text-xs ad-faint mt-1.5 font-semibold">Organiser workspace</span>
                </div>
              )}
              {!collapsed && (
                <button type="button" onClick={toggleRail} aria-label="Collapse sidebar" className="ad-btn ad-btn-ghost ad-icon" style={{ width: 34, height: 34 }}><ChevronLeft className="w-4 h-4" /></button>
              )}
            </div>
            {collapsed && (
              <button type="button" onClick={toggleRail} aria-label="Expand sidebar" className="ad-btn ad-btn-ghost ad-icon mx-auto mb-1 flex" style={{ width: 34, height: 34 }}><ChevronRight className="w-4 h-4" /></button>
            )}

            <nav>
              {NAV_GROUPS.map((g) => (
                <div key={g}>
                  <p className="ad-eyebrow ad-navgroup">{g}</p>
                  <div className="space-y-0.5">
                    {NAV_ITEMS.filter((n) => n.group === g).map((item) => {
                      const Icon = item.icon;
                      return (
                        <button key={item.id} type="button" onClick={() => goTo(item.id)} aria-current={activeNav === item.id ? 'page' : undefined} className="ad-nav" title={collapsed ? item.label : undefined}>
                          <Icon className="w-[18px] h-[18px] flex-shrink-0" />
                          <span className="ad-nav-label flex-1 ad-clip">{item.label}</span>
                          {item.badge > 0 && <span className="ad-badge" style={collapsed ? { top: 3, right: 3, boxShadow: 'none' } : { position: 'static', boxShadow: 'none' }}>{item.badge}</span>}
                          {item.count !== undefined && !(item.badge > 0) && <span className="ad-nav-count text-xs ad-faint">{item.count}</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
          </div>

          <div className="ad-side-foot pt-3 ad-rule space-y-2.5 mt-2">
            <div className="flex items-center gap-2.5 px-1">
              <span className="ad-avatar">{String(platformConfig.organiserEmail || 'A').trim().charAt(0).toUpperCase()}</span>
              <div className="ad-userinfo min-w-0 flex-1">
                <p className="text-xs font-semibold ad-clip">{platformConfig.organiserEmail}</p>
                <p className="text-xs ad-faint">Lead organiser</p>
              </div>
            </div>
            <div className={`flex items-center ${collapsed ? 'flex-col gap-1' : 'justify-between'} px-1`}>
              <a href="/" className="ad-hide-c inline-flex items-center gap-1.5 text-xs font-semibold ad-accent"><span>Student view</span><ExternalLink className="w-3.5 h-3.5" /></a>
              <div className={`flex items-center gap-1 ${collapsed ? 'flex-col' : ''}`}>
                {themeToggle('ad-btn-ghost')}
                <button type="button" onClick={signOut} className="ad-btn ad-btn-ghost ad-icon" aria-label="Sign out"><LogOut className="w-4 h-4" /></button>
              </div>
            </div>
          </div>
        </aside>
      )}

      <div className="flex-1 min-w-0">
        {isDesktop ? (
          /* LAPTOP: header with breadcrumb + command search */
          <header className="ad-head">
            <div className="ad-crumb">
              <span>{currentNav.group}</span><ChevronRight className="w-3.5 h-3.5" /><strong className="ad-clip">{currentNav.label}</strong>
            </div>
            <div className="flex-1" />
            <button type="button" className="ad-cmdbtn" onClick={() => setPaletteOpen(true)}>
              <Search className="w-4 h-4" /><span>Search or jump to…</span><kbd className="ad-kbd">{isMac ? '⌘ K' : 'Ctrl K'}</kbd>
            </button>
            <Pill tone={isSupabaseConfigured ? 'ok' : 'warn'}><Database className="w-3 h-3" />{isSupabaseConfigured ? 'Cloud' : 'Local'}</Pill>
          </header>
        ) : (
          /* PHONE: top bar */
          <header className="ad-topbar">
            <div className="min-w-0 flex-1">
              <h1 className="ad-display ad-clip" style={{ fontSize: '1.3rem' }}>{currentNav.label}</h1>
            </div>
            <button type="button" onClick={() => setPaletteOpen(true)} aria-label="Search" className="ad-btn ad-icon"><Search className="w-4 h-4" /></button>
            {themeToggle()}
          </header>
        )}

        <main className={`px-4 pt-5 md:px-8 lg:px-10 md:pt-7 max-w-6xl w-full mx-auto ${isDesktop ? 'pb-12' : 'pb-32'}`}>
          <div key={activeNav} className="ad-page space-y-5 md:space-y-7">
          {/* ============================ OVERVIEW ============================ */}
          {activeNav === 'overview' && (() => {
            const hr = new Date().getHours();
            const greet = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
            const attention = [];
            if (lockedCount > 0) attention.push({ tone: 'bad', icon: Lock, title: `${lockedCount} student${lockedCount > 1 ? 's are' : ' is'} locked out`, sub: 'Re-admit them or submit their scripts.', go: () => goTo('live') });
            activeSittings.filter((s) => s.mode !== 'BUNDLED' && s.status === 'OPEN').forEach((s) => {
              const pool = poolSizeFor(s);
              if (pool < (Number(s.questionCount) || 0)) attention.push({ tone: 'warn', icon: AlertCircle, title: `${s.title} has ${pool} of ${s.questionCount} questions`, sub: 'Add questions so every student gets a full paper.', go: () => goAddQuestions(s) });
            });
            activeSittings.filter((s) => (s.releaseMode === 'HELD' || (s.releaseMode === undefined && s.resultsReleased === false)) && standings.some((r) => String(r.sittingId) === String(s.id))).forEach((s) => {
              attention.push({ tone: 'acc', icon: Trophy, title: `Results for ${s.title} are held`, sub: `${standings.filter((r) => String(r.sittingId) === String(s.id)).length} submission(s) waiting for release.`, go: () => { setResultsSittingFilter(String(s.id)); goTo('results'); } });
            });
            const drafts = activeSittings.filter((s) => s.status === 'DRAFT');
            if (drafts.length > 0) attention.push({ tone: 'info', icon: Edit3, title: `${drafts.length} draft exam${drafts.length > 1 ? 's' : ''}`, sub: 'Hidden from students until you set them to Open.', go: () => goTo('sittings') });
            const paused = activeSittings.filter((s) => s.status === 'PAUSED');
            if (paused.length > 0) attention.push({ tone: 'warn', icon: Clock, title: `${paused.length} paused exam${paused.length > 1 ? 's' : ''}`, sub: 'Students see them as "not available yet".', go: () => goTo('sittings') });

            const tiles = [
              ['Live exams', openSittingsCount, `${archivedSittings.length} archived`, CalendarClock, 'ok', 'sittings'],
              ['Submissions', standings.length, 'verified rankings', Trophy, 'acc', 'results'],
              ['Candidates', aggregatedCandidates.length, `${liveCodesCount} codes available`, Users, 'info', 'candidates'],
              ['Questions', bankQuestions.length, `${courses.length} subjects`, BookOpen, 'warn', 'bank']
            ];

            return (
              <>
                <div className="flex items-end justify-between gap-3 flex-wrap">
                  <div>
                    <p className="ad-eyebrow">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
                    <h1 className="ad-h1 mt-1.5" style={{ fontSize: 'clamp(1.6rem,5vw,2.3rem)' }}>{greet}.</h1>
                    <p className="ad-sub mt-1">{attention.length > 0 ? `${attention.length} thing${attention.length > 1 ? 's' : ''} could use your attention.` : 'Everything looks good right now.'}</p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button type="button" onClick={() => goTo('codes')} className="ad-btn ad-btn-sm"><KeyRound className="w-3.5 h-3.5" />Issue codes</button>
                    <button type="button" onClick={openCreateSittingModal} className="ad-btn ad-btn-sm ad-btn-primary"><Plus className="w-4 h-4" />New exam</button>
                  </div>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {tiles.map(([label, value, sub, Icon, tone, to]) => (
                    <button key={label} type="button" onClick={() => goTo(to)} className={`ad-tile ad-${tone}`}>
                      <span className={`ad-chipicon ad-${tone}`}><Icon className="w-[18px] h-[18px]" /></span>
                      <span className="block text-3xl font-bold mt-3" style={{ letterSpacing: '-.03em' }}><CountUp value={value} /></span>
                      <span className="block text-xs font-semibold mt-0.5">{label}</span>
                      <span className="block text-xs ad-faint mt-0.5 ad-clip">{sub}</span>
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-5 gap-5 md:gap-6 items-start">
                  <section className="lg:col-span-3 space-y-2.5 min-w-0">
                    <div className="flex items-center justify-between">
                      <h2 className="ad-h2">Needs attention</h2>
                      {attention.length > 0 && <Pill tone="acc">{attention.length}</Pill>}
                    </div>
                    <div className="ad-panel ad-bleed ad-divide">
                      {attention.length === 0 && <Empty icon={CheckCircle2}>All clear. Nothing is locked, held or short of questions.</Empty>}
                      {attention.map((a, i) => {
                        const Icon = a.icon;
                        return (
                          <button key={i} type="button" onClick={a.go} className="ad-row ad-tap ad-rowbtn flex items-center gap-3.5">
                            <span className={`ad-chipicon ad-${a.tone}`}><Icon className="w-[18px] h-[18px]" /></span>
                            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold ad-clip">{a.title}</span><span className="block text-xs ad-muted">{a.sub}</span></span>
                            <ChevronRight className="w-4 h-4 ad-faint flex-shrink-0" />
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center justify-between pt-3">
                      <h2 className="ad-h2">Your exams</h2>
                      <button type="button" onClick={() => goTo('sittings')} className="text-xs font-semibold ad-accent" style={{ background: 'none', border: 0 }}>Manage all</button>
                    </div>
                    <div className="ad-panel ad-bleed ad-divide">
                      {activeSittings.length === 0 && <Empty icon={CalendarClock}>No exams yet. Tap "New exam" to create your first one.</Empty>}
                      {activeSittings.slice(0, 6).map((sit) => {
                        const st = STATUS_META[sit.status] || STATUS_META.DRAFT;
                        const Icon = MODE_ICON[sit.mode] || CalendarClock;
                        return (
                          <div key={sit.id} className="ad-row flex items-center gap-3.5">
                            <span className={`ad-chipicon ad-${st.tone}`}><Icon className="w-[18px] h-[18px]" /></span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2"><span className="text-sm font-semibold ad-clip">{sit.title}</span>{sit.status !== 'OPEN' && <Pill tone={st.tone}>{st.label}</Pill>}</div>
                              <span className="block text-xs ad-muted ad-clip mt-0.5">
                                {sit.mode === 'BUNDLED' ? getComboSubjectsLine(sit) || 'Combo' : `${sit.questionCount} Qs`} · {formatMins(sit.durationMins)} · {sit.requiresCode && sit.priceNaira > 0 ? `₦${sit.priceNaira.toLocaleString()}` : Number(sit.retakePriceNaira || 0) > 0 ? `1st free, retake ₦${Number(sit.retakePriceNaira).toLocaleString()}` : 'Free'}
                              </span>
                            </div>
                            <button type="button" onClick={() => handleCopyExamShareLink(sit)} className="ad-btn ad-icon ad-btn-ghost" aria-label="Copy exam link">
                              {copiedShareId === sit.id ? <Check className="w-4 h-4" style={{ color: 'var(--ok)' }} /> : <Link2 className="w-4 h-4" />}
                            </button>
                            <button type="button" onClick={() => { setOpenExamId(sit.id); goTo('sittings', true); }} className="ad-btn ad-icon ad-btn-ghost" aria-label="Open exam"><ChevronRight className="w-4 h-4" /></button>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  <section className="lg:col-span-2 space-y-2.5 min-w-0">
                    <div className="flex items-center justify-between">
                      <h2 className="ad-h2">Recent activity</h2>
                      <button type="button" onClick={() => goTo('audit')} className="text-xs font-semibold ad-accent" style={{ background: 'none', border: 0 }}>Full log</button>
                    </div>
                    <div className="ad-panel ad-bleed ad-divide">
                      {auditLogs.length === 0 && <Empty icon={History}>Your actions will show up here.</Empty>}
                      {auditLogs.slice(0, 6).map((log, i) => (
                        <div key={`${log.id}-${i}`} className="ad-row">
                          <p className="text-sm font-medium ad-clip">{log.action}</p>
                          <p className="text-xs ad-faint flex justify-between gap-3 mt-0.5"><span className="ad-clip">{log.target || ''}</span><span className="flex-shrink-0">{log.time}</span></p>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              </>
            );
          })()}

          {/* ============================ EXAMS ============================ */}
          {activeNav === 'sittings' && (() => {
            const selected = sittings.find((s) => s.id === openExamId) || null;
            const pick = (id) => setOpenExamId(openExamId === id ? null : id);
            return (
              <>
                <PageHead title="Exams" sub="Speed Drills, Official Mocks and Combos. Select one to change its status, price, time and more.">
                  {isDesktop && <button type="button" onClick={openCreateSittingModal} className="ad-btn ad-btn-primary"><Plus className="w-4 h-4" />New exam</button>}
                </PageHead>

                <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_420px] xl:gap-7 xl:items-start space-y-5 xl:space-y-0">
                  <div className="space-y-4 min-w-0">
                    <div className="relative">
                      <Search className="w-4 h-4 ad-faint absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input value={sittingSearch} onChange={(e) => setSittingSearch(e.target.value)} placeholder="Search exams" className="ad-input" style={{ paddingLeft: '2.5rem' }} />
                    </div>
                    <div className="ad-chips">
                      {[['ALL', 'All'], ['OFFICIAL', 'Mocks'], ['PRACTICE', 'Speed drills'], ['BUNDLED', 'Combos']].map(([id, label]) => (
                        <button key={id} type="button" className="ad-chip" aria-pressed={sittingCategoryFilter === id} onClick={() => setSittingCategoryFilter(id)}>{label}</button>
                      ))}
                    </div>

                    <div className="ad-panel ad-bleed ad-divide">
                      {shownActive.length === 0 ? (
                        <Empty icon={CalendarClock}>{sittingSearch || sittingCategoryFilter !== 'ALL' ? 'No exams match. Clear the search or filter.' : 'No exams yet. Tap the + button to create one.'}</Empty>
                      ) : (
                        shownActive.map((s) => <ExamListItem key={s.id} s={s} selected={openExamId === s.id} onSelect={() => pick(s.id)} ownQs={questionCountBySitting[String(s.id)] || 0} />)
                      )}
                    </div>

                    <section>
                      <button type="button" onClick={() => setShowArchived((v) => !v)} className="w-full h-11 flex items-center justify-between text-sm font-semibold ad-muted" style={{ background: 'none', border: 0 }}>
                        <span className="flex items-center gap-2"><Archive className="w-4 h-4" />Archived ({archivedSittings.length})</span>
                        <ChevronDown className="w-4 h-4 transition-transform" style={{ transform: showArchived ? 'rotate(180deg)' : 'none' }} />
                      </button>
                      {showArchived && (
                        <div className="space-y-2">
                          <p className="ad-sub">Archived exams are hidden from students. Restore one to bring it back as a draft.</p>
                          <div className="ad-panel ad-bleed ad-divide">
                            {shownArchived.length === 0 ? <Empty icon={Archive}>Nothing archived.</Empty> : shownArchived.map((s) => <ExamListItem key={s.id} s={s} archived selected={openExamId === s.id} onSelect={() => pick(s.id)} ownQs={questionCountBySitting[String(s.id)] || 0} />)}
                          </div>
                        </div>
                      )}
                    </section>
                  </div>

                  {/* Wide screens: detail panel beside the list */}
                  {isWide && (
                    <aside className="ad-detail ad-panel p-5">
                      {selected ? (
                        <ExamDetail key={selected.id} s={selected} archived={selected.status === 'ARCHIVED'} ownQs={questionCountBySitting[String(selected.id)] || 0} comboLine={getComboSubjectsLine} copied={copiedShareId === selected.id} api={examApi} showHeader onClose={() => setOpenExamId(null)} />
                      ) : (
                        <Empty icon={CalendarClock}>Select an exam to see and change its settings here.</Empty>
                      )}
                    </aside>
                  )}
                </div>
              </>
            );
          })()}

          {/* ============================ LIVE SITTINGS ============================ */}
          {activeNav === 'live' && (
            <LiveSittings
              sessions={liveSessions}
              loading={liveLoading}
              error={liveError}
              onRefresh={() => loadLiveSessions(false)}
              onReadmit={openReadmitModal}
              onSubmitScript={handleSubmitScriptNow}
              onCancel={handleCancelAttempt}
              onLock={handleLockNow}
              getRemainingSecs={getRemainingSecs}
              isTimeOver={isTimeOver}
              busyId={actionBusyId}
            />
          )}

          {/* ============================ SUBJECTS & QUESTIONS ============================ */}
          {activeNav === 'bank' && (
            <>
              <PageHead title="Subjects & questions" sub={`${courses.length} subjects · ${bankQuestions.length} questions`} />

              <div className="ad-subtabs" role="tablist">
                {[['subjects', 'Subjects'], ['upload', 'Upload CSV'], ['add', 'Add one'], ['list', `Questions (${bankQuestions.length})`]].map(([id, label]) => (
                  <button key={id} type="button" role="tab" aria-selected={bankTab === id} onClick={() => setBankTab(id)}>{label}</button>
                ))}
              </div>

              {/* ---- Subjects ---- */}
              {bankTab === 'subjects' && (
                <div className="space-y-4">
                  <form onSubmit={handleCreateCourse} className="space-y-3">
                    <h2 className="ad-h2">Add a subject</h2>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                      <input required placeholder="Code, e.g. ANA 201" value={newCourse.code} onChange={(e) => setNewCourse({ ...newCourse, code: e.target.value })} className="ad-input ad-mono" style={{ textTransform: 'uppercase' }} />
                      <input required placeholder="Subject title" value={newCourse.name} onChange={(e) => setNewCourse({ ...newCourse, name: e.target.value })} className="ad-input sm:col-span-2" />
                      <input placeholder="Category" value={newCourse.category} onChange={(e) => setNewCourse({ ...newCourse, category: e.target.value })} className="ad-input" />
                    </div>
                    <button type="submit" className="ad-btn ad-btn-primary w-full sm:w-auto"><Plus className="w-4 h-4" />Add subject</button>
                  </form>

                  <div className="ad-rule pt-4 space-y-3">
                    <div className="relative">
                      <Search className="w-4 h-4 ad-faint absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input type="text" value={subjectSearch} onChange={(e) => setSubjectSearch(e.target.value)} placeholder="Search by code or title" className="ad-input" style={{ paddingLeft: '2.4rem' }} />
                    </div>
                    <div className="ad-chips">
                      {distinctSubjectCategories.map((cat) => (
                        <button key={cat} type="button" className="ad-chip" aria-pressed={subjectCategoryFilter === cat} onClick={() => setSubjectCategoryFilter(cat)}>{cat === 'ALL' ? 'All' : cat}</button>
                      ))}
                    </div>
                    <div className="ad-panel ad-bleed ad-divide">
                      {organizedCourses.length === 0 && <Empty>No subjects match.</Empty>}
                      {organizedCourses.map((c) => (
                        <div key={c.id} className="ad-row flex items-center gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <strong className="ad-mono text-sm ad-accent">{c.code}</strong>
                              <span className="text-xs ad-faint ad-mono">{questionCountByCourse[c.id] || 0} Qs</span>
                            </div>
                            <p className="text-sm ad-muted ad-clip">{c.name}</p>
                          </div>
                          <button type="button" onClick={() => handleDeleteCourse(c)} className="ad-btn ad-icon" aria-label={`Delete ${c.code}`} style={{ border: 0, background: 'transparent' }}><Trash2 className="w-4 h-4 ad-faint" /></button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* ---- Upload CSV ---- */}
              {bankTab === 'upload' && (
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="ad-sub">Mix 5-option (A–E), 4-option (A–D) and True/False questions in one .csv file.</p>
                    <button type="button" onClick={handleDownloadCsvTemplate} className="ad-btn ad-btn-sm flex-shrink-0"><Download className="w-3.5 h-3.5" />Template</button>
                  </div>

                  <details className="ad-details ad-soft">
                    <summary className="px-3.5 py-3 text-xs font-semibold ad-muted flex items-center justify-between">Column order<ChevronDown className="w-4 h-4" /></summary>
                    <div className="px-3.5 pb-3.5 space-y-2">
                      <p className="ad-mono text-xs ad-accent" style={{ wordBreak: 'break-word' }}>course_code, question, option_a, option_b, option_c, option_d, option_e, correct_option, explanation, passage</p>
                      <p className="ad-sub"><strong>True/False:</strong> put True in option_a, False in option_b, leave C, D and E empty, and put A or B in correct_option.</p>
                    </div>
                  </details>

                  <Field label="Save these questions to">
                    <select value={selectedCsvSittingId} onChange={(e) => setSelectedCsvSittingId(e.target.value)} className="ad-input">
                      <option value="">Shared course bank (any exam using the subject)</option>
                      {mockTargetOptions.map((s) => <option key={s.id} value={s.id}>{mockLabel(s)}</option>)}
                    </select>
                    <p className="ad-sub mt-1.5">
                      {selectedCsvSitting
                        ? <>Questions belong <strong>only</strong> to {selectedCsvSitting.title}. No mock ID is needed in the file.</>
                        : 'Any exam without its own questions will pick from the shared bank.'}
                    </p>
                  </Field>

                  <div onClick={() => fileInputRef.current?.click()} className="ad-drop">
                    <input ref={fileInputRef} type="file" accept=".csv,text/csv" onChange={handleCsvFileSelected} className="hidden" />
                    <Upload className="w-6 h-6 ad-accent mx-auto mb-2" />
                    <p className="text-sm font-semibold">{csvFileName ? csvFileName : 'Tap to choose a .csv file'}</p>
                    <p className="text-xs ad-faint mt-1">10-column (A–E) or 9-column (A–D)</p>
                  </div>

                  {csvImportSuccess && <div className="ad-note ad-ok"><CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" /><span>{csvImportSuccess}</span></div>}

                  {csvErrors.length > 0 && (
                    <div className="ad-note ad-warn">
                      <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <strong>Skipped {csvErrors.length} invalid row(s)</strong>
                        {csvErrors.slice(0, 4).map((err, i) => <p key={i} className="ad-mono text-xs">{err}</p>)}
                      </div>
                    </div>
                  )}

                  {csvParsedRows.length > 0 && (
                    <div className="space-y-3">
                      <p className="text-sm font-semibold" style={{ color: 'var(--info)' }}>
                        {csvParsedRows.length} question(s) ready for {selectedCsvSitting ? `"${selectedCsvSitting.title}"` : 'the shared bank'}
                      </p>
                      <div className="ad-panel ad-bleed ad-divide" style={{ maxHeight: 260, overflowY: 'auto' }}>
                        {csvParsedRows.slice(0, 8).map((row, idx) => (
                          <div key={idx} className="ad-row text-xs">
                            <div className="flex items-center justify-between gap-3">
                              <span className="ad-mono font-bold ad-accent">{row.courseCode}</span>
                              <span className="ad-mono ad-faint">{row.options.length} opts · Ans {['A', 'B', 'C', 'D', 'E'][row.correctIndex]}</span>
                            </div>
                            <p className="mt-1">{row.question}</p>
                          </div>
                        ))}
                      </div>
                      <div className="flex gap-2">
                        <button type="button" disabled={csvImporting} onClick={() => { setCsvParsedRows([]); setCsvFileName(''); if (fileInputRef.current) fileInputRef.current.value = ''; }} className="ad-btn flex-1">Cancel</button>
                        <button type="button" disabled={csvImporting} onClick={handleCommitCsvUpload} className="ad-btn ad-btn-primary flex-[2]">
                          {csvImporting ? 'Importing, please wait…' : `Import ${csvParsedRows.length} questions`}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ---- Add one ---- */}
              {bankTab === 'add' && (
                <form onSubmit={handleCreateQuestion} className="space-y-3.5">
                  <Seg value={newQType} onChange={(v) => { setNewQType(v); if (v === 'TF') setNewQ((p) => ({ ...p, correctIndex: 0 })); }} options={[['MCQ', 'Options A–E'], ['TF', 'True / False']]} />

                  <Field label="Subject">
                    <select value={newQ.courseId} onChange={(e) => setNewQ({ ...newQ, courseId: e.target.value })} className="ad-input">
                      {courses.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}
                    </select>
                  </Field>

                  <Field label="Save to">
                    <select value={newQ.sittingId} onChange={(e) => setNewQ({ ...newQ, sittingId: e.target.value })} className="ad-input">
                      <option value="">Shared course bank</option>
                      {mockTargetOptions.map((s) => <option key={s.id} value={s.id}>{mockLabel(s)}</option>)}
                    </select>
                    <p className="ad-sub mt-1.5">{selectedManualSitting ? `Belongs only to "${selectedManualSitting.title}".` : 'Goes into the shared course bank.'}</p>
                  </Field>

                  <Field label="Passage or clinical vignette (optional)">
                    <textarea rows={2} value={newQ.passage} onChange={(e) => setNewQ({ ...newQ, passage: e.target.value })} className="ad-input" />
                  </Field>
                  <Field label="Question">
                    <textarea required rows={3} value={newQ.question} onChange={(e) => setNewQ({ ...newQ, question: e.target.value })} className="ad-input" />
                  </Field>

                  {newQType === 'TF' ? (
                    <Field label="Correct answer">
                      <Seg value={String(newQ.correctIndex)} onChange={(v) => setNewQ({ ...newQ, correctIndex: Number(v) })} options={[['0', 'True'], ['1', 'False']]} />
                    </Field>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {[['optionA', 'Option A', true], ['optionB', 'Option B', true], ['optionC', 'Option C'], ['optionD', 'Option D'], ['optionE', 'Option E']].map(([k, ph, req]) => (
                          <input key={k} required={!!req} placeholder={`${ph}${req ? '' : ' (optional)'}`} value={newQ[k]} onChange={(e) => setNewQ({ ...newQ, [k]: e.target.value })} className="ad-input" />
                        ))}
                      </div>
                      <Field label="Correct option">
                        <select value={newQ.correctIndex} onChange={(e) => setNewQ({ ...newQ, correctIndex: Number(e.target.value) })} className="ad-input">
                          {['A', 'B', 'C', 'D', 'E'].map((l, i) => <option key={l} value={i}>Option {l}</option>)}
                        </select>
                      </Field>
                    </>
                  )}

                  <Field label="Explanation (optional)">
                    <input value={newQ.explanation} onChange={(e) => setNewQ({ ...newQ, explanation: e.target.value })} className="ad-input" />
                  </Field>
                  <button type="submit" className="ad-btn ad-btn-primary w-full">Save question</button>
                </form>
              )}

              {/* ---- Question list ---- */}
              {bankTab === 'list' && (
                <div className="space-y-3">
                  {duplicateQuestionIds.length > 0 && (
                    <div className="ad-note ad-warn">
                      <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                      <div className="flex-1 space-y-2">
                        <span>Found <strong>{duplicateQuestionIds.length}</strong> repeated question(s). This usually happens when an upload is confirmed twice.</span>
                        <button type="button" disabled={cleaningDupes} onClick={handleRemoveDuplicateQuestions} className="ad-btn ad-btn-sm block">{cleaningDupes ? 'Removing…' : 'Remove repeats'}</button>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <select value={bankCourseFilter} onChange={(e) => { setBankCourseFilter(e.target.value); setBankPage(0); }} className="ad-input">
                      <option value="ALL">All subjects ({bankQuestions.length})</option>
                      {courses.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name} ({questionCountByCourse[c.id] || 0})</option>)}
                    </select>
                    <select value={bankSittingFilter} onChange={(e) => { setBankSittingFilter(e.target.value); setBankPage(0); }} className="ad-input">
                      <option value="ALL">All questions</option>
                      <option value="SHARED">Shared bank only ({sharedQuestionCount})</option>
                      {bankMockOptions.map((s) => <option key={s.id} value={s.id}>{s.title} ({questionCountBySitting[String(s.id)] || 0})</option>)}
                    </select>
                  </div>
                  <div className="relative">
                    <Search className="w-4 h-4 ad-faint absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input type="text" placeholder="Search questions" value={searchQuery} onChange={(e) => { setSearchQuery(e.target.value); setBankPage(0); }} className="ad-input" style={{ paddingLeft: '2.4rem' }} />
                  </div>

                  <div className="ad-panel ad-bleed ad-divide">
                    {paginatedQuestions.length === 0 && <Empty>No questions match.</Empty>}
                    {paginatedQuestions.map((item) => (
                      <div key={item.id} className="ad-row space-y-1.5">
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2 flex-wrap min-w-0">
                            <span className="ad-mono text-xs font-bold ad-accent">{item.courseCode}</span>
                            <Pill>{item.options.length === 2 ? 'True/False' : `${item.options.length} options`}</Pill>
                            {item.sittingId ? <Pill tone="info" className="ad-clip" >{sittingTitleById(item.sittingId) || 'Removed mock'}</Pill> : <span className="text-xs ad-faint">Shared bank</span>}
                          </div>
                          <button
                            type="button" aria-label="Delete question" className="ad-btn ad-icon" style={{ border: 0, background: 'transparent', width: 32, height: 32 }}
                            onClick={async () => {
                              setQuestionBank((prev) => prev.filter((q) => q.id !== item.id));
                              if (isSupabaseConfigured && supabase) await supabase.from('questions').delete().eq('id', item.id);
                              logAdminAction('Deleted question from bank', item.courseCode);
                            }}
                          ><Trash2 className="w-4 h-4 ad-faint" /></button>
                        </div>
                        <p className="text-sm">{item.question}</p>
                        <p className="text-xs ad-mono" style={{ color: 'var(--info)' }}>Ans: {['A', 'B', 'C', 'D', 'E'][item.correctIndex]} — {item.options[item.correctIndex]}</p>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-between text-xs ad-mono">
                    <button type="button" disabled={bankPage === 0} onClick={() => setBankPage((p) => Math.max(0, p - 1))} className="ad-btn ad-btn-sm"><ChevronLeft className="w-4 h-4" />Prev</button>
                    <span className="ad-muted">{bankPage + 1} / {totalBankPages}</span>
                    <button type="button" disabled={bankPage >= totalBankPages - 1} onClick={() => setBankPage((p) => Math.min(totalBankPages - 1, p + 1))} className="ad-btn ad-btn-sm">Next<ChevronRight className="w-4 h-4" /></button>
                  </div>
                </div>
              )}
            </>
          )}

          {/* ============================ ACCESS CODES ============================ */}
          {activeNav === 'codes' && (
            <>
              <PageHead title="Access codes" sub="Each code opens only the exam it was made for. Copying a code moves it from Available to Issued, so it can never be copied twice. Once the student uses it, it moves to Used." />

              <div className="ad-chips">
                <Pill tone="ok" className="flex-shrink-0">{availableCodes.length} available</Pill>
                <Pill tone="warn" className="flex-shrink-0">{issuedCodes.length} issued</Pill>
                <Pill className="flex-shrink-0">{usedCodes.length} used</Pill>
              </div>

              <section>
                <button type="button" onClick={() => setCodeFormOpen((v) => !v)} className="w-full h-12 flex items-center justify-between ad-surface px-4 text-sm font-semibold" style={{ color: 'inherit' }}>
                  <span className="flex items-center gap-2"><Plus className="w-4 h-4 ad-accent" />Generate codes</span>
                  <ChevronDown className="w-4 h-4 transition-transform" style={{ transform: codeFormOpen ? 'rotate(180deg)' : 'none' }} />
                </button>

                {codeFormOpen && (
                  <form onSubmit={handleGenerateCodes} className="space-y-4 pt-4">
                    <div>
                      <span className="ad-label">What should the codes open?</span>
                      <Seg
                        value={codeGenForm.scope}
                        onChange={(v) => setCodeGenForm({ ...codeGenForm, scope: v })}
                        options={[['EXAM', 'One exam'], ['CUSTOM', 'Custom combo'], ['ALL', 'Any exam']]}
                      />
                    </div>

                    {codeGenForm.scope === 'EXAM' && (
                      <Field label="Exam or combo">
                        <select value={codeGenForm.examId} onChange={(e) => setCodeGenForm({ ...codeGenForm, examId: e.target.value })} className="ad-input">
                          <option value="">Select an exam or combo…</option>
                          {singleExamOptions.length > 0 && (
                            <optgroup label="Single exams">
                              {singleExamOptions.map((s) => <option key={s.id} value={s.id}>{s.title} (₦{Number(s.priceNaira || 0).toLocaleString()})</option>)}
                            </optgroup>
                          )}
                          {comboExamOptions.length > 0 && (
                            <optgroup label="Combo exams">
                              {comboExamOptions.map((s) => <option key={s.id} value={s.id}>{s.title} (₦{Number(s.priceNaira || 0).toLocaleString()})</option>)}
                            </optgroup>
                          )}
                        </select>
                      </Field>
                    )}

                    {codeGenForm.scope === 'CUSTOM' && (
                      <div>
                        <span className="ad-label">Tick the exams this student mixed ({codeGenForm.comboIds.length} selected)</span>
                        <div className="ad-panel ad-divide" style={{ maxHeight: 220, overflowY: 'auto' }}>
                          {customComboPool.map((s) => (
                            <label key={s.id} className="flex items-center gap-3 px-3.5 py-3 cursor-pointer text-sm">
                              <input type="checkbox" checked={codeGenForm.comboIds.includes(s.id)} onChange={() => toggleCustomComboExam(s.id)} />
                              <span className="min-w-0 flex-1 ad-clip">{s.title}</span>
                              <span className="text-xs ad-faint ad-mono">₦{Number(s.priceNaira || 0).toLocaleString()}</span>
                            </label>
                          ))}
                        </div>
                        <p className="ad-sub mt-1.5">For a fixed bundle you sell often, create a combo exam instead (Exams → New exam → Combo).</p>
                      </div>
                    )}

                    {codeGenForm.scope === 'ALL' && (
                      <div className="ad-note ad-warn">
                        <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                        <span>A universal code opens <strong>any</strong> exam, so a student could pay for a cheap exam and use it on an expensive one. Use a specific exam for normal sales.</span>
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-2.5">
                      <Field label="How many (1–50)">
                        <input type="number" min={1} max={50} value={codeGenForm.quantity} onChange={(e) => setCodeGenForm({ ...codeGenForm, quantity: e.target.value })} className="ad-input ad-mono" />
                      </Field>
                      <Field label="Note (optional)" className="col-span-2">
                        <input type="text" placeholder="e.g. Paid via WhatsApp" value={codeGenForm.assignedTo} onChange={(e) => setCodeGenForm({ ...codeGenForm, assignedTo: e.target.value })} className="ad-input" />
                      </Field>
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      {codeGenForm.scope !== 'ALL' ? <span className="text-xs ad-muted ad-mono">Student pays ₦{codeGenPrice.toLocaleString()}</span> : <span />}
                      <button type="submit" disabled={codeGenBusy} className="ad-btn ad-btn-primary flex-1 sm:flex-none"><Plus className="w-4 h-4" />{codeGenBusy ? 'Saving…' : 'Generate'}</button>
                    </div>
                  </form>
                )}
              </section>

              <div className="space-y-3">
                <Seg
                  value={codesTab} onChange={setCodesTab}
                  options={[['available', `Available ${availableCodes.length}`], ['issued', `Issued ${issuedCodes.length}`], ['used', `Used ${usedCodes.length}`]]}
                />
                <div className="relative">
                  <Search className="w-4 h-4 ad-faint absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input type="text" value={codesSearch} onChange={(e) => setCodesSearch(e.target.value)} placeholder="Search code, exam or note" className="ad-input" style={{ paddingLeft: '2.4rem' }} />
                </div>
              </div>

              {(() => {
                const pool = codesTab === 'available' ? availableCodes : codesTab === 'issued' ? issuedCodes : usedCodes;
                const q = codesSearch.toLowerCase();
                const filtered = pool.filter((c) => c.code.toLowerCase().includes(q) || (c.assignedTo || '').toLowerCase().includes(q) || getCodeScopeLabel(c).toLowerCase().includes(q));

                const groupMap = new Map();
                filtered.forEach((c) => {
                  const key = getCodeScopeKey(c);
                  if (!groupMap.has(key)) groupMap.set(key, { key, label: getCodeScopeLabel(c), ids: getCodeScopeIds(c), price: Number(c.priceNaira) || 0, items: [] });
                  groupMap.get(key).items.push(c);
                });
                const groups = Array.from(groupMap.values());

                if (groups.length === 0) {
                  return (
                    <div className="ad-panel ad-bleed">
                      <Empty>{codesTab === 'available' ? 'No available codes. Generate some above.' : codesTab === 'issued' ? 'No issued codes waiting to be used.' : 'No used codes yet.'}</Empty>
                    </div>
                  );
                }

                const stateKey = (g) => `${codesTab}|${g.key}`;
                const isOpen = (g) => Boolean(codesSearch.trim()) || Boolean(openCodeGroups[stateKey(g)]);
                const toggle = (g) => setOpenCodeGroups((prev) => ({ ...prev, [stateKey(g)]: !prev[stateKey(g)] }));
                const allOpen = groups.every((g) => openCodeGroups[stateKey(g)]);
                const setAll = (value) => setOpenCodeGroups((prev) => { const next = { ...prev }; groups.forEach((g) => { next[stateKey(g)] = value; }); return next; });

                return (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs ad-muted">
                      <span>{groups.length} group(s)</span>
                      <button type="button" onClick={() => setAll(!allOpen)} className="font-semibold ad-accent" style={{ background: 'none', border: 0 }}>{allOpen ? 'Collapse all' : 'Expand all'}</button>
                    </div>

                    <div className="ad-panel ad-bleed ad-divide">
                      {groups.map((group) => {
                        const open = isOpen(group);
                        const kind = group.ids.length === 0 ? ['Any exam', 'warn'] : isComboScope(group.ids) ? ['Combo', 'info'] : ['One exam', 'acc'];
                        return (
                          <div key={group.key}>
                            <div role="button" tabIndex={0} onClick={() => toggle(group)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(group); } }} className="ad-row ad-tap flex items-center gap-3 cursor-pointer select-none">
                              <ChevronDown className="w-4 h-4 ad-faint flex-shrink-0 transition-transform" style={{ transform: open ? 'rotate(180deg)' : 'none' }} />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2"><Pill tone={kind[1]}>{kind[0]}</Pill><span className="text-sm font-semibold ad-clip">{group.label}</span></div>
                                <p className="text-xs ad-muted ad-mono mt-0.5">{group.items.length} code(s){group.price > 0 ? ` · ₦${group.price.toLocaleString()} each` : ''}</p>
                              </div>
                              {codesTab === 'available' && (
                                <button type="button" onClick={(e) => { e.stopPropagation(); handleCopyNextCode(group); }} className="ad-btn ad-btn-primary ad-btn-sm flex-shrink-0"><Copy className="w-3.5 h-3.5" />Copy next</button>
                              )}
                            </div>

                            {open && (
                              <div className="ad-divide" style={{ background: 'color-mix(in srgb,var(--surface2) 45%,transparent)' }}>
                                {group.items.map((c) => (
                                  <div key={c.id || c.code} className="ad-row flex items-center gap-2">
                                    <div className="min-w-0 flex-1">
                                      <span className="ad-mono text-sm font-bold">{c.code}</span>
                                      <span className="block text-xs ad-faint ad-clip">{c.assignedTo ? `Note: ${c.assignedTo}` : 'No note'}</span>
                                    </div>
                                    {codesTab === 'available' && <button type="button" onClick={() => handleCopyCode(c)} className="ad-btn ad-btn-sm"><Copy className="w-3.5 h-3.5" />Copy</button>}
                                    {codesTab === 'issued' && (
                                      <>
                                        <button type="button" onClick={() => handleCopyCode(c)} className="ad-btn ad-btn-sm">
                                          {copiedCode === c.code ? <><Check className="w-3.5 h-3.5" style={{ color: 'var(--ok)' }} />Copied</> : <><Copy className="w-3.5 h-3.5" />Again</>}
                                        </button>
                                        <button type="button" onClick={() => handlePutBackCode(c)} className="ad-btn ad-btn-sm" title="Copied by mistake? Move it back to Available"><RotateCcw className="w-3.5 h-3.5" />Put back</button>
                                      </>
                                    )}
                                    {codesTab === 'used' && <Pill>Used</Pill>}
                                    <button type="button" onClick={() => handleDeleteOrRevokeCode(c)} className="ad-btn ad-icon" aria-label="Delete code" style={{ border: 0, background: 'transparent', width: 34, height: 34 }}><Trash2 className="w-4 h-4 ad-faint" /></button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </>
          )}

          {/* ============================ CANDIDATES ============================ */}
          {activeNav === 'candidates' && (() => {
            const filteredCands = aggregatedCandidates.filter((c) => {
              const matchesDept = candidateDeptFilter === 'ALL' || c.dept === candidateDeptFilter;
              const qs = candidateSearch.toLowerCase();
              const matchesQ = c.name.toLowerCase().includes(qs) || (c.institution || '').toLowerCase().includes(qs) || (c.dept || '').toLowerCase().includes(qs);
              return matchesDept && matchesQ;
            });
            const PER = 10;
            const totalPages = Math.max(1, Math.ceil(filteredCands.length / PER));
            const pageCands = filteredCands.slice(candidatePage * PER, (candidatePage + 1) * PER);

            return (
              <>
                <PageHead title={`Candidates (${aggregatedCandidates.length})`} sub="Everyone who has submitted an exam, with their best and average scores." />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="relative">
                    <Search className="w-4 h-4 ad-faint absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input type="text" value={candidateSearch} onChange={(e) => { setCandidateSearch(e.target.value); setCandidatePage(0); }} placeholder="Search name, school or course" className="ad-input" style={{ paddingLeft: '2.4rem' }} />
                  </div>
                  <select value={candidateDeptFilter} onChange={(e) => { setCandidateDeptFilter(e.target.value); setCandidatePage(0); }} className="ad-input">
                    <option value="ALL">All departments</option>
                    {Array.from(new Set(aggregatedCandidates.map((c) => c.dept))).map((d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                </div>

                <div className="ad-panel ad-bleed ad-divide">
                  {pageCands.length === 0 && <Empty>No candidates match.</Empty>}
                  {pageCands.map((cand, i) => {
                    const rankNum = candidatePage * PER + i + 1;
                    const avg = Math.round(cand.totalScore / Math.max(1, cand.attempts));
                    return (
                      <div key={cand.name + i} className="ad-row flex items-center gap-3">
                        <span className="ad-rank">{rankNum}</span>
                        <div className="min-w-0 flex-1">
                          <span className="text-sm font-semibold block ad-clip">{cand.name}</span>
                          <span className="text-xs ad-muted block ad-clip">{cand.dept} · {cand.institution}</span>
                        </div>
                        <div className="text-right flex-shrink-0">
                          <span className="ad-mono text-sm font-extrabold ad-accent block">{cand.bestScore}%</span>
                          <span className="text-xs ad-faint">avg {avg}% · {cand.attempts}x</span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {totalPages > 1 && (
                  <div className="flex items-center justify-between text-xs ad-mono">
                    <button type="button" disabled={candidatePage === 0} onClick={() => setCandidatePage((p) => Math.max(0, p - 1))} className="ad-btn ad-btn-sm"><ChevronLeft className="w-4 h-4" />Prev</button>
                    <span className="ad-muted">{candidatePage + 1} / {totalPages}</span>
                    <button type="button" disabled={candidatePage >= totalPages - 1} onClick={() => setCandidatePage((p) => Math.min(totalPages - 1, p + 1))} className="ad-btn ad-btn-sm">Next<ChevronRight className="w-4 h-4" /></button>
                  </div>
                )}
              </>
            );
          })()}

          {/* ============================ RESULTS ============================ */}
          {activeNav === 'results' && (() => {
            const relMode = selectedResultSitting ? selectedResultSitting.releaseMode || 'INSTANT' : 'INSTANT';
            const relTone = relMode === 'INSTANT' ? 'ok' : relMode === 'SCHEDULED' ? 'warn' : 'muted';
            const cache = resultsSittingFilter !== 'ALL' ? scriptsCache[String(resultsSittingFilter)] : null;
            return (
              <>
                <PageHead title="Results" sub="Open any student to see every question and what they picked, or switch to Analysis to see which questions the class missed most." />

                <div className="grid grid-cols-[1fr_auto] gap-2.5">
                  <select value={resultsSittingFilter} onChange={(e) => { setResultsSittingFilter(e.target.value); setResultsPage(0); }} className="ad-input">
                    <option value="ALL">All exams ({standings.length})</option>
                    {sittings.map((s) => <option key={s.id} value={s.id}>{s.title} ({MODE_LABEL[s.mode] || s.mode})</option>)}
                  </select>
                  <button type="button" onClick={() => handleExportResultsCsv(resultsForSelectedSitting, selectedResultSitting?.title || 'All_Sittings')} className="ad-btn"><Download className="w-4 h-4" /><span className="hidden sm:inline">Export CSV</span></button>
                </div>

                <div className="ad-panel ad-bleed ad-stats">
                  {(() => {
                    const isJambView = isJambScoring(selectedResultSitting);
                    const jambViewMax = isJambView ? getJambMaxForSitting(selectedResultSitting) : 400;
                    const cutOffView = isJambView ? getCutOffScore(passMarkInView, jambViewMax) : passMarkInView;
                    const avgDisplay = isJambView ? `${Math.round((avgScoreInView / 100) * jambViewMax)}/${jambViewMax}` : `${avgScoreInView}%`;
                    const highDisplay = isJambView ? `${Math.round((highestScoreInView / 100) * jambViewMax)}/${jambViewMax}` : `${highestScoreInView}%`;
                    return [
                      ['Submitted (1st try)', resultsForSelectedSitting.length, ''],
                      [isJambView ? `Passed (≥${cutOffView}/${jambViewMax})` : `Passed (≥${passMarkInView}%)`, passCountInView, 'var(--ok)'],
                      ['Average', avgDisplay, ''],
                      ['Highest', highDisplay, 'var(--accent)']
                    ];
                  })().map(([label, value, color]) => (
                    <div key={label}>
                      <span className="text-xs ad-muted block">{label}</span>
                      <span className="block text-2xl font-bold mt-1" style={{ color: color || 'inherit', letterSpacing: '-.02em' }}>{value}</span>
                    </div>
                  ))}
                </div>

                <div className="ad-subtabs" role="tablist">
                  {[['standings', 'Students'], ['analysis', 'Analysis'], ['release', 'Release']].map(([id, label]) => (
                    <button key={id} type="button" role="tab" aria-selected={resultsTab === id} onClick={() => setResultsTab(id)}>{label}</button>
                  ))}
                </div>

                {/* ---- Students ---- */}
                {resultsTab === 'standings' && (
                  <section className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="relative">
                        <Search className="w-4 h-4 ad-faint absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input type="text" value={resultsCandidateSearch} onChange={(e) => { setResultsCandidateSearch(e.target.value); setResultsPage(0); }} placeholder="Search candidate or course" className="ad-input" style={{ paddingLeft: '2.5rem' }} />
                      </div>
                      <select value={resultsDeptFilter} onChange={(e) => { setResultsDeptFilter(e.target.value); setResultsPage(0); }} className="ad-input">
                        <option value="ALL">All courses</option>
                        {Array.from(new Set(standings.map((s) => s.dept))).map((dept) => <option key={dept} value={dept}>{dept}</option>)}
                      </select>
                    </div>
                    <p className="ad-sub">Ordered by 1st-attempt score, then fastest finish. Tap a student to open their script.</p>

                    <div className="ad-panel ad-bleed ad-divide">
                      {paginatedResultsRows.length === 0 ? (
                        <Empty icon={Trophy}>No submissions match this filter yet.</Empty>
                      ) : (
                        paginatedResultsRows.map((r, idx) => {
                          const globalRank = resultsPage * RESULTS_PER_PAGE + idx + 1;
                          const passed = r.score >= (sittings.find((s) => String(s.id) === String(r.sittingId))?.passMark || 50);
                          return (
                            <div key={r.id} className="flex items-center">
                              <button type="button" onClick={() => openScript(r)} className="ad-row ad-tap ad-rowbtn flex-1 min-w-0 flex items-center gap-3">
                                <span className={`ad-rank ${globalRank <= 3 ? `ad-rank-${globalRank}` : ''}`}>{globalRank}</span>
                                <span className="min-w-0 flex-1">
                                  <span className="text-sm font-semibold block ad-clip">{r.name}</span>
                                  <span className="text-xs ad-muted block ad-clip">{r.dept} · {r.sittingTitle || r.mode}</span>
                                </span>
                                <span className="text-right flex-shrink-0">
                                  <span className="text-sm font-extrabold block" style={{ color: passed ? 'var(--ok)' : 'var(--bad)' }}>
                                    {formatStandingScore(r, sittings.find((s) => String(s.id) === String(r.sittingId))).primary}
                                  </span>
                                  <span className="text-xs ad-faint">{formatSecs(r.timeSecs)}</span>
                                </span>
                                <ChevronRight className="w-4 h-4 ad-faint flex-shrink-0" />
                              </button>
                              <button
                                type="button" aria-label="Remove result" className="ad-btn ad-btn-ghost ad-icon" style={{ width: 38, height: 38, marginRight: 6 }}
                                onClick={async () => {
                                  if (!window.confirm(`Delete result entry for ${r.name}?`)) return;
                                  setStandings((prev) => prev.filter((item) => item.id !== r.id));
                                  if (isSupabaseConfigured && supabase) await supabase.from('exam_results').delete().eq('id', r.id);
                                  logAdminAction('Deleted candidate result', r.name);
                                }}
                              ><Trash2 className="w-4 h-4 ad-faint" /></button>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {totalResultPages > 1 && (
                      <div className="flex items-center justify-between text-xs">
                        <button type="button" disabled={resultsPage === 0} onClick={() => setResultsPage((p) => Math.max(0, p - 1))} className="ad-btn ad-btn-sm"><ChevronLeft className="w-4 h-4" />Prev</button>
                        <span className="ad-muted">{resultsPage + 1} / {totalResultPages}</span>
                        <button type="button" disabled={resultsPage >= totalResultPages - 1} onClick={() => setResultsPage((p) => Math.min(totalResultPages - 1, p + 1))} className="ad-btn ad-btn-sm">Next<ChevronRight className="w-4 h-4" /></button>
                      </div>
                    )}
                  </section>
                )}

                {/* ---- Analysis ---- */}
                {resultsTab === 'analysis' && (
                  resultsSittingFilter === 'ALL' ? (
                    <div className="ad-panel ad-bleed"><Empty icon={Activity}>Pick one exam above to see which questions students missed most and how scores were spread.</Empty></div>
                  ) : !cache || cache.loading ? (
                    <div className="space-y-3">{[0, 1, 2, 3].map((k) => <div key={k} className="ad-skel" style={{ height: k === 0 ? 74 : 56 }} />)}</div>
                  ) : cache.error ? (
                    <div className="space-y-3">
                      <div className="ad-note ad-bad"><AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" /><span>{cache.error}</span></div>
                      <button type="button" onClick={() => loadExamScripts(resultsSittingFilter, true)} className="ad-btn ad-btn-sm"><RefreshCw className="w-3.5 h-3.5" />Try again</button>
                    </div>
                  ) : cache.rows.length === 0 ? (
                    <div className="ad-panel ad-bleed"><Empty icon={Activity}>No saved scripts for this exam yet. Combo exams are not analysed yet. Analysis appears once students submit.</Empty></div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-3">
                        <p className="ad-sub">Built from {cache.rows.length} saved script(s) for {selectedResultSitting?.title}.</p>
                        <button type="button" onClick={() => loadExamScripts(resultsSittingFilter, true)} className="ad-btn ad-btn-sm"><RefreshCw className="w-3.5 h-3.5" />Refresh</button>
                      </div>
                      <ExamAnalysis rows={cache.rows} passMark={passMarkInView} />
                    </>
                  )
                )}

                {/* ---- Release ---- */}
                {resultsTab === 'release' && (
                  selectedResultSitting ? (
                    <section className="ad-surface p-4 space-y-4">
                      <div className="flex items-start gap-3">
                        <span className={`ad-chipicon ad-${relTone}`} style={{ width: 42, height: 42 }}>
                          {relMode === 'INSTANT' ? <Unlock className="w-5 h-5" /> : relMode === 'SCHEDULED' ? <Clock className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
                        </span>
                        <div className="min-w-0">
                          <h3 className="ad-h2">{relMode === 'INSTANT' ? 'Released to candidates' : relMode === 'SCHEDULED' ? 'Release is scheduled' : 'Results are held'}</h3>
                          <p className="ad-sub">
                            {selectedResultSitting.mode === 'PRACTICE' ? 'Speed Drills always show results at once.' : relMode === 'SCHEDULED' && selectedResultSitting.releaseAt ? `Unlocks on ${new Date(selectedResultSitting.releaseAt).toLocaleString()}` : 'Controls access to scores, positions and corrections.'}
                          </p>
                        </div>
                      </div>
                      {selectedResultSitting.mode !== 'PRACTICE' && (
                        <div className="space-y-2.5">
                          <div className="flex gap-2">
                            <button type="button" onClick={() => { handleUpdateSitting(selectedResultSitting.id, { releaseMode: 'INSTANT', resultsReleased: true, releaseAt: null }); logAdminAction('Released results immediately', selectedResultSitting.title); showCopyToast('Results released.'); }} className="ad-btn ad-btn-primary flex-1">Release now</button>
                            <button type="button" onClick={() => { handleUpdateSitting(selectedResultSitting.id, { releaseMode: 'HELD', resultsReleased: false }); logAdminAction('Withdrew / Held results', selectedResultSitting.title); showCopyToast('Results are now held.'); }} className="ad-btn flex-1">Hold</button>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2">
                            <input type="datetime-local" value={scheduleDateTimeInput} onChange={(e) => setScheduleDateTimeInput(e.target.value)} className="ad-input" />
                            <button type="button" className="ad-btn w-full sm:w-auto" onClick={() => {
                              if (!scheduleDateTimeInput) { alert('Pick a release date and time first.'); return; }
                              handleUpdateSitting(selectedResultSitting.id, { releaseMode: 'SCHEDULED', resultsReleased: false, releaseAt: new Date(scheduleDateTimeInput).toISOString() });
                              logAdminAction(`Scheduled results release for ${selectedResultSitting.title}`, scheduleDateTimeInput);
                              showCopyToast('Release scheduled.');
                            }}><Clock className="w-4 h-4" />Schedule</button>
                          </div>
                        </div>
                      )}
                    </section>
                  ) : (
                    <div className="ad-panel ad-bleed"><Empty icon={Lock}>Pick one exam above to hold, schedule or release its results.</Empty></div>
                  )
                )}
              </>
            );
          })()}

          {/* ============================ ANNOUNCEMENTS ============================ */}
          {activeNav === 'announcements' && (
            <>
              <PageHead title="Announcements" sub={`Square slides shown above General Standings on the student homepage. Up to ${MAX_ANNOUNCEMENTS}.`} />

              <section className="space-y-3">
                <h2 className="ad-h2">Active slides ({announcements.length}/{MAX_ANNOUNCEMENTS})</h2>
                {announcements.length === 0 ? (
                  <p className="ad-sub">No slides yet. Add one below.</p>
                ) : (
                  <div className="ad-panel ad-bleed ad-divide">
                    {announcements.map((ann, idx) => (
                      <div key={ann.id} className="ad-row flex items-center gap-3">
                        <img src={ann.imageUrl} alt="" className="flex-shrink-0 object-cover" style={{ width: 56, height: 56, borderRadius: 12, background: 'var(--surface2)' }} />
                        <div className="min-w-0 flex-1">
                          <span className="text-xs ad-faint">Slide {idx + 1}</span>
                          <h4 className="text-sm font-semibold ad-clip">{ann.title}</h4>
                          <p className="text-xs ad-muted ad-clip">{ann.body}</p>
                        </div>
                        <button
                          type="button" aria-label="Delete slide" className="ad-btn ad-icon ad-btn-danger"
                          onClick={async () => {
                            setAnnouncements((prev) => prev.filter((a) => a.id !== ann.id));
                            if (isSupabaseConfigured && supabase) await supabase.from('announcements').delete().eq('id', ann.id);
                            logAdminAction('Removed announcement slide', ann.title);
                          }}
                        ><Trash2 className="w-4 h-4" /></button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <form onSubmit={handleAddAnnouncement} className="space-y-3.5 ad-rule pt-5">
                <h2 className="ad-h2">New slide</h2>
                <Field label="Square image (upload or paste a link)">
                  <input type="file" accept="image/*" onChange={handleAnnouncementImageUpload} className="w-full mb-2" />
                  <input type="url" placeholder="https://…" value={newAnn.imageUrl.startsWith('data:') ? '' : newAnn.imageUrl} onChange={(e) => setNewAnn({ ...newAnn, imageUrl: e.target.value })} className="ad-input" />
                  {newAnn.imageUrl && <img src={newAnn.imageUrl} alt="Preview" className="mt-2 object-cover" style={{ width: 96, height: 96, borderRadius: 14 }} />}
                </Field>
                <Field label="Headline"><input type="text" required placeholder="e.g. UTME mock 2.0 is live" value={newAnn.title} onChange={(e) => setNewAnn({ ...newAnn, title: e.target.value })} className="ad-input" /></Field>
                <Field label="Short caption"><textarea rows={2} required placeholder="Get your access code via WhatsApp to join this weekend's mock…" value={newAnn.body} onChange={(e) => setNewAnn({ ...newAnn, body: e.target.value })} className="ad-input" /></Field>
                <div className="grid grid-cols-2 gap-2.5">
                  <Field label="Button text"><input type="text" value={newAnn.ctaLabel} onChange={(e) => setNewAnn({ ...newAnn, ctaLabel: e.target.value })} className="ad-input" /></Field>
                  <Field label="Button link"><input type="text" placeholder="https://wa.me/…" value={newAnn.ctaUrl} onChange={(e) => setNewAnn({ ...newAnn, ctaUrl: e.target.value })} className="ad-input" /></Field>
                </div>
                <button type="submit" disabled={announcements.length >= MAX_ANNOUNCEMENTS} className="ad-btn ad-btn-primary w-full">
                  {announcements.length >= MAX_ANNOUNCEMENTS ? `Limit of ${MAX_ANNOUNCEMENTS} slides reached` : 'Publish slide'}
                </button>
              </form>
            </>
          )}

          {/* ============================ SETTINGS ============================ */}
          {activeNav === 'settings' && (
            <div className="max-w-xl space-y-5">
              <PageHead title="Settings" sub="Saved changes update the student WhatsApp payment link and the organiser PIN straight away." />
              {settingsSavedBanner && <div className="ad-note ad-ok"><CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" /><span>Settings saved and synced.</span></div>}
              <form onSubmit={handleSaveSettings} className="space-y-4">
                <Field label="WhatsApp payment number (international format, no +)">
                  <input type="text" inputMode="numeric" required value={platformConfig?.whatsappNumber ?? ''} onChange={(e) => setPlatformConfig((p) => ({ ...p, whatsappNumber: e.target.value }))} placeholder="2348000000000" className="ad-input ad-mono" />
                </Field>
                <Field label="Organiser email">
                  <input type="email" required value={platformConfig?.organiserEmail ?? ''} onChange={(e) => setPlatformConfig((p) => ({ ...p, organiserEmail: e.target.value }))} className="ad-input" />
                </Field>
                <Field label="Console PIN or password">
                  <input type="text" required value={platformConfig?.adminPin ?? ''} onChange={(e) => setPlatformConfig((p) => ({ ...p, adminPin: e.target.value }))} placeholder="Enter a new PIN" className="ad-input ad-mono" />
                </Field>
                <button type="submit" className="ad-btn ad-btn-primary w-full sm:w-auto">Save settings</button>
              </form>
            </div>
          )}

          {/* ============================ AUDIT ============================ */}
          {activeNav === 'audit' && (
            <>
              <PageHead title="Audit log" sub="Everything organisers have done in this console." />
              <div className="ad-panel ad-bleed ad-divide">
                {auditLogs.length === 0 && <Empty>Nothing logged yet.</Empty>}
                {auditLogs.map((log, i) => (
                  <div key={`${log.id}-${i}`} className="ad-row">
                    <p className="text-sm font-semibold">{log.action}</p>
                    <p className="text-xs ad-muted flex items-center justify-between gap-3">
                      <span className="ad-mono ad-accent ad-clip">{log.target ? `[${log.target}]` : ''}</span>
                      <span className="ad-mono ad-faint flex-shrink-0">{log.time}</span>
                    </p>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* ============================ TEAM ============================ */}
          {activeNav === 'team' && (
            <div className="max-w-lg space-y-4">
              <PageHead title="Team" />
              <div className="ad-panel ad-bleed ad-row flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-sm font-semibold block ad-clip">{platformConfig.organiserEmail}</span>
                  <span className="text-xs ad-muted">Lead organiser · full access</span>
                </div>
                <Pill tone="ok">Active</Pill>
              </div>
            </div>
          )}
          </div>
        </main>
      </div>

      {/* PHONE: fixed bottom bar with a raised round action button in the middle */}
      {!isDesktop && (
        <nav className="ad-bar" aria-label="Main" style={{ '--i': activeNav === 'overview' ? 0 : activeNav === 'sittings' ? 1 : activeNav === 'live' ? 3 : 4 }}>
          <div className="ad-bar-ind"><i /></div>
          {['overview', 'sittings'].map((id) => {
            const item = NAV_ITEMS.find((n) => n.id === id); const Icon = item.icon;
            return (
              <button key={id} type="button" className="ad-tab" onClick={() => { buzz(); goTo(id); }} aria-current={activeNav === id ? 'page' : undefined}>
                <span className="relative inline-flex"><Icon className="w-[22px] h-[22px]" /></span>
                <span>{item.short || item.label}</span>
              </button>
            );
          })}
          <div className="ad-center-wrap">
            <button type="button" className="ad-center" aria-label="Quick actions" aria-expanded={quickOpen} onClick={() => { buzz(12); setQuickOpen((o) => !o); }}>
              <Plus className="w-7 h-7" strokeWidth={2.6} />
            </button>
          </div>
          {(() => {
            const item = NAV_ITEMS.find((n) => n.id === 'live'); const Icon = item.icon;
            return (
              <button type="button" className="ad-tab" onClick={() => { buzz(); goTo('live'); }} aria-current={activeNav === 'live' ? 'page' : undefined}>
                <span className="relative inline-flex"><Icon className="w-[22px] h-[22px]" />{item.badge > 0 && <span className="ad-badge">{item.badge}</span>}</span>
                <span>{item.short}</span>
              </button>
            );
          })()}
          <button type="button" className="ad-tab" onClick={() => { buzz(); setMoreOpen(true); }} aria-current={moreItems.some((n) => n.id === activeNav) ? 'page' : undefined}>
            <span className="relative inline-flex"><Menu className="w-[22px] h-[22px]" /></span>
            <span>More</span>
          </button>
        </nav>
      )}

      {/* PHONE: More sheet */}
      {!isDesktop && moreOpen && (
        <Sheet title="More" onClose={() => setMoreOpen(false)}>
          <div className="ad-panel ad-divide ad-stagger" style={{ margin: '-.25rem 0' }}>
            {moreItems.map((i, k) => {
              const Icon = i.icon;
              return (
                <button key={i.id} type="button" onClick={() => goTo(i.id)} className="ad-row ad-tap ad-rowbtn flex items-center gap-3" style={{ '--k': k, color: activeNav === i.id ? 'var(--accent)' : 'inherit', fontWeight: activeNav === i.id ? 700 : 500, height: 52 }}>
                  <Icon className="w-5 h-5" /><span className="flex-1">{i.label}</span>
                  {i.count !== undefined && <span className="text-xs ad-faint ad-mono">{i.count}</span>}
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-2 text-xs font-semibold">
            <a href="/" className="ad-btn ad-btn-sm"><ExternalLink className="w-3.5 h-3.5" />Student view</a>
            <button type="button" onClick={signOut} className="ad-btn ad-btn-sm"><LogOut className="w-3.5 h-3.5" />Sign out</button>
          </div>
        </Sheet>
      )}

      {/* STUDENT SCRIPT */}
      {scriptView && (() => {
        const list = resultsForSelectedSitting;
        const idx = list.findIndex((x) => String(x.id) === String(scriptView.id));
        const go = (d) => { const n = list[idx + d]; if (n) openScript(n); };
        return (
          <Sheet full title={scriptView.name} onClose={() => { setScriptView(null); setScriptRow(null); }}>
            <div className="flex items-center justify-between gap-2" style={{ position: 'sticky', top: 56, zIndex: 1, background: 'var(--surface)', padding: '6px 0', margin: '-6px 0 0' }}>
              <button type="button" disabled={idx <= 0} onClick={() => go(-1)} className="ad-btn ad-btn-sm"><ChevronLeft className="w-4 h-4" />Previous</button>
              <span className="text-xs ad-muted">{idx >= 0 ? `${idx + 1} of ${list.length}` : ''}</span>
              <button type="button" disabled={idx < 0 || idx >= list.length - 1} onClick={() => go(1)} className="ad-btn ad-btn-sm">Next<ChevronRight className="w-4 h-4" /></button>
            </div>
            {scriptLoading && <div className="space-y-3">{[0, 1, 2].map((k) => <div key={k} className="ad-skel" style={{ height: k === 0 ? 90 : 120 }} />)}</div>}
            {scriptError && <div className="ad-note ad-bad"><AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" /><span>{scriptError}</span></div>}
            {scriptRow && !scriptLoading && <ScriptBody key={scriptRow.id} row={scriptRow} rank={idx >= 0 ? idx + 1 : 0} total={list.length} />}
          </Sheet>
        );
      })()}

      {/* EXAM DETAIL SHEET (phones and tablets) */}
      {activeNav === 'sittings' && !isWide && openExamId && (() => {
        const sel = sittings.find((s) => s.id === openExamId);
        if (!sel) return null;
        return (
          <Sheet title={sel.title} onClose={() => setOpenExamId(null)}>
            <ExamDetail s={sel} archived={sel.status === 'ARCHIVED'} ownQs={questionCountBySitting[String(sel.id)] || 0} comboLine={getComboSubjectsLine} copied={copiedShareId === sel.id} api={examApi} />
          </Sheet>
        );
      })()}

      {quickOpen && (
        <Sheet title="Quick actions" onClose={() => setQuickOpen(false)}>
          <div className="grid grid-cols-2 gap-3 ad-stagger">
            {[
              ['New exam', 'Mock, drill or combo', Plus, () => openCreateSittingModal(), true],
              ['Generate codes', 'For a student who paid', KeyRound, () => { goTo('codes'); setCodeFormOpen(true); }],
              ['Upload questions', 'From a .csv file', Upload, () => { setBankTab('upload'); goTo('bank'); }],
              ['Add a question', 'Type it in by hand', Edit3, () => { setBankTab('add'); goTo('bank'); }],
              ['Release results', 'Hold, schedule or release', Trophy, () => goTo('results')],
              ['Locked students', lockedCount > 0 ? `${lockedCount} waiting for you` : 'None right now', Lock, () => goTo('live')],
              ['New announcement', 'Student carousel', Megaphone, () => goTo('announcements')],
              ['Search', 'Pages, exams, actions', Search, () => setPaletteOpen(true)]
            ].map(([label, sub, Icon, run, primary], k) => (
              <button key={label} type="button" className={`ad-qa ${primary ? 'ad-qa-primary' : ''}`} style={{ '--k': k }} onClick={() => { buzz(10); setQuickOpen(false); run(); }}>
                <span className="ad-chipicon"><Icon className="w-5 h-5" /></span>
                <span className="block"><span className="block text-sm font-bold">{label}</span><span className="block text-xs" style={{ opacity: primary ? 0.85 : 0.6, marginTop: 2 }}>{sub}</span></span>
              </button>
            ))}
          </div>
        </Sheet>
      )}

      {paletteOpen && <CommandPalette items={paletteItems} onClose={() => setPaletteOpen(false)} />}

      {/* RE-ADMIT SHEET */}
      {readmitTarget && (
        <Sheet
          title="Re-admit student" size="sm" onClose={() => setReadmitTarget(null)}
          footer={
            <>
              <button type="button" onClick={() => setReadmitTarget(null)} className="ad-btn flex-1">Cancel</button>
              <button type="button" disabled={actionBusyId === readmitTarget.id} onClick={handleConfirmReadmit} className="ad-btn ad-btn-primary flex-[2]">
                {actionBusyId === readmitTarget.id ? 'Re-admitting…' : 'Confirm re-admit'}
              </button>
            </>
          }
        >
          <div className="ad-soft p-3.5 space-y-0.5">
            <p className="font-bold">{readmitTarget.student_name}</p>
            <p className="ad-muted text-sm">{readmitTarget.sitting_title}</p>
            <p className="ad-mono text-xs ad-faint">Answered {Number(readmitTarget.answered) || 0} / {Number(readmitTarget.total) || 0} · Time left {formatClock(getRemainingSecs(readmitTarget))}</p>
          </div>
          <div>
            <span className="ad-label">Add extra time (minutes)</span>
            <div className="flex items-center gap-2 flex-wrap">
              {[0, 2, 5, 10].map((n) => (
                <button key={n} type="button" className="ad-chip" aria-pressed={Number(readmitExtra) === n && readmitExtra !== ''} onClick={() => setReadmitExtra(String(n))}>+{n}</button>
              ))}
              <input type="number" min={0} step="any" value={readmitExtra} onChange={(e) => setReadmitExtra(e.target.value)} placeholder="Custom" className="ad-input ad-mono" style={{ width: 96 }} />
            </div>
            <p className="ad-sub mt-1.5">The student keeps their frozen time left, plus whatever you add here.</p>
          </div>
          <Field label="Note (optional)"><input type="text" value={readmitNote} onChange={(e) => setReadmitNote(e.target.value)} placeholder="e.g. Phone call dropped the internet" className="ad-input" /></Field>
          {liveError && <div className="ad-note ad-bad"><AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" /><span>{liveError}</span></div>}
        </Sheet>
      )}

      {/* CREATE / EDIT EXAM SHEET (full screen on phones) */}
      {showSittingModal && (
        <Sheet
          full
          title={editingSittingId ? 'Edit exam' : 'New exam'}
          onClose={() => setShowSittingModal(false)}
          footer={
            <>
              <button type="button" onClick={() => setShowSittingModal(false)} className="ad-btn flex-1">Cancel</button>
              <button type="submit" form="exam-form" disabled={savingSitting} className="ad-btn ad-btn-primary flex-[2]">
                {savingSitting ? 'Saving…' : `${editingSittingId ? 'Save changes' : 'Create exam'}${pendingModalQs > 0 ? ` + ${pendingModalQs} Qs` : ''}`}
              </button>
            </>
          }
        >
          <form id="exam-form" onSubmit={handleSaveSitting} className="space-y-6">
            {/* Type */}
            <div>
              <span className="ad-label">What kind of exam is this?</span>
              <Seg value={sittingForm.mode} onChange={handleModeChange} options={[['PRACTICE', 'Speed drill'], ['OFFICIAL', 'Official mock'], ['BUNDLED', 'Combo']]} />
              <p className="ad-sub mt-1.5">
                {isSpeedForm ? 'Short, timed in seconds, instant answers.' : isComboForm ? 'Several exams in one sitting, with subject tabs and one shared timer.' : 'Strict timed exam, ranked.'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Exam title">
                <input type="text" required value={sittingForm.title} onChange={(e) => setSittingForm({ ...sittingForm, title: e.target.value })} className="ad-input"
                  placeholder={isComboForm ? 'e.g. Science Combo: MAT + PHY + BIO' : isSpeedForm ? 'e.g. Physics Speed Drill 1' : 'e.g. Neuroanatomy Mid-Semester Mock 1.0'} />
              </Field>
              <Field label="Course / department">
                <select value={sittingForm.targetCourse} onChange={(e) => setSittingForm({ ...sittingForm, targetCourse: e.target.value })} className="ad-input">
                  <option value="All Courses">All courses / general exam</option>
                  {NIGERIAN_COURSES_OF_STUDY.map((dept) => <option key={dept} value={dept}>{dept}</option>)}
                </select>
              </Field>
            </div>

            {/* Status */}
            <div>
              <span className="ad-label">Status</span>
              <Seg value={sittingForm.status || 'OPEN'} onChange={(v) => setSittingForm({ ...sittingForm, status: v })} options={Object.entries(STATUS_META).map(([k, v]) => [k, v.label])} />
              <p className="ad-sub mt-1.5">{(STATUS_META[sittingForm.status] || STATUS_META.OPEN).note}</p>
            </div>

            {/* Questions (single exam) */}
            {!isComboForm && (
              <section className="space-y-3 ad-rule pt-5">
                <h4 className="ad-h2 flex items-center gap-2"><FileSpreadsheet className="w-4 h-4 ad-accent" />Where do the questions come from?</h4>

                {formDedicatedCount > 0 ? (
                  <div className="ad-soft p-3.5 space-y-2.5">
                    <p className="text-sm"><strong>{formDedicatedCount} questions</strong> belong to this exam, and it uses only those. You can add more below.</p>
                    <button type="button" onClick={() => handleRemoveDedicatedQuestions(editingSittingId)} className="ad-btn ad-btn-danger ad-btn-sm"><Trash2 className="w-3.5 h-3.5" />Delete its {formDedicatedCount} questions</button>
                  </div>
                ) : (
                  <>
                    <Seg value={modalQSource} onChange={setModalQSource} options={[['DEDICATED', 'Its own questions'], ['SHARED', 'Shared bank']]} />
                    <p className="ad-sub">
                      {modalQSource === 'DEDICATED' ? 'Recommended. Upload a .csv for this exam only. No other exam can use these questions, so nothing repeats.' : 'Pick subjects. Questions are drawn from the shared pool, so other exams may repeat them.'}
                    </p>
                  </>
                )}

                {formOwnMode && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" onClick={() => modalFileInputRef.current?.click()} className="ad-btn ad-btn-sm"><Upload className="w-3.5 h-3.5" />{modalCsvFileName ? 'Choose another .csv' : 'Choose .csv file'}</button>
                      <button type="button" onClick={handleDownloadCsvTemplate} className="ad-btn ad-btn-sm"><Download className="w-3.5 h-3.5" />Template</button>
                      <input ref={modalFileInputRef} type="file" accept=".csv,text/csv" onChange={handleModalCsvSelected} className="hidden" />
                      {modalCsvFileName && (
                        <span className="inline-flex items-center gap-1.5 text-xs ad-mono ad-muted">
                          {modalCsvFileName}
                          <button type="button" onClick={resetModalQuestionFile} aria-label="Remove file" style={{ background: 'none', border: 0, color: 'inherit' }}><X className="w-3.5 h-3.5" /></button>
                        </span>
                      )}
                    </div>

                    {modalCsvRows.length > 0 && <p className="text-xs font-semibold" style={{ color: 'var(--info)' }}>{modalCsvRows.length} questions ready. They are saved to this exam when you press the save button.</p>}
                    {modalCsvErrors.length > 0 && <div className="ad-note ad-warn">Skipped {modalCsvErrors.length} invalid row(s). First problem: {modalCsvErrors[0]}</div>}
                    {modalCsvUnmatched > 0 && <div className="ad-note ad-warn">{modalCsvUnmatched} row(s) have a course_code that is not in your subjects, so they were filed under the first subject. This does not change which exam they belong to.</div>}
                    {modalCsvRows.length > 0 && Number(sittingForm.questionCount) !== formOwnTotal && formOwnTotal > 0 && (
                      <button type="button" onClick={() => setSittingForm((prev) => ({ ...prev, questionCount: formOwnTotal }))} className="ad-btn ad-btn-sm">Use all {formOwnTotal} as the total questions</button>
                    )}
                    {formOwnTotal === 0 && <div className="ad-note ad-warn">No questions yet. If you save now, an Open exam is kept as Draft so students cannot open it. Add questions later with the Questions button on the exam, then set it to Open.</div>}
                  </div>
                )}

                {!formOwnMode && (
                  <div>
                    <span className="ad-label">Subjects this exam draws from ({sittingForm.allowedCourses.length} selected)</span>
                    {subjectPickerEl}
                  </div>
                )}
              </section>
            )}

            {/* Combo: pick the exams */}
            {isComboForm && (
              <section className="space-y-3 ad-rule pt-5">
                <h4 className="ad-h2 flex items-center gap-2"><Layers className="w-4 h-4 ad-accent" />Exams in this combo ({sittingForm.comboSittingIds.length})</h4>
                {comboPickPool.length === 0 ? (
                  <p className="ad-sub">Create the single exams first (Official Mocks), then come back and tick them here.</p>
                ) : (
                  <div className="ad-panel ad-divide" style={{ maxHeight: 240, overflowY: 'auto' }}>
                    {comboPickPool.map((s) => (
                      <label key={s.id} className="flex items-center gap-3 px-3.5 py-3 cursor-pointer">
                        <input type="checkbox" checked={sittingForm.comboSittingIds.includes(s.id)} onChange={() => toggleComboExam(s.id)} />
                        <span className="min-w-0 flex-1">
                          <strong className="block text-sm ad-clip">{s.title}</strong>
                          <span className="text-xs ad-muted ad-mono">₦{Number(s.priceNaira || 0).toLocaleString()} · {formatMins(s.durationMins)} · {Math.min(poolSizeFor(s), Number(s.questionCount) || poolSizeFor(s))} Qs{(questionCountBySitting[String(s.id)] || 0) > 0 ? ' · own Qs' : ''}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                )}
                <p className="ad-sub">Each exam brings its own full set of questions and shows as its own subject tab. The student switches freely, with one shared timer.</p>
                {comboPicked.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs ad-mono ad-muted">Together: ₦{comboTotals.price.toLocaleString()} · {formatMins(comboTotals.mins)} · {comboTotals.qs} Qs</span>
                    <button type="button" onClick={useComboTotals} className="ad-btn ad-btn-sm">Use this price & time</button>
                  </div>
                )}

                <div className="pt-2 space-y-1.5">
                  <span className="ad-label">Scoring format</span>
                  <Seg
                    value={sittingForm.scoringMode === 'JAMB' ? 'JAMB' : 'STANDARD'}
                    onChange={(v) => setSittingForm((prev) => ({ ...prev, scoringMode: v }))}
                    options={[
                      ['STANDARD', 'Standard (%)'],
                      ['JAMB', `JAMB (/${Math.max(2, sittingForm.comboSittingIds.length || sittingForm.allowedCourses.length || 4) * 100})`]
                    ]}
                  />
                  <p className="ad-sub">
                    {sittingForm.scoringMode === 'JAMB'
                      ? `Each subject automatically scales to 100 marks regardless of question count (e.g. 60 Qs in English + 40 Qs in 3 other subjects = 400 total).`
                      : 'Scores are calculated as an overall percentage (%) across all questions.'}
                  </p>
                </div>
              </section>
            )}

            {/* Price, time, questions */}
            <section className="space-y-3 ad-rule pt-5">
              <h4 className="ad-h2">Price, time and marking</h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <Field label="1st attempt price (₦)"><input type="number" min={0} step={100} value={sittingForm.priceNaira} onChange={(e) => setSittingForm({ ...sittingForm, priceNaira: e.target.value })} className="ad-input ad-mono" /></Field>
                <Field label="Retake price (₦)"><input type="number" min={0} step={100} placeholder="0 = free" value={sittingForm.retakePriceNaira} onChange={(e) => setSittingForm({ ...sittingForm, retakePriceNaira: e.target.value })} className="ad-input ad-mono" /></Field>
                <Field label="1st attempt gate" className="col-span-2 sm:col-span-1">
                  <select value={sittingForm.requiresCode ? 'yes' : 'no'} onChange={(e) => setSittingForm({ ...sittingForm, requiresCode: e.target.value === 'yes' })} className="ad-input">
                    <option value="yes">Code required</option>
                    <option value="no">Free 1st try</option>
                  </select>
                </Field>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="ad-label" style={{ margin: 0 }}>Time limit</span>
                    <div style={{ width: 112 }}><Seg compact value={durationUnit} onChange={switchDurationUnit} options={[['MINS', 'mins'], ['SECS', 'secs']]} /></div>
                  </div>
                  <input type="number" min={0.1} step="any" value={durationText} onChange={(e) => setDuration(e.target.value)} className="ad-input ad-mono" />
                  <span className="text-xs ad-faint ad-mono block mt-1">{Number(sittingForm.durationMins) > 0 ? `= ${formatMins(sittingForm.durationMins)}` : ''}</span>
                </div>

                {!(isComboForm && sittingForm.comboSittingIds.length > 1) && (
                  <div>
                    <span className="ad-label">{isComboForm ? 'Qs per subject' : 'Total questions'}</span>
                    <input type="number" min={1} value={sittingForm.questionCount} onChange={(e) => setSittingForm({ ...sittingForm, questionCount: e.target.value })} className="ad-input ad-mono" />
                    {!isComboForm && (
                      <span className="text-xs ad-mono block mt-1" style={{ color: Number(sittingForm.questionCount) > formPoolSize ? 'var(--bad)' : 'var(--faint)' }}>
                        {formPoolSize} {formOwnMode ? 'dedicated to this exam' : 'available in bank'}
                      </span>
                    )}
                  </div>
                )}

                <div>
                  <span className="ad-label">{isComboForm && sittingForm.scoringMode === 'JAMB' ? 'Cut-off (%)' : 'Pass mark (%)'}</span>
                  <input type="number" min={10} max={100} value={sittingForm.passMark} onChange={(e) => setSittingForm({ ...sittingForm, passMark: e.target.value })} className="ad-input ad-mono" />
                  {isComboForm && sittingForm.scoringMode === 'JAMB' && (
                    <span className="text-xs ad-faint ad-mono block mt-1">
                      = {getCutOffScore(sittingForm.passMark, Math.max(2, sittingForm.comboSittingIds.length || sittingForm.allowedCourses.length || 4) * 100)} / {Math.max(2, sittingForm.comboSittingIds.length || sittingForm.allowedCourses.length || 4) * 100} cut-off
                    </span>
                  )}
                </div>
                {!isSpeedForm && <Field label="Max screen leaves"><input type="number" min={1} max={20} value={sittingForm.maxTabSwitches} onChange={(e) => setSittingForm({ ...sittingForm, maxTabSwitches: e.target.value })} className="ad-input ad-mono" /></Field>}
              </div>

              {!isSpeedForm && (
                <Field label="If a student leaves the screen too many times">
                  <select value={sittingForm.leaveAction || 'SUBMIT'} onChange={(e) => setSittingForm({ ...sittingForm, leaveAction: e.target.value })} className="ad-input">
                    <option value="SUBMIT">Auto-submit the exam</option>
                    <option value="LOCK">Lock the exam so I can re-admit them</option>
                  </select>
                  <p className="ad-sub mt-1.5">Locked students show up under Live sittings, where you can re-admit them.</p>
                </Field>
              )}
            </section>

            {isSpeedForm && (
              <div className="ad-note ad-acc" style={{ flexDirection: 'column' }}>
                <div className="flex items-center gap-1.5 font-semibold w-full"><Zap className="w-3.5 h-3.5" /><span>Speed drill tips</span>{formSecsPerQ > 0 && <span className="ml-auto ad-mono text-xs">≈ {formSecsPerQ} secs per question</span>}</div>
                <div className="flex flex-wrap gap-1.5">
                  {[30, 60, 90, 120, 180, 300].map((s) => (
                    <button key={s} type="button" onClick={() => setDuration(String(s), 'SECS')} className="ad-chip" style={{ height: 30, color: 'inherit' }}>{s < 60 ? `${s}s` : `${s / 60} min`}</button>
                  ))}
                </div>
                <p style={{ color: 'var(--muted)' }}>Speed drills show the right answer straight away, lock each answer once picked, show results at once, and rank by score first, then fastest finish (first attempt only). Leaving the screen is not penalised.</p>
              </div>
            )}

            {!isSpeedForm && (
              <section className="space-y-3 ad-rule pt-5">
                <h4 className="ad-h2">Results</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field label="Release mode">
                    <select value={sittingForm.releaseMode} onChange={(e) => setSittingForm({ ...sittingForm, releaseMode: e.target.value })} className="ad-input">
                      <option value="INSTANT">Show immediately after submit</option>
                      <option value="HELD">Hold until I release them</option>
                      <option value="SCHEDULED">Release automatically at a set time</option>
                    </select>
                  </Field>
                  {sittingForm.releaseMode === 'SCHEDULED' && (
                    <Field label="Release date & time"><input type="datetime-local" required value={sittingForm.releaseAt} onChange={(e) => setSittingForm({ ...sittingForm, releaseAt: e.target.value })} className="ad-input ad-mono" /></Field>
                  )}
                </div>
              </section>
            )}

            {isComboForm && sittingForm.comboSittingIds.length < 2 && (
              <details className="ad-details">
                <summary className="text-sm font-semibold ad-muted flex items-center justify-between h-10">Advanced: build this combo from subjects<ChevronDown className="w-4 h-4" /></summary>
                <div className="pt-2">{subjectPickerEl}</div>
              </details>
            )}

            <Field label="Instructions / description">
              <input type="text" placeholder="Shown on the exam row on the student dashboard" value={sittingForm.description} onChange={(e) => setSittingForm({ ...sittingForm, description: e.target.value })} className="ad-input" />
            </Field>
          </form>
        </Sheet>
      )}
    </div>
  );
}
