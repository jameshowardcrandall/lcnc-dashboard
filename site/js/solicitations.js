// ── Load solicitations ──
async function loadSolicitations() {
  try {
    var resp = await fetch(API + '/api/solicitations?limit=250');
    var d = await resp.json();

    // KPIs
    document.getElementById('kpi-sol-open').textContent = d.kpis.open_solicitations;
    document.getElementById('kpi-sol-due').textContent = d.kpis.due_within_14_days;
    document.getElementById('kpi-sol-agencies').textContent = d.kpis.agencies_buying;
    document.getElementById('kpi-sol-titles').textContent = d.kpis.title_matches;
    document.getElementById('solsBadge').textContent = d.kpis.open_solicitations;

    // Charts
    if (d.charts) {
      makeChart('solPlatChart', d.charts.platform_counts.map(r=>r.label), d.charts.platform_counts.map(r=>r.value), cc);
      makeChart('solAgencyChart', d.charts.agency_counts.map(r=>r.label), d.charts.agency_counts.map(r=>r.value), cc);
    }

    // Table
    window._solData = d.data || [];
    var tbody = document.getElementById('solBody');
    if (!d.data || d.data.length === 0) {
      tbody.innerHTML = '<tr><td colspan="11" class="loading-msg">No solicitations found</td></tr>';
    } else {
      var now = new Date();
      var sevenDaysAgo = new Date(now - 7 * 86400000);
      tbody.innerHTML = d.data.map(function(r, i) {
        var titlePrefix = r.title_match ? '* ' : '';
        var isNew = r.posted_date && new Date(r.posted_date) >= sevenDaysAgo;
        var newBadge = isNew ? '<span class="new-badge">NEW</span>' : '';
        var setAside = r.set_aside ? esc(r.set_aside) : '';
        var location = [r.pop_city, r.pop_state].filter(Boolean).join(', ');
        return '<tr class="sol-row" data-idx="' + i + '" onclick="toggleSolDetail(' + i + ')" style="cursor:pointer;">' +
          '<td><button class="expand-btn" id="expand-' + i + '">&#9654;</button></td>' +
          '<td style="font-family:monospace;font-size:0.72rem;color:#60a5fa;white-space:nowrap;">' + esc(r.sol_number) + '</td>' +
          '<td style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(r.title) + '">' + titlePrefix + esc(r.title) + newBadge + '</td>' +
          '<td><span class="tag ' + tagClass(r.platform) + '">' + esc(r.platform) + '</span></td>' +
          '<td style="font-size:0.72rem;color:#64748b;">' + esc(r.notice_type) + '</td>' +
          '<td style="color:#94a3b8;font-size:0.78rem;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(r.agency) + '">' + esc(r.agency) + '</td>' +
          '<td class="set-aside-cell" title="' + esc(setAside) + '">' + esc(setAside) + '</td>' +
          '<td style="color:#64748b;font-size:0.78rem;white-space:nowrap;">' + esc(r.posted_date) + '</td>' +
          '<td>' + deadlineBadge(r.response_deadline) + '</td>' +
          '<td><a href="' + esc(r.sam_url) + '" target="_blank" style="color:#60a5fa;font-size:0.78rem;text-decoration:none;" onclick="event.stopPropagation();">View</a></td>' +
          '<td><button class="fetch-docs-btn" onclick="event.stopPropagation(); fetchDocs(\'' + esc(r.id) + '\', ' + i + ')">Docs</button></td>' +
          '</tr>' +
          '<tr class="detail-row collapsed" id="detail-' + i + '"><td colspan="11"><div class="detail-content">' +
            '<div class="detail-meta">' +
              (r.naics_code ? '<div class="detail-meta-item"><strong>NAICS:</strong> ' + esc(r.naics_code) + '</div>' : '') +
              (setAside ? '<div class="detail-meta-item"><strong>Set-Aside:</strong> ' + esc(setAside) + '</div>' : '') +
              (location ? '<div class="detail-meta-item"><strong>Location:</strong> ' + esc(location) + '</div>' : '') +
              (r.sub_agency ? '<div class="detail-meta-item"><strong>Sub-Agency:</strong> ' + esc(r.sub_agency) + '</div>' : '') +
              '<div class="detail-meta-item"><strong>Keywords:</strong> ' + esc(r.keyword_matched) + '</div>' +
            '</div>' +
            '<div class="detail-grid">' +
              '<div class="detail-section"><h4>Description</h4><div class="detail-desc">' + esc(r.description || 'No description available') + '</div></div>' +
              '<div class="detail-section"><h4>Documents</h4><div id="docs-' + i + '"><span style="font-size:0.78rem;color:#475569;">Click "Docs" button to fetch attachments from SAM.gov</span></div></div>' +
            '</div>' +
          '</div></td></tr>';
      }).join('');
    }

    document.getElementById('solTableCount').textContent = '(' + d.total + ' total)';
    document.getElementById('solCount').textContent = d.total + ' solicitations';
  } catch (e) {
    console.error('Failed to load solicitations:', e);
    document.getElementById('solBody').innerHTML = '<tr><td colspan="8" class="loading-msg">Failed to load data. Is the API running?</td></tr>';
  }
}

// ── Client-side filtering for solicitations ──
function filterSols() { filterTable('solSearch', 'solBody', 'solCount'); }

// ── Expandable solicitation detail rows ──
function toggleSolDetail(idx) {
  var detail = document.getElementById('detail-' + idx);
  var btn = document.getElementById('expand-' + idx);
  if (detail.classList.contains('collapsed')) {
    detail.classList.remove('collapsed');
    btn.classList.add('open');
  } else {
    detail.classList.add('collapsed');
    btn.classList.remove('open');
  }
}

// ── Fetch and display docs for a solicitation ──
async function fetchDocs(solId, idx) {
  var container = document.getElementById('docs-' + idx);
  container.innerHTML = '<span style="font-size:0.78rem;color:#fbbf24;">Fetching docs from SAM.gov...</span>';
  // Expand the detail row
  var detail = document.getElementById('detail-' + idx);
  detail.classList.remove('collapsed');
  document.getElementById('expand-' + idx).classList.add('open');

  try {
    // First check if docs already exist
    var checkResp = await fetch(API + '/api/docs/' + solId);
    var docs = [];
    if (checkResp.ok) {
      var checkData = await checkResp.json();
      docs = checkData.docs || [];
    }

    // If no docs, trigger ingestion
    if (docs.length === 0) {
      var ingestResp = await fetch(API + '/api/docs/ingest?sol_id=' + solId, { method: 'POST' });
      if (ingestResp.ok) {
        var ingestData = await ingestResp.json();
        docs = ingestData.docs || [];
        if (ingestData.downloaded === 0 && docs.length === 0) {
          container.innerHTML = '<span style="font-size:0.78rem;color:#64748b;">No attachments found for this opportunity on SAM.gov</span>';
          return;
        }
      } else {
        var errData = await ingestResp.json().catch(function() { return {}; });
        container.innerHTML = '<span style="font-size:0.78rem;color:#ef4444;">Failed to fetch docs: ' + esc(errData.error || 'Unknown error') + '</span>';
        return;
      }
      // Re-fetch docs after ingestion
      var recheck = await fetch(API + '/api/docs/' + solId);
      if (recheck.ok) {
        var recheckData = await recheck.json();
        docs = recheckData.docs || [];
      }
    }

    if (docs.length === 0) {
      container.innerHTML = '<span style="font-size:0.78rem;color:#64748b;">No documents available</span>';
      return;
    }

    container.innerHTML = '<ul class="doc-list">' + docs.map(function(doc) {
      var size = doc.file_size ? ' (' + (doc.file_size / 1024).toFixed(0) + ' KB)' : '';
      return '<li>' +
        '<a href="' + esc(doc.sam_url || '#') + '" target="_blank">' + esc(doc.filename) + '</a>' + size +
        (doc.summary ? '<div class="doc-summary">' + esc(doc.summary) + '</div>' : '') +
        '</li>';
    }).join('') + '</ul>';
  } catch (e) {
    container.innerHTML = '<span style="font-size:0.78rem;color:#ef4444;">Error: ' + esc(e.message) + '</span>';
  }
}
