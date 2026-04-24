async function getActiveTabId() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

async function extractFromActiveTab() {
  const output = document.getElementById('output');
  const meta = document.getElementById('meta');
  const errorBox = document.getElementById('error');
  output.value = '';
  meta.textContent = '';
  errorBox.hidden = true;

  try {
    const tabId = await getActiveTabId();
    if (!tabId) throw new Error('No active tab');

    const response = await chrome.tabs.sendMessage(tabId, { type: 'HTML_TO_LLM_EXTRACT' });
    if (!response || !response.ok) throw new Error(response?.error || 'Content script not available on this page');

    const { result } = response;
    output.value = result.markdown;
    const stats = `URL: ${result.url}  —  Markdown: ${result.stats.markdownLength.toLocaleString()} chars  —  HTML: ${result.stats.htmlLength.toLocaleString()} chars`;
    meta.textContent = stats;
  } catch (err) {
    errorBox.hidden = false;
    errorBox.textContent = String(err.message || err);
  }
}

async function copyOutput() {
  const output = document.getElementById('output');
  if (!output.value) return;
  try {
    await navigator.clipboard.writeText(output.value);
    const btn = document.getElementById('copyBtn');
    const old = btn.textContent;
    btn.textContent = 'Copied!';
    setTimeout(() => { btn.textContent = old; }, 1200);
  } catch (err) {
    // Fallback: select and let user copy
    output.select();
    document.execCommand('copy');
  }
}

function setup() {
  document.getElementById('extractBtn').addEventListener('click', extractFromActiveTab);
  document.getElementById('copyBtn').addEventListener('click', copyOutput);
  // Auto-extract on open for convenience
  extractFromActiveTab();
}

document.addEventListener('DOMContentLoaded', setup);
