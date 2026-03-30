// ── Chart creation ──
function makeChart(id, labels, data, opts) {
  if (chartInstances[id]) chartInstances[id].destroy();
  chartInstances[id] = new Chart(document.getElementById(id), {
    type: 'bar',
    data: { labels, datasets: [{ data, backgroundColor: C, borderRadius: 4 }] },
    options: opts
  });
}
