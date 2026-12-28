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

// ── Update sort arrow indicators ──
function updateSortArrows(table, col, asc) {
  table.querySelectorAll('thead th').forEach(function(th) {
    th.classList.remove('sort-asc', 'sort-desc');
  });
  var th = table.querySelectorAll('thead th')[col];
  if (th) th.classList.add(asc ? 'sort-asc' : 'sort-desc');
}

// ── Compare two cell values as dates, amounts ($1.9M, $937K) or text ──
function parseAmount(s) {
  var m = /^(-?)\$?(-?[\d,]*\.?\d+)([KMB]?)$/.exec(s);
  if (!m) return NaN;
  return parseFloat(m[1] + m[2].replace(/,/g, '')) * ({ K: 1e3, M: 1e6, B: 1e9 }[m[3]] || 1);
}
function compareCells(a, b) {
  var an = parseAmount(a), bn = parseAmount(b);
  return !isNaN(an) && !isNaN(bn) ? an - bn : a.localeCompare(b);
}

// ── Client-side sorting (simple tables without detail rows) ──
function sortTable(bodyId, col) {
  var tbody = document.getElementById(bodyId);
  var rows = Array.from(tbody.querySelectorAll('tr'));
  var key = bodyId + col;
  sd[key] = !sd[key];
  rows.sort(function(a, b) {
    if (!a.cells[col] || !b.cells[col]) return 0;
    var av = a.cells[col].textContent.trim(), bv = b.cells[col].textContent.trim();
    return sd[key] ? compareCells(av, bv) : compareCells(bv, av);
  });
  rows.forEach(function(r) { tbody.appendChild(r); });
  updateSortArrows(tbody.closest('table'), col, sd[key]);
}

// ── Solicitations sort (handles paired data+detail rows) ──
function sortSolTable(col) {
  var tbody = document.getElementById('solBody');
  var allRows = Array.from(tbody.querySelectorAll('tr'));
  var key = 'sol' + col;
  sd[key] = !sd[key];

  // Group rows into pairs: [dataRow, detailRow]
  var pairs = [];
  for (var i = 0; i < allRows.length; i++) {
    if (allRows[i].classList.contains('sol-row')) {
      pairs.push([allRows[i], allRows[i + 1] || null]);
      i++; // skip the detail row
    }
  }

  pairs.sort(function(a, b) {
    var rowA = a[0], rowB = b[0];
    if (!rowA.cells[col] || !rowB.cells[col]) return 0;
    var av = rowA.cells[col].textContent.trim(), bv = rowB.cells[col].textContent.trim();
    return sd[key] ? compareCells(av, bv) : compareCells(bv, av);
  });

  pairs.forEach(function(pair) {
    tbody.appendChild(pair[0]);
    if (pair[1]) tbody.appendChild(pair[1]);
  });

  updateSortArrows(tbody.closest('table'), col, sd[key]);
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
