const DEFAULT_API_URL = 'https://candex-backend.onrender.com/api/v1';

const loginBox = document.getElementById('loginBox');
const actionBox = document.getElementById('actionBox');
const statusEl = document.getElementById('status');
const userBadge = document.getElementById('userBadge');
const apiUrlInput = document.getElementById('apiUrl');

function setStatus(msg, ok = true) {
  statusEl.textContent = msg;
  statusEl.className = ok ? 'ok' : 'err';
}

async function getConfig() {
  const cfg = await chrome.storage.local.get(['jh_token', 'jh_user', 'jh_api_url']);
  return {
    jh_token: cfg.jh_token || '',
    jh_user: cfg.jh_user || null,
    jh_api_url: (cfg.jh_api_url || DEFAULT_API_URL).replace(/\/+$/, ''),
  };
}

async function parseJsonSafe(resp) {
  const text = await resp.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Server returned HTTP ${resp.status}. Backend may be waking up — retry in a few seconds.`);
  }
}

async function renderAuth() {
  const { jh_token, jh_user, jh_api_url } = await getConfig();
  apiUrlInput.value = jh_api_url || DEFAULT_API_URL;
  if (jh_token && jh_user) {
    loginBox.style.display = 'none';
    actionBox.style.display = 'block';
    userBadge.textContent = `Signed in as ${jh_user.name} (${jh_user.email})`;
  } else {
    loginBox.style.display = 'block';
    actionBox.style.display = 'none';
  }
}

document.getElementById('loginBtn').addEventListener('click', async () => {
  const apiUrl = (apiUrlInput.value.trim() || DEFAULT_API_URL).replace(/\/+$/, '');
  const email = document.getElementById('email').value.trim();
  const password = document.getElementById('password').value;

  if (!email || !password) {
    return setStatus('Please enter email and password.', false);
  }

  try {
    setStatus('Signing in...', true);
    const resp = await fetch(`${apiUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await parseJsonSafe(resp);
    if (!resp.ok) throw new Error(data.message || 'Login failed');

    await chrome.storage.local.set({
      jh_token: data.accessToken,
      jh_user: data.user,
      jh_api_url: apiUrl,
    });
    setStatus('Signed in!', true);
    renderAuth();
  } catch (err) {
    setStatus(err.message || 'Login failed', false);
  }
});

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await chrome.storage.local.remove(['jh_token', 'jh_user']);
  setStatus('Signed out', true);
  renderAuth();
});

function scrapeCurrentJobTab() {
  const pick = (selectors) => {
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.innerText && el.innerText.trim()) return el.innerText.trim();
    }
    return '';
  };

  const title =
    pick([
      'h1.t-24',
      '.job-details-jobs-unified-top-card__job-title h1',
      '.styles_jd-header-title__rZwM1',
      'h1[data-testid="jobsearch-JobInfoHeader-title"]',
      'h1',
    ]) || document.title;

  const company =
    pick([
      '.job-details-jobs-unified-top-card__company-name a',
      '.job-details-jobs-unified-top-card__company-name',
      '.styles_jd-header-comp-name__MvqAI a',
      '[data-company-name="true"]',
    ]) || location.hostname;

  const loc =
    pick([
      '.job-details-jobs-unified-top-card__primary-description-container',
      '.styles_jhc__loc___Du2H',
      '[data-testid="inlineHeader-companyLocation"]',
    ]) || 'Remote / See JD';

  const description =
    pick([
      '.jobs-description__content',
      '.styles_JDC__dang-inner-html__h0K4t',
      '#jobDescriptionText',
      'main',
    ]) || document.body.innerText.slice(0, 10000);

  return {
    title: title.slice(0, 140),
    company: company.slice(0, 100),
    location: loc.slice(0, 100),
    applyUrl: location.href,
    sourceName: `ext_${location.hostname.replace(/^www\./, '')}`,
    rawDescription: description.slice(0, 12000),
  };
}

async function getActiveHttpTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id || !tab.url || !/^https?:\/\//i.test(tab.url)) {
    throw new Error('Open a LinkedIn, Naukri, Indeed, or company career webpage first.');
  }
  return tab;
}

document.getElementById('importBtn').addEventListener('click', async () => {
  const { jh_token, jh_api_url } = await getConfig();
  if (!jh_token) return setStatus('Please sign in first.', false);

  try {
    const tab = await getActiveHttpTab();
    setStatus('Reading job page & analyzing with AI...', true);
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: scrapeCurrentJobTab,
    });

    const resp = await fetch(`${jh_api_url}/jobs/import-manual`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jh_token}`,
      },
      body: JSON.stringify(result),
    });
    const data = await parseJsonSafe(resp);
    if (!resp.ok) throw new Error(data.message || 'Import failed');

    setStatus(
      `Imported "${data.match?.jobId?.title || result.title}" — ${data.match?.matchScore ?? 0}% Match!`,
      true
    );
  } catch (err) {
    setStatus(err.message || 'Import failed', false);
  }
});

function autofillPageInputs(profile) {
  const setVal = (selectors, val) => {
    if (!val) return 0;
    let filled = 0;
    for (const sel of selectors) {
      document.querySelectorAll(sel).forEach((el) => {
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          if (!el.value) {
            el.value = val;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            filled += 1;
          }
        }
      });
    }
    return filled;
  };

  let count = 0;
  count += setVal(['input[name*="name" i]', 'input[autocomplete="name"]'], profile.fullName);
  count += setVal(['input[type="email"]', 'input[name*="email" i]'], profile.email);
  count += setVal(['input[type="tel"]', 'input[name*="phone" i]'], profile.phone);
  count += setVal(['input[name*="location" i]', 'input[name*="city" i]'], profile.location);
  const linkedin = (profile.links || []).find((l) => l.includes('linkedin.com'));
  count += setVal(['input[name*="linkedin" i]'], linkedin);
  return count;
}

document.getElementById('autofillBtn').addEventListener('click', async () => {
  const { jh_token, jh_api_url } = await getConfig();
  if (!jh_token) return setStatus('Please sign in first.', false);

  try {
    const tab = await getActiveHttpTab();
    const resp = await fetch(`${jh_api_url}/resumes/master`, {
      headers: { Authorization: `Bearer ${jh_token}` },
    });
    const data = await parseJsonSafe(resp);
    if (!resp.ok) throw new Error(data.message || 'Failed to load Master Resume');

    const defaultResume = (data.resumes || []).find((r) => r.isDefault) || data.resumes?.[0];
    if (!defaultResume?.parsedProfile) {
      throw new Error('Upload a Master Resume first in Candex.');
    }

    const [{ result: filledCount }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: autofillPageInputs,
      args: [defaultResume.parsedProfile],
    });

    setStatus(`Auto-filled ${filledCount} form field(s) from your Master Resume!`, true);
  } catch (err) {
    setStatus(err.message || 'Auto-fill failed', false);
  }
});

renderAuth();
