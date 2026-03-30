// ── Trend line colors per platform ──
var TREND_COLORS = {
  'Power Platform': '#3b82f6', 'ServiceNow': '#10b981', 'Salesforce': '#06b6d4',
  'SAP': '#a3e635', 'Appian': '#a78bfa', 'Pega': '#fbbf24', 'Palantir': '#c084fc',
  'UiPath': '#fb923c', 'Tableau': '#818cf8', 'OutSystems': '#86efac',
  'Automation Anywhere': '#f472b6', 'Blue Prism': '#38bdf8',
};
function trendColor(platform) { return TREND_COLORS[platform] || C[Object.keys(TREND_COLORS).length % C.length]; }

// ── Load trend chart ──
async function loadTrends() {
  try {
    var exLic = document.getElementById('excludeLicensing').checked ? '&exclude_licensing=1' : '';
    var resp = await fetch(API + '/api/trends?' + exLic);
    var d = await resp.json();
    var months = d.contracts.months;
    if (!months || months.length === 0) return;

    // Get top platforms by total spend
    var platTotals = Object.entries(d.contracts.by_platform_spend)
      .map(function(entry) { return [entry[0], entry[1].reduce(function(s, v) { return s + v; }, 0)]; })
      .sort(function(a, b) { return b[1] - a[1]; });
    var topPlats = platTotals.slice(0, 8).map(function(p) { return p[0]; });

    var datasets = topPlats.map(function(plat) {
      return {
        label: plat,
        data: d.contracts.by_platform_spend[plat],
        borderColor: trendColor(plat),
        backgroundColor: trendColor(plat) + '20',
        tension: 0.3,
        borderWidth: 2,
        pointRadius: 3,
        fill: false,
      };
    });

    if (chartInstances['trendChart']) chartInstances['trendChart'].destroy();
    chartInstances['trendChart'] = new Chart(document.getElementById('trendChart'), {
      type: 'line',
      data: { labels: months, datasets: datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { display: true, position: 'top', labels: { color: '#94a3b8', font: { size: 10 }, boxWidth: 12, padding: 10 } },
          tooltip: { callbacks: { label: function(ctx) { return ' ' + ctx.dataset.label + ': $' + (ctx.raw / 1e6).toFixed(2) + 'M'; } } }
        },
        scales: {
          x: { grid: { color: '#1e2535' }, ticks: { color: '#64748b', font: { size: 10 } } },
          y: { grid: { color: '#1e2535' }, ticks: { color: '#64748b', callback: function(v) { return '$' + (v / 1e6).toFixed(1) + 'M'; } } }
        }
      }
    });
  } catch (e) { console.error('Failed to load trends:', e); }
}
