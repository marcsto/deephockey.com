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
      const statsPath = gameStatsPath(g.game_id);
      const matchupInner = `
            <img src="${logoUrl(g.away)}" alt="${esc(g.away)}" onerror="this.style.display='none'">
            <span class="ds-matchup-team">${esc(g.away)}</span>
            <span style="color:#64748b;font-weight:400">@</span>
            <img src="${logoUrl(g.home)}" alt="${esc(g.home)}" onerror="this.style.display='none'">
            <span class="ds-matchup-team">${esc(g.home)}</span>`;
      const matchupHtml = statsPath
        ? `<a class="ds-matchup ds-matchup-link" href="${esc(statsPath)}" title="Open Deep Hockey game stats page">${matchupInner}
          </a>`
        : `<div class="ds-matchup">${matchupInner}
          </div>`;
      const statsBtnHtml = statsPath
        ? `\n            <a class="ds-btn stats" href="${esc(statsPath)}" title="Open Deep Hockey game stats page">Game Stats</a>`
        : '';
      return `<tr>
        <td>
          ${matchupHtml}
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
            <button type="button" class="ds-btn dhv" data-watch="${esc(g.game_id)}">▶ 2D Rink</button>${statsBtnHtml}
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

  // ---- Zero-Server Parquet HTTP Range 2D Rink Replay (Full Broadcast Engine) ----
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

  let gamesIndexById = null;
  let gamesIndexPromise = null;
  async function ensureGamesIndex() {
    if (gamesIndexById) return gamesIndexById;
    if (gamesIndexPromise) return gamesIndexPromise;
    gamesIndexPromise = (async () => {
      const map = {};
      try {
        const res = await fetch('/games/data/games_index.json');
        if (res.ok) {
          const raw = await res.json();
          const list = Array.isArray(raw) ? raw : (raw && raw.games) || [];
          for (const item of list) {
            if (item && item.game_id) map[String(item.game_id)] = item;
          }
        }
      } catch (_e) { /* optional enrichment */ }
      gamesIndexById = map;
      return gamesIndexById;
    })();
    return gamesIndexPromise;
  }

  function gameStatsPath(gameId) {
    const entry = gamesIndexById && gamesIndexById[String(gameId)];
    const p = entry && typeof entry.path === 'string' ? entry.path.trim() : '';
    return p.startsWith('/games/') ? p : '';
  }

  function buildFallbackGameState(g, roster) {
    const periods = (roster.periods || [])
      .filter((pr) => String(pr.type || '').toUpperCase() !== 'SO')
      .map((pr) => ({
        num: Number(pr.period ?? 1),
        type: String(pr.type || 'REG'),
        start: Number(pr.start_game_time_sec ?? 0),
        len: Number(pr.length_sec ?? 1200),
      }))
      .sort((a, b) => a.start - b.start);
    const maxGameSec = periods.length
      ? periods[periods.length - 1].start + periods[periods.length - 1].len
      : 3600;
    const formatClock = (gSec) => {
      if (!Number.isFinite(gSec)) return { periodLabel: '', clockRem: '', text: '' };
      let pr = periods.find((p) => gSec >= p.start - 0.5 && gSec <= p.start + p.len + 0.5) || periods[periods.length - 1];
      const pNum = pr ? pr.num : (gSec >= 3600 ? 4 : Math.floor(gSec / 1200) + 1);
      const pStart = pr ? pr.start : (pNum <= 3 ? (pNum - 1) * 1200 : 3600);
      const pLen = pr ? pr.len : (pNum <= 3 ? 1200 : 300);
      const rem = Math.max(0, Math.round(pStart + pLen - gSec));
      const pl = pNum <= 3 ? `P${pNum}` : (pNum === 4 ? 'OT' : `${pNum - 3}OT`);
      const clk = `${Math.floor(rem / 60)}:${String(rem % 60).padStart(2, '0')}`;
      return { periodLabel: pl, clockRem: clk, text: `${pl} ${clk}`, periodNum: pNum };
    };
    return {
      homeAbbrev: g.home,
      awayAbbrev: g.away,
      periods,
      maxGameSec,
      goals: [],
      penalties: [],
      penWindows: [],
      pbp: [],
      boxLineById: {},
      formatClock,
      stateAt: (gSec) => {
        const clk = formatClock(gSec);
        return {
          homeAbbrev: g.home,
          awayAbbrev: g.away,
          homeScore: null,
          awayScore: null,
          homeSog: null,
          awaySog: null,
          periodLabel: clk.periodLabel,
          clockRem: clk.clockRem,
          clockText: clk.text,
          periodNum: clk.periodNum,
          gameSec: gSec,
          strength: { label: '', advSide: null, ppRemSec: null, enSide: null },
        };
      },
      buildSegmentEvents: () => null,
    };
  }

  let replayState = null;
  let replayRequest = 0;
  let rinkPlayer = null;
  let dsContinuous = true;
  let dsTransitionTimer = 0;
  let dsLastLineupSig = '';
  let dsLastDvrDrawMs = 0;
  let dsRecTimer = 0;
  let dsRecStartMs = 0;
  let dsLocalVideoUrl = null;
  let dsLocalVideoGameId = null;
  let dsPendingSeek = null;
  let dsVideoOffsetSec = 0;
  let dsCurrentSegV0 = 0;

  function dsSeekRecording(relT) {
    const videoWrap = document.getElementById('ds-video-wrap');
    const videoEl = document.getElementById('ds-video');
    if (!videoWrap || videoWrap.hidden || !videoEl || !videoEl.getAttribute('src')) return;
    const target = Math.max(0, dsCurrentSegV0 + relT + dsVideoOffsetSec);
    dsPendingSeek = target;
    if (videoEl.readyState >= 1) videoEl.currentTime = target;
  }

  function dsPlayRecording() {
    const dlg = document.getElementById('ds-replay-dialog');
    const videoWrap = document.getElementById('ds-video-wrap');
    const videoEl = document.getElementById('ds-video');
    const speedSel = document.getElementById('ds-speed-select');
    const playBtn = document.getElementById('ds-play-btn');
    if (!videoWrap || videoWrap.hidden || !dlg.open || !videoEl || videoEl.readyState < 1) return;
    videoEl.playbackRate = Math.min(4, Math.max(0.25, Number(speedSel.value) || 1));
    videoEl.play().catch((err) => {
      if (err.name === 'AbortError' || videoWrap.hidden) return;
      rinkPlayer?.pause();
      if (playBtn) playBtn.textContent = '▶ Play';
    });
  }

  function dsPauseRecording() {
    const videoEl = document.getElementById('ds-video');
    if (videoEl && !videoEl.paused) videoEl.pause();
  }

  function dsDetachRecording() {
    const videoWrap = document.getElementById('ds-video-wrap');
    const videoEl = document.getElementById('ds-video');
    const pair = document.getElementById('ds-pair');
    const toggleBtn = document.getElementById('ds-video-toggle');
    const soundBtn = document.getElementById('ds-video-sound');
    const fileInput = document.getElementById('ds-video-file');
    dsPauseRecording();
    if (dsLocalVideoUrl) { URL.revokeObjectURL(dsLocalVideoUrl); dsLocalVideoUrl = null; }
    dsLocalVideoGameId = null;
    dsPendingSeek = null;
    dsVideoOffsetSec = 0;
    const offEl = document.getElementById('ds-offset-val');
    if (offEl) offEl.textContent = '0.0s';
    if (videoEl) { videoEl.removeAttribute('src'); videoEl.load(); }
    if (videoWrap) videoWrap.hidden = true;
    if (pair) pair.classList.remove('synced');
    if (toggleBtn) toggleBtn.hidden = true;
    if (soundBtn) soundBtn.hidden = true;
    if (fileInput) fileInput.value = '';
  }

  function dsClearTransition() {
    if (dsTransitionTimer) { clearTimeout(dsTransitionTimer); dsTransitionTimer = 0; }
    rinkPlayer?.setBanner(null);
  }

  function dsComputeGameSec(st, relT) {
    if (!st || !st.currentSeg) return null;
    const seg = st.currentSeg;
    const cached = st.segCache[seg.segment];
    const v0 = cached ? cached.v0 : (seg.video_span_sec ? seg.video_span_sec[0] : 0);
    const tick = cached?.ticks?.get(Math.round(10 * (v0 + relT)));
    const gSpan = seg.game_clock_elapsed_span_sec;
    if (Number.isFinite(tick) && (!gSpan || (tick >= gSpan[0] - 1 && tick <= gSpan[1] + 1))) {
      return tick;
    }
    const vSpan = seg.video_span_sec;
    if (gSpan && vSpan && vSpan[1] > vSpan[0]) {
      const frac = Math.max(0, Math.min(1, ((v0 + relT) - vSpan[0]) / (vSpan[1] - vSpan[0])));
      return gSpan[0] + frac * (gSpan[1] - gSpan[0]);
    }
    if (gSpan) return gSpan[0] + relT;
    return null;
  }

  function dsDrawDvr() {
    const st = replayState;
    const dvrCanvas = document.getElementById('ds-dvr-canvas');
    if (!st || !dvrCanvas) return;
    const w = dvrCanvas.clientWidth || 720;
    const h = 34;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (dvrCanvas.width !== Math.round(w * dpr) || dvrCanvas.height !== Math.round(h * dpr)) {
      dvrCanvas.width = Math.round(w * dpr);
      dvrCanvas.height = Math.round(h * dpr);
      dvrCanvas.style.height = `${h}px`;
    }
    const c = dvrCanvas.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);

    const maxG = Math.max(3600, st.gameState.maxGameSec || 3600);
    const tx = (g) => Math.max(0, Math.min(w, (g / maxG) * w));
    const trackY = 14, trackH = 12;

    c.fillStyle = '#0b1220';
    c.beginPath(); c.roundRect(0, trackY, w, trackH, 4); c.fill();

    for (const s of st.segments) {
      const gSpan = s.game_clock_elapsed_span_sec;
      if (!gSpan || gSpan.length < 2) continue;
      if (s.coverage && s.coverage.player_rows === 0) continue;
      const x1 = tx(gSpan[0]), x2 = tx(gSpan[1]);
      const isCurr = st.currentSeg && s.segment === st.currentSeg.segment;
      c.fillStyle = isCurr ? 'rgba(34, 211, 238, 0.45)' : 'rgba(56, 189, 248, 0.22)';
      c.fillRect(x1, trackY + 1, Math.max(1.5, x2 - x1), trackH - 2);
    }

    for (const pw of st.gameState.penWindows || []) {
      if (!pw.ppSide) continue;
      const x1 = tx(pw.start), x2 = tx(pw.end);
      c.fillStyle = 'rgba(245, 158, 11, 0.36)';
      c.fillRect(x1, trackY + trackH - 4, Math.max(2, x2 - x1), 3);
    }

    const periods = st.gameState.periods.length
      ? st.gameState.periods
      : [{ num: 1, start: 0, len: 1200 }, { num: 2, start: 1200, len: 1200 }, { num: 3, start: 2400, len: 1200 }];
    c.font = '700 9.5px Inter, system-ui, sans-serif';
    c.textBaseline = 'top';
    for (const pr of periods) {
      const x = tx(pr.start);
      if (pr.start > 0) {
        c.strokeStyle = 'rgba(148, 163, 184, 0.38)';
        c.lineWidth = 1;
        c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke();
      }
      const lbl = pr.num <= 3 ? `P${pr.num}` : (pr.num === 4 ? 'OT' : `${pr.num - 3}OT`);
      c.fillStyle = '#94a3b8';
      c.textAlign = 'left';
      c.fillText(lbl, x + 4, 1);
    }

    for (const ev of st.dvrEvents || []) {
      const x = tx(ev.t);
      if (ev.kind === 'chance') {
        c.fillStyle = 'rgba(56, 189, 248, 0.78)';
        c.fillRect(x - 1, trackY + 2, 2, trackH - 4);
      } else if (ev.kind === 'penalty') {
        c.fillStyle = '#fbbf24';
        c.fillRect(x - 1.2, trackY - 1, 2.4, trackH + 2);
      } else if (ev.kind === 'goal') {
        const col = ev.side === 'h' ? st.colors.home : st.colors.away;
        c.fillStyle = col;
        c.beginPath(); c.arc(x, trackY + trackH / 2, 5, 0, 2 * Math.PI); c.fill();
        c.strokeStyle = '#ffffff'; c.lineWidth = 1.4; c.stroke();
      }
    }

    if (Number.isFinite(st.currentGameSec)) {
      const px = tx(st.currentGameSec);
      c.strokeStyle = '#ffffff';
      c.lineWidth = 2;
      c.beginPath(); c.moveTo(px, trackY - 3); c.lineTo(px, trackY + trackH + 3); c.stroke();
      c.fillStyle = '#22d3ee';
      c.beginPath(); c.arc(px, trackY - 3, 3.2, 0, 2 * Math.PI); c.fill();
    }
  }

  function dsJumpToGameSec(gSec) {
    const st = replayState;
    if (!st || !st.segments.length) return;
    dsExitCondensed(false);
    let bestIdx = 0, bestDist = Infinity;
    st.segments.forEach((s, i) => {
      const g = s.game_clock_elapsed_span_sec;
      if (!g || (s.coverage && s.coverage.player_rows === 0)) return;
      const d = gSec < g[0] ? g[0] - gSec : (gSec > g[1] ? gSec - g[1] : 0);
      if (d < bestDist) { bestDist = d; bestIdx = i; }
    });
    const seg = st.segments[bestIdx];
    const g = seg.game_clock_elapsed_span_sec;
    const v = seg.video_span_sec;
    let seekV = null;
    if (g && v && g[1] > g[0]) {
      const frac = Math.max(0, Math.min(1, (gSec - g[0]) / (g[1] - g[0])));
      seekV = v[0] + frac * (v[1] - v[0]);
    }
    loadReplaySegment(bestIdx, seekV);
  }

  function dsExitCondensed(keepPlaying = true) {
    const st = replayState;
    if (!st || !st.condensedActive) return;
    st.condensedActive = false;
    st.condensedEndRel = null;
    document.getElementById('ds-condensed-bar').hidden = true;
    document.getElementById('ds-condensed-btn').setAttribute('aria-pressed', 'false');
    rinkPlayer?.setOption('loopSegment', !dsContinuous);
    if (!keepPlaying && rinkPlayer) {
      rinkPlayer.pause();
      document.getElementById('ds-play-btn').textContent = '▶ Play';
    }
  }

  function dsPlayCondensedAt(idx) {
    const st = replayState;
    if (!st || !st.condensedList.length) return;
    if (idx >= st.condensedList.length) {
      rinkPlayer.pause();
      document.getElementById('ds-play-btn').textContent = '▶ Play';
      const gd = st.gameData;
      const sc = gd ? `${st.game.away} ${gd.game.teams.away.score} – ${gd.game.teams.home.score} ${st.game.home}` : `${st.game.away} @ ${st.game.home}`;
      rinkPlayer.setBanner({
        kicker: 'CONDENSED GAME COMPLETE',
        title: `Final: ${sc}`,
        sub: `${st.condensedList.length} key plays watched · Click Replay or Exit Condensed`,
      });
      return;
    }
    if (idx < 0) idx = 0;
    st.condensedActive = true;
    st.condensedIdx = idx;
    document.getElementById('ds-condensed-bar').hidden = false;
    document.getElementById('ds-condensed-btn').setAttribute('aria-pressed', 'true');
    const item = st.condensedList[idx];
    document.getElementById('ds-cond-info').textContent = `Play ${idx + 1} / ${st.condensedList.length} · ${item.clock} · ${item.title}`;

    if (idx + 1 < st.condensedList.length) {
      const nextSegIdx = st.segments.findIndex((s) => Number(s.segment) === Number(st.condensedList[idx + 1].seg));
      if (nextSegIdx >= 0) dsPrefetchSegment(st, nextSegIdx);
    }

    const segIdx = st.segments.findIndex((s) => Number(s.segment) === Number(item.seg));
    if (segIdx < 0) return dsPlayCondensedAt(idx + 1);
    const startVt = Math.max(0, item.vt - item.leadSec);
    const endVt = item.vt + item.tailSec;
    loadReplaySegment(segIdx, startVt, { condensedEndSec: endVt });
  }

  function dsFindNextPlayableSeg(st, fromIdx) {
    for (let i = fromIdx + 1; i < st.segments.length; i++) {
      const s = st.segments[i];
      if (!s.coverage || s.coverage.player_rows !== 0) return i;
    }
    return -1;
  }

  function dsAdvanceToNextSegment() {
    const st = replayState;
    const dlg = document.getElementById('ds-replay-dialog');
    if (!st || !dlg.open) return;
    if (st.condensedActive) {
      dsPlayCondensedAt(st.condensedIdx + 1);
      return;
    }
    const nextIdx = dsFindNextPlayableSeg(st, st.currentSegIdx);
    if (nextIdx < 0) {
      const gd = st.gameData;
      const sc = gd ? `${st.game.away} ${gd.game.teams.away.score} – ${gd.game.teams.home.score} ${st.game.home}` : `${st.game.away} @ ${st.game.home}`;
      rinkPlayer.setBanner({
        kicker: 'END OF GAME',
        title: `Final: ${sc}`,
        sub: 'All tracked segments completed · Click Replay or any point on the timeline',
      });
      document.getElementById('ds-play-btn').textContent = '▶ Play';
      return;
    }
    const curSeg = st.segments[st.currentSegIdx];
    const nextSeg = st.segments[nextIdx];
    const periodChange = curSeg && nextSeg && Number(nextSeg.period) > Number(curSeg.period);
    const nextClock = nextSeg.game_clock_elapsed_span_sec
      ? st.gameState.formatClock(nextSeg.game_clock_elapsed_span_sec[0]).text
      : `Segment ${nextSeg.segment}`;

    let stoppageSub = '';
    if (periodChange) {
      stoppageSub = `Starting ${nextSeg.period <= 3 ? `Period ${nextSeg.period}` : 'Overtime'} · Teams switch ends`;
    } else if (curSeg && curSeg.game_clock_elapsed_span_sec) {
      const endG = curSeg.game_clock_elapsed_span_sec[1];
      const nearPbp = (st.gameState.pbp || []).find((r) => Number(r.t) >= endG - 3 && Number(r.t) <= endG + 3 && ['goal', 'penalty', 'shot-on-goal'].includes(r.type));
      stoppageSub = nearPbp
        ? `${nearPbp.desc} · Next play ${nextClock}`
        : `Next tracked play at ${nextClock} (Seg ${nextSeg.segment})`;
    }

    const fetchP = fetchReplaySegmentData(st, nextIdx).catch(() => null);
    rinkPlayer.setBanner({
      kicker: periodChange ? 'INTERMISSION' : 'STOPPAGE / WHISTLE',
      title: periodChange ? `End of Period ${curSeg.period}` : `Advancing to ${nextClock}`,
      sub: stoppageSub,
    });

    const mySeq = st.loadSeq;
    const delayMs = periodChange ? 1350 : 850;
    dsTransitionTimer = setTimeout(async () => {
      dsTransitionTimer = 0;
      if (st !== replayState || mySeq !== st.loadSeq || !dlg.open) return;
      await fetchP;
      if (st !== replayState || mySeq !== st.loadSeq || !dlg.open) return;
      loadReplaySegment(nextIdx, null, { autoAdvance: true });
    }, delayMs);
  }

  function initDatasetReplayControls() {
    if (rinkPlayer) return;
    const dlg = document.getElementById('ds-replay-dialog');
    const canvas = document.getElementById('ds-rink-canvas');
    const playBtn = document.getElementById('ds-play-btn');
    const scrub = document.getElementById('ds-scrub');
    const timeEl = document.getElementById('ds-time-label');
    const clockEl = document.getElementById('ds-clock-label');
    const speedSel = document.getElementById('ds-speed-select');
    const contBtn = document.getElementById('ds-cont-btn');
    const orientSel = document.getElementById('ds-orient-select');
    const dvrCanvas = document.getElementById('ds-dvr-canvas');
    const dvrTip = document.getElementById('ds-dvr-tip');
    const lineupA = document.getElementById('ds-lineup-a');
    const lineupH = document.getElementById('ds-lineup-h');
    const stageEl = document.getElementById('ds-stage');
    const pairEl = document.getElementById('ds-pair');
    const videoWrap = document.getElementById('ds-video-wrap');
    const videoEl = document.getElementById('ds-video');
    const videoToggleBtn = document.getElementById('ds-video-toggle');
    const videoSoundBtn = document.getElementById('ds-video-sound');
    const videoFileInput = document.getElementById('ds-video-file');
    const expandBtn = document.getElementById('ds-fullscreen');
    const offsetValEl = document.getElementById('ds-offset-val');

    videoEl.controls = false;
    videoEl.muted = true;
    let dsHideTimer = 0;
    function revealVideoControls() {
      clearTimeout(dsHideTimer);
      stageEl.classList.remove('fr-idle');
      if (stageEl.classList.contains('fr-expanded') && !videoEl.paused) {
        dsHideTimer = setTimeout(() => stageEl.classList.add('fr-idle'), 2600);
      }
    }
    function setVideoExpanded(on) {
      stageEl.classList.toggle('fr-expanded', on);
      expandBtn.textContent = on ? '⛶ Exit fullscreen' : '⛶ Fullscreen';
      expandBtn.setAttribute('aria-label', on ? 'Exit fullscreen' : 'Fullscreen video');
      expandBtn.setAttribute('aria-pressed', String(on));
      if (on) stageEl.querySelector('.gp-replay-bar').append(videoSoundBtn);
      else {
        videoToggleBtn.after(videoSoundBtn);
        if (dlg.open) { rinkPlayer?.resize(); dsDrawDvr(); }
      }
      revealVideoControls();
    }
    function exitVideoFullscreen() {
      if (document.fullscreenElement === stageEl) document.exitFullscreen().catch(() => {});
      setVideoExpanded(false);
    }
    function showRecording(on) {
      if (!on && stageEl.classList.contains('fr-expanded')) exitVideoFullscreen();
      videoWrap.hidden = videoSoundBtn.hidden = !on;
      pairEl.classList.toggle('synced', on);
      videoToggleBtn.textContent = on ? 'XY only' : 'Video + XY';
      if (dlg.open) { rinkPlayer?.resize(); dsDrawDvr(); }
      if (!on) videoEl.pause();
      else if (dlg.open) {
        dsSeekRecording(rinkPlayer ? rinkPlayer.getTime() : 0);
        if (rinkPlayer && rinkPlayer.isPlaying()) dsPlayRecording();
      }
    }

    videoToggleBtn.onclick = () => showRecording(videoWrap.hidden);
    videoSoundBtn.onclick = () => {
      videoEl.muted = !videoEl.muted;
      videoSoundBtn.textContent = videoEl.muted ? 'Unmute' : 'Mute';
    };
    expandBtn.onclick = async () => {
      if (stageEl.classList.contains('fr-expanded')) return exitVideoFullscreen();
      setVideoExpanded(true);
      if (document.fullscreenEnabled && stageEl.requestFullscreen) {
        try { await stageEl.requestFullscreen(); } catch { /* viewport fallback */ }
      }
    };
    document.addEventListener('fullscreenchange', () => {
      if (document.fullscreenElement !== stageEl && stageEl.classList.contains('fr-expanded')) setVideoExpanded(false);
    });
    dlg.addEventListener('cancel', (ev) => {
      if (stageEl.classList.contains('fr-expanded')) { ev.preventDefault(); exitVideoFullscreen(); }
    });
    stageEl.addEventListener('pointermove', revealVideoControls);
    stageEl.addEventListener('focusin', revealVideoControls);
    videoEl.addEventListener('playing', revealVideoControls);
    videoEl.addEventListener('pause', revealVideoControls);
    videoEl.addEventListener('seeked', () => {
      if (dsPendingSeek != null && !videoEl.seeking) dsPendingSeek = null;
    });
    videoEl.onclick = () => {
      if (stageEl.classList.contains('fr-idle')) revealVideoControls();
      else playBtn.click();
    };
    videoEl.onloadedmetadata = () => {
      if (!dlg.open) return;
      if (dsPendingSeek != null) videoEl.currentTime = dsPendingSeek;
      else dsSeekRecording(rinkPlayer ? rinkPlayer.getTime() : 0);
      if (rinkPlayer && rinkPlayer.isPlaying()) dsPlayRecording();
    };
    videoEl.onerror = () => {
      showRecording(false);
      videoToggleBtn.hidden = true;
      document.getElementById('ds-dlg-status-text').textContent = 'Could not decode that video file. 2D XY replay is still active.';
    };
    videoFileInput.addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      if (dsLocalVideoUrl) URL.revokeObjectURL(dsLocalVideoUrl);
      dsLocalVideoUrl = URL.createObjectURL(f);
      dsLocalVideoGameId = replayState ? String(replayState.game.game_id) : null;
      dsPendingSeek = null;
      videoToggleBtn.hidden = false;
      videoEl.preload = 'metadata';
      videoEl.src = dsLocalVideoUrl;
      showRecording(true);
    });

    const updateOffsetLabel = () => {
      const sign = dsVideoOffsetSec > 0 ? '+' : '';
      offsetValEl.textContent = `${sign}${dsVideoOffsetSec.toFixed(1)}s`;
    };
    document.querySelectorAll('#ds-video-offset-bar [data-nudge]').forEach((btn) => {
      btn.onclick = () => {
        dsVideoOffsetSec = Math.round((dsVideoOffsetSec + Number(btn.dataset.nudge)) * 10) / 10;
        updateOffsetLabel();
        dsSeekRecording(rinkPlayer ? rinkPlayer.getTime() : 0);
      };
    });
    document.getElementById('ds-offset-reset').onclick = () => {
      dsVideoOffsetSec = 0;
      updateOffsetLabel();
      dsSeekRecording(rinkPlayer ? rinkPlayer.getTime() : 0);
    };

    rinkPlayer = window.DHRinkReplay.create(canvas, {
      names: true,
      trails: true,
      puckTrail: true,
      vectors: false,
      analysis: true,
      bug: true,
      hull: false,
      lanes: false,
      zoom: 'full',
      flip: false,
      lockTeam: null,
      loopSegment: false,
      readClock: () => videoWrap.hidden ? null :
        (dsPendingSeek != null || videoEl.seeking || videoEl.readyState < 2
          ? rinkPlayer.getTime() : (videoEl.currentTime - dsCurrentSegV0 - dsVideoOffsetSec)),
      seekClock: dsSeekRecording,
    });

    rinkPlayer.onTime((t, dur) => {
      const st = replayState;
      if (!st) return;
      scrub.value = t.toFixed(2);
      timeEl.textContent = `${t.toFixed(1)}s / ${dur.toFixed(1)}s`;
      const gSec = dsComputeGameSec(st, t);
      st.currentGameSec = gSec;
      if (Number.isFinite(gSec)) {
        clockEl.textContent = st.gameState.formatClock(gSec).text;
      } else if (st.currentSeg) {
        clockEl.textContent = `Seg ${st.currentSeg.segment} · P${st.currentSeg.period ?? '?'}`;
      }

      const nowMs = performance.now();
      if (!rinkPlayer.isPlaying() || nowMs - dsLastDvrDrawMs >= 200) {
        dsLastDvrDrawMs = nowMs;
        dsDrawDvr();
      }

      if (dsContinuous && !st.condensedActive && dur > 0 && (dur - t <= 6.5 || t >= dur * 0.72)) {
        const nextIdx = dsFindNextPlayableSeg(st, st.currentSegIdx);
        if (nextIdx >= 0) dsPrefetchSegment(st, nextIdx);
      }

      if (st.condensedActive && st.condensedEndRel != null && rinkPlayer.isPlaying() && t >= st.condensedEndRel) {
        st.condensedEndRel = null;
        rinkPlayer.pause();
        dsPlayCondensedAt(st.condensedIdx + 1);
      }
    });

    rinkPlayer.onEnded(() => {
      const st = replayState;
      if (!st) return;
      if (st.condensedActive || dsContinuous) dsAdvanceToNextSegment();
    });

    rinkPlayer.onFramePlayers((ents, ownerKey, selKey) => {
      const awayEnts = ents.filter((e) => e.s === 'a').sort((a, b) => (a.g - b.g) || ((a.num ?? 99) - (b.num ?? 99)));
      const homeEnts = ents.filter((e) => e.s === 'h').sort((a, b) => (a.g - b.g) || ((a.num ?? 99) - (b.num ?? 99)));
      const sig = `${ownerKey || ''}|${selKey || ''}|${awayEnts.map((e) => e.k).join(',')}|${homeEnts.map((e) => e.k).join(',')}`;
      if (sig === dsLastLineupSig) return;
      dsLastLineupSig = sig;
      const renderChips = (list, target) => {
        target.innerHTML = '';
        for (const e of list) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'fr-pchip' + (e.k === ownerKey ? ' is-owner' : '') + (e.k === selKey ? ' is-sel' : '') + (e.g ? ' is-g' : '');
          const shortName = e.n ? String(e.n).replace(/^(?:[A-Z]\.\s*)+/, '') : (e.g ? 'G' : 'Skater');
          btn.textContent = `${e.num != null ? '#' + e.num + ' ' : ''}${shortName}`;
          btn.title = `Spotlight ${e.n || 'player'} on the rink`;
          btn.onclick = () => rinkPlayer.selectEntity(e.k);
          target.append(btn);
        }
      };
      renderChips(awayEnts, lineupA);
      renderChips(homeEnts, lineupH);
    });

    playBtn.onclick = () => {
      if (!replayState) return;
      dsClearTransition();
      if (rinkPlayer.isPlaying()) {
        rinkPlayer.pause(); playBtn.textContent = '▶ Play';
        dsPauseRecording();
      } else {
        rinkPlayer.play(); playBtn.textContent = '⏸ Pause';
        dsSeekRecording(rinkPlayer.getTime());
        dsPlayRecording();
      }
    };
    document.getElementById('ds-replay-btn').onclick = () => {
      if (!replayState) return;
      dsClearTransition();
      rinkPlayer.setTime(0);
      dsSeekRecording(0);
      rinkPlayer.play();
      dsPlayRecording();
      playBtn.textContent = '⏸ Pause';
    };
    document.getElementById('ds-back-btn').onclick = () => {
      if (!replayState) return;
      rinkPlayer.setTime(rinkPlayer.getTime() - 1);
      dsSeekRecording(rinkPlayer.getTime());
    };
    document.getElementById('ds-ahead-btn').onclick = () => {
      if (!replayState) return;
      rinkPlayer.setTime(rinkPlayer.getTime() + 1);
      dsSeekRecording(rinkPlayer.getTime());
    };
    speedSel.onchange = () => {
      const rate = Number(speedSel.value) || 1;
      rinkPlayer.setSpeed(rate);
      if (videoEl) videoEl.playbackRate = Math.min(4, Math.max(0.25, rate));
      revealVideoControls();
    };
    scrub.oninput = () => {
      if (!replayState) return;
      dsClearTransition();
      rinkPlayer.setTime(Number(scrub.value));
      dsSeekRecording(rinkPlayer.getTime());
    };

    contBtn.onclick = () => {
      dsContinuous = !dsContinuous;
      rinkPlayer.setOption('loopSegment', !dsContinuous);
      contBtn.textContent = dsContinuous ? 'Continuous: ON' : 'Loop Segment';
      contBtn.setAttribute('aria-pressed', String(dsContinuous));
    };

    document.getElementById('ds-prev-seg').onclick = () => {
      if (!replayState) return;
      dsExitCondensed(false);
      if (replayState.currentSegIdx > 0) loadReplaySegment(replayState.currentSegIdx - 1);
    };
    document.getElementById('ds-next-seg').onclick = () => {
      if (!replayState) return;
      dsExitCondensed(false);
      if (replayState.currentSegIdx + 1 < replayState.segments.length) loadReplaySegment(replayState.currentSegIdx + 1);
    };

    document.getElementById('ds-prev-ev').onclick = () => {
      const st = replayState;
      if (!st || !st.dvrEvents.length) return;
      const cur = Number.isFinite(st.currentGameSec) ? st.currentGameSec : 0;
      const prev = [...st.dvrEvents].reverse().find((ev) => ev.t < cur - 4) || st.dvrEvents[st.dvrEvents.length - 1];
      dsJumpToGameSec(Math.max(0, prev.t - 4));
    };
    document.getElementById('ds-next-ev').onclick = () => {
      const st = replayState;
      if (!st || !st.dvrEvents.length) return;
      const cur = Number.isFinite(st.currentGameSec) ? st.currentGameSec : -1;
      const next = st.dvrEvents.find((ev) => ev.t > cur + 4) || st.dvrEvents[0];
      dsJumpToGameSec(Math.max(0, next.t - 4));
    };

    document.getElementById('ds-condensed-btn').onclick = () => {
      if (!replayState) return;
      if (replayState.condensedActive) dsExitCondensed(true);
      else dsPlayCondensedAt(0);
    };
    document.getElementById('ds-cond-prev').onclick = () => { if (replayState) dsPlayCondensedAt(replayState.condensedIdx - 1); };
    document.getElementById('ds-cond-next').onclick = () => { if (replayState) dsPlayCondensedAt(replayState.condensedIdx + 1); };
    document.getElementById('ds-cond-exit').onclick = () => dsExitCondensed(true);

    // Overlays checkboxes & orientation selector
    document.getElementById('ds-chk-bug').onchange = (e) => rinkPlayer.setOption('bug', e.target.checked);
    document.getElementById('ds-chk-names').onchange = (e) => rinkPlayer.setOption('names', e.target.checked);
    document.getElementById('ds-chk-trails').onchange = (e) => rinkPlayer.setOption('trails', e.target.checked);
    document.getElementById('ds-chk-puck').onchange = (e) => rinkPlayer.setOption('puckTrail', e.target.checked);
    document.getElementById('ds-chk-tactical').onchange = (e) => rinkPlayer.setOption('analysis', e.target.checked);
    document.getElementById('ds-chk-zoom').onchange = (e) => rinkPlayer.setOption('zoom', e.target.checked ? 'auto' : 'full');
    document.getElementById('ds-chk-hull').onchange = (e) => rinkPlayer.setOption('hull', e.target.checked);
    document.getElementById('ds-chk-lanes').onchange = (e) => rinkPlayer.setOption('lanes', e.target.checked);
    document.getElementById('ds-chk-vectors').onchange = (e) => rinkPlayer.setOption('vectors', e.target.checked);
    orientSel.onchange = () => {
      const v = orientSel.value;
      if (v === 'broadcast') { rinkPlayer.setOption('lockTeam', null); rinkPlayer.setOption('flip', false); }
      else if (v === 'flip') { rinkPlayer.setOption('lockTeam', null); rinkPlayer.setOption('flip', true); }
      else if (v === 'lock-away') { rinkPlayer.setOption('flip', false); rinkPlayer.setOption('lockTeam', 'away'); }
      else if (v === 'lock-home') { rinkPlayer.setOption('flip', false); rinkPlayer.setOption('lockTeam', 'home'); }
    };

    // DVR Canvas hover + click
    const dvrHit = (ev) => {
      const st = replayState;
      const rect = dvrCanvas.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
      const maxG = Math.max(3600, st?.gameState?.maxGameSec || 3600);
      const gSec = (x / rect.width) * maxG;
      let near = null, bestPx = 10;
      for (const item of (st?.dvrEvents || [])) {
        const px = (item.t / maxG) * rect.width;
        const d = Math.abs(px - x);
        if (d < bestPx) { bestPx = d; near = item; }
      }
      return { x, rectW: rect.width, gSec, near };
    };
    dvrCanvas.addEventListener('pointermove', (ev) => {
      if (!replayState) return;
      const hit = dvrHit(ev);
      dvrTip.hidden = false;
      dvrTip.textContent = hit.near ? hit.near.label : `Jump to ${replayState.gameState.formatClock(hit.gSec).text}`;
      dvrTip.style.left = `${Math.max(8, Math.min(92, (hit.x / hit.rectW) * 100))}%`;
    });
    dvrCanvas.addEventListener('pointerleave', () => { dvrTip.hidden = true; });
    dvrCanvas.addEventListener('click', (ev) => {
      if (!replayState) return;
      const hit = dvrHit(ev);
      dsJumpToGameSec(hit.near ? Math.max(0, hit.near.t - 4) : hit.gSec);
    });

    // Copy link, Record WebM, Snapshot PNG, Shortcuts (?)
    const copyBtn = document.getElementById('ds-copy-link');
    copyBtn.onclick = async () => {
      const st = replayState;
      if (!st || !st.currentSeg) return;
      const cached = st.segCache[st.currentSeg.segment];
      const vt = ((cached ? cached.v0 : 0) + rinkPlayer.getTime()).toFixed(1);
      const url = `${location.origin}${location.pathname}#watch=${st.game.game_id}&seg=${st.currentSeg.segment}&t=${vt}`;
      try { await navigator.clipboard.writeText(url); copyBtn.textContent = '✓ Copied!'; }
      catch { prompt('Copy link to this 2D replay moment:', url); }
      setTimeout(() => { copyBtn.textContent = 'Copy Link'; }, 1800);
    };

    const recBtn = document.getElementById('ds-rec-btn');
    recBtn.onclick = () => {
      if (!replayState) return;
      if (rinkPlayer.isRecording()) { rinkPlayer.stopRecording(); return; }
      const segN = replayState.currentSeg ? replayState.currentSeg.segment : 0;
      const fname = `deephockey-${replayState.game.game_id}-seg${segN}.webm`;
      rinkPlayer.startRecording(fname, 15000, (s) => {
        if (s.error) { document.getElementById('ds-dlg-status-text').textContent = s.error; return; }
        if (s.active) {
          dsRecStartMs = performance.now();
          recBtn.classList.add('fr-rec-active');
          playBtn.textContent = '⏸ Pause';
          dsRecTimer = setInterval(() => {
            recBtn.textContent = `■ Stop ${((performance.now() - dsRecStartMs) / 1000).toFixed(1)}s`;
          }, 120);
        } else {
          if (dsRecTimer) { clearInterval(dsRecTimer); dsRecTimer = 0; }
          recBtn.classList.remove('fr-rec-active');
          recBtn.textContent = s.saved ? '✓ Saved Clip' : '● Rec Clip';
          if (s.saved) setTimeout(() => { recBtn.textContent = '● Rec Clip'; }, 2000);
        }
      });
    };

    document.getElementById('ds-snap-btn').onclick = () => {
      if (!replayState) return;
      const segN = replayState.currentSeg ? replayState.currentSeg.segment : 0;
      rinkPlayer.exportPng(`deephockey-${replayState.game.game_id}-seg${segN}.png`, document.getElementById('ds-dlg-title').textContent);
    };

    const helpBtn = document.getElementById('ds-help-btn');
    const shortcutsEl = document.getElementById('ds-shortcuts');
    helpBtn.onclick = () => {
      shortcutsEl.hidden = !shortcutsEl.hidden;
      helpBtn.setAttribute('aria-pressed', String(!shortcutsEl.hidden));
    };

    dlg.addEventListener('keydown', (e) => {
      if (!dlg.open || !replayState) return;
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' && e.target.type !== 'checkbox' && e.target.type !== 'range') return;
      if (tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault(); playBtn.click();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        rinkPlayer.setTime(rinkPlayer.getTime() - (rinkPlayer.isPlaying() ? 2.0 : 0.1));
        dsSeekRecording(rinkPlayer.getTime());
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        rinkPlayer.setTime(rinkPlayer.getTime() + (rinkPlayer.isPlaying() ? 2.0 : 0.1));
        dsSeekRecording(rinkPlayer.getTime());
      } else if (e.key === '[') {
        e.preventDefault();
        if (replayState.condensedActive) dsPlayCondensedAt(replayState.condensedIdx - 1);
        else if (replayState.currentSegIdx > 0) loadReplaySegment(replayState.currentSegIdx - 1);
      } else if (e.key === ']') {
        e.preventDefault();
        if (replayState.condensedActive) dsPlayCondensedAt(replayState.condensedIdx + 1);
        else if (replayState.currentSegIdx + 1 < replayState.segments.length) loadReplaySegment(replayState.currentSegIdx + 1);
      } else if (e.key.toLowerCase() === 'z') {
        const cb = document.getElementById('ds-chk-zoom');
        cb.checked = !cb.checked; rinkPlayer.setOption('zoom', cb.checked ? 'auto' : 'full');
      } else if (e.key.toLowerCase() === 'f') {
        orientSel.value = orientSel.value === 'flip' ? 'broadcast' : 'flip';
        orientSel.dispatchEvent(new Event('change'));
      } else if (e.key.toLowerCase() === 'b') {
        const cb = document.getElementById('ds-chk-bug');
        cb.checked = !cb.checked; rinkPlayer.setOption('bug', cb.checked);
      } else if (e.key.toLowerCase() === 'm' && !videoWrap.hidden) {
        videoSoundBtn.click();
      } else if (e.key === '?') {
        helpBtn.click();
      }
    });

    window.addEventListener('resize', () => { if (dlg.open) dsDrawDvr(); });
  }

  async function openReplay(gameId, initialSegNum, initialVt) {
    const g = catalog && catalog.games && catalog.games[gameId];
    if (!g) return;
    const run = (g.runs || []).find((r) => r.run_id === g.preferred_run) || (g.runs || [])[0];
    if (!run) return;

    initDatasetReplayControls();
    dsClearTransition();
    if (dsLocalVideoGameId && dsLocalVideoGameId !== String(g.game_id)) {
      dsDetachRecording();
    }

    const dlg = document.getElementById('ds-replay-dialog');
    const titleEl = document.getElementById('ds-dlg-title');
    const statusEl = document.getElementById('ds-dlg-status-text');
    const segSel = document.getElementById('ds-seg-select');
    const playBtn = document.getElementById('ds-play-btn');
    const scrub = document.getElementById('ds-scrub');
    const reportLink = document.getElementById('ds-game-report-link');
    const condBtn = document.getElementById('ds-condensed-btn');
    const orientSel = document.getElementById('ds-orient-select');

    const colors = window.DHRinkReplay.teamColors(g.home, g.away);
    document.getElementById('ds-lineup-tag-a').textContent = g.away;
    document.getElementById('ds-lineup-tag-a').style.borderColor = colors.away;
    document.getElementById('ds-lineup-tag-h').textContent = g.home;
    document.getElementById('ds-lineup-tag-h').style.borderColor = colors.home;
    orientSel.options[2].textContent = `Lock ${g.away} →`;
    orientSel.options[3].textContent = `Lock ${g.home} →`;

    rinkPlayer.pause();
    dsPauseRecording();
    playBtn.textContent = '▶ Play';
    titleEl.textContent = `${g.away} @ ${g.home} · ${g.game_id}`;
    statusEl.textContent = 'Loading game metadata & segments…';
    segSel.innerHTML = '';
    reportLink.hidden = true;
    condBtn.hidden = true;
    document.getElementById('ds-condensed-bar').hidden = true;
    document.getElementById('ds-prev-ev').hidden = true;
    document.getElementById('ds-next-ev').hidden = true;
    if (!dlg.open) dlg.showModal();

    const runBase = `${datasetBase}/${run.path}`;
    const requestId = ++replayRequest;
    replayState = null;
    rinkPlayer.load(null, { colors, homeAbbrev: g.home, awayAbbrev: g.away });
    rinkPlayer.setBanner({ kicker: 'LOADING', title: `${g.away} at ${g.home}`, sub: 'Fetching roster, segments & game metadata…' });
    playBtn.disabled = scrub.disabled = true;

    try {
      const idxMap = await ensureGamesIndex();
      const pageEntry = idxMap[String(g.game_id)];
      const gameDataPromise = pageEntry && pageEntry.path
        ? fetch(`${pageEntry.path}game_data.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
        : Promise.resolve(null);

      const [rosterRes, segRes, gameData] = await Promise.all([
        fetch(`${runBase}/roster.json`),
        fetch(`${runBase}/segments.json`),
        gameDataPromise,
      ]);
      if (!rosterRes.ok || !segRes.ok) throw new Error('Could not load roster.json / segments.json');
      const roster = await rosterRes.json();
      const segments = await segRes.json();

      if (requestId !== replayRequest || !dlg.open) return;

      if (pageEntry && pageEntry.path) {
        reportLink.href = pageEntry.path;
        reportLink.hidden = false;
      }

      const rosterById = {};
      for (const p of roster.players || []) {
        if (p.player_id != null) rosterById[Number(p.player_id)] = p;
      }

      const gameState = gameData
        ? window.DHRinkReplay.buildGameStateIndex(gameData)
        : buildFallbackGameState(g, roster);

      // Build DVR markers & Condensed playlist when gameData is available
      const dvrEvents = [];
      const condensedList = [];
      if (gameData) {
        for (const goal of gameState.goals) {
          dvrEvents.push({ t: Number(goal.t), kind: 'goal', side: goal.s, label: `${gameState.formatClock(Number(goal.t)).text} · ${goal.desc}` });
        }
        for (const pen of gameState.penalties) {
          dvrEvents.push({ t: Number(pen.t), kind: 'penalty', side: pen.s, label: `${gameState.formatClock(Number(pen.t)).text} · ${pen.desc}` });
        }
        for (const sh of (gameData.tactical_maps?.shots || [])) {
          if (sh.t === 'G' || Number(sh.vxg || 0) < 0.14 || sh.seg == null || sh.vt == null) continue;
          const pbpRow = gameState.pbp.find((r) => r.eid === sh.eid);
          if (pbpRow && Number.isFinite(Number(pbpRow.t))) {
            dvrEvents.push({ t: Number(pbpRow.t), kind: 'chance', side: sh.s, label: `${gameState.formatClock(Number(pbpRow.t)).text} · High-Danger Chance (xG ${Number(sh.vxg).toFixed(2)})` });
          }
        }
        dvrEvents.sort((a, b) => a.t - b.t);

        const segNums = new Set(segments.filter((s) => !s.coverage || s.coverage.player_rows !== 0).map((s) => Number(s.segment)));
        const seenEids = new Set();
        const kp = gameData.key_plays || {};
        for (const cat of ['goals', 'saves', 'turnovers', 'oz_cycles']) {
          for (const it of kp[cat] || []) {
            if (it.segment == null || it.video_time_sec == null || !segNums.has(Number(it.segment))) continue;
            if (it.event_id != null) {
              if (seenEids.has(it.event_id)) continue;
              seenEids.add(it.event_id);
            }
            condensedList.push({
              cat, seg: Number(it.segment), vt: Number(it.video_time_sec), gameSec: Number(it.game_sec || 0),
              title: it.title || `${it.period_label || ''} ${it.clock_rem || ''}`,
              clock: `${it.period_label || ''} ${it.clock_rem || ''}`.trim(),
              leadSec: cat === 'oz_cycles' ? 2 : 6,
              tailSec: cat === 'oz_cycles' ? 14 : 4,
            });
          }
        }
        condensedList.sort((a, b) => a.gameSec - b.gameSec || a.vt - b.vt);
      }

      document.getElementById('ds-dvr-legend').hidden = dvrEvents.length === 0;
      document.getElementById('ds-prev-ev').hidden = dvrEvents.length === 0;
      document.getElementById('ds-next-ev').hidden = dvrEvents.length === 0;
      if (condensedList.length >= 2) {
        condBtn.textContent = `✦ Condensed (${condensedList.length})`;
        condBtn.hidden = false;
      }

      replayState = {
        game: g, run, runBase, roster, rosterById, segments, colors,
        gameData, gameState, dvrEvents, condensedList,
        fileCache: {}, segCache: {}, segPromises: {},
        tracksByUid: null, tracksPromise: null,
        loadSeq: 0, currentSegIdx: 0, currentSeg: null, currentGameSec: null,
        prefetchedSeg: -1, condensedActive: false, condensedIdx: 0, condensedEndRel: null,
      };

      segSel.innerHTML = segments.map((s, idx) => {
        const gSpan = s.game_clock_elapsed_span_sec;
        const span = gSpan
          ? `${gameState.formatClock(gSpan[0]).text} → ${gameState.formatClock(gSpan[1]).text}`
          : `P${s.period ?? '?'}`;
        return `<option value="${idx}">Seg ${esc(s.segment)} · ${esc(span)}</option>`;
      }).join('');
      segSel.onchange = () => { dsExitCondensed(false); loadReplaySegment(Number(segSel.value)); };

      let startIdx = 0;
      if (initialSegNum != null) {
        const found = segments.findIndex((s) => Number(s.segment) === Number(initialSegNum));
        if (found >= 0) startIdx = found;
      }
      dsDrawDvr();
      await loadReplaySegment(startIdx, initialVt);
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
    if (st.tracksPromise) return st.tracksPromise;
    st.tracksPromise = (async () => {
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
    })();
    return st.tracksPromise;
  }

  async function readSegmentRows(st, name, segNum, columns) {
    const { pq, compressors } = await ensureParquetLibs();
    const { file, metadata } = await openParquet(st, name);
    let offset = 0;
    const out = [];
    for (const group of metadata.row_groups) {
      const rowStart = offset;
      offset += Number(group.num_rows);
      const rowEnd = offset;
      const stats = group.columns.find((c) => c.meta_data.path_in_schema[0] === 'segment')?.meta_data.statistics;
      const lo = stats?.min_value ?? stats?.min;
      const hi = stats?.max_value ?? stats?.max;
      if ((lo != null && segNum < Number(lo)) || (hi != null && segNum > Number(hi))) continue;
      await pq.parquetRead({
        file, metadata, compressors, columns, rowStart, rowEnd,
        onComplete(rows) {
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

  async function fetchReplaySegmentData(st, segIdx) {
    const seg = st.segments[segIdx];
    if (!seg) return null;
    const segNum = seg.segment;
    if (st.segCache[segNum]) return st.segCache[segNum];
    if (st.segPromises[segNum]) return st.segPromises[segNum];

    st.segPromises[segNum] = (async () => {
      const t0 = performance.now();
      const [tmap, plRows, pkRows, owRows] = await Promise.all([
        loadTracks(st),
        readSegmentRows(st, 'players', segNum, ['segment', 'video_time_sec', 'track_uid', 'team_side', 'player_id', 'x_ft', 'y_ft']),
        readSegmentRows(st, 'puck', segNum, ['segment', 'video_time_sec', 'state', 'x_ft', 'y_ft']),
        readSegmentRows(st, 'ownership', segNum, ['segment', 'video_time_sec', 'non_broadcast', 'control_player_id', 'control_prob', 'owner_player_id', 'owner_prob', 'period', 'game_time_sec']).catch(() => []),
      ]);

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

      const entities = Array.from(entMap.values()).sort((a, b) => (a.s > b.s ? 1 : a.s < b.s ? -1 : (a.num != null ? a.num : 999) - (b.num != null ? b.num : 999)));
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
      const ticks = new Map();
      for (const r of owRows) {
        if (r[2]) continue;
        const vt = r[1];
        if (vt == null) continue;
        if (Number.isFinite(r[8])) ticks.set(Math.round(10 * vt), r[8]);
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
      const ends = {
        home: homeAtk === '+x' ? 'left' : 'right',
        away: homeAtk === '+x' ? 'right' : 'left',
      };
      const liveEvents = st.gameState.buildSegmentEvents(segNum, v0, ends, seg.game_clock_elapsed_span_sec);
      const payload = {
        replay: {
          entities, frames,
          home: st.game.home, away: st.game.away,
          ends,
          period: seg.period || 1,
          liveEvents,
        },
        v0,
        ticks,
        ms,
        nFrames: frames.length,
        rows: plRows.length,
      };
      st.segCache[segNum] = payload;
      return payload;
    })();

    try {
      return await st.segPromises[segNum];
    } finally {
      delete st.segPromises[segNum];
    }
  }

  function dsPrefetchSegment(st, segIdx) {
    if (!st || segIdx < 0 || segIdx >= st.segments.length) return;
    const segNum = st.segments[segIdx].segment;
    if (st.segCache[segNum] || st.segPromises[segNum] || st.prefetchedSeg === segNum) return;
    st.prefetchedSeg = segNum;
    fetchReplaySegmentData(st, segIdx).catch(() => {});
  }

  async function loadReplaySegment(segIdx, seekVideoSec, opts) {
    const st = replayState;
    if (!st) return;
    const o = opts || {};
    dsClearTransition();
    const seg = st.segments[segIdx];
    if (!seg) return;
    const mySeq = ++st.loadSeq;
    st.currentSegIdx = segIdx;
    st.prefetchedSeg = -1;
    const statusEl = document.getElementById('ds-dlg-status-text');
    const playBtn = document.getElementById('ds-play-btn');
    const scrub = document.getElementById('ds-scrub');
    const segSel = document.getElementById('ds-seg-select');
    segSel.value = String(segIdx);

    rinkPlayer.pause();
    dsPauseRecording();
    playBtn.textContent = '▶ Play';

    if (!st.segCache[seg.segment]) {
      playBtn.disabled = scrub.disabled = true;
      st.currentSeg = seg;
      const gStart = seg.game_clock_elapsed_span_sec ? seg.game_clock_elapsed_span_sec[0] : null;
      rinkPlayer.load(null, {
        colors: st.colors,
        homeAbbrev: st.game.home,
        awayAbbrev: st.game.away,
        bugState: st.gameState.stateAt(gStart, seg.segment, null),
      });
      rinkPlayer.setBanner({
        kicker: 'STREAMING',
        title: `Loading Segment ${seg.segment}…`,
        sub: seg.game_clock_elapsed_span_sec
          ? `${st.gameState.formatClock(seg.game_clock_elapsed_span_sec[0]).text} → ${st.gameState.formatClock(seg.game_clock_elapsed_span_sec[1]).text}`
          : 'Parquet HTTP Range read',
      });
      statusEl.textContent = `Streaming segment ${seg.segment} via Parquet HTTP Range requests…`;
      try {
        await fetchReplaySegmentData(st, segIdx);
      } catch (err) {
        if (st !== replayState || mySeq !== st.loadSeq) return;
        statusEl.textContent = `Parquet stream error: ${err.message}`;
        return;
      }
    }

    if (st !== replayState || mySeq !== st.loadSeq || !document.getElementById('ds-replay-dialog').open) return;
    const cached = st.segCache[seg.segment];
    if (!cached || !cached.nFrames) {
      if (o.autoAdvance) {
        const nextIdx = dsFindNextPlayableSeg(st, segIdx);
        if (nextIdx >= 0) return loadReplaySegment(nextIdx, null, o);
      }
      statusEl.textContent = `No tracking data for segment ${seg.segment}. Choose another segment.`;
      return;
    }

    playBtn.disabled = scrub.disabled = false;
    st.currentSeg = seg;
    dsCurrentSegV0 = cached.v0;
    const dur = cached.replay.frames.length ? cached.replay.frames[cached.replay.frames.length - 1][0] / 100.0 : 0;
    scrub.max = dur.toFixed(2);
    rinkPlayer.setOption('loopSegment', !dsContinuous && !st.condensedActive);
    rinkPlayer.load(cached.replay, {
      colors: st.colors,
      homeAbbrev: st.game.home,
      awayAbbrev: st.game.away,
      boxLineById: st.gameState.boxLineById,
      getBugState: (t) => {
        const gSec = dsComputeGameSec(st, t);
        return st.gameState.stateAt(gSec, seg.segment, cached.v0 + t);
      },
    });

    const offset = seekVideoSec != null ? Math.max(0, seekVideoSec - cached.v0) : 0;
    const rel = offset >= dur ? Math.max(0, dur - 4) : offset;
    scrub.value = rel.toFixed(2);
    rinkPlayer.setTime(rel);
    dsSeekRecording(rel);
    st.currentGameSec = dsComputeGameSec(st, rel);
    dsDrawDvr();

    if (st.condensedActive && o.condensedEndSec != null) {
      st.condensedEndRel = Math.min(dur, Math.max(rel + 2, o.condensedEndSec - cached.v0));
    } else {
      st.condensedEndRel = null;
    }

    statusEl.textContent = `Segment ${seg.segment} of ${st.segments.length} (${cached.rows.toLocaleString()} rows · ${cached.ms} ms via Parquet Range read)`;
    if (dur > 0) {
      dsPlayRecording();
      rinkPlayer.play();
      playBtn.textContent = '⏸ Pause';
    }
  }

  let cachedGames = [];
  let cachedTeamStats = {};

  async function loadCatalog() {
    const statusEl = document.getElementById('ds-load-status');
    statusEl.textContent = `Loading catalog from ${hfRepo}…`;
    try {
      const [response] = await Promise.all([
        fetch(`${datasetBase}/catalog.json`),
        ensureGamesIndex(),
      ]);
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

      // Deep-link support: /dataset/#watch=2026020626&seg=9&t=1665.0
      const hashM = /^#watch=(\d+)/.exec(location.hash || '');
      if (hashM && catalog.games && catalog.games[hashM[1]]) {
        const segM = /seg=(\d+)/.exec(location.hash);
        const tM = /t=(\d+(?:\.\d+)?)/.exec(location.hash);
        openReplay(hashM[1], segM ? Number(segM[1]) : null, tM ? Number(tM[1]) : null);
      }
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
      dsClearTransition();
      dsPauseRecording();
      if (document.fullscreenElement === document.getElementById('ds-stage')) {
        document.exitFullscreen().catch(() => {});
      }
      document.getElementById('ds-stage')?.classList.remove('fr-expanded');
      if (rinkPlayer?.isRecording()) rinkPlayer.stopRecording();
      ++replayRequest;
      replayState = null;
      rinkPlayer?.pause();
    };

    loadCatalog();
  });
})();
