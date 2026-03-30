// ── Load contracts ──
async function loadContracts(page) {
  awardPage = page || 1;
  try {
    var exLic = document.getElementById('excludeLicensing').checked ? '&exclude_licensing=1' : '';
    var resp = await fetch(API + '/api/contracts?page=' + awardPage + '&limit=' + AWARD_LIMIT + exLic);
    var d = await resp.json();

    // KPIs
    document.getElementById('kpi-total-contracts').textContent = d.kpis.total_contracts;
    document.getElementById('kpi-total-obligated').textContent = fmtAmount(d.kpis.total_obligated);
    if (d.kpis.top_agency) {
      document.getElementById('kpi-top-agency').textContent = d.kpis.top_agency.name;
      document.getElementById('kpi-top-agency-sub').textContent = fmtAmount(d.kpis.top_agency.amount) + ' obligated';
    }
    if (d.kpis.top_contractor) {
      document.getElementById('kpi-top-contractor').textContent = d.kpis.top_contractor.name;
      document.getElementById('kpi-top-contractor-sub').textContent = fmtAmount(d.kpis.top_contractor.amount) + ' won';
    }

    // Tab badge
    document.getElementById('awardsBadge').textContent = d.kpis.total_contracts;

    // Charts
    if (d.charts) {
      makeChart('platformChart', d.charts.platform_spend.map(r=>r.label), d.charts.platform_spend.map(r=>r.value), co);
      makeChart('agencyChart', d.charts.agency_spend.map(r=>r.label), d.charts.agency_spend.map(r=>r.value), co);
      makeChart('vendorChart', d.charts.vendor_spend.map(r=>r.label), d.charts.vendor_spend.map(r=>r.value), Object.assign({}, co));
    }

    // Table
    var tbody = document.getElementById('awardBody');
    if (!d.data || d.data.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="loading-msg">No contracts found</td></tr>';
    } else {
      tbody.innerHTML = d.data.map(r => '<tr>' +
        '<td><a href="' + esc(r.usaspending_url) + '" target="_blank" class="award-link">' + esc(r.award_id) + '</a></td>' +
        '<td class="vendor-cell">' + esc(r.contractor) + '</td>' +
        '<td class="amount-cell">' + esc(r.amount_display) + '</td>' +
        '<td><span class="tag ' + tagClass(r.platform) + '">' + esc(r.platform) + '</span></td>' +
        '<td class="agency-cell">' + esc(r.agency) + '</td>' +
        '<td>' + esc(r.award_date) + '</td>' +
        '<td class="desc-cell" title="' + esc(r.description) + '">' + esc(truncate(r.description, 80)) + '</td>' +
        '</tr>').join('');
    }

    document.getElementById('awardTableCount').textContent = '(' + d.data.length + ' of ' + d.total + ')';
    document.getElementById('awardCount').textContent = d.data.length + ' records shown';

    // Date range — fiscal year
    var now = new Date();
    var fyYear = now.getMonth() >= 9 ? now.getFullYear() : now.getFullYear() - 1;
    document.getElementById('dateRange').textContent = 'FY' + (fyYear + 1) + ' (Oct 1, ' + fyYear + ' – present)';

    // Pagination
    var totalPages = Math.ceil(d.total / AWARD_LIMIT);
    var pag = document.getElementById('awardPagination');
    if (totalPages > 1) {
      pag.innerHTML = '<button ' + (awardPage<=1?'disabled':'') + ' onclick="loadContracts(' + (awardPage-1) + ')">Prev</button>' +
        '<span>Page ' + awardPage + ' of ' + totalPages + '</span>' +
        '<button ' + (awardPage>=totalPages?'disabled':'') + ' onclick="loadContracts(' + (awardPage+1) + ')">Next</button>';
    } else {
      pag.innerHTML = '';
    }
  } catch (e) {
    console.error('Failed to load contracts:', e);
    document.getElementById('awardBody').innerHTML = '<tr><td colspan="7" class="loading-msg">Failed to load data. Is the API running?</td></tr>';
  }
}

// ── Client-side filtering for awards ──
function filterAwards() { filterTable('awardSearch', 'awardBody', 'awardCount'); }

// ── Load vendor analysis ──
async function loadVendorAnalysis() {
  try {
    var resp = await fetch(API + '/api/vendors');
    var d = await resp.json();
    var container = document.getElementById('vendorAnalysis');

    var html = '<div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;">';

    // Left side: Top vendors table
    html += '<div><h4 style="font-size:0.8rem;color:#94a3b8;margin-bottom:10px;text-transform:uppercase;letter-spacing:0.06em;">Top Vendors by LCNC Spend</h4>';
    html += '<table style="width:100%;font-size:0.78rem;"><thead><tr>' +
      '<th style="text-align:left;padding:6px 8px;color:#64748b;font-size:0.7rem;">Vendor</th>' +
      '<th style="text-align:right;padding:6px 8px;color:#64748b;font-size:0.7rem;">Total</th>' +
      '<th style="text-align:center;padding:6px 8px;color:#64748b;font-size:0.7rem;">Wins</th>' +
      '<th style="text-align:left;padding:6px 8px;color:#64748b;font-size:0.7rem;">Platforms</th>' +
      '</tr></thead><tbody>';
    for (var vi = 0; vi < Math.min(d.top_vendors.length, 12); vi++) {
      var v = d.top_vendors[vi];
      var platforms = (v.platforms || '').split(',').map(function(p) {
        return '<span class="tag ' + tagClass(p.trim()) + '" style="font-size:0.6rem;padding:1px 5px;margin:1px;">' + esc(p.trim()) + '</span>';
      }).join('');
      html += '<tr style="border-bottom:1px solid #1e2535;">' +
        '<td style="padding:6px 8px;color:#e2e8f0;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(v.contractor) + '">' + esc(v.contractor) + '</td>' +
        '<td style="padding:6px 8px;text-align:right;color:#34d399;font-weight:600;">' + fmtAmount(v.total_amount) + '</td>' +
        '<td style="padding:6px 8px;text-align:center;color:#94a3b8;">' + v.total_wins + '</td>' +
        '<td style="padding:6px 8px;">' + platforms + '</td>' +
        '</tr>';
    }
    html += '</tbody></table></div>';

    // Right side: Platform breakdown — who dominates each platform
    html += '<div><h4 style="font-size:0.8rem;color:#94a3b8;margin-bottom:10px;text-transform:uppercase;letter-spacing:0.06em;">Market Leaders by Platform</h4>';
    var platKeys = Object.keys(d.by_platform).sort(function(a, b) {
      var sumA = d.by_platform[a].reduce(function(s, v) { return s + v.amount; }, 0);
      var sumB = d.by_platform[b].reduce(function(s, v) { return s + v.amount; }, 0);
      return sumB - sumA;
    });
    for (var pi = 0; pi < platKeys.length; pi++) {
      var plat = platKeys[pi];
      var vendors = d.by_platform[plat];
      var total = vendors.reduce(function(s, v) { return s + v.amount; }, 0);
      html += '<div style="margin-bottom:12px;">';
      html += '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">' +
        '<span class="tag ' + tagClass(plat) + '">' + esc(plat) + '</span>' +
        '<span style="font-size:0.72rem;color:#64748b;">' + fmtAmount(total) + ' total</span></div>';
      // Show top 3 vendors with bar chart
      for (var vj = 0; vj < Math.min(vendors.length, 3); vj++) {
        var vv = vendors[vj];
        var pct = total > 0 ? (vv.amount / total * 100) : 0;
        html += '<div style="display:flex;align-items:center;gap:8px;margin-bottom:2px;">' +
          '<div style="flex:1;height:16px;background:#0f1117;border-radius:3px;overflow:hidden;position:relative;">' +
            '<div style="height:100%;width:' + pct.toFixed(1) + '%;background:linear-gradient(90deg,#1e3a5f,#3b82f6);border-radius:3px;"></div>' +
            '<span style="position:absolute;left:6px;top:1px;font-size:0.65rem;color:#e2e8f0;white-space:nowrap;">' + esc(vv.vendor).substring(0, 25) + '</span>' +
          '</div>' +
          '<span style="font-size:0.7rem;color:#94a3b8;min-width:55px;text-align:right;">' + fmtAmount(vv.amount) + '</span>' +
          '</div>';
      }
      html += '</div>';
    }
    html += '</div></div>';

    container.innerHTML = html;
  } catch (e) {
    document.getElementById('vendorAnalysis').innerHTML = '<span style="color:#ef4444;">Failed to load vendor analysis</span>';
  }
}
