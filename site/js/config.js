// ── Configuration ──
// When deployed to Cloudflare Pages with _redirects, use relative paths.
// For local dev against wrangler dev, point to localhost:8787.
var API = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
  ? 'http://localhost:8787' : 'https://lcnc-dashboard-api.jameshowardcrandall.workers.dev';

var C=['#3b82f6','#10b981','#8b5cf6','#f59e0b','#ef4444','#06b6d4','#ec4899','#84cc16','#f97316','#6366f1','#14b8a6','#a855f7'];
var co={indexAxis:'y',responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false},tooltip:{callbacks:{label:ctx=>' $'+(ctx.raw/1e6).toFixed(2)+'M'}}},scales:{x:{grid:{color:'#1e2535'},ticks:{color:'#64748b',callback:v=>'$'+(v/1e6).toFixed(1)+'M'}},y:{grid:{display:false},ticks:{color:'#94a3b8',font:{size:10}}}}};
var cc={indexAxis:'y',responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false},tooltip:{callbacks:{label:ctx=>' '+ctx.raw+' opps'}}},scales:{x:{grid:{color:'#1e2535'},ticks:{color:'#64748b',stepSize:1}},y:{grid:{display:false},ticks:{color:'#94a3b8',font:{size:10}}}}};

var chartInstances = {};
var awardPage = 1;
var AWARD_LIMIT = 60;
var analyticsLoaded = false;
var sd = {};

// ── Fiscal year labels (Oct 1 start, UTC to match the API) ──
var FY_START = new Date().getUTCMonth() >= 9 ? new Date().getUTCFullYear() : new Date().getUTCFullYear() - 1;
var FY = 'FY' + (FY_START + 1);
document.querySelectorAll('.fy').forEach(function(el) { el.textContent = FY; });
document.querySelectorAll('.fy-start').forEach(function(el) { el.textContent = 'Oct 1, ' + FY_START; });
