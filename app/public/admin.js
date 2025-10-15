let token = localStorage.getItem('admintok') || '';

function show(id, yes) {
  const el = document.getElementById(id);
  if (yes) el.classList.remove('hidden'); else el.classList.add('hidden');
}

async function init() {
  if (token) {
    try {
      await loadConfig();
      show('loginSection', false);
      show('configSection', true);
      return;
    } catch {}
  }
  show('loginSection', true);
  show('configSection', false);
}

async function loadConfig() {
  const r = await fetch('/api/admin/config', {
    headers: { 'Authorization': `Bearer ${token}` }
  });
  if (!r.ok) throw new Error('auth');
  const cfg = await r.json();
  document.getElementById('platform').value = cfg.links.platform || 'whatsapp';
  document.getElementById('oldLink').value = cfg.links.oldLink || '';
  document.getElementById('newLink').value = cfg.links.newLink || '';
  document.getElementById('rotation').checked = !!cfg.rotation.enabled;

  document.getElementById('baseURL').value = cfg.openai.baseURL || '';
  document.getElementById('model').value = cfg.openai.model || '';
  document.getElementById('timeoutMs').value = cfg.network.timeoutMs || 30000;
}

document.getElementById('loginBtn').addEventListener('click', async () => {
  const username = document.getElementById('username').value.trim();
  const password = document.getElementById('password').value;
  const msg = document.getElementById('loginMsg');
  msg.textContent = '';
  try {
    const r = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'Login failed');
    token = data.token;
    localStorage.setItem('admintok', token);
    await loadConfig();
    show('loginSection', false);
    show('configSection', true);
  } catch (e) {
    msg.textContent = e.message;
  }
});

document.getElementById('saveLinks').addEventListener('click', async () => {
  const payload = {
    platform: document.getElementById('platform').value,
    oldLink: document.getElementById('oldLink').value.trim(),
    newLink: document.getElementById('newLink').value.trim(),
    enabled: document.getElementById('rotation').checked
  };
  const r = await fetch('/api/admin/links', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
    body: JSON.stringify(payload)
  });
  if (r.ok) alert('Saved'); else alert('Save failed');
});

document.getElementById('saveOpenAI').addEventListener('click', async () => {
  const payload = {
    apiKey: document.getElementById('apiKey').value.trim(),
    baseURL: document.getElementById('baseURL').value.trim(),
    model: document.getElementById('model').value.trim(),
    httpProxy: document.getElementById('httpProxy').value.trim(),
    timeoutMs: Number(document.getElementById('timeoutMs').value)
  };
  const r = await fetch('/api/admin/openai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
    body: JSON.stringify(payload)
  });
  if (r.ok) alert('Saved'); else alert('Save failed');
});

document.getElementById('changePwd').addEventListener('click', async () => {
  const oldPassword = document.getElementById('oldPwd').value;
  const newPassword = document.getElementById('newPwd').value;
  const r = await fetch('/api/admin/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
    body: JSON.stringify({ oldPassword, newPassword })
  });
  if (r.ok) {
    alert('Password changed, please re-login.');
    localStorage.removeItem('admintok');
    location.reload();
  } else {
    const data = await r.json().catch(() => ({}));
    alert(data.error || 'Failed');
  }
});

init();