// ── Tab switching ──
function switchTab(name, btn) {
  document.querySelectorAll('.tab-panel').forEach(function(p) { p.classList.remove('active'); });
  // Only reset top-level tab buttons (not analytics sub-nav)
  document.querySelectorAll('.tabs > .tab-btn').forEach(function(b) { b.classList.remove('active'); });
  document.getElementById('tab-' + name).classList.add('active');
  btn.classList.add('active');
  if (name === 'analytics' && !analyticsLoaded) { analyticsLoaded = true; loadAllAnalytics(); }
}

// ── Client-side filtering ──
function filterTable(inputId, bodyId, countId) {
  var q = document.getElementById(inputId).value.toLowerCase();
  var rows = document.querySelectorAll('#' + bodyId + ' tr');
  var n = 0;
  rows.forEach(function(r) { var show = !q || r.textContent.toLowerCase().includes(q); r.classList.toggle('hidden', !show); if (show) n++; });
  document.getElementById(countId).textContent = n + ' records shown';
}

// ── Client-side sorting ──
function sortTable(bodyId, col) {
  var tbody = document.getElementById(bodyId);
  var rows = Array.from(tbody.querySelectorAll('tr'));
  var key = bodyId + col;
  sd[key] = !sd[key];
  rows.sort(function(a, b) {
    var av = a.cells[col].textContent.trim(), bv = b.cells[col].textContent.trim();
    var an = parseFloat(av.replace(/[$MKBd,]/g, '')), bn = parseFloat(bv.replace(/[$MKBd,]/g, ''));
    if (!isNaN(an) && !isNaN(bn)) return sd[key] ? an - bn : bn - an;
    return sd[key] ? av.localeCompare(bv) : bv.localeCompare(av);
  });
  rows.forEach(function(r) { tbody.appendChild(r); });
}

// ── Refresh data ──
async function triggerRefresh() {
  var btn = document.getElementById('refreshBtn');
  btn.disabled = true;
  btn.textContent = 'Refreshing...';
  btn.style.opacity = '0.5';
  try {
    var resp = await fetch(API + '/api/ingest', { method: 'POST' });
    var d = await resp.json();
    if (d.ok) {
      btn.textContent = 'Done! Reloading...';
      // Reload all data
      loadContracts(1);
      loadSolicitations();
      loadVendorAnalysis();
      loadTrends();
      loadPowerPlatform();
      loadMeta();
      if (analyticsLoaded) loadAllAnalytics();
      setTimeout(function() { btn.textContent = 'Refresh Data'; btn.disabled = false; btn.style.opacity = '1'; }, 3000);
    } else {
      btn.textContent = 'Error: ' + (d.error || 'unknown').substring(0, 30);
      setTimeout(function() { btn.textContent = 'Refresh Data'; btn.disabled = false; btn.style.opacity = '1'; }, 5000);
    }
  } catch (e) {
    btn.textContent = 'Failed — use scripts instead';
    setTimeout(function() { btn.textContent = 'Refresh Data'; btn.disabled = false; btn.style.opacity = '1'; }, 5000);
  }
}

// ── Load metadata ──
async function loadMeta() {
  try {
    var resp = await fetch(API + '/api/meta');
    var d = await resp.json();
    if (d.generated_at) {
      var dt = new Date(d.generated_at);
      document.getElementById('lastUpdated').textContent = 'Last refresh: ' + dt.toLocaleString();
    }
  } catch (e) { /* ignore meta failures */ }
}
