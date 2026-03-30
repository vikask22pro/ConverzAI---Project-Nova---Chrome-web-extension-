// ============================================================
// ConverzAI Nova — background.js (Service Worker)
// Handles OS-level Chrome notifications
// ============================================================

chrome.runtime.onInstalled.addListener(() => {
  console.log('[Nova] Extension installed / updated.');
});

// Listen for messages from content.js
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'SHOW_NOTIFICATION') {
    const notifId = 'nova-' + Date.now();
    chrome.notifications.create(notifId, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title: msg.title || 'ConverzAI Nova',
      message: msg.body || '',
      priority: 2,
      buttons: msg.actionLabel ? [{ title: msg.actionLabel }] : [],
    });
    sendResponse({ ok: true, id: notifId });
  }

  if (msg.type === 'TELEMETRY') {
    // PostHog stub — in production, forward to analytics endpoint
    console.log('[Nova][Telemetry]', msg.event, msg.properties);
    sendResponse({ ok: true });
  }
});

// When recruiter clicks the OS notification, open the panel
chrome.notifications.onClicked.addListener((notifId) => {
  if (!notifId.startsWith('nova-')) return;
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs[0]) {
      chrome.tabs.sendMessage(tabs[0].id, { type: 'OPEN_PANEL' });
    }
  });
});

chrome.notifications.onButtonClicked.addListener((notifId, btnIdx) => {
  if (!notifId.startsWith('nova-')) return;
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs[0]) {
      chrome.tabs.sendMessage(tabs[0].id, { type: 'OPEN_PANEL' });
    }
  });
});
