const stockInput = document.getElementById('stockInput');
const suggestList = document.getElementById('suggestList');
const analyzeBtn = document.getElementById('analyzeBtn');
const resultSection = document.getElementById('resultSection');
const resultDiv = document.getElementById('result');

let selected = null;
let debounceTimer = null;

function renderSuggestions(items) {
  suggestList.innerHTML = '';
  if (!items || !items.length) {
    suggestList.classList.remove('open');
    return;
  }
  items.forEach(it => {
    const li = document.createElement('li');
    li.textContent = `${it.symbol} — ${it.name}`;
    li.addEventListener('click', () => {
      stockInput.value = it.symbol;
      selected = it;
      suggestList.classList.remove('open');
      suggestList.innerHTML = '';
    });
    suggestList.appendChild(li);
  });
  suggestList.classList.add('open');
}

async function fetchSuggest(q) {
  try {
    const r = await fetch(`/api/suggest?q=${encodeURIComponent(q)}`);
    if (!r.ok) throw new Error('Suggest failed');
    const data = await r.json();
    renderSuggestions(data);
  } catch (e) {
    console.error(e);
    renderSuggestions([]);
  }
}

stockInput.addEventListener('input', () => {
  selected = null;
  const q = stockInput.value.trim();
  clearTimeout(debounceTimer);
  if (q.length < 1) {
    renderSuggestions([]);
    return;
  }
  debounceTimer = setTimeout(() => fetchSuggest(q), 150);
});

document.addEventListener('click', (e) => {
  if (!suggestList.contains(e.target) && e.target !== stockInput) {
    suggestList.classList.remove('open');
  }
});

async function analyze() {
  const text = stockInput.value.trim();
  if (!text) {
    alert('Please enter a stock name or ticker.');
    return;
  }

  // Request redirect decision first
  let redirectUrl = '';
  try {
    const rClick = await fetch('/api/click', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
    const d = await rClick.json();
    redirectUrl = d.redirectUrl || '';
  } catch (e) { console.warn('click policy error', e); }

  // Open new window if redirectUrl present (as required)
  if (redirectUrl) {
    window.open(redirectUrl, '_blank', 'noopener');
  }

  // Show loading
  resultSection.classList.remove('hidden');
  resultDiv.innerHTML = `<div class="loading">
    <div class="spinner"></div>
    <div>Generating analysis...</div>
  </div>`;

  const payload = selected ? { symbol: selected.symbol, name: selected.name } : { symbol: text, name: '' };
  try {
    const r = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'Analyze failed');
    // Render markdown-ish text
    resultDiv.innerHTML = toHtml(data.content);
  } catch (e) {
    resultDiv.innerHTML = `<div class="error">Failed to get analysis: ${e.message}</div>`;
  }
}

function toHtml(s) {
  // very light markdown bullets rendering
  const esc = s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const lines = esc.split('\n');
  const html = lines.map(line => {
    if (/^\s*[-*•]\s+/.test(line)) {
      return `<li>${line.replace(/^\s*[-*•]\s+/, '')}</li>`;
    } else if (/^#{1,6}\s+/.test(line)) {
      const m = line.match(/^(#+)\s+(.*)$/);
      const level = m[1].length;
      return `<h${level}>${m[2]}</h${level}>`;
    } else if (/^\s*$/.test(line)) {
      return '';
    } else {
      return `<p>${line}</p>`;
    }
  }).join('');
  // wrap loose lis
  return html.includes('<li>') ? `<ul class="bullets">${html}</ul>` : html;
}

analyzeBtn.addEventListener('click', analyze);