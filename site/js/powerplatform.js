// ── Load Power Platform view ──
async function loadPowerPlatform() {
  try {
    var resp = await fetch(API + '/api/power-platform');
    var d = await resp.json();

    // Find PP in comparison
    var pp = d.platform_comparison.find(r => r.platform === 'Power Platform') || { total_spend: 0, wins: 0, market_share_pct: 0 };
    var topComp = d.platform_comparison.find(r => r.platform !== 'Power Platform') || { platform: '--', total_spend: 0 };

    // KPIs
    document.getElementById('pp-kpi-spend').textContent = fmtAmount(pp.total_spend);
    document.getElementById('pp-kpi-share').textContent = pp.market_share_pct.toFixed(1) + '% of $' + fmtAmount(d.total_market) + ' LCNC market';
    document.getElementById('pp-kpi-wins').textContent = pp.wins;
    document.getElementById('pp-kpi-sols').textContent = d.pp_solicitations.length;
    document.getElementById('pp-kpi-competitor').textContent = topComp.platform;
    document.getElementById('pp-kpi-competitor-sub').textContent = fmtAmount(topComp.total_spend) + ' (' + (d.platform_comparison.indexOf(topComp) + 1) + ' in market)';

    // Trend chart: PP vs competitors
    var trendMonths = d.trend.months;
    var trendDatasets = Object.entries(d.trend.data).map(function(entry) {
      var plat = entry[0], vals = entry[1];
      return {
        label: plat,
        data: vals,
        borderColor: trendColor(plat),
        backgroundColor: plat === 'Power Platform' ? trendColor(plat) + '30' : 'transparent',
        tension: 0.3, borderWidth: plat === 'Power Platform' ? 3 : 2,
        pointRadius: plat === 'Power Platform' ? 4 : 2,
        fill: plat === 'Power Platform',
      };
    });

    if (chartInstances['ppTrendChart']) chartInstances['ppTrendChart'].destroy();
    chartInstances['ppTrendChart'] = new Chart(document.getElementById('ppTrendChart'), {
      type: 'line',
      data: { labels: trendMonths, datasets: trendDatasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { display: true, position: 'top', labels: { color: '#94a3b8', font: { size: 10 }, boxWidth: 12 } },
          tooltip: { callbacks: { label: function(ctx) { return ' ' + ctx.dataset.label + ': $' + (ctx.raw / 1e6).toFixed(2) + 'M'; } } }
        },
        scales: {
          x: { grid: { color: '#1e2535' }, ticks: { color: '#64748b' } },
          y: { grid: { color: '#1e2535' }, ticks: { color: '#64748b', callback: function(v) { return '$' + (v / 1e6).toFixed(1) + 'M'; } } }
        }
      }
    });

    // Market share doughnut
    var top8 = d.platform_comparison.slice(0, 8);
    if (chartInstances['ppShareChart']) chartInstances['ppShareChart'].destroy();
    chartInstances['ppShareChart'] = new Chart(document.getElementById('ppShareChart'), {
      type: 'doughnut',
      data: {
        labels: top8.map(r => r.platform),
        datasets: [{ data: top8.map(r => r.total_spend), backgroundColor: top8.map(r => trendColor(r.platform)), borderWidth: 0 }]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { position: 'right', labels: { color: '#94a3b8', font: { size: 10 }, boxWidth: 10, padding: 8 } },
          tooltip: { callbacks: { label: function(ctx) { return ' ' + ctx.label + ': $' + (ctx.raw / 1e6).toFixed(1) + 'M (' + ((ctx.raw / d.total_market) * 100).toFixed(1) + '%)'; } } }
        }
      }
    });

    // Avg deal size bar
    if (chartInstances['ppDealChart']) chartInstances['ppDealChart'].destroy();
    chartInstances['ppDealChart'] = new Chart(document.getElementById('ppDealChart'), {
      type: 'bar',
      data: {
        labels: top8.map(r => r.platform),
        datasets: [{ data: top8.map(r => r.avg_deal), backgroundColor: top8.map(r => trendColor(r.platform)), borderRadius: 4 }]
      },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: function(ctx) { return ' Avg: $' + (ctx.raw / 1e3).toFixed(0) + 'K'; } } } }, scales: { x: { grid: { color: '#1e2535' }, ticks: { color: '#64748b', callback: function(v) { return '$' + (v / 1e3).toFixed(0) + 'K'; } } }, y: { grid: { display: false }, ticks: { color: '#94a3b8', font: { size: 10 } } } } }
    });

    // Win count bar
    if (chartInstances['ppWinChart']) chartInstances['ppWinChart'].destroy();
    chartInstances['ppWinChart'] = new Chart(document.getElementById('ppWinChart'), {
      type: 'bar',
      data: {
        labels: top8.map(r => r.platform),
        datasets: [{ data: top8.map(r => r.wins), backgroundColor: top8.map(r => trendColor(r.platform)), borderRadius: 4 }]
      },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: function(ctx) { return ' ' + ctx.raw + ' wins'; } } } }, scales: { x: { grid: { color: '#1e2535' }, ticks: { color: '#64748b', stepSize: 5 } }, y: { grid: { display: false }, ticks: { color: '#94a3b8', font: { size: 10 } } } } }
    });

    // PP Vendors table
    var vHtml = '<table style="width:100%;"><thead><tr>' +
      '<th style="text-align:left;padding:6px 8px;color:#64748b;font-size:0.7rem;">Vendor</th>' +
      '<th style="text-align:right;padding:6px 8px;color:#64748b;font-size:0.7rem;">Total</th>' +
      '<th style="text-align:center;padding:6px 8px;color:#64748b;font-size:0.7rem;">Wins</th>' +
      '<th style="text-align:left;padding:6px 8px;color:#64748b;font-size:0.7rem;">Agencies</th>' +
      '</tr></thead><tbody>';
    for (var vi = 0; vi < d.pp_vendors.length; vi++) {
      var v = d.pp_vendors[vi];
      var agencies = (v.agencies || '').split(',').slice(0, 3).join(', ');
      vHtml += '<tr style="border-bottom:1px solid #1e2535;">' +
        '<td style="padding:6px 8px;color:#e2e8f0;">' + esc(v.contractor) + '</td>' +
        '<td style="padding:6px 8px;text-align:right;color:#34d399;font-weight:600;">' + fmtAmount(v.total) + '</td>' +
        '<td style="padding:6px 8px;text-align:center;color:#94a3b8;">' + v.wins + '</td>' +
        '<td style="padding:6px 8px;color:#64748b;font-size:0.72rem;max-width:250px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(v.agencies) + '">' + esc(agencies) + '</td>' +
        '</tr>';
    }
    vHtml += '</tbody></table>';
    if (d.pp_vendors.length === 0) vHtml = '<span style="color:#475569;">No Power Platform contracts found in current data window</span>';
    document.getElementById('ppVendorTable').innerHTML = vHtml;

    // Agency overlap
    var agencyEntries = Object.entries(d.pp_agency_overlap).sort(function(a, b) { return b[1].power_platform - a[1].power_platform; });
    var aHtml = '<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;">';
    for (var ai = 0; ai < Math.min(agencyEntries.length, 6); ai++) {
      var agency = agencyEntries[ai][0], data = agencyEntries[ai][1];
      aHtml += '<div style="background:#0f1117;border:1px solid #1e2535;border-radius:8px;padding:12px;">';
      aHtml += '<div style="font-size:0.78rem;color:#e2e8f0;font-weight:600;margin-bottom:8px;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(agency) + '">' + esc(agency) + '</div>';
      aHtml += '<div style="display:flex;gap:8px;flex-wrap:wrap;">';
      aHtml += '<span style="font-size:0.7rem;padding:2px 8px;border-radius:4px;background:#1a2040;color:#60a5fa;border:1px solid #1e3a8a;">PP: ' + fmtAmount(data.power_platform) + '</span>';
      var otherEntries = Object.entries(data.others).sort(function(a, b) { return b[1] - a[1]; }).slice(0, 3);
      for (var oi = 0; oi < otherEntries.length; oi++) {
        var platName = otherEntries[oi][0], spend = otherEntries[oi][1];
        aHtml += '<span class="tag ' + tagClass(platName) + '" style="font-size:0.65rem;">' + esc(platName) + ': ' + fmtAmount(spend) + '</span>';
      }
      aHtml += '</div></div>';
    }
    aHtml += '</div>';
    if (agencyEntries.length === 0) aHtml = '<span style="color:#475569;">No Power Platform agency data available</span>';
    document.getElementById('ppAgencyOverlap').innerHTML = aHtml;

    // PP Solicitations
    var solBody = document.getElementById('ppSolBody');
    if (d.pp_solicitations.length === 0) {
      solBody.innerHTML = '<tr><td colspan="7" class="loading-msg">No active Power Platform solicitations</td></tr>';
    } else {
      solBody.innerHTML = d.pp_solicitations.map(function(r) {
        return '<tr>' +
        '<td style="font-family:monospace;font-size:0.72rem;color:#60a5fa;">' + esc(r.sol_number) + '</td>' +
        '<td style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(r.title) + '">' + esc(r.title) + '</td>' +
        '<td class="agency-cell">' + esc(r.agency) + '</td>' +
        '<td style="font-size:0.72rem;color:#64748b;">' + esc(r.notice_type) + '</td>' +
        '<td style="color:#64748b;font-size:0.78rem;">' + esc(r.posted_date) + '</td>' +
        '<td>' + deadlineBadge(r.response_deadline) + '</td>' +
        '<td><a href="' + esc(r.sam_url) + '" target="_blank" style="color:#60a5fa;font-size:0.78rem;text-decoration:none;">View</a></td>' +
        '</tr>';
      }).join('');
    }
  } catch (e) {
    console.error('Failed to load Power Platform view:', e);
  }
}
