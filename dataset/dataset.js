/* Deep Hockey — Open Dataset Hub, 32-Team Coverage, Contributor Leaderboard & Zero-Server Replay */
'use strict';

(() => {
  const hfRepo = 'marcsto/deephockeyvision-games';
  const datasetBase = `https://huggingface.co/datasets/${hfRepo}/resolve/main`;

  const NHL_TEAMS = [
    ['ANA', 'Anaheim Ducks'], ['BOS', 'Boston Bruins'], ['BUF', 'Buffalo Sabres'],
    ['CAR', 'Carolina Hurricanes'], ['CBJ', 'Columbus Blue Jackets'], ['CGY', 'Calgary Flames'],
    ['CHI', 'Chicago Blackhawks'], ['COL', 'Colorado Avalanche'], ['DAL', 'Dallas Stars'],
    ['DET', 'Detroit Red Wings'], ['EDM', 'Edmonton Oilers'], ['FLA', 'Florida Panthers'],
    ['LAK', 'Los Angeles Kings'], ['MIN', 'Minnesota Wild'], ['MTL', 'Montréal Canadiens'],
    ['NJD', 'New Jersey Devils'], ['NSH', 'Nashville Predators'], ['NYI', 'New York Islanders'],
    ['NYR', 'New York Rangers'], ['OTT', 'Ottawa Senators'], ['PHI', 'Philadelphia Flyers'],
    ['PIT', 'Pittsburgh Penguins'], ['SEA', 'Seattle Kraken'], ['SJS', 'San Jose Sharks'],
    ['STL', 'St. Louis Blues'], ['TBL', 'Tampa Bay Lightning'], ['TOR', 'Toronto Maple Leafs'],
    ['UTA', 'Utah Mammoth'], ['VAN', 'Vancouver Canucks'], ['VGK', 'Vegas Golden Knights'],
    ['WPG', 'Winnipeg Jets'], ['WSH', 'Washington Capitals'],
  ];
  const TEAM_NAME = Object.fromEntries(NHL_TEAMS);

  let catalog = null;
  let activeFilter = 'all';
  let teamSort = 'count'; // 'count' | 'alpha'
  let teamFilterMode = 'all'; // 'all' | 'has' | 'missing'
  let selectedTeam = '';
  let pqMod = null;
  let compMod = null;

  const esc = (v) => String(v == null ? '' : v)
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

  function fmtBytes(n) {
    if (!n) return '-';
    return `${(Number(n) / (1024 * 1024)).toFixed(1)} MB`;
  }

  function fmtCompact(n) {
    const num = Number(n || 0);
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
    if (num >= 10_000) return `${(num / 1_000).toFixed(1)}K`;
    return num.toLocaleString();
  }

  function logoUrl(abbrev) {
    return `/images/logos/${encodeURIComponent(abbrev)}_light.svg`;
  }

  function statusBadge(status) {
    const s = status || 'unverified';
    if (s === 'verified') return '<span class="ds-badge verified">✓ Verified</span>';
    if (s === 'flagged') return '<span class="ds-badge flagged">⚠ Flagged</span>';
    if (s === 'partial') return '<span class="ds-badge partial">◐ Partial</span>';
    return '<span class="ds-badge unverified">◷ Unverified</span>';
  }

  function computeTeamStats(games) {
    const stats = {};
    for (const [abbr, name] of NHL_TEAMS) {
      stats[abbr] = { abbr, name, total: 0, verified: 0 };
    }
    for (const g of games) {
      const isVer = g.verification_status === 'verified';
      for (const abbr of [g.away, g.home]) {
        if (!abbr) continue;
        if (!stats[abbr]) stats[abbr] = { abbr, name: abbr, total: 0, verified: 0 };
        stats[abbr].total += 1;
        if (isVer) stats[abbr].verified += 1;
      }
    }
    return stats;
  }

  function renderKpis(games, teamStats) {
    const total = games.length;
    const summary = ['verified', 'partial', 'unverified', 'flagged'].map(status => {
      const n = games.filter(g => (g.verification_status || 'unverified') === status).length;
      return n ? `${n} ${status}` : '';
    }).filter(Boolean).join(' · ');
    const teamsCovered = Object.values(teamStats).filter((t) => t.total > 0).length;
    const teamsMissing = Math.max(0, NHL_TEAMS.length - teamsCovered);

    let totalPasses = 0, totalShots = 0, totalPlayerRows = 0;
    for (const g of games) {
      const run = (g.runs || []).find((r) => r.run_id === g.preferred_run) || (g.runs || [])[0] || {};
      const cov = run.coverage || g.preferred_coverage || {};
      totalPasses += Number(cov.passes || 0);
      totalShots += Number(cov.shots_covered ?? cov.shots ?? 0);
      totalPlayerRows += Number(cov.player_rows || 0);
    }
    const contribs = (catalog && catalog.contributors) || [];

    document.getElementById('ds-kpi-grid').innerHTML = `
      <div class="ds-kpi">
        <div class="ds-kpi-label">Processed Games</div>
        <div class="ds-kpi-value">${total.toLocaleString()}</div>
        <div class="ds-kpi-sub">${summary}</div>
      </div>
      <div class="ds-kpi">
        <div class="ds-kpi-label">NHL Teams Covered</div>
        <div class="ds-kpi-value">${teamsCovered} <span style="font-size:1rem;color:#94a3b8;font-weight:600">/ ${NHL_TEAMS.length}</span></div>
        <div class="ds-kpi-sub">${teamsMissing > 0 ? `${teamsMissing} teams still need a game` : 'All 32 NHL teams represented!'}</div>
      </div>
      <div class="ds-kpi">
        <div class="ds-kpi-label">Tracked Events &amp; Rows</div>
        <div class="ds-kpi-value">${fmtCompact(totalPasses)} <span style="font-size:0.9rem;color:#94a3b8;font-weight:600">passes</span></div>
        <div class="ds-kpi-sub">${totalShots.toLocaleString()} tracked shots · ${fmtCompact(totalPlayerRows)} player rows</div>
      </div>
      <div class="ds-kpi">
        <div class="ds-kpi-label">Community Contributors</div>
        <div class="ds-kpi-value">${contribs.length}</div>
        <div class="ds-kpi-sub"><a href="#contribute">Process a game &amp; join →</a></div>
      </div>`;
  }

  function renderTeamGrid(games, teamStats) {
    const grid = document.getElementById('ds-team-grid');
    const items = Object.values(teamStats).filter((t) => {
      if (teamFilterMode === 'has') return t.total > 0;
      if (teamFilterMode === 'missing') return t.total === 0;
      return true;
    });

    if (teamSort === 'count') {
      items.sort((a, b) => (b.total - a.total) || (b.verified - a.verified) || a.abbr.localeCompare(b.abbr));
    } else {
      items.sort((a, b) => a.abbr.localeCompare(b.abbr));
    }

    const coveredCount = Object.values(teamStats).filter((t) => t.total > 0).length;
    const missingCount = Math.max(0, NHL_TEAMS.length - coveredCount);
    document.getElementById('ds-team-summary').textContent =
      `${coveredCount} of ${NHL_TEAMS.length} teams have games · ${missingCount} teams still at 0`;

    if (!items.length) {
      grid.innerHTML = '<div class="ds-empty" style="grid-column:1/-1;padding:1rem;">No teams match this filter.</div>';
      return;
    }

    grid.innerHTML = items.map((t) => {
      const cls = [
        'ds-team-tile',
        t.total > 0 ? 'has-games' : 'zero',
        selectedTeam === t.abbr ? 'selected' : '',
      ].filter(Boolean).join(' ');
      const countLabel = t.total === 1 ? '1 game' : `${t.total} games`;
      const tip = t.total > 0
        ? `${t.name}: ${countLabel} (${t.verified} verified) — click to filter catalog`
        : `${t.name}: 0 games yet — click to help add the first game!`;
      return `<button type="button" class="${cls}" data-team="${esc(t.abbr)}" title="${esc(tip)}">
        <img src="${logoUrl(t.abbr)}" alt="${esc(t.abbr)}" onerror="this.style.display='none'">
        <span class="ds-team-abbr">${esc(t.abbr)}</span>
        <span class="ds-team-count ${t.total > 0 ? 'nonzero' : 'empty'}">${t.total > 0 ? countLabel : '0'}</span>
      </button>`;
    }).join('');

    grid.querySelectorAll('.ds-team-tile').forEach((btn) => {
      btn.onclick = () => {
        const abbr = btn.dataset.team;
        selectedTeam = (selectedTeam === abbr) ? '' : abbr;
        const teamSel = document.getElementById('ds-team-filter');
        if (teamSel) teamSel.value = selectedTeam;
        renderTeamGrid(games, teamStats);
        renderTable();
        const st = teamStats[abbr];
        const nudge = document.getElementById('ds-missing-team-nudge');
        if (selectedTeam && st && st.total === 0) {
          document.getElementById('ds-missing-team-text').textContent =
            `${st.name} (${st.abbr}) has 0 processed games in the dataset so far — be the first to contribute one!`;
          nudge.hidden = false;
        } else {
          nudge.hidden = true;
        }
        if (selectedTeam) {
          document.getElementById('catalog-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      };
    });
  }

  function renderLeaderboard(games, teamStats) {
    const host = document.getElementById('ds-lb-list');
    const contribs = (catalog && catalog.contributors) || [];
    const missingCount = Object.values(teamStats).filter((t) => t.total === 0).length;

    document.getElementById('ds-nudge-title').textContent = missingCount > 0
      ? `${missingCount} NHL teams still have 0 games`
      : 'Help expand full-season coverage';
    document.getElementById('ds-nudge-body').textContent = missingCount > 0
      ? 'Have a recorded broadcast and a GPU? Process a missing game locally and submit the Parquet bundle via one CLI command — auto-merged in minutes.'
      : 'Every new game strengthens open hockey research. Process a recording locally and submit via one CLI command.';

    if (!contribs.length) {
      host.innerHTML = '<div class="ds-empty" style="padding:1.2rem;">No contributors yet — be #1 on the leaderboard!</div>';
      return;
    }

    host.innerHTML = contribs.map((c, i) => {
      const rCls = i === 0 ? 'r1' : (i === 1 ? 'r2' : (i === 2 ? 'r3' : ''));
      const gameWord = c.games === 1 ? 'game' : 'games';
      return `<div class="ds-lb-row">
        <div class="ds-lb-left">
          <span class="ds-lb-rank ${rCls}">${i + 1}</span>
          <div style="min-width:0">
            <div class="ds-lb-handle">@${esc(c.handle)}</div>
            <div class="ds-subline" style="margin-top:0">${c.verified_games} verified · ${c.runs} ${c.runs === 1 ? 'run' : 'runs'}</div>
          </div>
        </div>
        <div class="ds-lb-stats">
          <div class="ds-lb-games">${c.games} ${gameWord}</div>
          ${c.avg_accuracy_pct != null ? `<div class="ds-subline" style="margin-top:0">avg ${Number(c.avg_accuracy_pct).toFixed(1)}%</div>` : ''}
        </div>
      </div>`;
    }).join('');
  }

  function populateFilterSelects(games) {
    const seasons = [...new Set(games.map((g) => g.season).filter(Boolean))].sort().reverse();
    const sSel = document.getElementById('ds-season-filter');
    const tSel = document.getElementById('ds-team-filter');
    const curS = sSel.value;
    sSel.innerHTML = '<option value="">All seasons</option>' + seasons.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
    tSel.innerHTML = '<option value="">All 32 teams</option>' + NHL_TEAMS.map(([abbr, name]) =>
      `<option value="${esc(abbr)}">${esc(abbr)} — ${esc(name)}</option>`
    ).join('');
    if (seasons.includes(curS)) sSel.value = curS;
    if (selectedTeam) tSel.value = selectedTeam;
  }

  function renderChips(games) {
    const counts = { all: games.length, verified: 0, partial: 0, unverified: 0, flagged: 0 };
    for (const g of games) {
      const s = g.verification_status || 'unverified';
      if (s in counts) counts[s]++;
    }
    const defs = [
      ['all', `All (${counts.all})`],
      ['verified', `✓ Verified (${counts.verified})`],
      ['partial', `◐ Partial (${counts.partial})`],
      ['unverified', `◷ Unverified (${counts.unverified})`],
      ['flagged', `⚠ Flagged (${counts.flagged})`],
    ];
    const host = document.getElementById('ds-status-chips');
    host.innerHTML = defs.map(([k, lbl]) =>
      `<button type="button" class="ds-chip${activeFilter === k ? ' active' : ''}" data-status="${k}">${lbl}</button>`
    ).join('');
    host.querySelectorAll('.ds-chip').forEach((btn) => {
      btn.onclick = () => {
        activeFilter = btn.dataset.status;
        renderChips(games);
        renderTable();
      };
    });
  }

  function renderMetricsCell(game) {
    const v = game.preferred_verification || {};
    const m = v.metrics;
    if (!m) {
      if (v.status === 'flagged' && v.note) {
        return `<span style="color:#fca5a5;font-size:0.78rem">${esc(v.note)}</span>`;
      }
      return '<span style="color:#94a3b8;font-size:0.78rem">Awaiting Stage-2 quality check (usable now)</span>';
    }
    const pills = [];
    if (m.overall_accuracy_pct != null) {
      pills.push(`<span class="ds-metric-pill score">Score ${Number(m.overall_accuracy_pct).toFixed(1)}%</span>`);
    }
    if (m.player_pos_within_2ft_pct != null) {
      const med = m.player_pos_median_err_ft != null ? ` (${Number(m.player_pos_median_err_ft).toFixed(2)}ft)` : '';
      pills.push(`<span class="ds-metric-pill"><span>Pos ≤2ft</span>${Number(m.player_pos_within_2ft_pct).toFixed(1)}%${med}</span>`);
    }
    if (m.player_id_accuracy_pct != null) {
      pills.push(`<span class="ds-metric-pill"><span>ID</span>${Number(m.player_id_accuracy_pct).toFixed(1)}%</span>`);
    }
    if (m.puck_within_4ft_pct != null) {
      const w2 = m.puck_within_2ft_pct != null ? ` / ${Number(m.puck_within_2ft_pct).toFixed(0)}% ≤2ft` : '';
      pills.push(`<span class="ds-metric-pill"><span>Puck ≤4ft</span>${Number(m.puck_within_4ft_pct).toFixed(1)}%${w2}</span>`);
    }
    if (m.timing_offset_sec != null) {
      pills.push(`<span class="ds-metric-pill"><span>Clock</span>±${Number(m.timing_offset_sec).toFixed(2)}s</span>`);
    }
    return `<div class="ds-metrics-cell">${pills.join('')}</div>`;
  }

  function renderTable() {
    const tbody = document.getElementById('ds-games-tbody');
    if (!catalog) return;
    const allGames = Object.values(catalog.games || {}).sort((a, b) => String(b.game_id).localeCompare(String(a.game_id)));
    const season = document.getElementById('ds-season-filter').value;
    const team = document.getElementById('ds-team-filter').value;
    const q = (document.getElementById('ds-search').value || '').trim().toLowerCase();

    const filtered = allGames.filter((g) => {
      if (activeFilter !== 'all' && (g.verification_status || 'unverified') !== activeFilter) return false;
      if (season && g.season !== season) return false;
      if (team && g.away !== team && g.home !== team) return false;
      if (q) {
        const hay = `${g.game_id} ${g.away} ${g.home} ${TEAM_NAME[g.away] || ''} ${TEAM_NAME[g.home] || ''} ${g.preferred_contributor || ''} ${g.preferred_run || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const teamLabel = team ? ` for ${team}` : '';
    document.getElementById('ds-table-count').textContent = `${filtered.length} of ${allGames.length} games${teamLabel}`;
    if (!filtered.length) {
      const msg = team
        ? `No processed games for ${esc(TEAM_NAME[team] || team)} yet — <a href="#contribute" style="color:#60a5fa;font-weight:600">process one and claim the top spot!</a>`
        : 'No games match the current filter.';
      tbody.innerHTML = `<tr><td colspan="6" class="ds-empty">${msg}</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map((g) => {
      const run = (g.runs || []).find((r) => r.run_id === g.preferred_run) || (g.runs || [])[0] || {};
      const cov = run.coverage || g.preferred_coverage || {};
      const v = run.verification || g.preferred_verification || {};
      const camPct = cov.camera_valid_share != null ? `${(100 * Number(cov.camera_valid_share)).toFixed(1)}%` : '-';
      const shotsStr = cov.shots != null ? `${cov.shots_covered ?? 0}/${cov.shots} shots` : '';
      const passesStr = cov.passes != null ? `${cov.passes} passes` : '';
      const goalsSub = v.goals_total === 0
        ? (/shootout/i.test(v.note || '') ? 'No goals to check before shootout' : 'Awaiting reference goals')
        : v.goals_checked != null
          ? `${v.goals_checked}/${v.goals_total ?? v.goals_checked} goals checked`
          : 'Stage-1 structural pass';
      const cliCmd = `python -m deephockeyvision hub download --repo ${hfRepo} --game-id ${g.game_id} --out ./games${g.verification_status !== 'verified' ? ' --allow-unverified' : ''}`;
      return `<tr>
        <td>
          <div class="ds-matchup">
            <img src="${logoUrl(g.away)}" alt="${esc(g.away)}" onerror="this.style.display='none'">
            <span>${esc(g.away)}</span>
            <span style="color:#64748b;font-weight:400">@</span>
            <img src="${logoUrl(g.home)}" alt="${esc(g.home)}" onerror="this.style.display='none'">
            <span>${esc(g.home)}</span>
          </div>
          <div class="ds-subline">${esc(g.game_id)} · ${esc(g.season)} · v${esc(run.schema_version || '?')} · ${fmtBytes(run.bytes)}</div>
        </td>
        <td>
          ${statusBadge(g.verification_status)}
          <div class="ds-subline">${esc(goalsSub)}</div>
        </td>
        <td>${renderMetricsCell(g)}</td>
        <td>
          <div><strong>${camPct}</strong> valid camera</div>
          <div class="ds-subline">${[cov.segments != null ? `${cov.segments} segs` : '', passesStr, shotsStr].filter(Boolean).join(' · ')}</div>
        </td>
        <td>
          <strong>${run.contributor ? '@' + esc(run.contributor) : '—'}</strong>
          <div class="ds-subline">${run.pr_num ? `PR #${run.pr_num}` : esc(run.run_id || '')}</div>
        </td>
        <td>
          <div class="ds-actions">
            <button type="button" class="ds-btn dhv" data-watch="${esc(g.game_id)}">▶ 2D Rink</button>
            <button type="button" class="ds-btn secondary" data-copy-cli="${esc(cliCmd)}">Copy CLI</button>
          </div>
        </td>
      </tr>`;
    }).join('');

    tbody.querySelectorAll('[data-watch]').forEach((btn) => {
      btn.onclick = () => openReplay(btn.dataset.watch);
    });
    tbody.querySelectorAll('[data-copy-cli]').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(btn.dataset.copyCli);
          const orig = btn.textContent;
          btn.textContent = 'Copied!';
          setTimeout(() => { btn.textContent = orig; }, 1200);
        } catch (_e) {
          prompt('Copy download command:', btn.dataset.copyCli);
        }
      };
    });
  }

  // ---- Zero-Server Parquet HTTP Range 2D Rink Replay ----
  async function ensureParquetLibs() {
    if (pqMod && compMod) return { pq: pqMod, compressors: compMod.compressors };
    const [pq, comp] = await Promise.all([
      import('https://cdn.jsdelivr.net/npm/hyparquet@1.20.0/+esm'),
      import('https://cdn.jsdelivr.net/npm/hyparquet-compressors@1.1.1/+esm'),
    ]);
    pqMod = pq;
    compMod = comp;
    return { pq, compressors: comp.compressors };
  }

  let replayState = null;
  let replayRequest = 0;
  let rinkPlayer = null;

  async function openReplay(gameId) {
    const g = catalog && catalog.games && catalog.games[gameId];
    if (!g) return;
    const run = (g.runs || []).find((r) => r.run_id === g.preferred_run) || (g.runs || [])[0];
    if (!run) return;

    const dlg = document.getElementById('ds-replay-dialog');
    const canvas = document.getElementById('ds-rink-canvas');
    const titleEl = document.getElementById('ds-dlg-title');
    const statusEl = document.getElementById('ds-dlg-status-text');
    const segSel = document.getElementById('ds-seg-select');
    const playBtn = document.getElementById('ds-play-btn');
    const scrub = document.getElementById('ds-scrub');
    const clockEl = document.getElementById('ds-clock-label');
    const speedSel = document.getElementById('ds-speed-select');

    if (!rinkPlayer) {
      rinkPlayer = window.DHRinkReplay.create(canvas, { names: true, trails: true, vectors: false, analysis: false });
      rinkPlayer.onTime((t, dur) => {
        if (!replayState) return;
        scrub.value = t.toFixed(2);
        const curSeg = replayState.currentSeg;
        clockEl.textContent = curSeg
          ? `Seg ${curSeg.segment} · P${curSeg.period ?? '?'} · ${t.toFixed(1)}s / ${dur.toFixed(1)}s`
          : `${t.toFixed(1)}s / ${dur.toFixed(1)}s`;
      });
      playBtn.onclick = () => {
        if (!replayState) return;
        if (rinkPlayer.isPlaying()) { rinkPlayer.pause(); playBtn.textContent = '▶ Play'; }
        else { rinkPlayer.play(); playBtn.textContent = '⏸ Pause'; }
      };
      speedSel.onchange = () => { if (rinkPlayer) rinkPlayer.setSpeed(Number(speedSel.value) || 1); };
      scrub.oninput = () => {
        if (!replayState) return;
        rinkPlayer.pause(); playBtn.textContent = '▶ Play';
        rinkPlayer.setTime(Number(scrub.value));
      };
    }

    rinkPlayer.pause();
    playBtn.textContent = '▶ Play';
    titleEl.textContent = `${g.away} @ ${g.home} · ${g.game_id} (run ${run.run_id})`;
    statusEl.textContent = 'Loading roster & segments directly from dataset…';
    segSel.innerHTML = '';
    dlg.showModal();

    const runBase = `${datasetBase}/${run.path}`;
    const requestId = ++replayRequest;
    replayState = null;
    rinkPlayer.load(null);
    playBtn.disabled = scrub.disabled = true;
    try {
      const [rosterRes, segRes] = await Promise.all([
        fetch(`${runBase}/roster.json`),
        fetch(`${runBase}/segments.json`),
      ]);
      if (!rosterRes.ok || !segRes.ok) throw new Error('Could not load roster.json / segments.json');
      const roster = await rosterRes.json();
      const segments = await segRes.json();

      if (requestId !== replayRequest || !dlg.open) return;
      const rosterById = {};
      for (const p of roster.players || []) {
        if (p.player_id != null) rosterById[Number(p.player_id)] = p;
      }

      const colors = window.DHRinkReplay.teamColors(g.home, g.away);
      replayState = {
        game: g, run, runBase, roster, rosterById, segments, colors,
        fileCache: {}, segCache: {}, tracksByUid: null, loadSeq: 0,
      };

      segSel.innerHTML = segments.map((s, idx) => {
        const p = s.period != null ? `P${s.period}` : 'P?';
        const span = s.video_span_sec ? `${(s.video_span_sec[1] - s.video_span_sec[0]).toFixed(0)}s` : '';
        return `<option value="${idx}">Seg ${esc(s.segment)} · ${esc(p)} ${span}</option>`;
      }).join('');
      segSel.onchange = () => loadReplaySegment(Number(segSel.value));
      await loadReplaySegment(0);
    } catch (err) {
      if (requestId !== replayRequest) return;
      statusEl.textContent = `Error: ${err.message}`;
    }
  }

  async function openParquet(st, name) {
    if (st.fileCache[name]) return st.fileCache[name];
    const { pq } = await ensureParquetLibs();
    const url = `${st.runBase}/${name}.parquet`;
    const file = await pq.asyncBufferFromUrl({ url });
    const metadata = await pq.parquetMetadataAsync(file);
    st.fileCache[name] = { file, metadata };
    return st.fileCache[name];
  }

  async function loadTracks(st) {
    if (st.tracksByUid) return st.tracksByUid;
    const { pq, compressors } = await ensureParquetLibs();
    const { file, metadata } = await openParquet(st, 'tracks');
    const map = {};
    await pq.parquetRead({
      file, metadata, compressors,
      columns: ['track_uid', 'role', 'team_side', 'player_id', 'name', 'sweater', 'is_goalie'],
      onComplete: (rows) => {
        for (const r of rows) {
          map[Number(r[0])] = { role: r[1], side: r[2], pid: r[3] != null ? Number(r[3]) : null, name: r[4], sw: r[5], g: !!r[6] };
        }
      },
    });
    st.tracksByUid = map;
    return map;
  }

  async function readSegmentRows(st, name, segNum, columns) {
    const { pq, compressors } = await ensureParquetLibs();
    const { file, metadata } = await openParquet(st, name);
    // Empty segments have no row group. Each table can skip different IDs.
    // Use its own statistics, including every group if a segment spans several.
    let offset = 0;
    const out = [];
    for (const group of metadata.row_groups) {
      const rowStart = offset;
      offset += Number(group.num_rows);
      const rowEnd = offset;
      const stats = group.columns.find(c => c.meta_data.path_in_schema[0] === 'segment')?.meta_data.statistics;
      const lo = stats?.min_value ?? stats?.min;
      const hi = stats?.max_value ?? stats?.max;
      if ((lo != null && segNum < Number(lo)) || (hi != null && segNum > Number(hi))) continue;
      await pq.parquetRead({
        file, metadata, compressors, columns, rowStart, rowEnd,
        onComplete(rows) {
          // Also handles older bundles with missing or mixed segment statistics.
          for (const row of rows) {
            if (row[0] != null && Number(row[0]) === Number(segNum)) out.push(row);
          }
        },
      });
    }
    return out;
  }

  function qx(xf) { return xf == null || !Number.isFinite(xf) ? null : Math.max(0, Math.min(2000, Math.round((xf + 100) * 10))); }
  function qy(yf) { return yf == null || !Number.isFinite(yf) ? null : Math.max(0, Math.min(850, Math.round((42.5 - yf) * 10))); }
  const PSTATE = { tracked: 1, coasted: 2, inferred: 3 };

  async function loadReplaySegment(segIdx) {
    const st = replayState;
    if (!st) return;
    const seg = st.segments[segIdx];
    if (!seg) return;
    const mySeq = ++st.loadSeq;
    const statusEl = document.getElementById('ds-dlg-status-text');
    const playBtn = document.getElementById('ds-play-btn');
    const scrub = document.getElementById('ds-scrub');

    rinkPlayer.pause();
    playBtn.textContent = '▶ Play';

    playBtn.disabled = scrub.disabled = true;
    st.currentSeg = null;
    scrub.value = '0';
    rinkPlayer.load(null);
    if (!st.segCache[seg.segment]) {
      statusEl.textContent = `Streaming segment ${seg.segment} directly from Parquet via HTTP Range requests…`;
      const t0 = performance.now();
      try {
        const [tmap, plRows, pkRows, owRows] = await Promise.all([
          loadTracks(st),
          readSegmentRows(st, 'players', seg.segment, ['segment', 'video_time_sec', 'track_uid', 'team_side', 'player_id', 'x_ft', 'y_ft']),
          readSegmentRows(st, 'puck', seg.segment, ['segment', 'video_time_sec', 'state', 'x_ft', 'y_ft']),
          readSegmentRows(st, 'ownership', seg.segment, ['segment', 'video_time_sec', 'non_broadcast', 'control_player_id', 'control_prob', 'owner_player_id', 'owner_prob']).catch(() => []),
        ]);
        if (st !== replayState || mySeq !== st.loadSeq) return;

        const byT = new Map();
        const entMap = new Map();
        for (const r of plRows) {
          const vt = r[1], uid = r[2] != null ? Number(r[2]) : null, side = r[3], pid = r[4] != null ? Number(r[4]) : null;
          const tr = uid != null ? tmap[uid] : null;
          if (tr && (tr.role === 'official' || tr.role === 'off_ice')) continue;
          const effSide = side || (tr && tr.side);
          if (effSide !== 'home' && effSide !== 'away') continue;
          const x = qx(r[5]), y = qy(r[6]);
          if (vt == null || x == null || y == null) continue;
          const key = pid != null ? `p:${pid}` : (uid != null ? `u:${uid}` : `u:${effSide}`);
          if (!entMap.has(key)) {
            const ri = pid != null ? st.rosterById[pid] : null;
            entMap.set(key, {
              k: key, pid, n: (ri && ri.name) || (tr && tr.name) || null,
              num: (ri && ri.sweater != null) ? ri.sweater : (tr ? tr.sw : null),
              s: effSide === 'home' ? 'h' : 'a',
              pos: ri ? ri.position : null,
              g: ((ri && ri.is_goalie) || (tr && tr.g)) ? 1 : 0,
            });
          }
          const tk = Math.round(vt * 100) / 100;
          if (!byT.has(tk)) byT.set(tk, []);
          byT.get(tk).push([key, x, y]);
        }

        const entities = Array.from(entMap.values());
        const entIdx = new Map(entities.map((e, i) => [e.k, i]));

        const pkByT = new Map();
        for (const r of pkRows) {
          const vt = r[1], sCode = PSTATE[r[2]] || 0, x = qx(r[3]), y = qy(r[4]);
          if (vt == null || !sCode || x == null || y == null) continue;
          const tk = Math.round(vt * 100) / 100;
          const prev = pkByT.get(tk);
          if (!prev || sCode < prev[0]) pkByT.set(tk, [sCode, x, y]);
        }

        const owList = [];
        for (const r of owRows) {
          if (r[2]) continue;
          const vt = r[1];
          if (vt == null) continue;
          let pid = null;
          if (r[3] != null && Number(r[4] || 0) >= 0.4) pid = Number(r[3]);
          else if (r[5] != null && Number(r[6] || 0) >= 0.45) pid = Number(r[5]);
          if (pid != null && entIdx.has(`p:${pid}`)) owList.push([vt, entIdx.get(`p:${pid}`)]);
        }
        owList.sort((a, b) => a[0] - b[0]);

        const allTs = [...new Set([...byT.keys(), ...pkByT.keys()])].sort((a, b) => a - b);
        const v0 = allTs.length ? allTs[0] : (seg.video_span_sec ? seg.video_span_sec[0] : 0);
        const frames = [];
        let owPtr = 0;
        for (const tk of allTs) {
          while (owPtr + 1 < owList.length && owList[owPtr + 1][0] <= tk + 0.08) owPtr++;
          let ownIdx = -1;
          if (owList.length && Math.abs(owList[owPtr][0] - tk) <= 0.14) ownIdx = owList[owPtr][1];
          const pk = pkByT.get(tk) || [0, -1, -1];
          const flat = [];
          for (const [k, x, y] of byT.get(tk) || []) flat.push(entIdx.get(k), x, y);
          frames.push([Math.round((tk - v0) * 100), ownIdx, pk[0], pk[1], pk[2], flat]);
        }

        const ms = Math.round(performance.now() - t0);
        const pInfo = (st.roster.periods || []).find((p) => Number(p.period) === Number(seg.period)) || {};
        const homeAtk = pInfo.home_attacks || '+x';
        st.segCache[seg.segment] = {
          replay: {
            entities, frames,
            home: st.game.home, away: st.game.away,
            ends: {
              home: homeAtk === '+x' ? 'left' : 'right',
              away: homeAtk === '+x' ? 'right' : 'left',
            },
            period: seg.period || 1,
          },
          ms,
          nFrames: frames.length,
        };
      } catch (err) {
        if (st !== replayState || mySeq !== st.loadSeq) return;
        statusEl.textContent = `Parquet stream error: ${err.message}`;
        return;
      }
    }

    const cached = st.segCache[seg.segment];
    if (!cached.nFrames) {
      statusEl.textContent = `No tracking data for segment ${seg.segment}. Choose another segment.`;
      return;
    }
    playBtn.disabled = scrub.disabled = false;
    st.currentSeg = seg;
    const dur = cached.replay.frames.length ? cached.replay.frames[cached.replay.frames.length - 1][0] / 100.0 : 0;
    scrub.max = dur.toFixed(2);
    scrub.value = '0';
    rinkPlayer.load(cached.replay, {
      homeAbbrev: st.game.home,
      awayAbbrev: st.game.away,
      homeColor: st.colors.home,
      awayColor: st.colors.away,
    });
    rinkPlayer.setTime(0);
    statusEl.textContent = `Streamed segment ${seg.segment} (${cached.nFrames} frames) in ${cached.ms} ms directly from Parquet — click any skater to inspect.`;
  }

  let cachedGames = [];
  let cachedTeamStats = {};

  async function loadCatalog() {
    const statusEl = document.getElementById('ds-load-status');
    statusEl.textContent = `Loading catalog from ${hfRepo}…`;
    try {
      const response = await fetch(`${datasetBase}/catalog.json`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      catalog = await response.json();
      cachedGames = Object.values(catalog.games || {});
      cachedTeamStats = computeTeamStats(cachedGames);
      renderKpis(cachedGames, cachedTeamStats);
      renderTeamGrid(cachedGames, cachedTeamStats);
      renderLeaderboard(cachedGames, cachedTeamStats);
      populateFilterSelects(cachedGames);
      renderChips(cachedGames);
      renderTable();
      const updated = catalog.updated_utc ? ` · updated ${catalog.updated_utc.replace('T', ' ').replace('+00:00', ' UTC')}` : '';
      statusEl.textContent = `Source: ${'hf://datasets/' + hfRepo}${updated}`;
      updateHowToSnippets();
    } catch (err) {
      statusEl.textContent = `Could not load the Hugging Face catalog (${err.message}). Please try again later.`;
      document.getElementById('ds-games-tbody').innerHTML =
        `<tr><td colspan="6" class="ds-empty">${esc(statusEl.textContent)}</td></tr>`;
    }
  }

  function updateHowToSnippets() {
    document.getElementById('ds-snippet-submit').textContent =
      `deephockeyvision run --game-id 2026020573 --video game.mp4\n` +
      `deephockeyvision export --game-id 2026020573 --out ./games\n` +
      `deephockeyvision hub submit --repo ${hfRepo} --bundle ./games/2026020573/runs/<run_id>`;
    document.getElementById('ds-snippet-download').textContent =
      `deephockeyvision hub download --repo ${hfRepo} --game-id 2026020058 --out ./games\n` +
      `deephockeyvision view --bundle ./games/2026020058/runs/20261229_v060`;
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (typeof initializePage === 'function') initializePage();

    document.getElementById('ds-team-sort').onchange = (e) => {
      teamSort = e.target.value;
      renderTeamGrid(cachedGames, cachedTeamStats);
    };
    document.getElementById('ds-team-mode').onchange = (e) => {
      teamFilterMode = e.target.value;
      renderTeamGrid(cachedGames, cachedTeamStats);
    };
    document.getElementById('ds-clear-team').onclick = () => {
      selectedTeam = '';
      document.getElementById('ds-team-filter').value = '';
      document.getElementById('ds-missing-team-nudge').hidden = true;
      renderTeamGrid(cachedGames, cachedTeamStats);
      renderTable();
    };

    document.getElementById('ds-season-filter').onchange = renderTable;
    document.getElementById('ds-team-filter').onchange = (e) => {
      selectedTeam = e.target.value;
      document.getElementById('ds-missing-team-nudge').hidden = true;
      renderTeamGrid(cachedGames, cachedTeamStats);
      renderTable();
    };
    document.getElementById('ds-search').oninput = renderTable;
    const dialog = document.getElementById('ds-replay-dialog');
    document.getElementById('ds-dlg-close').onclick = () => dialog.close();
    dialog.onclose = () => {
      ++replayRequest;
      replayState = null;
      rinkPlayer?.pause();
    };

    loadCatalog();
  });
})();
