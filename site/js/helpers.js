// ── Helpers ──
function esc(s) { if (!s) return ''; var d = document.createElement('div'); d.textContent = s; return d.innerHTML; }
function truncate(s, n) { if (!s) return ''; return s.length > n ? s.substring(0, n) + '...' : s; }
function fmtAmount(n) {
  if (Math.abs(n) >= 1e9) return '$' + (n/1e9).toFixed(1) + 'B';
  if (Math.abs(n) >= 1e6) return '$' + (n/1e6).toFixed(1) + 'M';
  if (Math.abs(n) >= 1e3) return '$' + (n/1e3).toFixed(0) + 'K';
  return '$' + n.toFixed(0);
}
function tagClass(platform) {
  return 'tag-' + platform.toLowerCase().replace(/[()]/g,'').replace(/\s+/g,'-');
}
function deadlineBadge(deadline) {
  if (!deadline) return '<span class="badge badge-gray">Open</span>';
  var now = new Date(); var dl = new Date(deadline + 'T23:59:59');
  if (dl < now) return '<span class="badge badge-gray">Closed</span>';
  var days = Math.ceil((dl - now) / 86400000);
  if (days <= 14) return '<span class="badge badge-red">' + deadline + ' (' + days + 'd)</span>';
  return '<span class="badge badge-green">' + deadline + ' (' + days + 'd)</span>';
}
