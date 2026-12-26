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

// ── Reload the latest stored data ──
// New data is pulled by the daily GitHub Action, which holds the ingest key.
async function triggerRefresh() {
  var btn = document.getElementById('refreshBtn');
  btn.disabled = true;
  btn.textContent = 'Reloading...';
  await Promise.all([loadContracts(1), loadSolicitations(), loadVendorAnalysis(), loadTrends(), loadPowerPlatform(), loadMeta()]);
  if (analyticsLoaded) loadAllAnalytics();
  btn.textContent = 'Reload Data';
  btn.disabled = false;
}

// ── Load metadata ──
async function loadMeta() {
  try {
    var resp = await fetch(API + '/api/meta');
    var d = await resp.json();
    var names = { usaspending: 'Contracts', sam_gov: 'Solicitations' };
    var stale = false;
    var parts = (d.sources || []).map(function(s) {
      var dt = new Date(s.last_run_at.replace(' ', 'T') + 'Z');
      if (Date.now() - dt.getTime() > 3 * 86400000) stale = true;
      return (names[s.source] || s.source) + ' updated ' + dt.toLocaleDateString();
    });
    var el = document.getElementById('lastUpdated');
    el.textContent = (stale ? 'Data is out of date. ' : '') + parts.join(' · ');
    el.style.color = stale ? '#fbbf24' : '';
  } catch (e) { /* ignore meta failures */ }
}
