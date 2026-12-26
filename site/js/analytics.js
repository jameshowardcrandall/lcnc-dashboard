// ── Analytics sub-navigation ──
function showAnalyticsSection(name, btn) {
  document.querySelectorAll('.analytics-section').forEach(function(s) { s.classList.add('hidden'); });
  document.getElementById('sec-' + name).classList.remove('hidden');
  btn.parentElement.querySelectorAll('.tab-btn').forEach(function(b) { b.classList.remove('active'); });
  btn.classList.add('active');
  if (!analyticsLoaded) { analyticsLoaded = true; loadAllAnalytics(); }
}

async function loadAllAnalytics() {
  loadCompetitiveMatrix();
  loadVelocity();
  loadIncumbents();
  loadSetAside();
  loadGeo();
  loadNaics();
  loadAgencyProfiles();
}

// ── Competitive Matrix ──
async function loadCompetitiveMatrix() {
  try {
    var resp = await fetch(API + '/api/competitive-matrix');
    var d = await resp.json();
    // Main table
    var html = '<table style="width:100%;"><thead><tr><th style="text-align:left;padding:6px;">Platform</th><th style="text-align:right;padding:6px;">Spend</th><th style="text-align:center;padding:6px;">Wins</th><th style="text-align:right;padding:6px;">Avg Deal</th><th style="text-align:center;padding:6px;">Agencies</th><th style="text-align:center;padding:6px;">Vendors</th><th style="text-align:right;padding:6px;">Share</th></tr></thead><tbody>';
    var totalSpend = d.platforms.reduce(function(s, r) { return s + r.total_spend; }, 0);
    for (var pi = 0; pi < d.platforms.length; pi++) {
      var p = d.platforms[pi];
      var share = totalSpend > 0 ? (p.total_spend / totalSpend * 100).toFixed(1) : '0';
      html += '<tr style="border-bottom:1px solid #1e2535;">' +
        '<td style="padding:6px;"><span class="tag ' + tagClass(p.platform) + '">' + esc(p.platform) + '</span></td>' +
        '<td style="padding:6px;text-align:right;color:#34d399;font-weight:600;">' + fmtAmount(p.total_spend) + '</td>' +
        '<td style="padding:6px;text-align:center;color:#94a3b8;">' + p.wins + '</td>' +
        '<td style="padding:6px;text-align:right;color:#94a3b8;">' + fmtAmount(p.avg_deal) + '</td>' +
        '<td style="padding:6px;text-align:center;color:#94a3b8;">' + p.agency_count + '</td>' +
        '<td style="padding:6px;text-align:center;color:#94a3b8;">' + p.vendor_count + '</td>' +
        '<td style="padding:6px;text-align:right;color:#60a5fa;">' + share + '%</td></tr>';
    }
    html += '</tbody></table>';
    document.getElementById('matrixTable').innerHTML = html;

    // Multi-platform agencies
    var oHtml = '';
    var mpEntries = Object.entries(d.multi_platform_agencies).sort(function(a, b) { return b[1].length - a[1].length; });
    for (var mi = 0; mi < Math.min(mpEntries.length, 15); mi++) {
      var agency = mpEntries[mi][0], platforms = mpEntries[mi][1];
      oHtml += '<div style="margin-bottom:8px;"><div style="color:#e2e8f0;font-size:0.78rem;margin-bottom:4px;max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(agency) + '">' + esc(agency) + '</div><div style="display:flex;gap:4px;flex-wrap:wrap;">';
      for (var pli = 0; pli < platforms.length; pli++) oHtml += '<span class="tag ' + tagClass(platforms[pli]) + '" style="font-size:0.6rem;padding:1px 5px;">' + esc(platforms[pli]) + '</span>';
      oHtml += '</div></div>';
    }
    document.getElementById('overlapContent').innerHTML = oHtml || '<span style="color:#475569;">No multi-platform agencies</span>';

    // Top vendors per platform
    var vHtml = '';
    for (var vi = 0; vi < Math.min(d.platforms.length, 8); vi++) {
      var plat = d.platforms[vi];
      vHtml += '<div style="margin-bottom:10px;"><span class="tag ' + tagClass(plat.platform) + '">' + esc(plat.platform) + '</span>';
      var topVendors = (plat.top_vendors || []).slice(0, 3);
      for (var vj = 0; vj < topVendors.length; vj++) {
        var v = topVendors[vj];
        vHtml += '<div style="display:flex;justify-content:space-between;padding:2px 0;margin-left:8px;"><span style="color:#94a3b8;font-size:0.72rem;">' + esc(v.vendor).substring(0, 30) + '</span><span style="color:#34d399;font-size:0.72rem;">' + fmtAmount(v.amount) + '</span></div>';
      }
      vHtml += '</div>';
    }
    document.getElementById('matrixVendors').innerHTML = vHtml;
  } catch (e) { console.error('Competitive matrix error:', e); }
}

// ── Velocity & Momentum ──
async function loadVelocity() {
  try {
    var resp = await fetch(API + '/api/velocity');
    var d = await resp.json();
    var vel = d.velocity || [];
    var wd = d.window_days || 90;
    document.getElementById('momentumTitle').textContent = 'Platform Momentum: Last ' + wd + ' Days vs Prior ' + wd + ' Days';

    // Momentum chart
    var sorted = vel.slice().sort(function(a, b) { return b.momentum_pct - a.momentum_pct; });
    var top = sorted.slice(0, 10);
    if (chartInstances['momentumChart']) chartInstances['momentumChart'].destroy();
    chartInstances['momentumChart'] = new Chart(document.getElementById('momentumChart'), {
      type: 'bar',
      data: {
        labels: top.map(function(r) { return r.platform; }),
        datasets: [{
          label: 'Momentum %',
          data: top.map(function(r) { return r.momentum_pct; }),
          backgroundColor: top.map(function(r) { return r.momentum_pct >= 0 ? '#10b981' : '#ef4444'; }),
          borderRadius: 4,
        }]
      },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: function(ctx) { return (ctx.raw >= 0 ? '+' : '') + ctx.raw.toFixed(0) + '% momentum'; } } } }, scales: { x: { grid: { color: '#1e2535' }, ticks: { color: '#64748b', callback: function(v) { return v + '%'; } } }, y: { grid: { display: false }, ticks: { color: '#94a3b8', font: { size: 10 } } } } }
    });

    // Velocity table
    var html = '<table style="width:100%;"><thead><tr><th style="text-align:left;padding:6px;">Platform</th><th style="text-align:right;padding:6px;">Total Spend</th><th style="text-align:center;padding:6px;">Contracts</th><th style="text-align:right;padding:6px;">Per Month</th><th style="text-align:right;padding:6px;">Avg Deal</th><th style="text-align:right;padding:6px;">Last ' + wd + 'd</th><th style="text-align:right;padding:6px;">Prior ' + wd + 'd</th><th style="text-align:right;padding:6px;">Momentum</th></tr></thead><tbody>';
    for (var vi = 0; vi < vel.length; vi++) {
      var v = vel[vi];
      var mom = v.momentum_pct;
      var momColor = mom > 50 ? '#10b981' : mom > 0 ? '#fbbf24' : '#ef4444';
      var momStr = (mom >= 0 ? '+' : '') + mom.toFixed(0) + '%';
      html += '<tr style="border-bottom:1px solid #1e2535;">' +
        '<td style="padding:6px;"><span class="tag ' + tagClass(v.platform) + '">' + esc(v.platform) + '</span></td>' +
        '<td style="padding:6px;text-align:right;color:#34d399;">' + fmtAmount(v.total_spend) + '</td>' +
        '<td style="padding:6px;text-align:center;color:#94a3b8;">' + v.total_contracts + '</td>' +
        '<td style="padding:6px;text-align:right;color:#94a3b8;">' + v.contracts_per_month.toFixed(1) + '</td>' +
        '<td style="padding:6px;text-align:right;color:#94a3b8;">' + fmtAmount(v.avg_deal) + '</td>' +
        '<td style="padding:6px;text-align:right;color:#94a3b8;">' + fmtAmount(v.recent.spend) + '</td>' +
        '<td style="padding:6px;text-align:right;color:#64748b;">' + fmtAmount(v.prior.spend) + '</td>' +
        '<td style="padding:6px;text-align:right;font-weight:700;color:' + momColor + ';">' + momStr + '</td></tr>';
    }
    html += '</tbody></table>';
    document.getElementById('velocityTable').innerHTML = html;
  } catch (e) { console.error('Velocity error:', e); }
}

// ── Incumbent Analysis ──
async function loadIncumbents() {
  try {
    var resp = await fetch(API + '/api/incumbents');
    var d = await resp.json();
    document.getElementById('inc-total').textContent = d.summary.total_agencies;
    document.getElementById('inc-multi').textContent = d.summary.multi_vendor_count;
    document.getElementById('inc-single').textContent = d.summary.single_vendor_count;
    document.getElementById('inc-vulnerable').textContent = d.summary.vulnerable_count;

    var entries = Object.entries(d.incumbent_map).sort(function(a, b) { return b[1].total_spend - a[1].total_spend; });
    var html = '<table style="width:100%;"><thead><tr><th style="text-align:left;padding:6px;">Agency</th><th style="text-align:left;padding:6px;">Incumbent</th><th>Platform</th><th style="text-align:center;padding:6px;">Wins</th><th style="text-align:right;padding:6px;">Spend</th><th style="text-align:center;padding:6px;">Vendors</th><th style="text-align:center;padding:6px;">Status</th></tr></thead><tbody>';
    for (var ei = 0; ei < entries.length; ei++) {
      var agency = entries[ei][0], inc = entries[ei][1];
      var status = inc.vulnerable
        ? '<span style="color:#ef4444;font-weight:600;">Vulnerable</span>'
        : '<span style="color:#10b981;">Entrenched</span>';
      html += '<tr style="border-bottom:1px solid #1e2535;">' +
        '<td style="padding:6px;color:#94a3b8;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(agency) + '">' + esc(agency) + '</td>' +
        '<td style="padding:6px;color:#e2e8f0;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(inc.incumbent) + '">' + esc(inc.incumbent) + '</td>' +
        '<td style="padding:6px;"><span class="tag ' + tagClass(inc.platform) + '" style="font-size:0.65rem;">' + esc(inc.platform) + '</span></td>' +
        '<td style="padding:6px;text-align:center;color:#94a3b8;">' + inc.wins + '</td>' +
        '<td style="padding:6px;text-align:right;color:#34d399;">' + fmtAmount(inc.total_spend) + '</td>' +
        '<td style="padding:6px;text-align:center;color:#64748b;">' + inc.vendor_count + '</td>' +
        '<td style="padding:6px;text-align:center;">' + status + '</td></tr>';
    }
    html += '</tbody></table>';
    document.getElementById('incumbentTable').innerHTML = html;
  } catch (e) { console.error('Incumbents error:', e); }
}

// ── Set-Aside Analysis ──
async function loadSetAside() {
  try {
    var resp = await fetch(API + '/api/set-aside');
    var d = await resp.json();
    var types = d.set_aside_types || [];

    // Chart
    if (chartInstances['setAsideChart']) chartInstances['setAsideChart'].destroy();
    chartInstances['setAsideChart'] = new Chart(document.getElementById('setAsideChart'), {
      type: 'bar',
      data: { labels: types.map(function(r) { return r.set_aside; }), datasets: [{ data: types.map(function(r) { return r.count; }), backgroundColor: C, borderRadius: 4 }] },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { grid: { color: '#1e2535' }, ticks: { color: '#64748b' } }, y: { grid: { display: false }, ticks: { color: '#94a3b8', font: { size: 9 } } } } }
    });

    // Breakdown
    var bHtml = '';
    for (var ti = 0; ti < types.length; ti++) {
      var t = types[ti];
      bHtml += '<div style="margin-bottom:10px;"><div style="color:#e2e8f0;font-weight:600;font-size:0.78rem;margin-bottom:4px;">' + esc(t.set_aside) + ' <span style="color:#64748b;font-weight:400;">(' + t.count + ' opps, ' + t.agencies + ' agencies)</span></div>';
      bHtml += '<div style="display:flex;gap:4px;flex-wrap:wrap;">';
      var platBreak = (t.platform_breakdown || []).slice(0, 5);
      for (var pbi = 0; pbi < platBreak.length; pbi++) bHtml += '<span class="tag ' + tagClass(platBreak[pbi].platform) + '" style="font-size:0.6rem;padding:1px 5px;">' + esc(platBreak[pbi].platform) + ' (' + platBreak[pbi].count + ')</span>';
      bHtml += '</div></div>';
    }
    document.getElementById('setAsideBreakdown').innerHTML = bHtml || 'No set-aside data';

    // Small biz table
    var sbs = d.small_business_opportunities || [];
    var sbBody = document.getElementById('sbBody');
    if (sbs.length === 0) { sbBody.innerHTML = '<tr><td colspan="7" class="loading-msg">No active small business opportunities</td></tr>'; return; }
    sbBody.innerHTML = sbs.map(function(r) {
      return '<tr><td style="font-family:monospace;font-size:0.72rem;color:#60a5fa;">' + esc(r.sol_number) + '</td>' +
      '<td style="max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(r.title) + '">' + esc(r.title) + '</td>' +
      '<td><span class="tag ' + tagClass(r.platform) + '" style="font-size:0.65rem;">' + esc(r.platform) + '</span></td>' +
      '<td class="set-aside-cell">' + esc(r.set_aside) + '</td>' +
      '<td class="agency-cell">' + esc(r.agency) + '</td>' +
      '<td>' + deadlineBadge(r.response_deadline) + '</td>' +
      '<td><a href="' + esc(r.sam_url) + '" target="_blank" style="color:#60a5fa;font-size:0.78rem;text-decoration:none;">View</a></td></tr>';
    }).join('');
  } catch (e) { console.error('Set-aside error:', e); }
}

// ── Geographic Analysis ──
async function loadGeo() {
  try {
    var resp = await fetch(API + '/api/geo');
    var d = await resp.json();
    var states = d.states || [];
    var cities = d.top_cities || [];

    // State chart
    if (chartInstances['geoStateChart']) chartInstances['geoStateChart'].destroy();
    chartInstances['geoStateChart'] = new Chart(document.getElementById('geoStateChart'), {
      type: 'bar',
      data: { labels: states.slice(0, 20).map(function(r) { return r.pop_state; }), datasets: [{ data: states.slice(0, 20).map(function(r) { return r.count; }), backgroundColor: C, borderRadius: 4 }] },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: function(ctx) { return ctx.raw + ' solicitations'; } } } }, scales: { x: { grid: { color: '#1e2535' }, ticks: { color: '#64748b' } }, y: { grid: { display: false }, ticks: { color: '#94a3b8', font: { size: 10 } } } } }
    });

    // City chart
    if (chartInstances['geoCityChart']) chartInstances['geoCityChart'].destroy();
    chartInstances['geoCityChart'] = new Chart(document.getElementById('geoCityChart'), {
      type: 'bar',
      data: { labels: cities.slice(0, 15).map(function(r) { return r.pop_city + ', ' + r.pop_state; }), datasets: [{ data: cities.slice(0, 15).map(function(r) { return r.count; }), backgroundColor: C, borderRadius: 4 }] },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: function(ctx) { return ctx.raw + ' solicitations'; } } } }, scales: { x: { grid: { color: '#1e2535' }, ticks: { color: '#64748b' } }, y: { grid: { display: false }, ticks: { color: '#94a3b8', font: { size: 9 } } } } }
    });

    // State detail
    var sHtml = '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px;">';
    for (var si = 0; si < Math.min(states.length, 16); si++) {
      var s = states[si];
      sHtml += '<div style="background:#0f1117;border:1px solid #1e2535;border-radius:8px;padding:10px;">';
      sHtml += '<div style="display:flex;justify-content:space-between;margin-bottom:6px;"><span style="color:#e2e8f0;font-weight:700;font-size:0.9rem;">' + esc(s.pop_state) + '</span><span style="color:#64748b;font-size:0.72rem;">' + s.count + ' opps</span></div>';
      var platBreak = (s.platform_breakdown || []).slice(0, 4);
      for (var pbi = 0; pbi < platBreak.length; pbi++) sHtml += '<div style="display:flex;justify-content:space-between;padding:1px 0;"><span class="tag ' + tagClass(platBreak[pbi].platform) + '" style="font-size:0.6rem;padding:1px 4px;">' + esc(platBreak[pbi].platform) + '</span><span style="color:#64748b;font-size:0.65rem;">' + platBreak[pbi].count + '</span></div>';
      sHtml += '</div>';
    }
    sHtml += '</div>';
    document.getElementById('geoStateDetail').innerHTML = sHtml || 'No geographic data';
  } catch (e) { console.error('Geo error:', e); }
}

// ── NAICS Analysis ──
async function loadNaics() {
  try {
    var resp = await fetch(API + '/api/naics');
    var d = await resp.json();
    var codes = d.naics_codes || [];

    // Chart
    if (chartInstances['naicsChart']) chartInstances['naicsChart'].destroy();
    chartInstances['naicsChart'] = new Chart(document.getElementById('naicsChart'), {
      type: 'bar',
      data: { labels: codes.slice(0, 12).map(function(r) { return r.naics_code + (r.description ? ' — ' + r.description.substring(0, 30) : ''); }), datasets: [{ data: codes.slice(0, 12).map(function(r) { return r.count; }), backgroundColor: C, borderRadius: 4 }] },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { grid: { color: '#1e2535' }, ticks: { color: '#64748b' } }, y: { grid: { display: false }, ticks: { color: '#94a3b8', font: { size: 9 } } } } }
    });

    // Table
    var html = '<table style="width:100%;"><thead><tr><th style="text-align:left;padding:6px;">NAICS</th><th style="text-align:left;padding:6px;">Description</th><th style="text-align:center;padding:6px;">Opps</th><th style="text-align:center;padding:6px;">Agencies</th><th style="text-align:left;padding:6px;">Platforms</th></tr></thead><tbody>';
    for (var ci = 0; ci < codes.length; ci++) {
      var c = codes[ci];
      html += '<tr style="border-bottom:1px solid #1e2535;">' +
        '<td style="padding:6px;font-family:monospace;color:#60a5fa;">' + esc(c.naics_code) + '</td>' +
        '<td style="padding:6px;color:#94a3b8;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + esc(c.description || 'Unknown') + '</td>' +
        '<td style="padding:6px;text-align:center;color:#e2e8f0;font-weight:600;">' + c.count + '</td>' +
        '<td style="padding:6px;text-align:center;color:#64748b;">' + c.agencies + '</td>' +
        '<td style="padding:6px;"><div style="display:flex;gap:3px;flex-wrap:wrap;">' + (c.platform_breakdown || []).slice(0, 4).map(function(p) { return '<span class="tag ' + tagClass(p.platform) + '" style="font-size:0.6rem;padding:1px 4px;">' + esc(p.platform) + '</span>'; }).join('') + '</div></td></tr>';
    }
    html += '</tbody></table>';
    document.getElementById('naicsTable').innerHTML = html;
  } catch (e) { console.error('NAICS error:', e); }
}

// ── Agency Profiles ──
async function loadAgencyProfiles() {
  try {
    var resp = await fetch(API + '/api/agency');
    var d = await resp.json();
    var agencies = d.agencies || [];

    // Chart
    if (chartInstances['agencyProfileChart']) chartInstances['agencyProfileChart'].destroy();
    chartInstances['agencyProfileChart'] = new Chart(document.getElementById('agencyProfileChart'), {
      type: 'bar',
      data: { labels: agencies.slice(0, 15).map(function(r) { return r.agency.substring(0, 40); }), datasets: [{ data: agencies.slice(0, 15).map(function(r) { return r.total_spend; }), backgroundColor: C, borderRadius: 4 }] },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: function(ctx) { return ' $' + (ctx.raw / 1e6).toFixed(2) + 'M'; } } } }, scales: { x: { grid: { color: '#1e2535' }, ticks: { color: '#64748b', callback: function(v) { return '$' + (v / 1e6).toFixed(0) + 'M'; } } }, y: { grid: { display: false }, ticks: { color: '#94a3b8', font: { size: 9 } } } } }
    });

    // Table
    var html = '<table style="width:100%;"><thead><tr><th style="text-align:left;padding:6px;">Agency</th><th style="text-align:right;padding:6px;">Total Spend</th><th style="text-align:center;padding:6px;">Contracts</th><th style="text-align:center;padding:6px;">Platforms</th><th style="text-align:center;padding:6px;">Vendors</th><th style="padding:6px;">Action</th></tr></thead><tbody>';
    for (var ai = 0; ai < agencies.length; ai++) {
      var a = agencies[ai];
      html += '<tr style="border-bottom:1px solid #1e2535;">' +
        '<td style="padding:6px;color:#e2e8f0;max-width:250px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(a.agency) + '">' + esc(a.agency) + '</td>' +
        '<td style="padding:6px;text-align:right;color:#34d399;font-weight:600;">' + fmtAmount(a.total_spend) + '</td>' +
        '<td style="padding:6px;text-align:center;color:#94a3b8;">' + a.contract_count + '</td>' +
        '<td style="padding:6px;text-align:center;color:#94a3b8;">' + a.platforms + '</td>' +
        '<td style="padding:6px;text-align:center;color:#94a3b8;">' + a.vendors + '</td>' +
        '<td style="padding:6px;"><button class="fetch-docs-btn" onclick="drillAgency(\'' + esc(a.agency).replace(/'/g, "\\'") + '\')">Detail</button></td></tr>';
    }
    html += '</tbody></table>';
    document.getElementById('agencyProfileTable').innerHTML = html;
  } catch (e) { console.error('Agency profiles error:', e); }
}

async function drillAgency(name) {
  var panel = document.getElementById('agencyDrilldown');
  var content = document.getElementById('agencyDrilldownContent');
  panel.classList.remove('hidden');
  document.getElementById('agencyDrilldownTitle').textContent = 'Agency Detail: ' + name;
  content.innerHTML = '<span style="color:#fbbf24;">Loading agency profile...</span>';
  try {
    var resp = await fetch(API + '/api/agency?name=' + encodeURIComponent(name));
    var d = await resp.json();
    var html = '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:16px;margin-bottom:16px;">';
    html += '<div style="background:#0f1117;border-radius:8px;padding:12px;"><div style="color:#64748b;font-size:0.7rem;text-transform:uppercase;">Total Spend</div><div style="color:#34d399;font-size:1.4rem;font-weight:700;">' + fmtAmount(d.total_spend) + '</div></div>';
    html += '<div style="background:#0f1117;border-radius:8px;padding:12px;"><div style="color:#64748b;font-size:0.7rem;text-transform:uppercase;">Contracts</div><div style="color:#60a5fa;font-size:1.4rem;font-weight:700;">' + d.total_contracts + '</div></div>';
    html += '<div style="background:#0f1117;border-radius:8px;padding:12px;"><div style="color:#64748b;font-size:0.7rem;text-transform:uppercase;">Solicitations</div><div style="color:#a78bfa;font-size:1.4rem;font-weight:700;">' + (d.solicitations || []).length + '</div></div>';
    html += '</div>';

    // Platforms
    html += '<div style="margin-bottom:12px;"><strong style="color:#94a3b8;font-size:0.78rem;">Platforms:</strong> ';
    var platforms = d.platforms || [];
    for (var pi = 0; pi < platforms.length; pi++) html += '<span class="tag ' + tagClass(platforms[pi].platform) + '" style="font-size:0.65rem;margin:2px;">' + esc(platforms[pi].platform) + ' (' + fmtAmount(platforms[pi].spend) + ')</span>';
    html += '</div>';

    // Top vendors
    html += '<div style="margin-bottom:12px;"><strong style="color:#94a3b8;font-size:0.78rem;">Top Vendors:</strong><div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-top:4px;">';
    var vendors = (d.vendors || []).slice(0, 8);
    for (var vi = 0; vi < vendors.length; vi++) html += '<div style="display:flex;justify-content:space-between;padding:2px 8px;background:#0f1117;border-radius:4px;"><span style="color:#e2e8f0;font-size:0.72rem;">' + esc(vendors[vi].contractor).substring(0, 35) + '</span><span style="color:#34d399;font-size:0.72rem;">' + fmtAmount(vendors[vi].total) + '</span></div>';
    html += '</div></div>';

    content.innerHTML = html;
    panel.scrollIntoView({ behavior: 'smooth' });
  } catch (e) { content.innerHTML = '<span style="color:#ef4444;">Failed to load: ' + esc(e.message) + '</span>'; }
}
