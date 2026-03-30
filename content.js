// ============================================================
// ConverzAI Nova v0.2.0 — MMVP Content Script
// Injected into every JobDiva page.
//
// MMVP Scope (per PRD v1.0 — March 2026):
//   ✓ Auth screen (email auto-detected, password entry)
//   ✓ Timeline view — real-time candidate match cards
//   ✓ Job view — job header + candidate list
//   ✓ Candidate view — name, fit score, feedback
//   ✓ Context detection — auto-switch views based on JobDiva URL
//   ✓ SPA navigation observer
//   ✓ OS + in-app notifications
//   ✓ Telemetry stubs (PostHog-ready)
//
// NOT in MMVP (Phase 2+):
//   ✗ Active jobs summary on timeline
//   ✗ Tier badges / RTR / VMS actions
//   ✗ AI insights / signals grid / history
//   ✗ Gamification / urgency timers
//   ✗ Settings panel / logout
//   ✗ Panel resize / FAB drag (Phase 2)
// ============================================================
(function () {
  'use strict';
  if (document.getElementById('cvai-root')) return;

  // ── MOCK DATA ─────────────────────────────────────────────
  // In production these are replaced by live ConverzAI API calls.
  const JOBS = {
    'J-5234': { title: 'Phlebotomist', account: "St. Mary's Medical", location: 'Chicago, IL', refId: 'TB-2234' },
    'J-5290': { title: 'RN – ICU',     account: 'Memorial Hospital',   location: 'Houston, TX',  refId: 'TB-2290' },
    'J-5271': { title: 'Warehouse Associate', account: 'LogiCorp',     location: 'Dallas, TX',   refId: 'TB-2271' },
    'J-5198': { title: 'Java Developer',     account: 'FinTech Corp',  location: 'Remote (NYC)', refId: 'TB-2198' },
    'J-5301': { title: 'DevOps Engineer',    account: 'TechStartup Inc.', location: 'Austin, TX', refId: 'TB-2301' },
  };

  // MMVP card fields: name, fit score, candidateId, inference, jobId
  const NOTIFICATIONS = [
    { id: 1, name: 'Marcus Webb',       score: 94, candidateId: 'C-10482', inference: 'Interested', jobId: 'J-5234', seen: false, feedbackGiven: null },
    { id: 2, name: 'Jennifer Torres',   score: 91, candidateId: 'C-10391', inference: 'Interested', jobId: 'J-5290', seen: false, feedbackGiven: null },
    { id: 3, name: 'Priya Sharma',      score: 88, candidateId: 'C-10547', inference: 'Interested', jobId: 'J-5198', seen: false, feedbackGiven: null },
    { id: 4, name: 'Derek Johnson',     score: 78, candidateId: 'C-10329', inference: 'Interested', jobId: 'J-5271', seen: false, feedbackGiven: null },
    { id: 5, name: 'Aisha Patel',       score: 85, candidateId: 'C-10614', inference: 'Interested', jobId: 'J-5234', seen: false, feedbackGiven: null },
    { id: 6, name: 'Brandon Kim',       score: 82, candidateId: 'C-10753', inference: 'Interested', jobId: 'J-5301', seen: false, feedbackGiven: null },
  ];

  // ── STATE ─────────────────────────────────────────────────
  const S = {
    authenticated: false,
    recruiterEmail: '',
    panelOpen: false,
    view: 'timeline',      // timeline | job | candidate
    activeTab: 'timeline', // which tab is currently selected
    activeJobId: null,     // currently focused job
    activeCandId: null,    // currently focused candidate id (NOTIFICATIONS id)
    pendingConfirm: null,
    pendingNotifAction: null,
    notifications: JSON.parse(JSON.stringify(NOTIFICATIONS)),
    scrapedJob: null,      // data scraped from JobDiva job page
    scrapedCand: null,     // data scraped from JobDiva candidate page
    activeDummyCand: null, // dummy candidate selected from job tab { name, score, inference, role, candId }
    jobCandidates: [],     // current candidate list shown in job tab (mock or dummy)
  };

  // ── TELEMETRY ────────────────────────────────────────────
  // Stub — in production, replace body with PostHog calls via background.js
  function track(event, props = {}) {
    try {
      chrome.runtime.sendMessage({
        type: 'TELEMETRY',
        event,
        properties: { recruiter_email: S.recruiterEmail, ...props, ts: Date.now() }
      });
    } catch (e) { /* non-extension context */ }
    console.log('[Nova:telemetry]', event, props);
  }

  // ── STYLES ────────────────────────────────────────────────
  function injectStyles() {
    const s = document.createElement('style');
    s.id = 'cvai-styles';
    s.textContent = `
/* ── Reset ── */
#cvai-root *, #cvai-root *::before, #cvai-root *::after {
  box-sizing: border-box !important;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
  line-height: 1.4 !important;
}

/* ── Auth overlay ── */
#cvai-auth {
  position: fixed !important;
  inset: 0 !important;
  background: rgba(0,0,0,0.75) !important;
  z-index: 2147483646 !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
  backdrop-filter: blur(6px) !important;
}
.cvai-auth-card {
  background: #1A1A2E !important;
  border: 1px solid #2A2A40 !important;
  border-radius: 16px !important;
  padding: 32px 28px !important;
  width: 340px !important;
  box-shadow: 0 24px 64px rgba(0,0,0,0.6) !important;
}
.cvai-auth-logo {
  display: flex !important; align-items: center !important; gap: 10px !important;
  margin-bottom: 24px !important;
}
.cvai-auth-logo-icon {
  width: 36px !important; height: 36px !important;
  border-radius: 10px !important;
  background: linear-gradient(135deg, #6C47FF, #3B82F6) !important;
  display: flex !important; align-items: center !important; justify-content: center !important;
  font-size: 18px !important; font-weight: 800 !important; color: #fff !important;
}
.cvai-auth-title { font-size: 18px !important; font-weight: 700 !important; color: #F3F4F6 !important; }
.cvai-auth-sub   { font-size: 12px !important; color: #6B7280 !important; margin-top: 2px !important; }
.cvai-form-label {
  display: block !important;
  font-size: 11px !important; font-weight: 600 !important;
  color: #9CA3AF !important; text-transform: uppercase !important; letter-spacing: .06em !important;
  margin-bottom: 5px !important;
}
.cvai-form-input {
  width: 100% !important;
  background: #0F0F1A !important;
  border: 1px solid #3A3A55 !important;
  border-radius: 8px !important;
  padding: 10px 12px !important;
  color: #F3F4F6 !important;
  font-size: 13px !important;
  outline: none !important;
  transition: border-color 0.15s !important;
  margin-bottom: 14px !important;
}
.cvai-form-input:focus { border-color: #6C47FF !important; }
.cvai-auth-btn {
  width: 100% !important;
  background: linear-gradient(135deg, #6C47FF, #3B82F6) !important;
  color: #fff !important;
  border: none !important;
  border-radius: 8px !important;
  padding: 11px !important;
  font-size: 14px !important; font-weight: 700 !important;
  cursor: pointer !important;
  margin-top: 4px !important;
  transition: opacity 0.15s !important;
}
.cvai-auth-btn:hover { opacity: 0.88 !important; }
.cvai-auth-error {
  font-size: 12px !important; color: #F87171 !important;
  text-align: center !important; margin-top: 8px !important; display: none !important;
}

/* ── FAB ── */
#cvai-fab {
  position: fixed !important;
  bottom: 28px !important; right: 28px !important;
  width: 52px !important; height: 52px !important;
  border-radius: 50% !important;
  background: linear-gradient(135deg, #6C47FF, #3B82F6) !important;
  color: #fff !important; border: none !important;
  cursor: pointer !important;
  box-shadow: 0 4px 18px rgba(108,71,255,0.5) !important;
  display: flex !important; align-items: center !important; justify-content: center !important;
  font-size: 20px !important;
  z-index: 2147483645 !important;
  transition: transform 0.18s, box-shadow 0.18s !important;
  user-select: none !important;
}
#cvai-fab:hover { transform: scale(1.09) !important; box-shadow: 0 6px 26px rgba(108,71,255,0.65) !important; }
#cvai-fab-badge {
  position: absolute !important; top: -3px !important; right: -3px !important;
  background: #EF4444 !important; color: #fff !important;
  border-radius: 999px !important; font-size: 10px !important; font-weight: 700 !important;
  min-width: 17px !important; height: 17px !important; line-height: 17px !important;
  text-align: center !important; padding: 0 4px !important; pointer-events: none !important;
  display: none !important;
}
#cvai-fab-badge.show { display: block !important; }

/* ── Panel ── */
#cvai-panel {
  position: fixed !important;
  top: 0 !important; right: 0 !important;
  width: 380px !important; height: 100vh !important;
  background: #0F0F1A !important;
  color: #E8E8F0 !important;
  display: flex !important; flex-direction: column !important;
  z-index: 2147483644 !important;
  box-shadow: -4px 0 40px rgba(0,0,0,0.65) !important;
  transform: translateX(100%) !important;
  transition: transform 0.28s cubic-bezier(0.4,0,0.2,1) !important;
  overflow: hidden !important;
}
#cvai-panel.open { transform: translateX(0) !important; }

/* ── Panel Header ── */
#cvai-header {
  display: flex !important; align-items: center !important; justify-content: space-between !important;
  padding: 13px 15px !important;
  background: #161626 !important;
  border-bottom: 1px solid #2A2A40 !important;
  flex-shrink: 0 !important;
}
.cvai-logo { display: flex !important; align-items: center !important; gap: 8px !important; }
.cvai-logo-icon {
  width: 28px !important; height: 28px !important; border-radius: 8px !important;
  background: linear-gradient(135deg, #6C47FF, #3B82F6) !important;
  display: flex !important; align-items: center !important; justify-content: center !important;
  font-size: 14px !important; font-weight: 800 !important; color: #fff !important;
}
.cvai-logo-name { font-size: 13px !important; font-weight: 700 !important; color: #fff !important; }
.cvai-logo-tag  { font-size: 10px !important; color: #6B7280 !important; }
.cvai-hdr-actions { display: flex !important; gap: 4px !important; }
.cvai-icon-btn {
  background: transparent !important; border: none !important; color: #9CA3AF !important;
  cursor: pointer !important; width: 30px !important; height: 30px !important;
  border-radius: 6px !important;
  display: flex !important; align-items: center !important; justify-content: center !important;
  font-size: 16px !important; transition: background 0.15s, color 0.15s !important;
}
.cvai-icon-btn:hover { background: #2A2A40 !important; color: #fff !important; }

/* ── Context bar ── */
#cvai-ctx-bar {
  padding: 7px 14px !important;
  background: #12121F !important;
  border-bottom: 1px solid #1A1A30 !important;
  font-size: 11px !important; color: #6B7280 !important;
  display: flex !important; align-items: center !important; gap: 6px !important;
  flex-shrink: 0 !important;
}
.cvai-ctx-chip {
  background: #1E1E32 !important; border-radius: 4px !important;
  padding: 2px 7px !important; font-size: 10px !important;
  color: #A5B4FC !important; font-weight: 600 !important;
}

/* ── View header ── */
.cvai-view-hdr {
  display: flex !important; align-items: center !important; gap: 8px !important;
  padding: 12px 14px 8px !important; flex-shrink: 0 !important;
}
.cvai-view-title {
  font-size: 13px !important; font-weight: 700 !important; color: #F3F4F6 !important;
  flex: 1 !important;
}
.cvai-back-btn {
  background: transparent !important; border: none !important;
  color: #9CA3AF !important; cursor: pointer !important;
  font-size: 18px !important; padding: 0 !important; line-height: 1 !important;
  transition: color 0.15s !important;
}
.cvai-back-btn:hover { color: #fff !important; }

/* ── Scrollable content ── */
#cvai-content {
  flex: 1 !important; overflow-y: auto !important; padding: 8px 12px 16px !important;
}
#cvai-content::-webkit-scrollbar { width: 4px !important; }
#cvai-content::-webkit-scrollbar-thumb { background: #2A2A40 !important; border-radius: 2px !important; }

/* ── Notification Card ── */
.cvai-card {
  background: #161626 !important;
  border: 1px solid #2A2A40 !important;
  border-radius: 10px !important;
  padding: 12px 13px !important;
  margin-bottom: 8px !important;
  transition: border-color 0.15s, background 0.15s !important;
}
.cvai-card:hover { border-color: #4C4C70 !important; }
.cvai-card.seen { opacity: 0.65 !important; }
.cvai-card-row {
  display: flex !important; align-items: center !important; gap: 10px !important;
}
.cvai-avatar {
  width: 34px !important; height: 34px !important; border-radius: 50% !important;
  display: flex !important; align-items: center !important; justify-content: center !important;
  font-size: 13px !important; font-weight: 700 !important; color: #fff !important;
  flex-shrink: 0 !important;
}
.cvai-card-info { flex: 1 !important; min-width: 0 !important; }
.cvai-card-name {
  font-size: 13px !important; font-weight: 700 !important; color: #F3F4F6 !important;
  white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important;
}
.cvai-card-meta { font-size: 11px !important; color: #6B7280 !important; margin-top: 2px !important; }
.cvai-card-id   { font-size: 10px !important; color: #4B5563 !important; margin-top: 1px !important; }
.cvai-score {
  width: 36px !important; height: 36px !important; border-radius: 50% !important;
  display: flex !important; align-items: center !important; justify-content: center !important;
  font-size: 12px !important; font-weight: 800 !important;
  border: 2px solid !important; flex-shrink: 0 !important;
}
.cvai-score-hi { color: #34D399 !important; border-color: #34D399 !important; }
.cvai-score-md { color: #FBBF24 !important; border-color: #FBBF24 !important; }
.cvai-score-lo { color: #F87171 !important; border-color: #F87171 !important; }
.cvai-inference {
  display: inline-flex !important; align-items: center !important; gap: 4px !important;
  font-size: 10px !important; font-weight: 600 !important; color: #34D399 !important;
  background: rgba(52,211,153,0.1) !important; border-radius: 4px !important;
  padding: 2px 7px !important; margin-top: 5px !important;
}
.cvai-card-btns {
  display: flex !important; gap: 6px !important; margin-top: 10px !important;
}
.cvai-btn {
  padding: 6px 12px !important; border-radius: 6px !important;
  font-size: 11px !important; font-weight: 600 !important;
  cursor: pointer !important; border: none !important;
  transition: all 0.15s !important; display: inline-flex !important;
  align-items: center !important; gap: 4px !important;
}
.cvai-btn-primary {
  background: linear-gradient(135deg, #6C47FF, #3B82F6) !important; color: #fff !important;
}
.cvai-btn-primary:hover { opacity: 0.88 !important; }
.cvai-btn-secondary {
  background: #1E1E32 !important; color: #D1D5DB !important;
  border: 1px solid #2A2A40 !important;
}
.cvai-btn-secondary:hover { background: #2A2A40 !important; }
.cvai-btn-sm { padding: 4px 9px !important; font-size: 10px !important; }

/* ── Job view header ── */
.cvai-job-hdr {
  background: linear-gradient(135deg, rgba(108,71,255,0.18), rgba(59,130,246,0.12)) !important;
  border: 1px solid rgba(108,71,255,0.28) !important;
  border-radius: 10px !important; padding: 13px !important; margin-bottom: 12px !important;
}
.cvai-job-title { font-size: 15px !important; font-weight: 700 !important; color: #fff !important; }
.cvai-job-meta  { font-size: 11px !important; color: #9CA3AF !important; margin-top: 3px !important; }
.cvai-job-stats {
  display: flex !important; gap: 16px !important; margin-top: 9px !important;
}
.cvai-stat { font-size: 11px !important; color: #6B7280 !important; }
.cvai-stat strong { color: #A5B4FC !important; display: block !important; font-size: 14px !important; }

/* ── Candidate view ── */
.cvai-cand-card {
  background: linear-gradient(135deg, rgba(108,71,255,0.18), rgba(59,130,246,0.12)) !important;
  border: 1px solid rgba(108,71,255,0.28) !important;
  border-radius: 12px !important; padding: 20px !important; margin-bottom: 16px !important;
  text-align: center !important;
}
.cvai-cand-avatar-lg {
  width: 56px !important; height: 56px !important; border-radius: 50% !important;
  display: flex !important; align-items: center !important; justify-content: center !important;
  font-size: 22px !important; font-weight: 700 !important; color: #fff !important;
  margin: 0 auto 10px !important;
}
.cvai-cand-name  { font-size: 18px !important; font-weight: 700 !important; color: #fff !important; }
.cvai-cand-id    { font-size: 11px !important; color: #6B7280 !important; margin-top: 2px !important; }
.cvai-cand-score-row {
  display: flex !important; align-items: center !important; justify-content: center !important;
  gap: 8px !important; margin-top: 12px !important;
}
.cvai-cand-score-ring {
  width: 52px !important; height: 52px !important; border-radius: 50% !important;
  border: 3px solid #34D399 !important;
  display: flex !important; align-items: center !important; justify-content: center !important;
  font-size: 16px !important; font-weight: 800 !important; color: #34D399 !important;
}
.cvai-cand-score-ring.mid { border-color: #FBBF24 !important; color: #FBBF24 !important; }
.cvai-cand-score-ring.low { border-color: #F87171 !important; color: #F87171 !important; }
.cvai-cand-score-label { font-size: 12px !important; color: #9CA3AF !important; }
.cvai-cand-inference {
  display: inline-flex !important; align-items: center !important; gap: 4px !important;
  font-size: 11px !important; font-weight: 600 !important; color: #34D399 !important;
  background: rgba(52,211,153,0.1) !important; border-radius: 6px !important;
  padding: 4px 10px !important; margin-top: 10px !important;
}
/* ── Feedback section ── */
.cvai-feedback-section {
  background: #161626 !important;
  border: 1px solid #2A2A40 !important;
  border-radius: 10px !important; padding: 14px !important;
}
.cvai-feedback-title {
  font-size: 12px !important; font-weight: 700 !important; color: #9CA3AF !important;
  text-transform: uppercase !important; letter-spacing: .07em !important;
  margin-bottom: 10px !important;
}
.cvai-feedback-btns { display: flex !important; gap: 8px !important; }
.cvai-fb-btn {
  flex: 1 !important; padding: 10px !important; border-radius: 8px !important;
  border: none !important; cursor: pointer !important;
  font-size: 13px !important; font-weight: 700 !important;
  transition: all 0.15s !important; display: flex !important;
  align-items: center !important; justify-content: center !important; gap: 6px !important;
}
.cvai-fb-btn-yes {
  background: rgba(52,211,153,0.12) !important; color: #34D399 !important;
  border: 1px solid rgba(52,211,153,0.35) !important;
}
.cvai-fb-btn-yes:hover { background: rgba(52,211,153,0.22) !important; }
.cvai-fb-btn-no {
  background: rgba(239,68,68,0.1) !important; color: #F87171 !important;
  border: 1px solid rgba(239,68,68,0.28) !important;
}
.cvai-fb-btn-no:hover { background: rgba(239,68,68,0.2) !important; }
.cvai-fb-done {
  text-align: center !important; padding: 10px !important;
  font-size: 13px !important; color: #34D399 !important; font-weight: 600 !important;
}

/* ── Section label ── */
.cvai-section-lbl {
  font-size: 10px !important; font-weight: 700 !important;
  text-transform: uppercase !important; letter-spacing: .08em !important;
  color: #4B5563 !important; padding: 6px 0 5px !important;
}

/* ── Empty state ── */
.cvai-empty {
  text-align: center !important; padding: 48px 20px !important; color: #4B5563 !important;
}
.cvai-empty-icon { font-size: 36px !important; margin-bottom: 10px !important; }
.cvai-empty-text { font-size: 12px !important; }

/* ── In-app notification toast ── */
#cvai-toast {
  position: fixed !important; top: 18px !important; right: 18px !important;
  width: 310px !important;
  background: #1E1E32 !important; border: 1px solid #6C47FF !important;
  border-radius: 12px !important; padding: 13px 15px !important;
  z-index: 2147483647 !important;
  box-shadow: 0 8px 30px rgba(0,0,0,0.5) !important;
  opacity: 0 !important; pointer-events: none !important;
  transform: translateX(330px) !important;
  transition: opacity 0.28s ease, transform 0.28s ease !important;
}
#cvai-toast.show { opacity: 1 !important; pointer-events: auto !important; transform: translateX(0) !important; }
#cvai-toast.hide { opacity: 0 !important; pointer-events: none !important; transform: translateX(330px) !important; }
.cvai-toast-hdr {
  display: flex !important; justify-content: space-between !important; align-items: flex-start !important;
  margin-bottom: 4px !important;
}
.cvai-toast-title { font-size: 13px !important; font-weight: 700 !important; color: #fff !important; }
.cvai-toast-close {
  background: transparent !important; border: none !important; color: #6B7280 !important;
  cursor: pointer !important; font-size: 16px !important; line-height: 1 !important; padding: 0 !important;
}
.cvai-toast-close:hover { color: #fff !important; }
.cvai-toast-body { font-size: 12px !important; color: #9CA3AF !important; margin-bottom: 10px !important; }
.cvai-toast-actions { display: flex !important; gap: 6px !important; }

/* ── Confirm modal ── */
#cvai-modal {
  position: fixed !important; inset: 0 !important;
  background: rgba(0,0,0,0.7) !important; z-index: 2147483647 !important;
  display: none !important; align-items: center !important; justify-content: center !important;
  backdrop-filter: blur(4px) !important;
}
#cvai-modal.open { display: flex !important; }
.cvai-modal-box {
  background: #1E1E32 !important; border: 1px solid #3A3A55 !important;
  border-radius: 14px !important; padding: 24px !important;
  width: 340px !important; max-width: 90vw !important;
  box-shadow: 0 20px 60px rgba(0,0,0,0.6) !important;
}
.cvai-modal-title { font-size: 16px !important; font-weight: 700 !important; color: #fff !important; margin-bottom: 8px !important; }
.cvai-modal-body  { font-size: 13px !important; color: #9CA3AF !important; line-height: 1.5 !important; margin-bottom: 20px !important; }
.cvai-modal-feet  { display: flex !important; gap: 8px !important; justify-content: flex-end !important; }

/* ── Footer ── */
#cvai-footer {
  padding: 7px 14px !important; border-top: 1px solid #1A1A30 !important;
  background: #0D0D1A !important;
  display: flex !important; align-items: center !important; justify-content: space-between !important;
  font-size: 10px !important; color: #374151 !important; flex-shrink: 0 !important;
}
.cvai-live-dot {
  width: 6px !important; height: 6px !important; border-radius: 50% !important;
  background: #34D399 !important; display: inline-block !important; margin-right: 4px !important;
  animation: cvai-pulse 2.5s infinite !important;
}
@keyframes cvai-pulse { 0%,100%{opacity:1} 50%{opacity:.3} }

/* ── Tab bar ── */
#cvai-tabs {
  display: flex !important;
  background: #0D0D1A !important;
  border-bottom: 1px solid #2A2A40 !important;
  flex-shrink: 0 !important;
}
.cvai-tab {
  flex: 1 !important;
  padding: 9px 6px !important;
  font-size: 11px !important;
  font-weight: 600 !important;
  color: #6B7280 !important;
  background: transparent !important;
  border: none !important;
  border-bottom: 2px solid transparent !important;
  cursor: pointer !important;
  transition: all 0.15s !important;
  letter-spacing: .02em !important;
  white-space: nowrap !important;
}
.cvai-tab:hover { color: #D1D5DB !important; background: #161626 !important; }
.cvai-tab.active { color: #A5B4FC !important; border-bottom-color: #6C47FF !important; background: #12122A !important; }
.cvai-tab-hidden { display: none !important; }

/* ── Scraped context badge ── */
.cvai-scraped-badge {
  display: inline-flex !important; align-items: center !important; gap: 4px !important;
  font-size: 10px !important; color: #34D399 !important; font-weight: 600 !important;
  background: rgba(52,211,153,0.1) !important; border-radius: 4px !important;
  padding: 2px 7px !important; margin-top: 6px !important;
}
.cvai-scraped-cands {
  font-size: 11px !important; color: #9CA3AF !important;
  padding: 8px 0 4px !important; margin-bottom: 2px !important;
  border-top: 1px solid #1A1A30 !important; margin-top: 8px !important;
}
    `;
    document.head.appendChild(s);
  }

  // ── HTML ──────────────────────────────────────────────────
  function injectHTML() {
    const root = document.createElement('div');
    root.id = 'cvai-root';
    root.innerHTML = `
      <!-- FAB -->
      <button id="cvai-fab" data-cvai="togglePanel" title="ConverzAI Nova">
        ⚡
        <span id="cvai-fab-badge"></span>
      </button>

      <!-- Panel -->
      <div id="cvai-panel">
        <!-- Header -->
        <div id="cvai-header">
          <div class="cvai-logo">
            <div class="cvai-logo-icon">C</div>
            <div>
              <div class="cvai-logo-name">ConverzAI Nova</div>
              <div class="cvai-logo-tag">Timeline</div>
            </div>
          </div>
          <div class="cvai-hdr-actions">
            <button class="cvai-icon-btn" data-cvai="refresh" title="Refresh">↻</button>
            <button class="cvai-icon-btn" data-cvai="closePanel" title="Close">✕</button>
          </div>
        </div>

        <!-- Context bar -->
        <div id="cvai-ctx-bar">
          <span id="cvai-ctx-text">Detecting context…</span>
        </div>

        <!-- Tab bar -->
        <div id="cvai-tabs">
          <button class="cvai-tab active" data-cvai="switchTab" data-a1="timeline" id="cvai-tab-timeline">📋 Timeline</button>
          <button class="cvai-tab cvai-tab-hidden" data-cvai="switchTab" data-a1="job" id="cvai-tab-job">💼 Job</button>
          <button class="cvai-tab cvai-tab-hidden" data-cvai="switchTab" data-a1="candidate" id="cvai-tab-cand">👤 Candidate</button>
        </div>

        <!-- Scrollable content -->
        <div id="cvai-content"></div>

        <!-- Footer -->
        <div id="cvai-footer">
          <span><span class="cvai-live-dot"></span>Live</span>
          <span id="cvai-footer-time"></span>
        </div>
      </div>

      <!-- In-app toast notification -->
      <div id="cvai-toast">
        <div class="cvai-toast-hdr">
          <span class="cvai-toast-title" id="cvai-toast-title"></span>
          <button class="cvai-toast-close" data-cvai="closeToast">✕</button>
        </div>
        <div class="cvai-toast-body" id="cvai-toast-body"></div>
        <div class="cvai-toast-actions">
          <button class="cvai-btn cvai-btn-primary cvai-btn-sm" id="cvai-toast-action-btn" data-cvai="toastAction" style="display:none"></button>
          <button class="cvai-btn cvai-btn-secondary cvai-btn-sm" data-cvai="closeToast">Dismiss</button>
        </div>
      </div>

      <!-- Confirm modal -->
      <div id="cvai-modal">
        <div class="cvai-modal-box">
          <div class="cvai-modal-title" id="cvai-modal-title"></div>
          <div class="cvai-modal-body"  id="cvai-modal-body"></div>
          <div class="cvai-modal-feet">
            <button class="cvai-btn cvai-btn-secondary" data-cvai="closeModal">Cancel</button>
            <button class="cvai-btn cvai-btn-primary"   data-cvai="confirmModal">Confirm</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(root);
  }

  // ── EVENT DELEGATION ──────────────────────────────────────
  function initEvents() {
    document.addEventListener('click', function (e) {
      const el = e.target.closest('[data-cvai]');
      if (!el) return;
      e.stopPropagation();
      const a  = el.getAttribute('data-cvai');
      const a1 = el.getAttribute('data-a1');
      const a2 = el.getAttribute('data-a2');
      switch (a) {
        case 'signIn':        handleSignIn();          break;
        case 'togglePanel':   togglePanel();           break;
        case 'closePanel':    closePanel();            break;
        case 'refresh':       handleRefresh();         break;
        case 'closeModal':    closeModal();            break;
        case 'confirmModal':  fireConfirm();           break;
        case 'closeToast':    hideToast();             break;
        case 'toastAction':   fireToastAction();       break;
        case 'viewProfile':   viewCandidate(parseInt(a1)); break;
        case 'viewDummyCand': viewDummyCand(parseInt(a1)); break;
        case 'viewJob':       viewJob(a1);             break;
        case 'switchTab':     switchTab(a1);           break;
        case 'back':          switchTab('timeline');   break;
        case 'backToJob':     switchTab('job');        break;
        case 'feedbackYes':    submitFeedback(parseInt(a1), true);  break;
        case 'feedbackNo':     submitFeedback(parseInt(a1), false); break;
        case 'dummyFeedback':  submitDummyFeedback(a1);             break;
        default: break;
      }
    }, true);

    // Allow Enter key in password field to trigger sign in
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && document.activeElement?.id === 'cvai-password') {
        handleSignIn();
      }
    }, true);
  }

  // ── AUTH ──────────────────────────────────────────────────
  function initAuth() {
    // Auth bypassed for MMVP pilot — sign-in screen added back in Phase 2.
    // Session restore / logout also deferred to Phase 2.
    S.authenticated = true;
    S.recruiterEmail = 'pilot@converzai.com';
    showMainUI();
    scheduleProactiveToast();
  }

  function prefillEmail() {
    // Try to auto-detect recruiter email from JobDiva DOM
    const emailEl = document.getElementById('cvai-email');
    if (!emailEl) return;
    const candidates = [
      () => document.querySelector('[data-recruiter-email]')?.getAttribute('data-recruiter-email'),
      () => document.querySelector('.recruiter-email')?.textContent?.trim(),
      () => document.querySelector('meta[name="user-email"]')?.content,
      () => {
        // Common JobDiva pattern: user info in the top bar
        const spans = Array.from(document.querySelectorAll('span, div'));
        for (const el of spans) {
          const t = el.textContent?.trim() || '';
          if (t.includes('@') && t.length < 80 && !t.includes(' ')) return t;
        }
        return null;
      },
    ];
    for (const fn of candidates) {
      try {
        const val = fn();
        if (val && val.includes('@')) { emailEl.value = val; break; }
      } catch (_) {}
    }
  }

  function handleSignIn() {
    const email = document.getElementById('cvai-email')?.value?.trim();
    const pass  = document.getElementById('cvai-password')?.value;
    const errEl = document.getElementById('cvai-auth-error');

    if (!email || !pass) {
      if (errEl) { errEl.textContent = 'Please enter your email and password.'; errEl.style.display = 'block'; }
      return;
    }
    if (!email.includes('@')) {
      if (errEl) { errEl.textContent = 'Please enter a valid email address.'; errEl.style.display = 'block'; }
      return;
    }

    // Demo: accept any password for the POC
    // In production: POST to ConverzAI auth endpoint
    S.authenticated = true;
    S.recruiterEmail = email;
    if (errEl) errEl.style.display = 'none';

    try {
      chrome.storage.local.set({ nova_email: email, nova_token: 'demo-token-' + Date.now() });
    } catch (e) {}

    track('nova_signed_in', { email });
    showMainUI();
    scheduleProactiveToast();
  }

  function showMainUI() {
    const authEl = document.getElementById('cvai-auth');
    if (authEl) authEl.style.display = 'none';
    updateBadge();
    detectContext();
    startClock();
  }

  // ── PANEL ─────────────────────────────────────────────────
  function togglePanel() { S.panelOpen ? closePanel() : openPanel(); }

  function openPanel() {
    S.panelOpen = true;
    const panel = document.getElementById('cvai-panel');
    if (panel) panel.classList.add('open');
    // Always render content fresh so cards + buttons are in current DOM
    renderContent();
    detectContext();
    track('nova_panel_opened');
  }

  function closePanel() {
    S.panelOpen = false;
    document.getElementById('cvai-panel')?.classList.remove('open');
  }

  // ── NAVIGATION ────────────────────────────────────────────
  function navTo(view, opts = {}) {
    S.view = view;
    S.activeTab = view;
    if (opts.jobId)   S.activeJobId  = opts.jobId;
    if (opts.candId)  S.activeCandId = opts.candId;
    renderContent();
  }

  // ── TAB SWITCHING ─────────────────────────────────────────
  function switchTab(tab) {
    // Only allow switching to tabs that are available
    if (tab === 'job' && !S.activeJobId) return;
    if (tab === 'candidate' && S.activeCandId === null && S.activeCandId !== -1 && S.activeCandId !== -2) return;
    // If switching away from candidate tab, clear the dummy candidate
    if (tab !== 'candidate' && S.activeCandId === -2) {
      // Keep activeCandId so tab remains visible; just switch view
    }
    S.activeTab = tab;
    S.view = tab;
    renderContent();
  }

  // ── DOM SCRAPING ──────────────────────────────────────────
  // Best-effort extraction of job/candidate data from the JobDiva page.
  // Uses multiple selector strategies since JobDiva is a dynamic SPA.
  function scrapeJobPage(jobIdNum) {
    const d = { id: jobIdNum, title: null, account: null, location: null, status: null, pageTitle: document.title };

    // Try page title first — JobDiva often puts "Job Order #XXXXX - Title" in <title>
    const ptMatch = document.title.match(/[-–|]\s*(.+)$/);
    if (ptMatch) d.title = ptMatch[1].trim();

    // Try common heading selectors
    const headingSelectors = [
      'h1', 'h2', 'h3',
      '[class*="job-title"]', '[class*="jobtitle"]', '[id*="jobtitle"]',
      '.page-title', '.view-title', '#pageTitle',
      'td.fieldLabel + td', '.fieldValue',
    ];
    if (!d.title) {
      for (const sel of headingSelectors) {
        try {
          const els = document.querySelectorAll(sel);
          for (const el of els) {
            const t = el.textContent?.trim();
            if (t && t.length > 3 && t.length < 100 && !t.match(/^\d+$/) && !t.includes('\n')) {
              d.title = t; break;
            }
          }
          if (d.title) break;
        } catch (_) {}
      }
    }

    // Try to find account/company name — look for label+value pairs in the DOM
    try {
      const allText = Array.from(document.querySelectorAll('td, span, div, label'));
      for (let i = 0; i < allText.length - 1; i++) {
        const label = allText[i].textContent?.trim().toLowerCase();
        if (label === 'company' || label === 'account' || label === 'client') {
          const next = allText[i + 1]?.textContent?.trim();
          if (next && next.length > 1 && next.length < 80) { d.account = next; break; }
        }
      }
    } catch (_) {}

    // Try to find location
    try {
      const allText = Array.from(document.querySelectorAll('td, span, div'));
      for (let i = 0; i < allText.length - 1; i++) {
        const label = allText[i].textContent?.trim().toLowerCase();
        if (label === 'location' || label === 'city' || label === 'city, state') {
          const next = allText[i + 1]?.textContent?.trim();
          if (next && next.length > 1 && next.length < 60) { d.location = next; break; }
        }
      }
    } catch (_) {}

    // Try to find status
    try {
      const allText = Array.from(document.querySelectorAll('td, span, div'));
      for (let i = 0; i < allText.length - 1; i++) {
        const label = allText[i].textContent?.trim().toLowerCase();
        if (label === 'status' || label === 'job status') {
          const next = allText[i + 1]?.textContent?.trim();
          if (next && next.length < 40) { d.status = next; break; }
        }
      }
    } catch (_) {}

    // Scrape candidate entries (name + ID) from links on the job page.
    // JobDiva job pages contain anchor tags linking to candidate info pages.
    const candEntries = [];
    try {
      // Primary method: find links that point to candidate pages
      const links = document.querySelectorAll(
        'a[href*="_page=candidateinfo"], a[href*="candidateid="], a[href*="CandidateInfo"]'
      );
      for (const link of links) {
        const idMatch = link.href?.match(/[?&]id=(\d+)/i) || link.href?.match(/candidateid=(\d+)/i);
        const rawName = link.textContent?.trim() || link.title?.trim() || '';
        // Filter: must look like a real name (2+ words, letters only, reasonable length)
        const isName = /^[A-Z][a-zA-Z'\-]+([\s,]+[A-Z][a-zA-Z'\-]+)+$/.test(rawName) && rawName.length < 60;
        if (idMatch && isName && !candEntries.find(e => e.candId === idMatch[1])) {
          candEntries.push({ name: rawName.replace(/,\s*/, ' '), candId: idMatch[1] });
        }
        if (candEntries.length >= 8) break;
      }
    } catch (_) {}

    // Fallback: scan table rows for name patterns if no links found
    if (candEntries.length === 0) {
      try {
        const rows = document.querySelectorAll('table tr');
        for (const row of rows) {
          const cells = Array.from(row.querySelectorAll('td'));
          // Look for a cell that looks like a name
          for (const cell of cells) {
            const t = cell.textContent?.trim();
            if (t && /^[A-Z][a-z]+ [A-Z][a-z]+$/.test(t) && t.length < 50) {
              // Not a label word like "Optional", "Required", etc.
              const skipWords = ['Optional', 'Required', 'Company', 'Contact', 'Account', 'Location', 'Status'];
              if (!skipWords.some(w => t.startsWith(w))) {
                candEntries.push({ name: t, candId: null });
                break;
              }
            }
          }
          if (candEntries.length >= 8) break;
        }
      } catch (_) {}
    }

    d.candEntries = candEntries;
    d.candidates  = candEntries.map(e => e.name); // backward compat

    return d;
  }

  function scrapeCandPage(candIdNum) {
    const d = { id: candIdNum, name: null, title: null, location: null, email: null, phone: null, pageTitle: document.title };

    // 1. Try page title — JobDiva often has "JobDiva - Firstname Lastname"
    const ptPatterns = [
      /[-–|:]\s*([A-Z][a-z]+ [A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s*$/,
      /^([A-Z][a-z]+ [A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)(?:\s*[-–|]|$)/,
    ];
    for (const pat of ptPatterns) {
      const m = document.title.match(pat);
      if (m) { d.name = m[1].trim(); break; }
    }

    // 2. Try heading elements — JobDiva uses <b> tags and specific classes for candidate name
    if (!d.name) {
      const headingSelectors = [
        'h1', 'h2', 'h3',
        '.cand-name', '.candidateName', '[class*="cand-name"]', '[class*="CandName"]',
        '.page-header', '.view-header', '.person-name',
        // JobDiva-specific: name often in a <b> inside a table header cell
        'td.bgHeader b', 'td.header b', 'th b', '.bgHeader',
        // Strong tags with names
        'strong', 'b',
      ];
      for (const sel of headingSelectors) {
        try {
          const els = document.querySelectorAll(sel);
          for (const el of els) {
            const t = el.textContent?.trim();
            // Must look like a person name: 2+ words, reasonable length, no special chars
            if (t && t.length > 3 && t.length < 70 &&
                /^[A-Z][a-zA-Z'\-]+([\s,]+[A-Z][a-zA-Z'\-]+)+$/.test(t)) {
              // Skip known non-name patterns
              const skip = ['Legal Name', 'Past Employee', 'First Name', 'Last Name', 'Full Name', 'JobDiva'];
              if (!skip.some(s => t.includes(s))) {
                d.name = t; break;
              }
            }
          }
          if (d.name) break;
        } catch (_) {}
      }
    }

    // 3. JobDiva-specific: "Legal Name:" label pattern
    if (!d.name) {
      try {
        const allEls = document.querySelectorAll('*');
        for (const el of allEls) {
          if (el.textContent?.trim() === 'Legal Name:' || el.textContent?.trim() === 'Legal Name') {
            const sib = el.nextElementSibling || el.parentElement?.nextElementSibling;
            if (sib) {
              const t = sib.textContent?.trim();
              if (t && t.length < 70 && /[A-Z]/.test(t)) { d.name = t; break; }
            }
          }
        }
      } catch (_) {}
    }

    // 4. Scan label-value pairs for title, location, email, phone
    try {
      const allText = Array.from(document.querySelectorAll('td, span, div, label'));
      for (let i = 0; i < allText.length - 1; i++) {
        const label = allText[i].textContent?.trim().toLowerCase().replace(/:$/, '');
        const next  = allText[i + 1]?.textContent?.trim();
        if (!next || next.length < 1) continue;

        if (!d.title && (label === 'title' || label === 'job title' || label === 'position' || label === 'desired title' || label === 'current title')) {
          if (next.length > 1 && next.length < 80) d.title = next;
        }
        if (!d.location && (label === 'city' || label === 'location' || label === 'city/state' || label === 'city, state' || label === 'state')) {
          if (next.length > 1 && next.length < 60) d.location = next;
        }
        if (!d.email && label === 'email' && next.includes('@')) {
          d.email = next;
        }
      }
    } catch (_) {}

    // 5. Try to find location from address text (e.g., "City, ST XXXXX US")
    if (!d.location) {
      try {
        const addrEls = document.querySelectorAll('.address, [class*="addr"], [class*="location"]');
        for (const el of addrEls) {
          const t = el.textContent?.trim();
          const m = t?.match(/([A-Za-z\s]+,\s*[A-Z]{2})/);
          if (m) { d.location = m[1]; break; }
        }
      } catch (_) {}
    }

    return d;
  }

  // ── CONTEXT DETECTION ─────────────────────────────────────
  function detectContext() {
    const url = window.location.href;
    let label = 'Timeline';
    let detectedJobIdNum  = null;
    let detectedCandIdNum = null;

    const jobPatterns = [
      /[?#&](?:_page=jobinfo[^&]*&id=|jobid=)(\d+)/i,
      /[?#&]id=(\d+).*_page=jobinfo/i,
      /\/job(?:s|order|orders)?\/(\d+)/i,
      /[?#&]job(?:order)?[_-]?id=(\d+)/i,
    ];
    const candPatterns = [
      /[?#&](?:_page=candidateinfo[^&]*&id=|candidateid=)(\d+)/i,
      /[?#&]id=(\d+).*_page=candidateinfo/i,
      /\/candidate(?:s)?\/(\d+)/i,
      /[?#&]candidate[_-]?id=(\d+)/i,
    ];

    // Also detect from _page param
    const pageParam = url.match(/[?#&]_page=([a-z]+)/i)?.[1]?.toLowerCase();
    const idParam   = url.match(/[?#&]id=(\d+)/i)?.[1];

    if (pageParam === 'jobinfo' && idParam) {
      detectedJobIdNum = idParam;
    } else if (pageParam === 'candidateinfo' && idParam) {
      detectedCandIdNum = idParam;
    } else {
      for (const pat of jobPatterns) {
        const m = url.match(pat);
        if (m) { detectedJobIdNum = m[1]; break; }
      }
      if (!detectedJobIdNum) {
        for (const pat of candPatterns) {
          const m = url.match(pat);
          if (m) { detectedCandIdNum = m[1]; break; }
        }
      }
    }

    if (detectedJobIdNum) label = `Job #${detectedJobIdNum}`;
    else if (detectedCandIdNum) label = `Candidate #${detectedCandIdNum}`;
    else {
      // Fallback: page title heuristics
      const t = document.title.toLowerCase();
      if (t.includes('job order') || t.includes('job detail')) label = 'Job Order View';
      else if (t.includes('candidate')) label = 'Candidate View';
      else if (t.includes('pipeline') || t.includes('submit')) label = 'Pipeline View';
    }

    const ctxEl = document.getElementById('cvai-ctx-text');
    if (ctxEl) ctxEl.innerHTML = `<span class="cvai-ctx-chip">📍 ${label}</span>&nbsp;JobDiva`;

    track('nova_context_detected', { label, job_id: detectedJobIdNum ? 'J-' + detectedJobIdNum : null, cand_id: detectedCandIdNum });

    // Auto-open panel and switch to the correct tab when a job or candidate page is detected.
    // The recruiter can always click back to "Timeline" tab.
    if (detectedJobIdNum) {
      // Scrape the job page DOM for real data
      S.scrapedJob = scrapeJobPage(detectedJobIdNum);
      const jid = 'J-' + detectedJobIdNum;
      S.activeJobId = jid;
      S.activeTab   = 'job';
      S.view        = 'job';
      if (!S.panelOpen) openPanel();
      else renderContent();
    } else if (detectedCandIdNum) {
      // Scrape candidate page DOM
      S.scrapedCand = scrapeCandPage(detectedCandIdNum);
      const found = S.notifications.find(n => n.candidateId === 'C-' + detectedCandIdNum);
      if (found) {
        S.activeCandId = found.id;
        S.activeTab    = 'candidate';
        S.view         = 'candidate';
        if (!S.panelOpen) openPanel();
        else renderContent();
      } else {
        // Candidate not in queue — still open candidate tab with scraped data
        S.activeCandId = -1; // sentinel for "scraped-only" candidate
        S.activeTab    = 'candidate';
        S.view         = 'candidate';
        if (!S.panelOpen) openPanel();
        else renderContent();
      }
    }
  }

  // ── RENDER ────────────────────────────────────────────────
  function renderContent() {
    const el = document.getElementById('cvai-content');
    if (!el) return;

    // Sync tab bar visibility and active state
    const tabTimeline = document.getElementById('cvai-tab-timeline');
    const tabJob      = document.getElementById('cvai-tab-job');
    const tabCand     = document.getElementById('cvai-tab-cand');

    if (tabTimeline) {
      tabTimeline.classList.toggle('active', S.activeTab === 'timeline');
    }
    if (tabJob) {
      const hasJob = !!S.activeJobId;
      tabJob.classList.toggle('cvai-tab-hidden', !hasJob);
      tabJob.classList.toggle('active', S.activeTab === 'job');
      // Update job tab label with job context
      if (hasJob && S.scrapedJob?.title) {
        const shortTitle = S.scrapedJob.title.length > 16 ? S.scrapedJob.title.slice(0, 14) + '…' : S.scrapedJob.title;
        tabJob.textContent = `💼 ${shortTitle}`;
      } else if (hasJob) {
        tabJob.textContent = `💼 Job`;
      }
    }
    if (tabCand) {
      const hasCand = S.activeCandId !== null && S.activeCandId !== undefined;
      tabCand.classList.toggle('cvai-tab-hidden', !hasCand);
      tabCand.classList.toggle('active', S.activeTab === 'candidate');
      if (hasCand && S.scrapedCand?.name) {
        const shortName = S.scrapedCand.name.split(' ')[0];
        tabCand.textContent = `👤 ${shortName}`;
      } else if (hasCand && S.activeCandId !== -1) {
        const n = S.notifications.find(x => x.id === S.activeCandId);
        if (n) tabCand.textContent = `👤 ${n.name.split(' ')[0]}`;
        else tabCand.textContent = `👤 Candidate`;
      } else if (hasCand) {
        tabCand.textContent = `👤 Candidate`;
      }
    }

    switch (S.view) {
      case 'timeline':  el.innerHTML = renderTimeline(); break;
      case 'job':       el.innerHTML = renderJobView();  break;
      case 'candidate': el.innerHTML = renderCandView(); break;
    }
  }

  // ── TIMELINE VIEW ─────────────────────────────────────────
  function renderTimeline() {
    const active = S.notifications.filter(n => !n.dismissed);
    if (active.length === 0) {
      return `<div class="cvai-empty"><div class="cvai-empty-icon">✅</div>
        <div class="cvai-empty-text">All caught up — no pending candidates.</div></div>`;
    }
    let html = `<div class="cvai-section-lbl">Timeline · ${active.length} candidate${active.length !== 1 ? 's' : ''}</div>`;
    active.forEach(n => { html += renderCard(n); });
    return html;
  }

  function renderCard(n) {
    const scoreClass = n.score >= 90 ? 'cvai-score-hi' : n.score >= 75 ? 'cvai-score-md' : 'cvai-score-lo';
    const avatarColor = ['#6C47FF','#3B82F6','#8B5CF6','#EC4899','#F59E0B','#10B981'][n.id % 6];
    const initials = n.name.split(' ').map(x => x[0]).join('');
    const job = JOBS[n.jobId] || {};
    return `<div class="cvai-card${n.seen ? ' seen' : ''}">
      <div class="cvai-card-row">
        <div class="cvai-avatar" style="background:${avatarColor}">${initials}</div>
        <div class="cvai-card-info">
          <div class="cvai-card-name">${n.name}</div>
          <div class="cvai-card-meta">${job.title || n.jobId} · ${n.jobId}</div>
          <div class="cvai-card-id">${n.candidateId}</div>
        </div>
        <div class="cvai-score ${scoreClass}">${n.score}</div>
      </div>
      <div class="cvai-inference">✓ ${n.inference}</div>
      <div class="cvai-card-btns">
        <button class="cvai-btn cvai-btn-primary" data-cvai="viewProfile" data-a1="${n.id}">👤 View Profile</button>
        <button class="cvai-btn cvai-btn-secondary" data-cvai="viewJob" data-a1="${n.jobId}">💼 View Job</button>
      </div>
    </div>`;
  }

  // ── JOB VIEW ──────────────────────────────────────────────
  function renderJobView() {
    const jid = S.activeJobId;
    const mockJob = JOBS[jid];
    const sc = S.scrapedJob; // scraped data from JobDiva DOM

    // Prefer scraped data, fall back to mock
    const title    = (sc?.title)    || (mockJob?.title)    || `Job ${jid || 'Unknown'}`;
    const account  = (sc?.account)  || (mockJob?.account)  || '';
    const location = (sc?.location) || (mockJob?.location) || '';
    const refId    = mockJob?.refId || '';
    const jobIdNum = jid ? jid.replace('J-', '') : '';
    const isLive   = !!(sc?.title); // we have real scraped data

    // Candidates from timeline that match this job
    const matches = S.notifications.filter(n => n.jobId === jid && !n.dismissed);

    // Scraped candidate entries from the live job page (have real names + optional IDs)
    const scrapedEntries = sc?.candEntries || [];

    // Build dummy candidates for the job if we're on a live job page with no mock matches.
    // Use real scraped entries where available, otherwise generate generic placeholders.
    const scores      = [91, 87, 83, 79];
    const inferences  = ['Interested', 'Open to roles', 'Interested', 'Passive'];
    const fallbackNames = ['Alex Rivera', 'Morgan Chen', 'Taylor Williams', 'Jamie Patel'];

    const dummyCands = Array.from({ length: 4 }, (_, i) => {
      const scraped = scrapedEntries[i];
      return {
        name:      scraped?.name  || fallbackNames[i],
        candId:    scraped?.candId || null, // real JobDiva ID if available
        score:     scores[i],
        inference: inferences[i],
        role:      title,
        isDummy:   true,
        idx:       i,
      };
    });

    // Store current candidate list in state so "View Profile" can reference it
    S.jobCandidates = matches.length > 0
      ? matches.map(n => ({ ...n, isDummy: false }))
      : dummyCands;

    let html = `<div class="cvai-job-hdr">
      <div class="cvai-job-title">${escHtml(title)}</div>`;

    if (isLive) {
      html += `<div class="cvai-scraped-badge">🔗 Detected from JobDiva${jobIdNum ? ' · #' + jobIdNum : ''}</div>`;
    }

    html += `<div class="cvai-job-meta">`;
    const metaParts = [];
    if (jobIdNum) metaParts.push(`#${jobIdNum}`);
    if (refId) metaParts.push(refId);
    if (account) metaParts.push(escHtml(account));
    if (location) metaParts.push(escHtml(location));
    html += metaParts.join(' · ') || 'JobDiva job order';
    html += `</div>
      <div class="cvai-job-stats">
        <div class="cvai-stat"><strong>${matches.length > 0 ? matches.length : dummyCands.length}</strong>Matches</div>
      </div>
    </div>`;

    if (matches.length > 0) {
      html += `<div class="cvai-section-lbl">Matched Candidates (${matches.length})</div>`;
      matches.forEach(n => { html += renderCard(n); });
    } else {
      const liveLabel = scrapedEntries.length > 0
        ? `Nova Matches · ${dummyCands.length} suggested · from JobDiva page`
        : `Nova Matches · ${dummyCands.length} suggested`;
      html += `<div class="cvai-section-lbl">${liveLabel}</div>`;
      dummyCands.forEach((c) => { html += renderDummyCard(c); });
    }

    return html;
  }

  function renderDummyCard(c) {
    const scoreClass = c.score >= 90 ? 'cvai-score-hi' : c.score >= 75 ? 'cvai-score-md' : 'cvai-score-lo';
    const colors = ['#6C47FF','#3B82F6','#8B5CF6','#EC4899','#F59E0B','#10B981'];
    const avatarColor = colors[c.idx % colors.length];
    const initials = c.name.split(' ').map(x => x[0]).join('').slice(0, 2);
    const hasRealId = !!c.candId;
    return `<div class="cvai-card">
      <div class="cvai-card-row">
        <div class="cvai-avatar" style="background:${avatarColor}">${initials}</div>
        <div class="cvai-card-info">
          <div class="cvai-card-name">${escHtml(c.name)}</div>
          <div class="cvai-card-meta">${escHtml(c.role)}</div>
          <div class="cvai-card-id">${hasRealId ? `#${c.candId}` : 'ConverzAI match'}</div>
        </div>
        <div class="cvai-score ${scoreClass}">${c.score}</div>
      </div>
      <div class="cvai-inference">✓ ${c.inference}</div>
      <div class="cvai-card-btns">
        <button class="cvai-btn cvai-btn-primary" data-cvai="viewDummyCand" data-a1="${c.idx}">👤 View Profile</button>
        <button class="cvai-btn cvai-btn-secondary" data-cvai="viewDummyCand" data-a1="${c.idx}">📋 Details</button>
      </div>
    </div>`;
  }

  function escHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  // ── CANDIDATE VIEW ────────────────────────────────────────
  // Handles 3 cases:
  //   activeCandId > 0   : real notification (from Timeline "View Profile")
  //   activeCandId === -1: detected from JobDiva candidate URL (scrapedCand available)
  //   activeCandId === -2: dummy candidate clicked in Job tab (activeDummyCand available)
  function renderCandView() {
    const sc = S.scrapedCand;          // scraped from JobDiva candidate page
    const dc = S.activeDummyCand;      // dummy candidate from job tab
    const n  = S.activeCandId > 0
      ? S.notifications.find(x => x.id === S.activeCandId)
      : null;

    // ── Case: Dummy candidate from Job tab ────────────────
    if (S.activeCandId === -2 && dc) {
      return renderDummyCandProfile(dc);
    }

    // ── Case: No data at all ──────────────────────────────
    if (!n && !sc?.name && !sc?.id) {
      return `<div class="cvai-empty" style="margin-top:20px">
        <div class="cvai-empty-icon">👤</div>
        <div class="cvai-empty-text">Open a candidate page in JobDiva to see their Nova profile here.</div>
      </div>`;
    }

    // ── Build display data ────────────────────────────────
    // If we're on a real JobDiva candidate page, first check if that ID matches any notification
    let matchedNotif = n;
    if (!matchedNotif && sc?.id) {
      matchedNotif = S.notifications.find(x => x.candidateId === 'C-' + sc.id);
    }
    // Also try matching by name if still not found
    if (!matchedNotif && sc?.name) {
      matchedNotif = S.notifications.find(x =>
        x.name.toLowerCase() === sc.name.toLowerCase() && !x.dismissed
      );
    }

    const name        = matchedNotif?.name || sc?.name || 'Unknown Candidate';
    const candidateId = matchedNotif?.candidateId || (sc?.id ? `C-${sc.id}` : '');
    const score       = matchedNotif?.score   || null;
    const inference   = matchedNotif?.inference || null;
    const jobId       = matchedNotif?.jobId   || null;
    const job         = jobId ? (JOBS[jobId] || {}) : {};
    const scTitle     = sc?.title    || null;
    const scLocation  = sc?.location || null;
    const isLive      = !!(sc?.name || sc?.id);
    const engaged     = !!matchedNotif; // ConverzAI has data on this candidate

    const scoreClass  = score ? (score >= 90 ? '' : score >= 75 ? 'mid' : 'low') : '';
    const colors      = ['#6C47FF','#3B82F6','#8B5CF6','#EC4899','#F59E0B','#10B981'];
    const avatarColor = colors[(matchedNotif?.id || 0) % colors.length];
    const initials    = name.split(' ').map(x => x[0]).join('').slice(0, 2);

    // Build sub-info line
    const metaParts = [];
    if (candidateId) metaParts.push(candidateId);
    if (job.title || scTitle) metaParts.push(escHtml(job.title || scTitle));
    if (jobId) metaParts.push(jobId);
    if (scLocation) metaParts.push(escHtml(scLocation));
    const candIdLine = metaParts.join(' · ');

    // Feedback / engagement section
    let bottomSection;
    if (engaged && matchedNotif) {
      // ConverzAI has engaged — show score, inference, feedback + View Job
      const feedbackHTML = matchedNotif.feedbackGiven === null
        ? `<div class="cvai-feedback-title">Is this a good match?</div>
           <div class="cvai-feedback-btns">
             <button class="cvai-fb-btn cvai-fb-btn-yes" data-cvai="feedbackYes" data-a1="${matchedNotif.id}">👍 Good Match</button>
             <button class="cvai-fb-btn cvai-fb-btn-no"  data-cvai="feedbackNo"  data-a1="${matchedNotif.id}">👎 Not a Match</button>
           </div>`
        : `<div class="cvai-fb-done">${matchedNotif.feedbackGiven ? '✅ Marked as good match' : '❌ Marked as not a match'} &nbsp;— thank you!</div>`;

      const viewJobBtn = jobId
        ? `<button class="cvai-btn cvai-btn-secondary" data-cvai="viewJob" data-a1="${jobId}" style="margin-top:10px;width:100%">
             💼 View Job · ${escHtml(job.title || jobId)}
           </button>`
        : '';

      bottomSection = `
        <div class="cvai-feedback-section">
          ${feedbackHTML}
          ${viewJobBtn}
        </div>`;
    } else {
      // Not in ConverzAI queue
      bottomSection = `
        <div class="cvai-feedback-section" style="text-align:center;padding:16px 14px">
          <div style="font-size:22px;margin-bottom:8px">💬</div>
          <div style="font-size:13px;font-weight:700;color:#D1D5DB;margin-bottom:6px">
            ConverzAI hasn't spoken with this candidate yet
          </div>
          <div style="font-size:11px;color:#6B7280;line-height:1.5">
            When ConverzAI engages with ${escHtml(name.split(' ')[0])}, their fit score and intent signals will appear here.
          </div>
        </div>`;
    }

    return `<div class="cvai-cand-card">
      <div class="cvai-cand-avatar-lg" style="background:${avatarColor}">${initials}</div>
      <div class="cvai-cand-name">${escHtml(name)}</div>
      ${candIdLine ? `<div class="cvai-cand-id">${candIdLine}</div>` : ''}
      ${isLive ? `<div class="cvai-scraped-badge">🔗 Detected from JobDiva${sc?.id ? ' · #' + sc.id : ''}</div>` : ''}
      ${score ? `<div class="cvai-cand-score-row">
        <div class="cvai-cand-score-ring ${scoreClass}">${score}</div>
        <div class="cvai-cand-score-label">Fit Score</div>
      </div>` : ''}
      ${inference ? `<div class="cvai-cand-inference">✓ ${escHtml(inference)}</div>` : ''}
    </div>
    ${bottomSection}`;
  }

  // Profile view for a dummy candidate clicked from the Job tab
  function renderDummyCandProfile(dc) {
    const scoreClass  = dc.score >= 90 ? '' : dc.score >= 75 ? 'mid' : 'low';
    const colors      = ['#6C47FF','#3B82F6','#8B5CF6','#EC4899','#F59E0B','#10B981'];
    const avatarColor = colors[dc.idx % colors.length];
    const initials    = dc.name.split(' ').map(x => x[0]).join('').slice(0, 2);
    const hasRealId   = !!dc.candId;

    const viewJobBtn = S.activeJobId
      ? `<button class="cvai-btn cvai-btn-secondary" data-cvai="switchTab" data-a1="job" style="margin-top:10px;width:100%">
           💼 View Job
         </button>`
      : '';

    // Use a dummy sentinel ID of -2 for feedback state storage
    const feedbackState = S.activeDummyCand._feedbackGiven;
    const feedbackHTML = feedbackState === undefined || feedbackState === null
      ? `<div class="cvai-feedback-title">Is this a good match?</div>
         <div class="cvai-feedback-btns">
           <button class="cvai-fb-btn cvai-fb-btn-yes" data-cvai="dummyFeedback" data-a1="yes">👍 Good Match</button>
           <button class="cvai-fb-btn cvai-fb-btn-no"  data-cvai="dummyFeedback" data-a1="no">👎 Not a Match</button>
         </div>`
      : `<div class="cvai-fb-done">${feedbackState === 'yes' ? '✅ Marked as good match' : '❌ Marked as not a match'} &nbsp;— thank you!</div>`;

    return `<div class="cvai-cand-card">
      <div class="cvai-cand-avatar-lg" style="background:${avatarColor}">${initials}</div>
      <div class="cvai-cand-name">${escHtml(dc.name)}</div>
      <div class="cvai-cand-id">${hasRealId ? `#${dc.candId} · ` : ''}${escHtml(dc.role)}</div>
      ${hasRealId ? `<div class="cvai-scraped-badge">🔗 From JobDiva · #${dc.candId}</div>` : '<div class="cvai-scraped-badge">⚡ Nova suggested match</div>'}
      <div class="cvai-cand-score-row">
        <div class="cvai-cand-score-ring ${scoreClass}">${dc.score}</div>
        <div class="cvai-cand-score-label">Fit Score</div>
      </div>
      <div class="cvai-cand-inference">✓ ${escHtml(dc.inference)}</div>
    </div>
    <div class="cvai-feedback-section">
      ${feedbackHTML}
      ${viewJobBtn}
    </div>`;
  }

  // ── ACTIONS ───────────────────────────────────────────────
  function viewCandidate(id) {
    const n = S.notifications.find(x => x.id === id);
    if (!n) return;
    n.seen = true;
    // Dismiss from timeline — recruiter has actioned this card, next highest card floats up
    n.dismissed = true;
    updateBadge();
    S.activeCandId = id;
    S.activeTab    = 'candidate';
    S.view         = 'candidate';
    // Scrape current page if it's a candidate page; otherwise clear scrape cache
    const pageParam = window.location.href.match(/[?#&]_page=([a-z]+)/i)?.[1]?.toLowerCase();
    if (pageParam !== 'candidateinfo') S.scrapedCand = null;
    renderContent();
    track('nova_view_profile_clicked', { candidate_id: n.candidateId, job_id: n.jobId });

    // Open candidate page in JobDiva in a new tab.
    const numericCandId = n.candidateId.replace('C-', '');
    const jdCandUrl = `https://app.jobdiva.com/jobdiva/securedaction?_page=candidateinfo&id=${numericCandId}`;
    try { window.open(jdCandUrl, '_blank'); } catch (_) {}
  }

  function viewJob(jid) {
    S.activeJobId = jid;
    S.activeTab   = 'job';
    S.view        = 'job';
    // Scrape current page if it's a job page; otherwise clear scrape cache
    const pageParam = window.location.href.match(/[?#&]_page=([a-z]+)/i)?.[1]?.toLowerCase();
    if (pageParam !== 'jobinfo') S.scrapedJob = null;
    renderContent();
    track('nova_view_job_clicked', { job_id: jid });

    // Open the job order page in JobDiva in a new tab.
    const numericJobId = jid.replace('J-', '');
    const jdJobUrl = `https://app.jobdiva.com/jobdiva/securedaction?_page=jobinfo&id=${numericJobId}`;
    try { window.open(jdJobUrl, '_blank'); } catch (_) {}
  }

  function viewDummyCand(idx) {
    const c = S.jobCandidates[idx];
    if (!c) return;
    S.activeDummyCand = c;
    S.activeCandId = -2; // sentinel for "dummy candidate from job tab"
    S.activeTab    = 'candidate';
    S.view         = 'candidate';
    // Clear any previous candidate scrape since this is a job-tab dummy
    S.scrapedCand  = null;
    renderContent();
    track('nova_dummy_profile_clicked', { name: c.name, candId: c.candId || 'unknown' });

    // If we have a real JobDiva candidate ID, open their page in a new tab
    if (c.candId) {
      const jdUrl = `https://app.jobdiva.com/jobdiva/securedaction?_page=candidateinfo&id=${c.candId}`;
      try { window.open(jdUrl, '_blank'); } catch (_) {}
    }
  }

  function submitFeedback(id, isPositive) {
    const n = S.notifications.find(x => x.id === id);
    if (!n) return;
    n.feedbackGiven = isPositive;
    track('nova_feedback_submitted', {
      candidate_id: n.candidateId,
      job_id: n.jobId,
      feedback: isPositive ? 'positive' : 'negative',
    });
    showToast(
      isPositive ? '👍 Feedback sent' : '👎 Feedback sent',
      `Marked ${n.name} as ${isPositive ? 'a good match' : 'not a match'}.`,
      null, null
    );
    renderContent();
  }

  function submitDummyFeedback(val) {
    if (!S.activeDummyCand) return;
    S.activeDummyCand._feedbackGiven = val;
    track('nova_dummy_feedback', { name: S.activeDummyCand.name, feedback: val });
    showToast(
      val === 'yes' ? '👍 Feedback sent' : '👎 Feedback sent',
      `Marked ${S.activeDummyCand.name} as ${val === 'yes' ? 'a good match' : 'not a match'}.`,
      null, null
    );
    renderContent();
  }

  function handleRefresh() {
    showToast('↻ Synced', 'Candidate data refreshed from ConverzAI.', null, null);
    detectContext();
    renderContent();
  }

  // ── BADGE ─────────────────────────────────────────────────
  function updateBadge() {
    const unseen = S.notifications.filter(n => !n.seen && !n.dismissed).length;
    const badge = document.getElementById('cvai-fab-badge');
    if (!badge) return;
    badge.textContent = unseen;
    badge.classList.toggle('show', unseen > 0);
  }

  // ── MODAL ─────────────────────────────────────────────────
  function showModal(title, body, onConfirm) {
    S.pendingConfirm = onConfirm;
    document.getElementById('cvai-modal-title').textContent = title;
    document.getElementById('cvai-modal-body').textContent  = body;
    document.getElementById('cvai-modal').classList.add('open');
  }
  function closeModal() {
    S.pendingConfirm = null;
    document.getElementById('cvai-modal').classList.remove('open');
  }
  function fireConfirm() {
    const cb = S.pendingConfirm;
    closeModal();
    if (cb) cb();
  }

  // ── TOAST ─────────────────────────────────────────────────
  let toastTimer = null;
  function showToast(title, body, actionLabel, onAction) {
    S.pendingToastAction = onAction;
    document.getElementById('cvai-toast-title').textContent = title;
    document.getElementById('cvai-toast-body').textContent  = body;
    const btn = document.getElementById('cvai-toast-action-btn');
    if (actionLabel && onAction) { btn.textContent = actionLabel; btn.style.display = ''; }
    else btn.style.display = 'none';
    const t = document.getElementById('cvai-toast');
    t.classList.remove('hide');
    t.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 5000);
    // OS notification
    try {
      chrome.runtime.sendMessage({ type: 'SHOW_NOTIFICATION', title, body, actionLabel: actionLabel || '' });
    } catch (_) {}
  }
  function hideToast() {
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    const t = document.getElementById('cvai-toast');
    t.classList.remove('show');
    t.classList.add('hide');
    setTimeout(() => t.classList.remove('hide'), 320);
  }
  function fireToastAction() {
    const cb = S.pendingToastAction;
    hideToast();
    if (cb) cb();
  }

  // ── PROACTIVE TOAST ───────────────────────────────────────
  function scheduleProactiveToast() {
    setTimeout(() => {
      const top = S.notifications.find(n => !n.seen && !n.dismissed);
      if (top) {
        showToast(
          `⚡ New match: ${top.name}`,
          `Fit score ${top.score}% · ${top.inference} · ${top.jobId}`,
          'View Profile',
          () => { openPanel(); viewCandidate(top.id); }
        );
      }
    }, 3000);
    track('nova_notification_received', { count: S.notifications.length });
  }

  // ── CLOCK ─────────────────────────────────────────────────
  function startClock() {
    function tick() {
      const el = document.getElementById('cvai-footer-time');
      if (el) el.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    tick();
    setInterval(tick, 30000);
  }

  // ── SPA OBSERVER ──────────────────────────────────────────
  function initSPAObserver() {
    let last = window.location.href;
    new MutationObserver(() => {
      if (window.location.href !== last) {
        last = window.location.href;
        detectContext();
      }
    }).observe(document.body, { childList: true, subtree: true });
    window.addEventListener('hashchange', detectContext);
    window.addEventListener('popstate',   detectContext);
  }

  // ── BACKGROUND MESSAGE LISTENER ───────────────────────────
  function initBgListener() {
    try {
      chrome.runtime.onMessage.addListener((msg) => {
        if (msg.type === 'OPEN_PANEL' && !S.panelOpen) openPanel();
      });
    } catch (_) {}
  }

  // ── INIT ──────────────────────────────────────────────────
  function init() {
    injectStyles();
    injectHTML();
    initEvents();
    initSPAObserver();
    initBgListener();
    initAuth();
    track('nova_extension_loaded', { page_url: window.location.hostname });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
