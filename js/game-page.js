/* DeepHockey Game Report Interactive Controller. */
'use strict';

(() => {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const mmss = (sec) => {
    if (sec == null || Number.isNaN(Number(sec))) return '—';
    const s = Math.max(0, Math.round(Number(sec)));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const fmtSigned = (v, d = 1, suf = '') => {
    if (v == null || Number.isNaN(Number(v))) return '—';
    const n = Number(v);
    const z = Math.abs(n) < 0.5 * Math.pow(10, -d) ? 0 : n;
    return `${z >= 0 ? '+' : '−'}${Math.abs(z).toFixed(d)}${suf}`;
  };
  const fmtPct = (v) => (v == null || Number.isNaN(Number(v)) ? '—' : `${Number(v).toFixed(1)}%`);
  const hexToRgba = (hex, alpha) => {
    const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(String(hex || ''));
    if (!m) return `rgba(96, 165, 250, ${alpha})`;
    return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${alpha})`;
  };

  let G = null;        // game_data.json
  let showGoal, showShots;
  let CTX = null;      // season_context_<season>.json
  let COLORS = null;
  let fullReplay = null;
  let tacticalMap = null;
  let theaterPlayer = null;
  let currentTheaterPlay = null;
  let jumpToPlayerMap = null;

  const ui = {
    theaterCat: 'goals',
    teamGroup: 'overview',
    playerTab: 'possession',
    playerSide: 'both',
    contextMode: 'season', // 'season' | 'rank' | 'clean'
    sortKey: 'poss_s',
    sortDir: -1,
    ledgerTab: 'passes',
  };

  // A goal and the next faceoff can share a clock reading. Older exports
  // sometimes linked the next shift. Keep the official event and NHL clip,
  // but withhold the jump across the theater, map, ledger and impact cards.
  function checkGoalReplays(game) {
    const segments = new Map((game.provenance?.segments || []).map(s => [s.seg, s]));
    const held = new Set();
    for (const goal of game.key_plays?.goals || []) {
      const seg = segments.get(goal.segment);
      if (!seg?.g || !Number.isFinite(goal.game_sec)) continue;
      if (seg.g[0] >= goal.game_sec && seg.g[1] > goal.game_sec + 2) {
        held.add(goal.event_id);
        goal.replay = goal.segment = goal.video_time_sec = null;
        goal.replayUnavailable = 'Tracking starts after the scoring play.';
      }
    }
    if (!held.size) return;
    for (const shot of game.tactical_maps?.shots || []) {
      if (held.has(shot.eid)) shot.seg = shot.vt = null;
    }
    for (const row of game.ledgers?.pbp || []) {
      if (held.has(row.eid)) row.vt = null;
    }
  }

  async function init() {
    const body = document.body;
    const gameUrl = body.dataset.gameJson;
    if (!gameUrl) return;

    const [gameRes, ctxRes] = await Promise.all([
      fetch(gameUrl),
      body.dataset.seasonContext ? fetch(body.dataset.seasonContext).catch(() => null) : Promise.resolve(null),
    ]);
    G = await gameRes.json();
    checkGoalReplays(G);
    if (ctxRes && ctxRes.ok) {
      try { CTX = window.DHGameInsights?.context(G, await ctxRes.json()); } catch (_e) { CTX = null; }
    }

    const homeAb = G.game.teams.home.abbrev;
    const awayAb = G.game.teams.away.abbrev;
    COLORS = window.DHRinkReplay.teamColors(homeAb, awayAb);

    fullReplay = window.DHFullReplay.create(G, COLORS);

    renderStory();
    initTheater();
    renderFlowChart();
    initTacticalMaps();
    window.DHGameInsights?.render(G, { esc, mmss, play: showGoal, map: showShots, replay: fullReplay });
    renderTeamStats();
    window.DHSpecialTeams?.render(G, {esc, replay: fullReplay});
    if (window.DHImpactChart) {
      window.DHImpactChart.init(
        G,
        COLORS,
        (mode, a, b, label, eventId) => {
          if (mode === 'seg') fullReplay.openAtSegment(a, b, label, eventId);
          else fullReplay.openAtGameSec(a, label);
        },
        (pid) => openPlayerCard(pid),
        (pid) => { if (jumpToPlayerMap) jumpToPlayerMap(pid); }
      );
    }
    initPlayerTables();
    initLedgers();
    renderProvenance();
    initShareButtons();
    initStatGuides();
    // These sections are built after the browser resolves the initial URL.
    if (['#zone-entries','#biggest-chances','#creation','#special-teams'].includes(location.hash)) {
      document.getElementById(location.hash.slice(1))?.scrollIntoView();
    }
    // Deep-link directly into the 2D Full-Game Explorer (#replay=seg:9,t:1669.4 or #replay=condensed)
    const hashReplay = /^#replay=(.+)$/.exec(location.hash || '');
    const qsParams = new URLSearchParams(location.search);
    if (hashReplay && hashReplay[1] === 'condensed' && fullReplay.hasCondensed) {
      fullReplay.openCondensed();
    } else if (hashReplay) {
      const mSeg = /seg:(\d+)/.exec(hashReplay[1]);
      const mT = /t:(\d+(?:\.\d+)?)/.exec(hashReplay[1]);
      if (mSeg) {
        fullReplay.openAtSegment(Number(mSeg[1]), mT ? Number(mT[1]) : null, `${awayAb} at ${homeAb} — Shared 2D Moment`);
      }
    } else if (qsParams.has('replay_seg')) {
      const segN = Number(qsParams.get('replay_seg'));
      const tVal = qsParams.has('replay_t') ? Number(qsParams.get('replay_t')) : null;
      if (Number.isFinite(segN)) {
        fullReplay.openAtSegment(segN, Number.isFinite(tVal) ? tVal : null, `${awayAb} at ${homeAb} — Shared 2D Moment`);
      }
    }
    if (G.provenance.coverage.live_play_pct < 75) {
      for (const id of ['sec-team','sec-players','sec-impact','sec-maps']) {
        document.querySelector('#'+id+' .gp-sec-head')?.insertAdjacentHTML('afterend',
          '<p class="gp-coverage-warn">Partial camera coverage · Tracking totals reflect observed play only.</p>');
      }
    }
  }

  function initStatGuides() {
    if (!window.DHStatGlossary) return;
    window.DHStatGlossary.init();
    window.DHStatGlossary.prepareHeaders(document);

    const bind = (id, fn) => {
      const btn = document.getElementById(id);
      if (btn) btn.addEventListener('click', fn);
    };
    bind('btn-guide-story', () => {
      window.DHStatGlossary.openGuide({
        title: 'Game Story & Ledger Metrics',
        subtitle: 'How the Goal-Margin Ledger breaks down the final score alongside Vision xG.',
        keys: ['vision_xg', 'pbp_xg', 'chances', 'finishing', 'goaltending', 'unsplit', 'gs'],
      });
    });
    bind('btn-guide-maps', () => {
      window.DHStatGlossary.openGuide({
        title: 'Tactical Maps & Chance Origins',
        subtitle: 'Definitions for shot origins, pre-shot passing lanes, and blue-line entries.',
        keys: ['origin_rush', 'origin_sustained', 'origin_faceoff', 'origin_power_play', 'origin_untracked', 'vision_xg', 'royal_road', 'ctrl_entries'],
      });
    });
    bind('btn-guide-impact', () => {
      if (document.getElementById('sec-impact').dataset.model === '3') {
        window.DHStatGlossary.openGuide({
          title: `Impact Card · V${G.player_impact_v3.revision || '3'} · Beta`,
          subtitle: 'Which plays helped or hurt? Tap a component on the card to revisit its definition.',
          keys: ['v3_net', 'v3_offense', 'v3_defense', 'v3_shooting', 'v3_creation', 'v3_transition',
                 'v3_attack', 'v3_blocks', 'v3_management', 'v3_suppression', 'v3_zone'],
        });
        return;
      }
      window.DHStatGlossary.openGuide({
        title: 'Player Impact Rating Guide',
        subtitle: 'Every bar is TOI-expected vs position average (F or D), split into 7 auditable components.',
        keys: ['imp_net', 'imp_offense', 'imp_defense', 'off_finishing', 'off_playmaking', 'off_possession', 'off_on_ice', 'def_xga', 'def_oz_suppress', 'def_microstats'],
      });
    });
  }

  // =========================================================================
  // 2. THE STORY IN 15 SECONDS
  // =========================================================================
  function renderStory() {
    const mount = document.getElementById('story-mount');
    const st = G.story || {};
    const home = G.game.teams.home, away = G.game.teams.away;
    const hScore = Number(home.score || 0), aScore = Number(away.score || 0);
    const scoreDiff = hScore - aScore;
    const homeWon = scoreDiff >= 0;
    const winAb = homeWon ? home.abbrev : away.abbrev;

    const led = st.ledger || {};
    const tot = led.totals || {};
    const vxg = (st.vision_xg && st.vision_xg.team) || {};
    const hVxg = (vxg.home && vxg.home.vision_xg != null) ? vxg.home.vision_xg : (st.team && st.team.home ? st.team.home.xg : 0);
    const aVxg = (vxg.away && vxg.away.vision_xg != null) ? vxg.away.vision_xg : (st.team && st.team.away ? st.team.away.xg : 0);
    const hPxg = st.team && st.team.home ? st.team.home.xg : 0;
    const aPxg = st.team && st.team.away ? st.team.away.xg : 0;

    // Ledger totals are stored from Home perspective:
    //   home_G - away_G = chances + home_finishing + home_goaltending + unsplit
    // When Away wins, flip perspective: away_finishing = -home_goaltending, away_goaltending = -home_finishing.
    const chances = homeWon ? (tot.chances || 0) : -(tot.chances || 0);
    const finishing = homeWon ? (tot.finishing || 0) : -(tot.goaltending || 0);
    const goaltending = homeWon ? (tot.goaltending || 0) : -(tot.finishing || 0);
    const unsplit = homeWon ? (led.unsplit || 0) : -(led.unsplit || 0);

    const pillCls = (v) => (v > 0.15 ? 'gp-pos' : v < -0.15 ? 'gp-neg' : '');
    const stars = (st.three_stars || []).slice(0, 3);
    const officialStars = (st.official_three_stars || []).slice(0, 3);
    const minGp = (CTX && CTX.min_gp_for_delta) || 3;

    // Helper: season game-rank badge from CTX.game_distributions (e.g. "3rd-most of 34 tracked games")
    const seasonRankBadge = (distKey, val) => {
      const arr = CTX && CTX.game_distributions && CTX.game_distributions[distKey];
      if (!arr || arr.length < 10 || val == null) return '';
      const v = Number(val);
      let rk = 1;
      for (const x of arr) { if (x > v + 1e-6) rk++; else break; }
      const nGames = CTX.games_tracked || Math.round(arr.length / 2);
      if (rk <= 5) {
        const ord = rk === 1 ? '1st' : (rk === 2 ? '2nd' : (rk === 3 ? '3rd' : `${rk}th`));
        return `<span class="gp-rank-badge" title="Ranked #${rk} out of ${arr.length} team-games (${nGames} tracked games this season)">${ord} of ${arr.length} team-games</span>`;
      }
      return '';
    };

    // Auto-generated DeepHockeyVision standouts
    const skaters = G.skaters || [];
    const callouts = [];
    const zp = ((G.deep_summary && G.deep_summary.zonal_possession && G.deep_summary.zonal_possession.all) || {});
    if (zp.home && zp.away) {
      const lead = (zp.home.oz_s || 0) >= (zp.away.oz_s || 0)
        ? { ab: home.abbrev, oz: zp.home.oz_s, opp: zp.away.oz_s, sh: zp.home.share_pct }
        : { ab: away.abbrev, oz: zp.away.oz_s, opp: zp.home.oz_s, sh: zp.away.share_pct };
      const shTxt = lead.sh != null ? `controlled <strong>${lead.sh}%</strong> of puck time and ` : '';
      const ozBadge = seasonRankBadge('oz_s', lead.oz);
      callouts.push({
        tag: 'Zonal Puck Control',
        html: `<strong>${esc(lead.ab)}</strong> ${shTxt}held the puck in the offensive zone for <strong>${mmss(lead.oz)}</strong> vs ${mmss(lead.opp)}. ${ozBadge}`,
      });
    }
    if (skaters.length) {
      const topPoss = skaters.slice().sort((a, b) => (b.poss_s || 0) - (a.poss_s || 0))[0];
      const pCtx = CTX && CTX.players && CTX.players[String(topPoss.player_id)];
      const deltaTxt = (pCtx && pCtx.gp >= minGp && pCtx.poss_s != null && topPoss.poss_s != null)
        ? ` (${topPoss.poss_s - pCtx.poss_s >= 0 ? '+' : '−'}${Math.round(Math.abs(topPoss.poss_s - pCtx.poss_s))}s vs ${pCtx.gp} other games)`
        : '';
      const oiTxt = topPoss.oi_poss_pct != null ? ` (${topPoss.oi_poss_pct}% on-ice)` : '';
      callouts.push({
        tag: 'Puck Possession Leader',
        html: `<strong>${esc(topPoss.name)} (${esc(topPoss.team)})</strong> led all skaters with <strong>${mmss(topPoss.poss_s)}</strong> of controlled possession${deltaTxt}${oiTxt}.`,
      });
      const topSA = skaters.slice().sort((a, b) => ((b.shot_assists || 0) - (a.shot_assists || 0)) || ((b.royal_road || 0) - (a.royal_road || 0)))[0];
      if (topSA && topSA.shot_assists > 0) {
        callouts.push({
          tag: 'Playmaking & Shot Assists',
          html: `<strong>${esc(topSA.name)} (${esc(topSA.team)})</strong> created <strong>${topSA.shot_assists} shot assists</strong> (${topSA.rr_shot_assists || 0} Royal Road · ${topSA.ot_setups || 0} fast releases).`,
        });
      }
      const defCands = skaters.filter((s) => {
        if (s.oi_opp_oz_poss_rel == null || s.oi_opp_oz_poss_rel >= -5) return false;
        const obs5 = s.toi_5v5_obs_s != null ? s.toi_5v5_obs_s : (s.toi_sec || 0);
        return obs5 >= 300;
      });
      if (defCands.length) {
        const bestSuppress = defCands.slice().sort((a, b) => a.oi_opp_oz_poss_rel - b.oi_opp_oz_poss_rel)[0];
        const oppAb = bestSuppress.team_side === 'home' ? away.abbrev : home.abbrev;
        const ozAg = bestSuppress.oi_oz_poss_ag_s;
        const obs5 = bestSuppress.toi_5v5_obs_s;
        const offRate = (bestSuppress.oi_opp_oz_poss_60 != null && bestSuppress.oi_opp_oz_poss_rel != null)
          ? (bestSuppress.oi_opp_oz_poss_60 - bestSuppress.oi_opp_oz_poss_rel) : null;
        const pctDrop = (offRate && offRate > 1) ? Math.round(100 * Math.abs(bestSuppress.oi_opp_oz_poss_rel) / offRate) : null;
        const defHtml = (ozAg != null && obs5)
          ? `${esc(oppAb)} held the puck in ${esc(bestSuppress.team)}'s zone for just <strong>${Math.round(ozAg)} seconds</strong> across <strong>${esc(bestSuppress.name)}'s</strong> ${mmss(obs5)} of tracked 5v5 ice time${pctDrop ? ` (${pctDrop}% below off-ice rate)` : ''}.`
          : `With <strong>${esc(bestSuppress.name)} (${esc(bestSuppress.team)})</strong> on the ice at 5v5, opponents held the puck in their attacking zone <strong>${Math.abs(bestSuppress.oi_opp_oz_poss_rel).toFixed(0)}s/60 less</strong> than when he sat.`;
        callouts.push({
          tag: '5v5 Defensive-Zone Suppression',
          html: defHtml,
        });
      }
    }

    const sitLabel = (r) => r.label || ({ '5v5': '5v5', pp: `${home.abbrev} Power Play`, pk: `${away.abbrev} Power Play`, ev_other: 'EV Other', en: 'Pulled Goalie', other: 'Other' }[String(r.situation || '').toLowerCase()] || String(r.situation || '').toUpperCase());
    const unsplitLbl = led.unsplit_label || 'Pulled Goalie';
    const ledgerHeading = scoreDiff === 0
      ? `Goal-Margin Ledger (Tied ${aScore}–${hScore})`
      : `Goal-Margin Ledger (${esc(winAb)} ${fmtSigned(Math.abs(scoreDiff), 0)})`;

    const skaterById = new Map((G.skaters || []).map((r) => [String(r.player_id), r]));
    const goalieById = new Map((G.goalies || []).map((r) => [String(r.player_id), r]));
    const starTitle = (s) => {
      const pid = s.player_id != null ? String(s.player_id) : '';
      const sk = pid ? skaterById.get(pid) : null;
      const gl = pid ? goalieById.get(pid) : null;
      const head = `${s.name}${s.team ? ` (${s.team}${s.pos ? ` · ${s.pos}` : ''})` : ''}`;
      if (sk) {
        const gsTxt = sk.gs != null ? ` · GS ${Number(sk.gs).toFixed(2)}` : '';
        return `${head} — ${sk.g || 0}G, ${sk.a || 0}A, ${sk.pts || 0}P, ${sk.sog || 0} SOG${gsTxt}`;
      }
      if (gl && gl.sa != null) {
        const sv = Math.max(0, Number(gl.sa) - Number(gl.ga || 0));
        const svPct = gl.sv_pct != null ? ` (${Number(gl.sv_pct).toFixed(3)})` : '';
        const soTxt = Number(gl.ga || 0) === 0 && Number(gl.sa) > 0 ? ', SO' : '';
        return `${head} — ${sv}/${gl.sa} SV${svPct}${soTxt}`;
      }
      return head;
    };

    mount.innerHTML = `
      <div class="gp-ledger-box">
        <h3>${ledgerHeading}</h3>
        <div class="gp-ledger-headline">
          <span data-stat="vision_xg">Vision xG</span>: <strong>${esc(away.abbrev)} ${aVxg.toFixed(2)}</strong> vs <strong>${esc(home.abbrev)} ${hVxg.toFixed(2)}</strong>
          <span class="muted" style="font-size:0.84rem; font-weight:400;">(<span data-stat="pbp_xg">PBP xG</span>: ${aPxg.toFixed(2)} – ${hPxg.toFixed(2)})</span>
        </div>
        <p class="gp-sec-sub">Did the winner create better chances, score more often than expected, or get more saves? Tap a label to see how each part of the score is estimated.</p>
        <div class="gp-ledger-pills">
          ${led.shootout ? '<div class="gp-lpill">Shootout<strong>+1</strong></div>' : ''}
          <div class="gp-lpill" data-stat="chances">Chances (PBP xG)<strong class="${pillCls(chances)}">${fmtSigned(chances, 2)}</strong></div>
          <div class="gp-lpill" data-stat="finishing">Finishing<strong class="${pillCls(finishing)}">${fmtSigned(finishing, 2)}</strong></div>
          <div class="gp-lpill" data-stat="goaltending">Goaltending<strong class="${pillCls(goaltending)}">${fmtSigned(goaltending, 2)}</strong></div>
          ${Math.abs(unsplit) > 0.01 ? `<div class="gp-lpill" data-stat="unsplit">${esc(unsplitLbl)}<strong>${fmtSigned(unsplit, 0)}</strong></div>` : ''}
        </div>
        <table class="gp-table" style="font-size:0.8rem;">
          <thead><tr><th data-stat="situation">Situation</th><th class="num" data-stat="g">${esc(away.abbrev)} G</th><th class="num" data-stat="g">${esc(home.abbrev)} G</th><th class="num" data-stat="pbp_xg">${esc(away.abbrev)} PBP xG</th><th class="num" data-stat="pbp_xg">${esc(home.abbrev)} PBP xG</th></tr></thead>
          <tbody>
            ${(led.rows || []).map((r) => `
              <tr>
                <td>${esc(sitLabel(r))}</td>
                <td class="num">${r.ga}</td>
                <td class="num">${r.gf}</td>
                <td class="num">${Number(r.xga || 0).toFixed(2)}</td>
                <td class="num">${Number(r.xgf || 0).toFixed(2)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
        ${(stars.length || officialStars.length) ? `
          <div class="gp-stars-block">
            ${stars.length ? `
              <div class="gp-stars-row">
                <span class="gp-stars-label" data-stat="gs">Game Score Stars:</span>
                <div class="gp-stars-chips">
                  ${stars.map((s, i) => `<span class="gp-star-chip" title="${esc(starTitle(s))}"><span class="gp-star-rank">★${i + 1}</span> ${esc(s.name)} (${Number(s.score).toFixed(2)})</span>`).join('')}
                </div>
              </div>` : ''}
            ${officialStars.length ? `
              <div class="gp-stars-row">
                <span class="gp-stars-label" data-stat="nhl_three_stars">NHL 3 Stars:</span>
                <div class="gp-stars-chips">
                  ${officialStars.map((s, i) => `<span class="gp-star-chip gp-star-chip-official" title="${esc(starTitle(s))}"><span class="gp-star-rank">★${s.star || (i + 1)}</span> ${esc(s.name)}${s.team ? ` <span class="gp-star-team">${esc(s.team)}</span>` : ''}</span>`).join('')}
                </div>
              </div>` : ''}
          </div>` : ''}
      </div>
      <div class="gp-callouts-box">
        <h3><span class="gp-dhv-tag">✦ DeepHockeyVision</span> Key Takeaways</h3>
        <div class="gp-callout-list">
          ${G.provenance.coverage.live_play_pct < 75 ? 'Partial tracking · Standouts unavailable.' : callouts.map((c) => `<div class="gp-callout"><span class="gp-callout-tag">${esc(c.tag)}</span>${c.html}</div>`).join('')}
        </div>
      </div>`;
  }

  // =========================================================================
  // 3. LAYER 1: KEY PLAYS 2D REPLAY THEATER
  // =========================================================================
  function initTheater() {
    const kp = G.key_plays || {};
    const cats = [
      { key: 'goals', label: `Goals (${(kp.goals || []).length})` },
      { key: 'saves', label: `✦ Featured Saves (${(kp.saves || []).length})` },
      { key: 'oz_cycles', label: `✦ Longest OZ Cycles (${(kp.oz_cycles || []).length})` },
      { key: 'turnovers', label: `✦ Turnovers & Passes (${(kp.turnovers || []).length})` },
    ];
    const tabsEl = document.getElementById('theater-tabs');
    const listEl = document.getElementById('theater-list');
    const metaEl = document.getElementById('theater-meta');
    const playBtn = document.getElementById('th-play');
    const openFullBtn = document.getElementById('th-open-full');
    // Installed inside initTheater. Held behind ?3d=1 until 3D studio polish is complete.
    const ENABLE_3D_REPLAY = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) &&
      new URLSearchParams(location.search).get('3d') === '1';
    const studioButton = document.createElement('button');
    studioButton.type = 'button';
    studioButton.id = 'th-open-3d';
    studioButton.textContent = '3D replay';
    studioButton.className = 'gp-btn gp-btn-dhv-sm';
    studioButton.hidden = true;
    if (ENABLE_3D_REPLAY) openFullBtn.before(studioButton);
    const canView = item => ENABLE_3D_REPLAY && item?.event_id != null && item.segment != null &&
      item.video_time_sec != null && item.replay?.frames?.length &&
      G.tactical_maps?.shots?.some(s => Number(s.eid) === Number(item.event_id) && s.seg === item.segment);
    function launchStudio(item, shared) {
      if (!canView(item)) return;
      theaterPlayer.pause();
      playBtn.textContent = '▶ Play';
      const link = new URL('/replay/', location.origin);
      const offset = Math.round(1000 * (item.replay.v0 + theaterPlayer.getTime() - item.video_time_sec));
      link.search = new URLSearchParams({
        game: G.game.id, play: item.event_id, run: G.provenance.run_id,
        dt: shared?.get('dt') ?? offset, view: shared?.get('view') || 'high',
        speed: document.getElementById('th-speed').value,
      });
      const dlg = document.createElement('dialog');
      dlg.style.cssText = 'padding:0;border:none;width:100%;height:100%;max-width:100%;max-height:100%;background:#0a111d;overflow:hidden';
      const page = document.createElement('iframe');
      page.src = link.href;
      page.title = '3D replay studio';
      page.style.cssText = 'width:100%;height:100%;display:block;border:none';
      dlg.append(page);
      document.body.append(dlg);
      const restore = e => {
        const d = e.data;
        if (e.origin !== location.origin || e.source !== page.contentWindow || d?.type !== 'dh-close') return;
        if (String(d.game) === String(G.game.id) && Number(d.event) === Number(item.event_id) &&
            Number.isFinite(d.absolute)) theaterPlayer.setTime(d.absolute - item.replay.v0);
        dlg.close();
      };
      window.addEventListener('message', restore);
      dlg.addEventListener('close', () => {
        window.removeEventListener('message', restore);
        dlg.remove();
        studioButton.focus({preventScroll:true});
      }, {once:true});
      dlg.showModal();
    }
    studioButton.onclick = () => launchStudio(currentTheaterPlay);
    const scrub = document.getElementById('th-scrub');
    const timeEl = document.getElementById('th-time');
    const gameState = window.DHRinkReplay.buildGameStateIndex(G);

    theaterPlayer = window.DHRinkReplay.create(document.getElementById('theater-canvas'), {
      names: true, trails: true, puckTrail: true, analysis: true, bug: true,
    });

    // Add Condensed Game, Record Clip & Copy Link buttons to the Theater header
    const thHeadActions = document.querySelector('#sec-theater .gp-sec-actions');
    const thPngBtn = document.getElementById('btn-theater-png');
    if (thHeadActions && thPngBtn) {
      if (fullReplay.hasCondensed) {
        const condBtn = document.createElement('button');
        condBtn.type = 'button';
        condBtn.className = 'gp-btn gp-btn-dhv-sm';
        condBtn.textContent = '✦ Watch Condensed Game';
        condBtn.title = 'Watch all goals, saves, turnovers & OZ cycles back-to-back in 2D';
        condBtn.onclick = () => {
          theaterPlayer.pause(); playBtn.textContent = '▶ Play';
          fullReplay.openCondensed();
        };
        thPngBtn.before(condBtn);
      }
      const thCopyBtn = document.createElement('button');
      thCopyBtn.type = 'button';
      thCopyBtn.className = 'gp-btn gp-btn-ghost';
      thCopyBtn.textContent = 'Copy Link';
      thCopyBtn.title = 'Copy shareable link to this exact moment';
      thCopyBtn.onclick = async () => {
        if (!currentTheaterPlay || currentTheaterPlay.segment == null) return;
        const vt = currentTheaterPlay.replay?.v0 != null
          ? (currentTheaterPlay.replay.v0 + theaterPlayer.getTime()).toFixed(1)
          : (currentTheaterPlay.video_time_sec || 0).toFixed(1);
        const url = `${location.origin}${location.pathname}#replay=seg:${currentTheaterPlay.segment},t:${vt}`;
        try { await navigator.clipboard.writeText(url); thCopyBtn.textContent = '✓ Copied!'; }
        catch { prompt('Copy link to this 2D replay moment:', url); }
        setTimeout(() => { thCopyBtn.textContent = 'Copy Link'; }, 1800);
      };
      const thRecBtn = document.createElement('button');
      thRecBtn.type = 'button';
      thRecBtn.className = 'gp-btn gp-btn-ghost';
      thRecBtn.textContent = '● Rec Clip';
      thRecBtn.title = 'Record WebM clip straight from this 2D replay';
      let thRecTimer = 0, thRecStart = 0;
      thRecBtn.onclick = () => {
        if (theaterPlayer.isRecording()) { theaterPlayer.stopRecording(); return; }
        const id = currentTheaterPlay ? currentTheaterPlay.id : 'play';
        theaterPlayer.startRecording(`deephockey-${id}.webm`, 15000, (st) => {
          if (st.active) {
            thRecStart = performance.now();
            thRecBtn.classList.add('fr-rec-active');
            playBtn.textContent = '⏸ Pause';
            thRecTimer = setInterval(() => {
              thRecBtn.textContent = `■ Stop ${((performance.now() - thRecStart) / 1000).toFixed(1)}s`;
            }, 120);
          } else {
            if (thRecTimer) { clearInterval(thRecTimer); thRecTimer = 0; }
            thRecBtn.classList.remove('fr-rec-active');
            thRecBtn.textContent = st.saved ? '✓ Saved Clip' : '● Rec Clip';
            if (st.saved) setTimeout(() => { thRecBtn.textContent = '● Rec Clip'; }, 2000);
          }
        });
      };
      thPngBtn.before(thCopyBtn, thRecBtn);
    }

    // Add compact Scorebug / Puck Tail / Zone Zoom / Def Box / Lanes / Flip toggles under theater controls
    const thControls = document.getElementById('theater-controls');
    if (thControls) {
      const extraBar = document.createElement('div');
      extraBar.className = 'fr-overlays-bar th-overlays-bar';
      const mk = (id, label, checked, title, fn) => {
        const l = document.createElement('label'); l.className = 'gp-chk'; l.title = title;
        const i = document.createElement('input'); i.type = 'checkbox'; i.id = id; i.checked = checked;
        i.addEventListener('change', () => fn(i.checked));
        l.append(i, ' ', label);
        return l;
      };
      extraBar.append(
        mk('th-bug', 'Scorebug', true, 'Show TV-style scorebug with live clock & score', (v) => theaterPlayer.setOption('bug', v)),
        mk('th-puck-tail', 'Puck Tail', true, 'Show fading puck comet trail', (v) => theaterPlayer.setOption('puckTrail', v)),
        mk('th-zoom', 'Zone Zoom', false, 'Auto-zoom smoothly into the active zone', (v) => theaterPlayer.setOption('zoom', v ? 'auto' : 'full')),
        mk('th-hull', 'Def Box', false, 'Show defending team convex hull / PK box', (v) => theaterPlayer.setOption('hull', v)),
        mk('th-lanes', 'Lanes', false, 'Show shooting cone, open passing lanes & goalie sightline', (v) => theaterPlayer.setOption('lanes', v)),
        mk('th-flip', 'Flip Rink', false, 'Rotate rink 180°', (v) => theaterPlayer.setOption('flip', v)),
      );
      thControls.after(extraBar);
    }

    theaterPlayer.onTime((t, dur) => {
      scrub.value = dur > 0 ? Math.round((t / dur) * 1000) : 0;
      timeEl.textContent = `${t.toFixed(1)}s / ${dur.toFixed(1)}s`;
    });

    playBtn.addEventListener('click', () => {
      if (!currentTheaterPlay || !currentTheaterPlay.replay) return;
      if (theaterPlayer.isPlaying()) { theaterPlayer.pause(); playBtn.textContent = '▶ Play'; }
      else { theaterPlayer.play(); playBtn.textContent = '⏸ Pause'; }
    });
    const resetTransport = window.DHRinkReplay.bindTransport(theaterPlayer, 'th');
    document.getElementById('th-speed').addEventListener('change', (e) => theaterPlayer.setSpeed(e.target.value));
    document.getElementById('th-names').addEventListener('change', (e) => theaterPlayer.setOption('names', e.target.checked));
    document.getElementById('th-trails').addEventListener('change', (e) => theaterPlayer.setOption('trails', e.target.checked));
    document.getElementById('th-overlay').addEventListener('change', (e) => theaterPlayer.setOption('analysis', e.target.checked));
    document.getElementById('btn-theater-png').addEventListener('click', () => {
      const ttl = currentTheaterPlay ? `${currentTheaterPlay.title} (${currentTheaterPlay.period_label} ${currentTheaterPlay.clock_rem})` : 'DeepHockey Replay';
      theaterPlayer.exportPng(`deephockey-${currentTheaterPlay ? currentTheaterPlay.id : 'play'}.png`, ttl);
    });
    openFullBtn.textContent = 'Continue in Full Game ↗';
    openFullBtn.title = 'Continue watching the full game continuously from this exact second';
    openFullBtn.addEventListener('click', () => {
      if (currentTheaterPlay && currentTheaterPlay.segment != null) {
        theaterPlayer.pause(); playBtn.textContent = '▶ Play';
        const exactVt = currentTheaterPlay.replay?.v0 != null
          ? currentTheaterPlay.replay.v0 + theaterPlayer.getTime()
          : Math.max(0, (currentTheaterPlay.video_time_sec || 0) - 6);
        fullReplay.openAtSegment(currentTheaterPlay.segment, exactVt, currentTheaterPlay.title, currentTheaterPlay.event_id);
      }
    });

    function clearStage(msg) {
      studioButton.hidden = true;
      currentTheaterPlay = null;
      theaterPlayer.pause();
      theaterPlayer.load(null);
      playBtn.textContent = '▶ Play';
      resetTransport();
      openFullBtn.disabled = true;
      scrub.value = 0;
      timeEl.textContent = '0.0s / 0.0s';
      metaEl.innerHTML = `<div class="gp-stage-title muted">${esc(msg)}</div>`;
    }

    function selectPlay(item) {
      studioButton.hidden = !canView(item);
      currentTheaterPlay = item;
      listEl.querySelectorAll('.gp-play-item').forEach((b) => b.classList.toggle('active', b.dataset.id === item.id));
      openFullBtn.disabled = item.segment == null;
      const hasReplay = Boolean(item.replay && item.replay.frames && item.replay.frames.length);
      metaEl.innerHTML = `
        <div class="gp-stage-title">${esc(item.period_label)} ${esc(item.clock_rem)} · ${esc(item.title)} ${item.strength ? `<span class="gp-tag-chip">${esc(item.strength)}</span>` : ''} ${item.score_after ? `<span class="muted" style="font-size:0.82rem; font-weight:500;">${esc(item.score_after)}</span>` : ''}</div>
        <div class="gp-stage-anat">${esc(hasReplay ? (item.anatomy_text || item.subtitle || '') : (item.replayUnavailable || 'Tracking replay unavailable for this play (broadcast cutaway or camera gap).'))}</div>`;
      const clipLink = window.DHFullReplay.goalClipLink(item);
      if (clipLink) {
        clipLink.addEventListener('click', () => {
          theaterPlayer.pause();
          playBtn.textContent = '▶ Play';
        });
        metaEl.querySelector('.gp-stage-title').append(' ', clipLink);
      }
      if (hasReplay) {
        resetTransport(0, true);
        const repV0 = Number(item.replay.v0);
        const evVt = Number(item.video_time_sec);
        const evGameSec = Number(item.game_sec);
        const canTickClock = Number.isFinite(repV0) && Number.isFinite(evVt) && Number.isFinite(evGameSec);
        const prBounds = gameState.periods.find((pr) => pr.num === Number(item.period));
        theaterPlayer.load(item.replay, {
          colors: COLORS,
          homeAbbrev: G.game.teams.home.abbrev,
          awayAbbrev: G.game.teams.away.abbrev,
          boxLineById: gameState.boxLineById,
          getBugState: (t) => {
            let gSec = evGameSec;
            if (canTickClock) {
              gSec = evGameSec + ((repV0 + t) - evVt);
              if (prBounds) gSec = Math.max(prBounds.start, Math.min(prBounds.start + prBounds.len, gSec));
            }
            return gameState.stateAt(gSec, item.segment, Number.isFinite(repV0) ? repV0 + t : null);
          },
        });
        theaterPlayer.play();
        playBtn.textContent = '⏸ Pause';
      } else {
        theaterPlayer.pause();
        theaterPlayer.load(null);
        playBtn.textContent = '▶ Play';
        resetTransport();
        scrub.value = 0;
        timeEl.textContent = '0.0s / 0.0s';
      }
    }

    function renderCategory(catKey) {
      ui.theaterCat = catKey;
      tabsEl.innerHTML = cats.map((c) => `<button type="button" class="gp-tab ${c.key === catKey ? 'active' : ''}" data-cat="${c.key}">${esc(c.label)}</button>`).join('');
      tabsEl.querySelectorAll('.gp-tab').forEach((btn) => btn.addEventListener('click', () => renderCategory(btn.dataset.cat)));
      const items = kp[catKey] || [];
      if (!items.length) {
        listEl.innerHTML = '<div class="muted" style="padding:0.75rem; font-size:0.82rem;">No plays recorded in this category for this game.</div>';
        clearStage('No plays available in this category.');
        return;
      }
      listEl.innerHTML = items.map((it) => {
        const wpSwing = (it.category === 'goals' && it.wp_swing_pct != null && Math.abs(Number(it.wp_swing_pct)) >= 1)
          ? `<span class="gp-wp-chip" data-stat="wp_swing" title="Win probability swing for ${esc(it.team)} on this goal">+${Math.round(Math.abs(Number(it.wp_swing_pct)))} pp WP</span>`
          : '';
        return `
        <button type="button" class="gp-play-item" data-id="${esc(it.id)}">
          <div class="gp-play-top"><span>${esc(it.period_label)} ${esc(it.clock_rem)} · ${esc(it.team)}</span><span>${it.vision_xg != null ? `xG ${Number(it.vision_xg).toFixed(2)}` : esc(it.strength || '')}${wpSwing}</span></div>
          <div class="gp-play-title">${esc(it.title)}${it.replay?.frames?.length?'':it.nhl_clip_url?' · NHL clip':' · No replay'}</div>
          <div class="gp-play-sub">${esc(it.subtitle || '')}</div>
        </button>`;
      }).join('');
      listEl.querySelectorAll('.gp-play-item').forEach((btn, i) => btn.addEventListener('click', () => selectPlay(items[i])));
      selectPlay(items.find(item => item.replay?.frames?.length) || items[0]);
    }

    const firstCat = (cats.find((c) => (kp[c.key] || []).length > 0) || cats[0]).key;
    showGoal = item => {
      renderCategory('goals');
      selectPlay(item);
      document.getElementById('sec-theater').scrollIntoView({behavior:'smooth'});
    };
    const shared = new URLSearchParams(location.search);
    if (shared.has('play') && (!shared.has('run') || shared.get('run') === G.provenance.run_id)) {
      const gameEvent = cats.flatMap(c => kp[c.key] || []).find(item =>
        String(item.event_id) === shared.get('play') && canView(item));
      if (gameEvent) {
        renderCategory(gameEvent.category);
        selectPlay(gameEvent);
        launchStudio(gameEvent, shared);
        return;
      }
    }
    renderCategory(firstCat);
  }

  const getPeriods = () => ((G && G.game && G.game.periods) || (G && G.roster && G.roster.periods) || [])
    .filter((p) => String(p.type || p.period_type || '').toUpperCase() !== 'SO')
    .map((p) => ({
      num: Number(p.number ?? p.period ?? 1),
      type: String(p.type ?? p.period_type ?? 'REG'),
      start: Number(p.start_sec ?? p.start_game_time_sec ?? 0),
      len: Number(p.length_sec ?? p.duration_sec ?? 1200),
    }));

  // =========================================================================
  // 4. GAME FLOW & POSSESSION MOMENTUM CHART
  // =========================================================================
  function renderFlowChart() {
    const canvas = document.getElementById('flow-canvas');
    const ctx = canvas.getContext('2d');
    const homeAb = G.game.teams.home.abbrev, awayAb = G.game.teams.away.abbrev;
    const wpSeries = ((G.story && G.story.win_prob && G.story.win_prob.series) || []);
    const goals = (G.key_plays && G.key_plays.goals) || [];
    const strips = G.flow_strips || { bin_sec: 30, zone: [], poss: [] };
    const binSec = strips.bin_sec || 30;
    const periods = getPeriods();
    const periodEnds = periods.map((p) => p.start + p.len);
    const maxT = Math.max(
      3600,
      ...periodEnds,
      ...(wpSeries.map((p) => Number(p[0]) || 0)),
      ...(goals.map((g) => Number(g.game_sec) || 0)),
      ...((strips.zone || []).map((b) => (Number(b.t) || 0) + binSec)),
      ...((strips.poss || []).map((b) => (Number(b.t) || 0) + binSec)),
    );

    function draw() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = canvas.clientWidth || 900;
      const H = W < 540 ? 255 : 310;
      canvas.style.height = `${H}px`;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#0b1220';
      ctx.fillRect(0, 0, W, H);

      const padL = W < 540 ? 40 : 68, padR = 14, padT = 24, chartH = W < 540 ? 125 : 165;
      const plotW = W - padL - padR;
      const tx = (t) => padL + (Math.max(0, Math.min(maxT, t)) / maxT) * plotW;
      const wy = (p) => padT + (1 - p) * chartH;

      // Dynamic period dividers (supports regular OT & multi-OT playoffs)
      const divTimes = periods.length
        ? periods.slice(1).map((p) => p.start)
        : [1200, 2400, 3600];
      for (const pt of divTimes) {
        if (pt <= 0 || pt >= maxT) continue;
        const x = tx(pt);
        ctx.strokeStyle = 'rgba(148,163,184,0.22)'; ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, H - 22); ctx.stroke();
        ctx.setLineDash([]);
      }
      // 50% line
      ctx.strokeStyle = 'rgba(148,163,184,0.28)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padL, wy(0.5)); ctx.lineTo(W - padR, wy(0.5)); ctx.stroke();

      // Y labels
      ctx.fillStyle = '#94a3b8'; ctx.font = W < 540 ? '600 9.5px Inter, system-ui, sans-serif' : '600 10.5px Inter, system-ui, sans-serif';
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(W < 540 ? homeAb : `${homeAb} 100%`, padL - 5, wy(1));
      ctx.fillText('50%', padL - 5, wy(0.5));
      ctx.fillText(W < 540 ? awayAb : `${awayAb} 100%`, padL - 5, wy(0));

      // Win probability area + curve (using actual team colors)
      if (wpSeries.length > 1) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(tx(wpSeries[0][0]), wy(0.5));
        for (const [t, p] of wpSeries) ctx.lineTo(tx(t), wy(p));
        ctx.lineTo(tx(wpSeries[wpSeries.length - 1][0]), wy(0.5));
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, padT, 0, padT + chartH);
        grad.addColorStop(0, hexToRgba(COLORS.home, 0.34));
        grad.addColorStop(0.5, 'rgba(148, 163, 184, 0.04)');
        grad.addColorStop(1, hexToRgba(COLORS.away, 0.34));
        ctx.fillStyle = grad; ctx.fill();
        ctx.beginPath();
        wpSeries.forEach(([t, p], i) => { if (i === 0) ctx.moveTo(tx(t), wy(p)); else ctx.lineTo(tx(t), wy(p)); });
        ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 2.2; ctx.stroke();
        ctx.restore();
      }

      // Goal markers
      for (const g of goals) {
        if (g.game_sec == null) continue;
        const gx = tx(g.game_sec);
        const col = g.team_side === 'home' ? COLORS.home : COLORS.away;
        ctx.strokeStyle = col; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(gx, padT); ctx.lineTo(gx, padT + chartH); ctx.stroke();
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(gx, g.team_side === 'home' ? padT + 8 : padT + chartH - 8, 5, 0, 2 * Math.PI); ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
      }

      // Strip 1: Zone Time (30s bins)
      const zY = padT + chartH + 18, stripH = 26;
      ctx.fillStyle = '#67e8f9'; ctx.textAlign = 'right'; ctx.font = '700 10px Inter, system-ui, sans-serif';
      ctx.fillText('ZONE', padL - 6, zY + stripH / 2);
      const rawBw = Math.max(2, (binSec / maxT) * plotW - 1);
      for (const b of strips.zone || []) {
        const x = tx(b.t);
        const bw = Math.min(rawBw, Math.max(0, (W - padR) - x));
        if (bw <= 0.5) continue;
        const hh = b.h * stripH, ah = b.a * stripH;
        ctx.fillStyle = COLORS.home; ctx.fillRect(x, zY, bw, hh);
        ctx.fillStyle = 'rgba(148,163,184,0.22)'; ctx.fillRect(x, zY + hh, bw, Math.max(0, stripH - hh - ah));
        ctx.fillStyle = COLORS.away; ctx.fillRect(x, zY + stripH - ah, bw, ah);
      }

      // Strip 2: Puck Possession Momentum (30s bins)
      const pY = zY + stripH + 10;
      ctx.fillStyle = '#67e8f9'; ctx.textAlign = 'right';
      ctx.fillText('POSS', padL - 6, pY + stripH / 2);
      for (const b of strips.poss || []) {
        const x = tx(b.t);
        const bw = Math.min(rawBw, Math.max(0, (W - padR) - x));
        if (bw <= 0.5) continue;
        const hh = b.h * stripH;
        ctx.fillStyle = COLORS.home; ctx.fillRect(x, pY, bw, hh);
        ctx.fillStyle = COLORS.away; ctx.fillRect(x, pY + hh, bw, Math.max(0, stripH - hh));
      }

      // Dynamic period labels at bottom
      ctx.fillStyle = '#94a3b8'; ctx.textAlign = 'center'; ctx.font = '600 10.5px Inter, system-ui, sans-serif';
      const pSpecs = periods.length
        ? periods.map((p) => {
          const s = p.start;
          const e = Math.min(maxT, p.start + p.len);
          const pn = p.num;
          const lbl = pn === 1 ? '1st Period' : pn === 2 ? '2nd Period' : pn === 3 ? '3rd Period' : (pn === 4 ? 'OT' : `${pn - 3}OT`);
          return { mid: (s + e) / 2, lbl };
        })
        : [
          { mid: 600, lbl: '1st Period' },
          { mid: 1800, lbl: '2nd Period' },
          { mid: 3000, lbl: '3rd Period' },
          ...(maxT > 3600 ? [{ mid: (3600 + maxT) / 2, lbl: 'OT' }] : []),
        ];
      for (const ps of pSpecs) {
        const lx = Math.max(padL + 22, Math.min(W - padR - 14, tx(ps.mid)));
        ctx.fillText(ps.lbl, lx, H - 10);
      }

      // Header legend
      ctx.textAlign = 'left'; ctx.fillStyle = '#cbd5e1'; ctx.font = W < 540 ? '600 10px Inter, system-ui, sans-serif' : '600 11px Inter, system-ui, sans-serif';
      const hdrTxt = W < 540
        ? `Win Prob + 30s Zone/Poss (Tap to open 2D replay)`
        : `Win Probability & DeepHockeyVision 30s Momentum (Top = ${homeAb}, Bottom = ${awayAb}) · Click anywhere to jump to 2D replay`;
      ctx.fillText(hdrTxt, padL, 12);
    }

    canvas.addEventListener('click', (ev) => {
      const rect = canvas.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const padL = rect.width < 540 ? 40 : 68, padR = 14;
      const frac = Math.max(0, Math.min(1, (x - padL) / (rect.width - padL - padR)));
      fullReplay.openAtGameSec(frac * maxT);
    });

    document.getElementById('btn-flow-png').addEventListener('click', () => {
      const a = document.createElement('a');
      a.download = `deephockey-flow-${G.game.teams.away.abbrev}-${G.game.teams.home.abbrev}.png`;
      a.href = canvas.toDataURL('image/png');
      a.click();
    });

    window.addEventListener('resize', draw);
    draw();
  }

  // =========================================================================
  // 5. LAYER 2: TACTICAL MAPS & CHANCE ORIGINS
  // =========================================================================
  function initTacticalMaps() {
    const canvas = document.getElementById('tactical-map-canvas');
    const captionEl = document.getElementById('map-caption');
    const playerSel = document.getElementById('map-player');
    const teamSel = document.getElementById('map-team');
    const periodSel = document.getElementById('map-period');

    // Populate player dropdown grouped by team & sorted alphabetically by last name
    const splitName = (s) => {
      const full = String(s.full || s.name || '').trim();
      const short = String(s.name || full).trim();
      // Handle single or multi-initial prefixes ("N. Suzuki", "J.T. Miller", "J. Slafkovský", "A. DeBrincat")
      const cleanShort = short.replace(/^(?:[A-Z]\.\s*)+/, '').trim();
      const last = cleanShort || full.split(/\s+/).slice(1).join(' ') || full;
      const firstInit = (full.split(/\s+/)[0] || short)[0] || '';
      return { last, label: `${last}, ${firstInit}. (#${s.sweater ?? ''} · ${s.pos || ''})` };
    };

    function populatePlayerSelect(teamFilter) {
      const prev = playerSel.value || 'all';
      const bySide = { a: [], h: [] };
      for (const s of G.skaters || []) {
        const key = s.team_side === 'home' ? 'h' : 'a';
        const nm = splitName(s);
        bySide[key].push({ id: String(s.player_id), last: nm.last, label: nm.label });
      }
      for (const k of ['a', 'h']) bySide[k].sort((x, y) => x.last.localeCompare(y.last, undefined, { sensitivity: 'base' }));

      const groups = [];
      if (teamFilter === 'both' || teamFilter === 'a') {
        groups.push(`<optgroup label="${esc(G.game.teams.away.name)} (${esc(G.game.teams.away.abbrev)})">${bySide.a.map((p) => `<option value="${p.id}">${esc(p.label)}</option>`).join('')}</optgroup>`);
      }
      if (teamFilter === 'both' || teamFilter === 'h') {
        groups.push(`<optgroup label="${esc(G.game.teams.home.name)} (${esc(G.game.teams.home.abbrev)})">${bySide.h.map((p) => `<option value="${p.id}">${esc(p.label)}</option>`).join('')}</optgroup>`);
      }
      playerSel.innerHTML = `<option value="all">All Players (A–Z)</option>${groups.join('')}`;
      if (prev !== 'all' && playerSel.querySelector(`option[value="${prev}"]`)) {
        playerSel.value = prev;
      } else {
        playerSel.value = 'all';
      }
    }

    populatePlayerSelect('both');

    tacticalMap = window.DHTacticalMaps.create(canvas, captionEl, G, COLORS, (seg, vt, label, eventId) => {
      fullReplay.openAtSegment(seg, vt, label, eventId);
    });

    const options = document.getElementById('shot-options');
    const five = document.getElementById('map-five');
    const nhl = document.getElementById('map-nhl');
    const setups = document.getElementById('map-setups');
    setups?.addEventListener('change',()=>tacticalMap.setState({setups:setups.checked}));
    five?.addEventListener('change',()=>tacticalMap.setState({five:five.checked}));
    nhl?.addEventListener('change',()=>tacticalMap.setState({nhl:nhl.checked}));
    showShots = (isFive, pid) => {
      teamSel.value='both';
      populatePlayerSelect('both');
      playerSel.value=pid ? String(pid) : 'all';
      periodSel.value='all';
      five.checked=isFive;
      setups.checked=Boolean(pid);
      document.querySelector('#map-tabs [data-map="shots"]').click();
      tacticalMap.setState({team:'both',player:playerSel.value,period:'all',five:isFive,setups:setups.checked});
      document.getElementById('sec-maps').scrollIntoView({behavior:'smooth'});
    };

    jumpToPlayerMap = (pid) => {
      if (options) options.hidden=true;
      if (setups) setups.checked=false;
      if (allPassWrap) allPassWrap.hidden=true;
      teamSel.value = 'both';
      populatePlayerSelect('both');
      playerSel.value = String(pid);
      periodSel.value = 'all';
      document.querySelectorAll('#map-tabs .gp-tab').forEach((b) => b.classList.toggle('active', b.dataset.map === 'possession'));
      tacticalMap.setState({ team: 'both', player: String(pid), period: 'all', mode: 'possession', setups:false });
      document.getElementById('sec-maps').scrollIntoView({ behavior: 'smooth' });
    };

    const allPassChk = document.getElementById('map-all-passes');
    const allPassWrap = document.getElementById('map-all-passes-wrap');
    document.querySelectorAll('#map-tabs .gp-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#map-tabs .gp-tab').forEach((b) => b.classList.toggle('active', b === btn));
        if (options) options.hidden = btn.dataset.map !== 'shots';
        if (allPassWrap) allPassWrap.hidden = btn.dataset.map !== 'shots';
        tacticalMap.setState({ mode: btn.dataset.map });
      });
    });
    if (allPassChk) {
      allPassChk.addEventListener('change', () => tacticalMap.setState({ allPasses: allPassChk.checked }));
    }
    teamSel.addEventListener('change', () => {
      populatePlayerSelect(teamSel.value);
      tacticalMap.setState({ team: teamSel.value, player: playerSel.value });
    });
    playerSel.addEventListener('change', () => tacticalMap.setState({ player: playerSel.value }));
    periodSel.addEventListener('change', () => tacticalMap.setState({ period: periodSel.value }));
    document.getElementById('btn-map-png').addEventListener('click', () => tacticalMap.exportPng());

    // Chance Origins summary table under map
    const orig = (G.origins && (G.origins.teams || G.origins.team)) || {};
    const homeAb = G.game.teams.home.abbrev, awayAb = G.game.teams.away.abbrev;
    const labels = {
      rush: 'Off the Rush (Carry / Pass Entry ≤6s)',
      sustained: 'Other tracked play',
      faceoff: 'Off OZ Faceoff Win',
      power_play: 'Power Play',
    };
    const untrackedTotal = ((orig.away && orig.away.untracked && orig.away.untracked.attempts) || 0)
      + ((orig.home && orig.home.untracked && orig.home.untracked.attempts) || 0);
    if (untrackedTotal > 0) labels.untracked = 'Untracked / Camera Gap';

    const rows = Object.keys(labels).map((k) => {
      const a = (orig.away && orig.away[k]) || {}, h = (orig.home && orig.home[k]) || {};
      return `<tr>
        <td><span data-stat="origin_${k}"><span class="gp-dhv-tag">✦</span> ${labels[k]}</span></td>
        <td class="num">${a.attempts || 0}</td><td class="num">${(a.xg || 0).toFixed(2)}</td><td class="num">${a.goals || 0}</td>
        <td class="num">${h.attempts || 0}</td><td class="num">${(h.xg || 0).toFixed(2)}</td><td class="num">${h.goals || 0}</td>
      </tr>`;
    }).join('');
    document.getElementById('origins-mount').innerHTML = `
      <div class="gp-table-scroll"><table class="gp-table" style="font-size:0.8rem;">
        <thead><tr>
          <th data-stat="origin">Chance Origin (DeepHockeyVision)</th>
          <th class="num" data-stat="attempts">${esc(awayAb)} Att</th><th class="num" data-stat="vision_xg">${esc(awayAb)} xG</th><th class="num" data-stat="g">${esc(awayAb)} G</th>
          <th class="num" data-stat="attempts">${esc(homeAb)} Att</th><th class="num" data-stat="vision_xg">${esc(homeAb)} xG</th><th class="num" data-stat="g">${esc(homeAb)} G</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`;
  }

  // =========================================================================
  // 6. TEAM BREAKDOWN: DIVERGING BARS
  // =========================================================================
  function renderTeamStats() {
    const mount = document.getElementById('team-stats-mount');
    const homeAb = G.game.teams.home.abbrev, awayAb = G.game.teams.away.abbrev;
    const B = G.box_team || { home: {}, away: {} }, D = G.deep_summary || {}, ST = G.story || {};
    const vxg = (ST.vision_xg && ST.vision_xg.team) || {};
    const zpAll = (D.zonal_possession && D.zonal_possession.all) || { home: {}, away: {} };
    const zp5 = (D.zonal_possession && D.zonal_possession['5v5']) || { home: {}, away: {} };
    const zt = D.zone_time || { home: {}, away: {} };
    const eH = (D.entries_5v5 && D.entries_5v5[homeAb]) || {}, eA = (D.entries_5v5 && D.entries_5v5[awayAb]) || {};
    const xH = (D.exits_5v5 && D.exits_5v5[homeAb]) || {}, xA = (D.exits_5v5 && D.exits_5v5[awayAb]) || {};
    const dH = (D.defense && D.defense[homeAb]) || {}, dA = (D.defense && D.defense[awayAb]) || {};
    const pH = (D.passes && D.passes.home) || {}, pA = (D.passes && D.passes.away) || {};
    // Shot counters are sparse. A team with tracked shots can have zero
    // fast releases. Leave the comparison unavailable if coverage is missing.
    const shotTotals = side => {
      const row = D.shots?.[side] || {};
      return row.covered > 0 ? { one_timer: 0, quick_release: 0, royal_road: 0, ...row } : row;
    };
    const sH = shotTotals('home'), sA = shotTotals('away');

    const sumObj = (o) => Object.values(o || {}).reduce((s, v) => s + (Number(v) || 0), 0);
    const ctrlEntPct = (o) => { const c = (o.C || 0) + (o.carry || 0) + (o.pass || 0) + (o.P || 0), d = o.D || o.dump || 0; return (c + d) ? 100 * c / (c + d) : null; };
    const ctrlExPct = (o) => { const c = (o.carry || 0) + (o.fwd_kept || 0), s = (o.fwd_lost || 0) + (o.fwd_chip_deep || 0); return (c + s) ? 100 * c / (c + s) : null; };
    const teamGoalie = (side) => {
      const gs = (G.goalies || []).filter((g) => g.team_side === side && ((g.sa || 0) > 0 || (g.toi_sec || 0) > 0));
      if (!gs.length) return {};
      const sa = gs.reduce((s, g) => s + (g.sa || 0), 0);
      const sv = gs.reduce((s, g) => s + (g.sv || 0), 0);
      const hasVgsax = gs.some((g) => g.vision_gsax != null);
      const vgsax = hasVgsax ? gs.reduce((s, g) => s + (g.vision_gsax || 0), 0) : null;
      const bigSl = gs.reduce((s, g) => s + (g.big_slides || 0), 0);
      const primary = gs.slice().sort((a, b) => (b.toi_sec || 0) - (a.toi_sec || 0))[0];
      return { sv_pct: sa ? 100 * sv / sa : null, vgsax, depth: primary.avg_depth_ft, big_slides: bigSl };
    };
    const gA = teamGoalie('away'), gH = teamGoalie('home');

    const ALL_ROWS = [
      // Overview (single clean Vision xG headline; PBP xG lives in Standard NHL tab)
      { g: ['overview', 'passing'], stat: 'vision_xg', label: 'Vision Expected Goals', a: vxg.away && vxg.away.vision_xg, h: vxg.home && vxg.home.vision_xg, fmt: (v) => Number(v).toFixed(2), scale: 1.4, dhv: true },
      { g: ['standard'], stat: 'pbp_xg', label: 'PBP xG (Deep Hockey model)', a: ST.team && ST.team.away && ST.team.away.xg, h: ST.team && ST.team.home && ST.team.home.xg, fmt: (v) => Number(v).toFixed(2), scale: 1.4, dhv: false },
      { g: ['overview', 'possession'], stat: 'poss_share', label: 'Puck Possession Share', a: zpAll.away && zpAll.away.share_pct, h: zpAll.home && zpAll.home.share_pct, fmt: fmtPct, scale: 12, dhv: true },
      { g: ['overview', 'possession'], stat: 'oz_poss', label: 'Offensive-Zone Possession', a: zpAll.away && zpAll.away.oz_s, h: zpAll.home && zpAll.home.oz_s, fmt: mmss, scale: 180, dhv: true },
      { g: ['overview', 'passing'], stat: 'off_pass_shots', label: 'Shot attempts off a pass', a: sA.off_pass, h: sH.off_pass, fmt: (v) => String(v), scale: 12, dhv: true },
      { g: ['overview', 'transitions'], stat: 'ctrl_entry_pct', label: 'Controlled Entry % (5v5)', a: ctrlEntPct(eA), h: ctrlEntPct(eH), fmt: fmtPct, scale: 18, dhv: true },
      { g: ['overview', 'standard'], stat: 'sog', label: 'Shots on Goal', a: B.away && B.away.sog, h: B.home && B.home.sog, fmt: (v) => String(v), scale: 12, dhv: false },
      // Possession & Zones
      { g: ['possession'], stat: 'poss_share_5v5', label: '5v5 Possession Share', a: zp5.away && zp5.away.share_pct, h: zp5.home && zp5.home.share_pct, fmt: fmtPct, scale: 12, dhv: true },
      { g: ['possession'], stat: 'total_poss', label: 'Total Controlled Puck Time', a: zpAll.away && zpAll.away.total_s, h: zpAll.home && zpAll.home.total_s, fmt: mmss, scale: 220, dhv: true },
      { g: ['possession'], stat: 'oz_poss_5v5', label: '5v5 OZ Puck Possession', a: zp5.away && zp5.away.oz_s, h: zp5.home && zp5.home.oz_s, fmt: mmss, scale: 140, dhv: true },
      { g: ['possession'], stat: 'nz_poss', label: 'Neutral-Zone Possession', a: zpAll.away && zpAll.away.nz_s, h: zpAll.home && zpAll.home.nz_s, fmt: mmss, scale: 90, neutral: true, dhv: true },
      { g: ['possession'], stat: 'dz_poss', label: 'Defensive-Zone Possession', a: zpAll.away && zpAll.away.dz_s, h: zpAll.home && zpAll.home.dz_s, fmt: mmss, scale: 120, neutral: true, dhv: true },
      { g: ['possession'], stat: 'oz_time_pct', label: 'Offensive-Zone Puck Time %', a: (zt.away && zt.away.offensive_frac != null) ? zt.away.offensive_frac * 100 : null, h: (zt.home && zt.home.offensive_frac != null) ? zt.home.offensive_frac * 100 : null, fmt: fmtPct, scale: 12, dhv: true },
      // Passing & Shots
      { g: ['passing'], stat: 'passes', label: 'Completed Passes', a: pA.total, h: pH.total, fmt: (v) => String(v), scale: 70, dhv: true },
      { g: ['passing'], stat: 'royal_road', label: 'Royal Road Passes', a: pA.royal_road, h: pH.royal_road, fmt: (v) => String(v), scale: 15, dhv: true },
      { g: ['passing'], stat: 'deep_cross', label: 'Deep crosses', a: pA.deep_cross ?? 0, h: pH.deep_cross ?? 0, fmt: String, scale: 10, dhv: true },
      { g: ['passing'], stat: 'high_cross', label: 'High crosses', a: pA.high_cross ?? 0, h: pH.high_cross ?? 0, fmt: String, scale: 10, dhv: true },
      { g: ['passing'], stat: 'to_slot', label: 'Passes to the Slot', a: pA.to_slot, h: pH.to_slot, fmt: (v) => String(v), scale: 15, dhv: true },
      { g: ['passing'], stat: 'rr_shot_assists', label: 'Royal Road Shot Assists', a: sA.royal_road, h: sH.royal_road, fmt: (v) => String(v), scale: 8, dhv: true },
      { g: ['passing'], stat: 'one_timer', label: 'Fast Releases (≤0.35s)', a: sA.one_timer, h: sH.one_timer, fmt: (v) => String(v), scale: 8, dhv: true },
      { g: ['passing'], stat: 'quick_release', label: 'Quick-Release Shots', a: sA.quick_release, h: sH.quick_release, fmt: (v) => String(v), scale: 8, dhv: true },
      // Transitions
      { g: ['transitions'], stat: 'entries_5v5', label: '5v5 Zone Entries', a: sumObj(eA), h: sumObj(eH), fmt: (v) => String(v), scale: 16, dhv: true },
      { g: ['transitions'], stat: 'exits_5v5', label: '5v5 Zone Exits', a: sumObj(xA), h: sumObj(xH), fmt: (v) => String(v), scale: 16, dhv: true },
      { g: ['transitions'], stat: 'ctrl_exit_pct', label: 'Controlled Exit % (5v5)', a: ctrlExPct(xA), h: ctrlExPct(xH), fmt: fmtPct, scale: 20, dhv: true },
      { g: ['transitions'], stat: 'breakouts', label: 'Breakout Passes', a: pA.breakouts, h: pH.breakouts, fmt: (v) => String(v), scale: 20, dhv: true },
      { g: ['transitions'], stat: 'ze_passes', label: 'Zone-Entry Passes', a: pA.ze_passes, h: pH.ze_passes, fmt: (v) => String(v), scale: 12, dhv: true },
      // Defense & Goalies
      { g: ['defense'], stat: 'vision_gsax', label: 'Goalie Vision GSAx', a: gA.vgsax, h: gH.vgsax, fmt: (v) => fmtSigned(v, 2), scale: 2.0, dhv: true },
      { g: ['defense'], stat: 'sv_pct', label: 'Goalie Save %', a: gA.sv_pct, h: gH.sv_pct, fmt: fmtPct, scale: 8, dhv: false },
      { g: ['defense'], stat: 'goalie_depth', label: 'Goalie Avg Crease Depth', a: gA.depth, h: gH.depth, fmt: (v) => `${Number(v).toFixed(1)} ft`, scale: 2, neutral: true, dhv: true },
      { g: ['defense'], stat: 'big_slides', label: 'Goalie Big Lateral Slides (≥2 ft)', a: gA.big_slides, h: gH.big_slides, fmt: (v) => String(v), scale: 6, neutral: true, dhv: true },
      { g: ['defense'], stat: 'forced_dump_pct', label: 'Opponent Dump-In %', a: dA.forced_dump_pct, h: dH.forced_dump_pct, fmt: fmtPct, scale: 20, dhv: true },
      { g: ['defense'], stat: 'odd_man_against', label: 'Odd-Man Rushes Allowed (5v5)', a: dA.odd_man_against, h: dH.odd_man_against, fmt: (v) => String(v), scale: 5, higher: false, dhv: true },
      { g: ['defense'], stat: 'tight_contested_shots', label: 'Tight Shot Contests (≤6 ft)', a: dA.tight_contested_shots, h: dH.tight_contested_shots, fmt: (v) => String(v), scale: 12, dhv: true },
      { g: ['defense'], stat: 'direct_takeaways', label: 'Puck Wins (DHV)', a: dA.direct_takeaways, h: dH.direct_takeaways, fmt: (v) => String(v), scale: 12, dhv: true },
      { g: ['defense'], stat: 'oz_forecheck', label: 'OZ Forecheck Recoveries', a: dA.oz_forecheck, h: dH.oz_forecheck, fmt: (v) => String(v), scale: 8, dhv: true },
      { g: ['defense'], stat: 'costly_to_xga', label: 'Estimated risk after losses', a: dA.costly_to_xga, h: dH.costly_to_xga, fmt: (v) => Number(v).toFixed(2), scale: 1.5, higher: false, dhv: true },
      // Standard NHL
      { g:['standard'], stat:'pim', label:'Penalty minutes', a:B.away.pim, h:B.home.pim, fmt:String, scale:10, neutral:true },
      { g:['standard'], stat:'pp_opps', label:'Power-play opportunities', a:B.away.pp_opps, h:B.home.pp_opps, fmt:String, scale:4, neutral:true },
      { g: ['standard'], stat: 'fo_pct', label: 'Faceoff Win %', a: B.away && B.away.fo_pct, h: B.home && B.home.fo_pct, fmt: fmtPct, scale: 16, dhv: false },
      { g: ['standard'], stat: 'hits', label: 'Hits (NHL)', a: B.away && B.away.hits, h: B.home && B.home.hits, fmt: (v) => String(v), scale: 14, neutral:true, dhv: false },
      { g: ['standard'], stat: 'blocks', label: 'Blocked Shots (NHL)', a: B.away && B.away.blocks, h: B.home && B.home.blocks, fmt: (v) => String(v), scale: 10, dhv: false },
      { g: ['standard'], stat: 'takeaways_nhl', label: 'Takeaways (NHL)', a: B.away && B.away.takeaways, h: B.home && B.home.takeaways, fmt: (v) => String(v), scale: 6, dhv: false },
      { g: ['standard'], stat: 'giveaways_nhl', label: 'Giveaways (NHL, lower = better)', a: B.away && B.away.giveaways, h: B.home && B.home.giveaways, fmt: (v) => String(v), scale: 8, higher: false, dhv: false },
    ];

    const GROUP_NAMES = {
      overview: 'Overview',
      possession: 'Possession & Zones',
      passing: 'Passing & Shots',
      transitions: 'Entries & Exits',
      defense: 'Defense & Goalies',
      standard: 'Standard NHL',
    };

    function drawGroup(grp) {
      ui.teamGroup = grp;
      document.querySelectorAll('#team-tabs .gp-tab').forEach((b) => b.classList.toggle('active', b.dataset.group === grp));
      const rows = ALL_ROWS.filter((r) => r.g.includes(grp) && r.a != null && r.h != null &&
        !(zp5.observed_s === 0 && r.dhv && r.label.includes('5v5')));
      const hdr = `<div class="gp-diff-head">
        <span><span style="color:${COLORS.away};">●</span> ${esc(awayAb)}</span>
        <span class="muted">Gray bars show differences without ranking teams</span>
        <span>${esc(homeAb)} <span style="color:${COLORS.home};">●</span></span>
      </div>`;
      mount.innerHTML = hdr + `<div class="gp-diff-list">${rows.map((r) => {
        const dir = r.higher === false ? -1 : 1;
        const diff = (r.h - r.a) * dir;
        const pct = Math.min(100, Math.round((Math.abs(diff) / (r.scale || 1)) * 100));
        const awayW = diff < 0 ? pct : 0;
        const homeW = diff > 0 ? pct : 0;
        const awayFill = r.neutral ? '#64748b' : COLORS.away;
        const homeFill = r.neutral ? '#64748b' : COLORS.home;
        return `<div class="gp-diff-row ${r.dhv ? 'is-dhv' : ''}">
          <div class="gp-diff-val away">${esc(r.fmt(r.a))}</div>
          <div class="gp-bar-half left"><div class="gp-bar-fill" style="width:${awayW}%; background:${awayFill};"></div></div>
          <div class="gp-diff-label"><span ${r.stat ? `data-stat="${r.stat}"` : ''}>${r.dhv ? '<span class="dhv-pip">✦</span>' : ''}${esc(r.label)}</span></div>
          <div class="gp-bar-half right"><div class="gp-bar-fill" style="width:${homeW}%; background:${homeFill};"></div></div>
          <div class="gp-diff-val home">${esc(r.fmt(r.h))}</div>
        </div>`;
      }).join('')}</div>`;
    }

    const teamGuideBtn = document.getElementById('btn-guide-team');
    if (teamGuideBtn) {
      teamGuideBtn.addEventListener('click', () => {
        if (!window.DHStatGlossary) return;
        const keys = ALL_ROWS.filter((r) => r.g.includes(ui.teamGroup) && r.stat).map((r) => r.stat);
        window.DHStatGlossary.openGuide({
          title: `Team Stats Guide — ${GROUP_NAMES[ui.teamGroup] || ui.teamGroup}`,
          subtitle: 'Definitions for the metrics in the active Team Comparison tab.',
          keys,
        });
      });
    }

    document.querySelectorAll('#team-tabs .gp-tab').forEach((b) => b.addEventListener('click', () => drawGroup(b.dataset.group)));
    drawGroup('overview');
  }

  // =========================================================================
  // 7. SKATER, GOALIE & 5v5 LINE TABLES WITH CONTEXT LAYER
  // =========================================================================
  function initPlayerTables() {
    const mount = document.getElementById('players-mount');
    const noteEl = document.getElementById('context-note');

    const TAB_COLS = {
      possession: {
        defaultSort: 'poss_s',
        cols: [
          { k: 'toi', sk: 'toi_sec', label: 'TOI', fmt: (r) => r.toi },
          { k: 'poss_s', label: '✦ Poss Time', dhv: true, fmt: (r) => mmss(r.poss_s), ctx: 'poss_s', bar: true, tip: 'Individual controlled puck possession time' },
          { k: 'longest_run_s', label: '✦ Best Run', dhv: true, fmt: (r) => `${(r.longest_run_s || 0).toFixed(1)}s`, tip: 'Longest uninterrupted individual possession' },
          { k: 'oi_poss_pct', label: '✦ 5v5 On-Ice Poss%', dhv: true, fmt: (r) => fmtPct(r.oi_poss_pct), sub: (r) => r.oi_poss_rel != null ? { txt: `${fmtSigned(r.oi_poss_rel, 1, '%')} rel`, good: r.oi_poss_rel > 0 } : null, tip: 'Team puck possession share while skater is on ice at 5v5 (with Relative % vs off-ice)' },
          { k: 'toi_5v5_obs_s', label: '5v5 tracked', dhv:true, fmt:r=>mmss(r.toi_5v5_obs_s), tip:'Observed 5-on-5 ice time' },
          { k: 'oi_oz_poss_for_s', label: 'Our OZ control', dhv:true, fmt:r=>mmss(r.oi_oz_poss_for_s), tip:'Team offensive-zone control during tracked 5-on-5 minutes' },
          { k: 'oi_oz_poss_ag_s', label: 'Opp OZ control', dhv:true, fmt:r=>mmss(r.oi_oz_poss_ag_s), lowerBetter:true, tip:'Opponent offensive-zone control during tracked 5-on-5 minutes' },
          { k: 'oi_oz_share_pct', label: '✦ OZ Share', dhv: true, fmt: (r) => fmtPct(r.oi_oz_share_pct), sub: (r) => r.oi_oz_share_rel != null ? { txt: `${fmtSigned(r.oi_oz_share_rel, 1, '%')} rel`, good: r.oi_oz_share_rel > 0 } : null, tip: '5v5 OZ / (OZ + DZ) territorial share excluding neutral zone (50% = even)' },
        ],
      },
      playmaking: {
        defaultSort: 'shot_assists',
        cols: [
          { k: 'toi', sk: 'toi_sec', label: 'TOI', fmt: (r) => r.toi },
          { k: 'shot_assists', label: '✦ Shot Assists', dhv: true, fmt: (r) => String(r.shot_assists), ctx: 'shot_assists', bar: true, tip: 'Pre-shot passes leading directly to a teammate shot attempt' },
          { k: 'sog_assists', label: '✦ SOG set up', dhv:true, fmt:r=>String(r.sog_assists ?? '—'), ctx:'sog_assists' },
          { k: 'xg_assisted', label: '✦ xG set up', dhv:true, fmt:r=>r.xg_assisted?.toFixed(2) ?? '—', ctx:'xg_assisted', bar:true },
          { k: 'goals_set_up', label: '✦ Goals set up', dhv:true, fmt:r=>String(r.goals_set_up ?? '—'), tip:'Tracked final pass before a goal. Official assists appear in the box score.' },
          { k: 'rr_shot_assists', label: '✦ RR Shot Ast', dhv: true, fmt: (r) => String(r.rr_shot_assists), tip: 'Shot assists crossing the Royal Road center-ice seam' },
          { k: 'ot_setups', label: '✦ Fast releases', dhv: true, fmt: (r) => String(r.ot_setups), tip: 'Pre-shot passes followed by a fast release (≤0.35s hold)' },
          { k: 'passes', label: '✦ Passes', dhv: true, fmt: (r) => String(r.passes), ctx: 'passes', tip: 'Total completed passes tracked' },
          { k: 'royal_road', label: '✦ Royal Road', dhv: true, fmt: (r) => String(r.royal_road), ctx: 'royal_road', tip: 'All completed passes crossing the offensive-zone Royal Road' },
          { k: 'deep_cross', label: '✦ Deep crosses', dhv: true, fmt: r => String(r.deep_cross ?? '—'), tip: 'Crosses received at least 55 feet past center ice' },
          { k: 'high_cross', label: '✦ High crosses', dhv: true, fmt: r => String(r.high_cross ?? '—'), tip: 'Crosses received near the blue line' },
          { k: 'ctrl_entries', label: '✦ Ctrl Entries', dhv: true, fmt: (r) => (r.entries_5v5 ? `${r.ctrl_entries}/${r.entries_5v5}` : '—'), ctx: 'ctrl_entries', tip: '5v5 controlled carry/pass zone entries out of total entries' },
          { k: 'ctrl_exits', label: '✦ Ctrl Exits', dhv: true, fmt: (r) => (r.exits_5v5 ? `${r.ctrl_exits}/${r.exits_5v5}` : '—'), ctx: 'ctrl_exits', tip: '5v5 controlled defensive-zone exits' },
        ],
      },
      box: {
        defaultSort: 'gs',
        cols: [
          { k: 'toi', sk: 'toi_sec', label: 'TOI', fmt: (r) => r.toi },
          { k: 'g', label: 'G', fmt: (r) => String(r.g ?? 0) },
          { k: 'a', label: 'A', fmt: (r) => String(r.a ?? 0) },
          { k: 'pts', label: 'P', fmt: (r) => String(r.pts ?? 0), ctx: 'pts' },
          { k: 'pm', label: '+/-', fmt: (r) => fmtSigned(r.pm, 0) },
          { k: 'sog', label: 'SOG', fmt: (r) => String(r.sog ?? 0), ctx: 'sog' },
          { k: 'ixg', label: '✦ ixG', dhv: true, fmt: (r) => Number(r.ixg || 0).toFixed(2), ctx: 'ixg' },
          { k: 'hits', label: 'HIT', fmt: (r) => String(r.hits ?? 0) },
          { k: 'blk', label: 'BLK', fmt: (r) => String(r.blk ?? 0) },
          { k: 'xgf', stat: 'xgf_xga_5v5', label: '5v5 xGF-xGA', fmt: (r) => `${Number(r.xgf || 0).toFixed(2)}–${Number(r.xga || 0).toFixed(2)}` },
          { k: 'gs', label: 'Game Score', fmt: (r) => r.gs != null ? Number(r.gs).toFixed(2) : '—', ctx: 'gs', bar: true },
        ],
      },
      defense: {
        defaultSort: 'direct_takeaways',
        cols: [
          { k: 'toi', sk: 'toi_sec', label: 'TOI', fmt: (r) => r.toi },
          { k: 'direct_takeaways', label: '✦ Puck Wins', dhv: true, fmt: (r) => String(r.direct_takeaways ?? 0), ctx: 'direct_takeaways', bar: true, tip: 'Debounced optical puck wins / steals tracked by DeepHockeyVision' },
          { k: 'dz_stops', label: '✦ DZ Stops', dhv: true, fmt: (r) => String(r.dz_stops ?? 0), tip: 'Direct defensive-zone puck recoveries' },
          { k: 'oz_forecheck', label: '✦ OZ Forecheck', dhv: true, fmt: (r) => String(r.oz_forecheck ?? 0), tip: 'Opponent puck losses forced in their own defensive zone' },
          { k: 'shots_contested_6ft', label: '✦ Contests ≤6ft', dhv: true, fmt: (r) => String(r.shots_contested_6ft ?? 0) },
          { k: 'lane_contests', label: '✦ Lane Contests', dhv: true, fmt: (r) => String(r.lane_contests ?? 0) },
          { k: 'entries_targeted', label: '✦ Ent Faced', dhv: true, fmt: (r) => String(r.entries_targeted ?? 0), tip: 'Zone entries where this skater was the primary targeted defender' },
          { k: 'forced_dump_pct', label: '✦ Opp Dump%', dhv: true, fmt: (r) => fmtPct(r.forced_dump_pct) },
          { k: 'costly_to_seqs', label: '✦ Last controls', dhv: true, lowerBetter: true, fmt: (r) => String(r.costly_to_seqs ?? 0), sub: (r) => (r.costly_to_goals > 0 ? { txt: `${r.costly_to_goals}G · ${Number(r.costly_to_xga || 0).toFixed(2)} risk`, good: false } : (r.costly_to_seqs > 0 ? { txt: `${Number(r.costly_to_xga || 0).toFixed(2)} risk`, good: false } : null)) },
          { k: 'costly_to_xga', label: '✦ Sequence risk', dhv: true, lowerBetter: true, fmt: (r) => Number(r.costly_to_xga || 0).toFixed(2), ctx: 'costly_to_xga' },
        ],
      },
    };

    function computeGameRanks(skaters, cols) {
      const ranks = {};
      const maxes = {};
      for (const c of cols) {
        const key = c.sk || c.k;
        const vals = skaters.filter((s) => s[key] != null).slice().sort((a, b) => c.lowerBetter ? (a[key] - b[key]) : (b[key] - a[key]));
        ranks[c.k] = {};
        // Standard competition ranking (1, 1, 3 for ties)
        let lastVal = null;
        let lastRank = 0;
        vals.forEach((s, i) => {
          const v = Number(s[key]);
          if (i === 0 || Math.abs(v - lastVal) > 1e-9) {
            lastRank = i + 1;
            lastVal = v;
          }
          ranks[c.k][s.player_id] = lastRank;
        });
        maxes[c.k] = Math.max(1e-6, ...vals.map((s) => Math.abs(Number(s[key]) || 0)));
      }
      return { ranks, maxes };
    }

    const TAB_META = {
      possession: { title: 'Possession & On-Ice Control' },
      playmaking: { title: 'Playmaking & Transitions' },
      box: { title: 'Box Score + Impact' },
      defense: { title: 'Defense & Puck Security' },
      goalies: { title: 'Goaltending Metrics' },
      lines: { title: '5v5 Lines & D-Pairs' },
      matchups: { title: '5v5 Head-to-Head Matchups' },
    };

    function openPlayersGuide() {
      if (!window.DHStatGlossary) return;
      const m = TAB_META[ui.playerTab] || TAB_META.possession;
      window.DHStatGlossary.openGuide({
        title: `Stats Guide — ${m.title}`,
        subtitle: 'Tap a heading to learn what it means. Use the arrows beside skater stats to sort.',
        keys: Array.from(mount.querySelectorAll('thead th[data-stat]'), th => th.dataset.stat),
      });
    }

    const playersGuideBtn = document.getElementById('btn-guide-players');
    if (playersGuideBtn) playersGuideBtn.addEventListener('click', openPlayersGuide);

    function render() {
      drawTable();
      window.DHStatGlossary?.prepareHeaders(mount);
    }

    function drawTable() {
      document.querySelectorAll('#player-tabs .gp-tab').forEach((b) => b.classList.toggle('active', b.dataset.ptab === ui.playerTab));
      document.querySelectorAll('#player-team-filter .gp-chip').forEach((b) => b.classList.toggle('active', b.dataset.side === ui.playerSide));
      const pTeamFilt = document.getElementById('player-team-filter');
      if (pTeamFilt) pTeamFilt.hidden = ui.playerTab === 'matchups';
      document.querySelectorAll('#sec-players .gp-ctx-btn').forEach((b) => b.classList.toggle('active', b.dataset.ctx === ui.contextMode));

      if (ui.playerTab === 'goalies') {
        noteEl.innerHTML = 'Which goalie stopped more than expected? A positive GSAx means fewer goals went in than the shots predicted. <span class="muted">Hover or tap any column header for its definition.</span>';
        const gs = (G.goalies || []).filter((g) => ((g.sa || 0) > 0 || (g.toi_sec || 0) > 0) && (ui.playerSide === 'both' || g.team_side === ui.playerSide));
        const gsaxCls = (v) => (v == null || Math.abs(Number(v)) < 0.005 ? '' : (Number(v) > 0 ? 'gp-pos' : 'gp-neg'));
        const ratio = (sv, sa) => ((sa || 0) > 0 ? `${sv || 0}/${sa}` : '—');
        mount.innerHTML = `<table class="gp-table"><thead><tr>
          <th data-stat="goalie">Goalie</th><th class="num" data-stat="toi">TOI</th><th class="num" data-stat="sv_sa">SV/SA</th><th class="num" data-stat="ga">GA</th><th class="num" data-stat="sv_pct">SV%</th>
          <th class="num" data-stat="pbp_gsax">PBP GSAx</th><th class="num dhv-col" data-stat="vision_gsax">✦ Vision GSAx</th>
          <th class="num dhv-col" data-stat="goalie_depth">✦ Depth</th><th class="num dhv-col" data-stat="avg_slide">✦ Avg Slide</th><th class="num dhv-col" data-stat="big_slides">✦ Big Slides</th>
          <th class="num dhv-col" data-stat="vs_rr">✦ vs Royal Road</th><th class="num dhv-col" data-stat="vs_1t">✦ vs Fast Releases</th><th class="num dhv-col" data-stat="vs_screened">✦ In Traffic</th>
        </tr></thead><tbody>${gs.map((g) => `
          <tr>
            <td><div class="gp-player-cell"><span class="gp-team-pip" style="background:${g.team_side === 'home' ? COLORS.home : COLORS.away}"></span><span class="gp-sw">#${g.sweater || ''}</span><strong>${esc(g.name)}</strong></div></td>
            <td class="num">${mmss(g.toi_sec)}</td>
            <td class="num">${ratio(g.sv, g.sa)}</td><td class="num">${g.ga}</td>
            <td class="num">${g.sv_pct != null ? Number(g.sv_pct).toFixed(3).replace(/^0/, '') : '—'}</td>
            <td class="num ${gsaxCls(g.pbp_gsax)}">${fmtSigned(g.pbp_gsax, 2)}</td>
            <td class="num ${gsaxCls(g.vision_gsax)}"><strong>${fmtSigned(g.vision_gsax, 2)}</strong></td>
            <td class="num">${g.avg_depth_ft != null ? Number(g.avg_depth_ft).toFixed(1) + ' ft' : '—'}</td>
            <td class="num">${g.avg_slide_ft != null ? Number(g.avg_slide_ft).toFixed(1) + ' ft' : '—'}</td>
            <td class="num">${g.big_slides ?? 0}</td>
            <td class="num">${ratio(g.rr_sv, g.rr_sa)}</td>
            <td class="num">${ratio(g.ot_sv, g.ot_sa)}</td>
            <td class="num">${ratio(g.screened_sv, g.screened_sa)}</td>
          </tr>`).join('')}</tbody></table>`;
        return;
      }

      if (ui.playerTab === 'lines') {
        noteEl.innerHTML = 'Which groups controlled play together? Compare forward lines and defense pairs with at least one minute together at five-on-five. <span class="muted">Hover or tap any column header for its definition.</span>';
        const units = [...((G.units && G.units.lines) || []), ...((G.units && G.units.dpairs) || [])]
          .filter((u) => ui.playerSide === 'both' || u.side === ui.playerSide);
        mount.innerHTML = `<table class="gp-table"><thead><tr>
          <th data-stat="unit">Unit (5v5)</th><th data-stat="unit_type">Type</th><th class="num" data-stat="unit_toi">TOI</th>
          <th class="num dhv-col" data-stat="unit_poss_pct">✦ Poss%</th><th class="num dhv-col" data-stat="unit_vxg_pct">✦ Vision xG%</th>
          <th class="num" data-stat="unit_xg">xGF–xGA</th><th class="num" data-stat="unit_gf_ga">GF–GA</th><th class="num dhv-col" data-stat="ctrl_entries">✦ Ctrl Ent</th><th class="num dhv-col" data-stat="ctrl_exits">✦ Ctrl Ex</th>
        </tr></thead><tbody>${units.map((u) => `
          <tr>
            <td><div class="gp-player-cell"><span class="gp-team-pip" style="background:${u.side === 'home' ? COLORS.home : COLORS.away}"></span><strong>${esc(u.label || (u.names || []).join(' – '))}</strong> <span class="muted gp-sk-team">${esc(u.team || '')}</span></div></td>
            <td><span class="gp-pos-tag">${u.kind === 'line' ? '3F' : '2D'}</span></td>
            <td class="num">${u.toi_min != null ? Number(u.toi_min).toFixed(1) + 'm' : '—'}</td>
            <td class="num"><strong>${fmtPct(u.poss_pct)}</strong></td>
            <td class="num">${fmtPct(u.vxgf_pct != null ? u.vxgf_pct : u.xgf_pct)}</td>
            <td class="num">${Number(u.vxgf != null ? u.vxgf : u.xgf || 0).toFixed(2)}–${Number(u.vxga != null ? u.vxga : u.xga || 0).toFixed(2)}</td>
            <td class="num">${u.gf || 0}–${u.ga || 0}</td>
            <td class="num">${u.ent ? `${u.ce || 0}/${u.ent}` : '—'}</td>
            <td class="num">${u.ex ? `${u.cx || 0}/${u.ex}` : '—'}</td>
          </tr>`).join('')}</tbody></table>`;
        return;
      }

      if (ui.playerTab === 'matchups') {
        const homeAb = G.game.teams.home.abbrev, awayAb = G.game.teams.away.abbrev;
        const rById = {};
        for (const p of ((G.roster && G.roster.players) || [])) rById[String(p.player_id)] = p;
        for (const s of (G.skaters || [])) rById[String(s.player_id)] = Object.assign({}, rById[String(s.player_id)], s);
        const ms = ((G.story && G.story.matchups) || []).slice().sort((a, b) => (b.sec || 0) - (a.sec || 0));
        noteEl.innerHTML = 'Who faced each other most often at five-on-five? The longest matchups come first. <span class="muted">Hover or tap any column header for its definition.</span>';
        const fmtPl = (pid, side) => {
          const p = rById[String(pid)] || {};
          const col = side === 'home' ? COLORS.home : COLORS.away;
          return `<div class="gp-player-cell"><span class="gp-team-pip" style="background:${col}"></span><span class="gp-sw">#${p.sweater ?? ''}</span><strong>${esc(p.name || String(pid))}</strong> <span class="gp-pos-tag">${esc(p.position || p.pos || '')}</span></div>`;
        };
        mount.innerHTML = `<table class="gp-table"><thead><tr>
          <th data-stat="opponent">${esc(awayAb)} Skater</th>
          <th data-stat="opponent">${esc(homeAb)} Skater</th>
          <th class="num" data-stat="matchup_toi">5v5 TOI</th>
          <th class="num" data-stat="matchup_cf">Shot attempts (${esc(awayAb)}–${esc(homeAb)})</th>
          <th class="num" data-stat="matchup_xg">PBP xG (${esc(awayAb)}–${esc(homeAb)})</th>
          <th class="num" data-stat="matchup_edge">Edge</th>
        </tr></thead><tbody>${ms.length ? ms.map((m) => {
          const xa = Number(m.xg_away || 0), xh = Number(m.xg_home || 0);
          const tot = xa + xh;
          const edgeTxt = tot > 0.01
            ? (xa >= xh ? `${esc(awayAb)} ${Math.round(100 * xa / tot)}%` : `${esc(homeAb)} ${Math.round(100 * xh / tot)}%`)
            : 'Even';
          const edgeCol = tot > 0.01 ? (xa >= xh ? COLORS.away : COLORS.home) : '#94a3b8';
          return `<tr>
            <td>${fmtPl(m.away, 'away')}</td>
            <td>${fmtPl(m.home, 'home')}</td>
            <td class="num"><strong>${mmss(m.sec)}</strong></td>
            <td class="num">${m.cf_away ?? 0}–${m.cf_home ?? 0}</td>
            <td class="num">${xa.toFixed(2)}–${xh.toFixed(2)}</td>
            <td class="num"><strong style="color:${edgeCol};">${edgeTxt}</strong></td>
          </tr>`;
        }).join('') : '<tr><td colspan="6" class="muted">No 5v5 matchup data recorded for this game.</td></tr>'}</tbody></table>`;
        return;
      }

      const spec = TAB_COLS[ui.playerTab];
      const allSkaters = G.skaters || [];
      const { ranks, maxes } = computeGameRanks(allSkaters, spec.cols);
      const rows = allSkaters
        .filter((s) => ui.playerSide === 'both' || s.team_side === ui.playerSide)
        .slice()
        .sort((a, b) => {
          const av = a[ui.sortKey], bv = b[ui.sortKey];
          if (av == null && bv == null) return 0;
          if (av == null) return 1;
          if (bv == null) return -1;
          return (av - bv) * ui.sortDir;
        });


      const minGp = (CTX && CTX.min_gp_for_delta) || 3;
      let ctxLine = '';
      if (ui.contextMode === 'season') {
        ctxLine = CTX
          ? `Compared with each player’s other tracked ${G.game.game_type===3?'playoff':'regular-season'} games this season · Minimum ${minGp} games · 75% coverage.`
          : 'No eligible comparison for this game. Showing game totals.';
      } else if (ui.contextMode === 'rank') {
        ctxLine = 'Showing each skater’s rank among all skaters tonight (#1–#3 highlighted). Tap any skater for their shareable card.';
      } else {
        ctxLine = 'Clean view (context deltas hidden). Tap any skater for their shareable card.';
      }
      const activeCol = spec.cols.find((c) => (c.sk || c.k) === ui.sortKey) || spec.cols[0];
      const activeStatKey = activeCol ? (activeCol.stat || activeCol.k) : ui.sortKey;
      const sortHintHtml = window.DHStatGlossary
        ? window.DHStatGlossary.renderSortHint(activeStatKey, ui.sortDir, spec.cols.length, true)
        : '';
      noteEl.innerHTML = `${sortHintHtml}<div class="gp-ctx-line">${esc(ctxLine)}</div>`;
      const guideInlineBtn = noteEl.querySelector('[data-action="open-player-guide"]');
      if (guideInlineBtn) guideInlineBtn.addEventListener('click', openPlayersGuide);

      mount.innerHTML = `<table class="gp-table"><thead><tr>
        <th data-stat="skater">Skater</th>
        ${spec.cols.map((c) => {
          const sk = c.sk || c.k;
          const statId = c.stat || c.k;
          const active = ui.sortKey === sk;
          const direction = ui.sortDir < 0 ? 'descending' : 'ascending';
          const arrow = active ? (ui.sortDir < 0 ? '↓' : '↑') : '↕';
          return `<th class="num ${c.dhv ? 'dhv-col' : ''}" data-stat="${statId}"${active ? ` aria-sort="${direction}"` : ''}>
            <button type="button" class="gp-column-help" aria-haspopup="dialog">${esc(c.label)}</button><button type="button" class="gp-column-sort" data-col-sort="${sk}" data-lower="${c.lowerBetter ? '1' : '0'}" aria-label="Sort by ${esc(c.label)}">${arrow}</button></th>`;
        }).join('')}
      </tr></thead><tbody>${rows.map((r) => {
        const pCtx = CTX && CTX.players && CTX.players[String(r.player_id)];
        return `<tr class="clickable" data-pid="${r.player_id}">
          <td><div class="gp-player-cell">
            <span class="gp-team-pip" style="background:${r.team_side === 'home' ? COLORS.home : COLORS.away}"></span>
            <span class="gp-sw">#${r.sweater || ''}</span>
            <strong>${esc(r.name)}</strong>
            <span class="gp-pos-tag">${esc(r.pos || '')}</span>
            <span class="muted gp-sk-team" style="font-size:0.74rem;">${esc(r.team)}</span>
          </div></td>
          ${spec.cols.map((c) => {
            const val = r[c.sk || c.k];
            const rk = ranks[c.k][r.player_id];
            const podium = (ui.contextMode !== 'clean' && rk <= 3 && val != null && Number(val) !== 0)
              ? `<span class="gp-rank-pill gp-rank-${rk}">#${rk}</span>` : '';
            let subHtml = '';
            if (ui.contextMode === 'clean') {
              subHtml = '';
            } else if (ui.contextMode === 'rank' && rk) {
              subHtml = `<div class="gp-cell-sub">#${rk} of ${allSkaters.length}</div>`;
            } else if (c.sub) {
              const sb = c.sub(r);
              if (sb) subHtml = `<div class="gp-cell-sub ${sb.good ? 'good' : 'bad'}">${esc(sb.txt)}</div>`;
            } else if (ui.contextMode === 'season' && c.ctx && pCtx && pCtx[c.ctx] != null && val != null) {
              if (pCtx.gp >= minGp) {
                const avg = pCtx[c.ctx];
                const d = Number(val) - Number(avg);
                const good = c.lowerBetter ? d < 0 : d > 0;
                const dTxt = c.ctx === 'poss_s' ? `${d >= 0 ? '+' : '−'}${Math.round(Math.abs(d))}s` : fmtSigned(d, Math.abs(d) >= 10 ? 0 : 1);
                const pct = pCtx.pct && pCtx.pct[c.ctx] != null ? ` · ${pCtx.pct[c.ctx]}th pct` : '';
                subHtml = `<div class="gp-cell-sub ${Math.abs(d) > 0.05 ? (good ? 'good' : 'bad') : ''}" title="Other games · ${c.ctx === 'poss_s' ? mmss(avg) : avg.toFixed(2)} over ${pCtx.gp} tracked games${pct}">${dTxt} vs ${pCtx.gp} GP</div>`;
              } else {
                subHtml = `<div class="gp-cell-sub" title="Only ${pCtx.gp} tracked game(s) so far — delta unlocks at ${minGp} games">${pCtx.gp}g sample</div>`;
              }
            }
            const isNegBar = val != null && Number(val) < 0;
            const barHtml = (c.bar && ui.contextMode !== 'clean' && val != null)
              ? `<div class="gp-micro-bar ${isNegBar ? 'neg' : ''}"><span style="width:${Math.min(100, Math.round((Math.abs(Number(val)) / maxes[c.k]) * 100))}%"></span></div>` : '';
            return `<td class="num"><div class="gp-cell-main">${esc(c.fmt(r))}${podium}</div>${subHtml}${barHtml}</td>`;
          }).join('')}
        </tr>`;
      }).join('')}</tbody></table>`;

      mount.querySelectorAll('[data-col-sort]').forEach((th) => {
        th.addEventListener('click', () => {
          const sk = th.dataset.colSort;
          const lower = th.dataset.lower === '1';
          if (ui.sortKey === sk) ui.sortDir *= -1;
          else { ui.sortKey = sk; ui.sortDir = lower ? 1 : -1; }
          render();
          mount.querySelector(`[data-col-sort="${sk}"]`)?.focus({preventScroll:true});
        });
      });
      mount.querySelectorAll('tr[data-pid]').forEach((tr) => {
        tr.addEventListener('click', () => openPlayerCard(Number(tr.dataset.pid)));
      });
    }

    document.querySelectorAll('#player-tabs .gp-tab').forEach((b) => {
      b.addEventListener('click', () => {
        ui.playerTab = b.dataset.ptab;
        if (TAB_COLS[ui.playerTab]) { ui.sortKey = TAB_COLS[ui.playerTab].defaultSort; ui.sortDir = -1; }
        render();
      });
    });
    document.querySelectorAll('#player-team-filter .gp-chip').forEach((b) => {
      b.addEventListener('click', () => { ui.playerSide = b.dataset.side; render(); });
    });
    document.querySelectorAll('#sec-players .gp-ctx-btn').forEach((b) => {
      b.addEventListener('click', () => { ui.contextMode = b.dataset.ctx; render(); });
    });

    render();
  }

  // =========================================================================
  // SHAREABLE PLAYER IMPACT CARD (PNG)
  // =========================================================================
  function openPlayerCard(pid) {
    const sk = (G.skaters || []).find((s) => s.player_id === pid);
    if (!sk) return;
    const dlg = document.getElementById('player-card-dialog');
    const canvas = document.getElementById('pc-canvas');
    const ctx = canvas.getContext('2d');
    const col = sk.team_side === 'home' ? COLORS.home : COLORS.away;
    const pCtx = CTX && CTX.players && CTX.players[String(pid)];
    const minGp = (CTX && CTX.min_gp_for_delta) || 3;

    document.getElementById('pc-title').textContent = `${sk.full || sk.name} — Game Impact Card · Beta`;
    const W = 900, H = 520, dpr = 2;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = col; ctx.fillRect(0, 0, W, 10);

    // Header
    ctx.fillStyle = '#ffffff'; ctx.font = '800 34px Inter, system-ui, sans-serif';
    ctx.fillText(`#${sk.sweater || ''} ${sk.full || sk.name}`, 36, 62, 500);
    ctx.fillStyle = '#94a3b8'; ctx.font = '600 18px Inter, system-ui, sans-serif';
    ctx.fillText(`${sk.team} · ${sk.pos} · TOI ${sk.toi} · ${G.game.teams.away.abbrev} ${G.game.teams.away.score}–${G.game.teams.home.score} ${G.game.teams.home.abbrev} (${G.game.date})`, 36, 94, W - 72);
    ctx.fillStyle = '#22d3ee'; ctx.font = '700 14px Inter, system-ui, sans-serif';
    ctx.fillText('✦ DEEP HOCKEY VISION · BETA', W - 340, 48, 310);

    // 6 Big Metric Tiles
    const tiles = [
      { lbl: 'PUCK POSSESSION', val: mmss(sk.poss_s), sub: (pCtx && pCtx.gp >= minGp && pCtx.poss_s != null) ? `Other games ${mmss(pCtx.poss_s)} (${pCtx.gp}g)` : `${sk.poss_runs || 0} runs · best ${Number(sk.longest_run_s || 0).toFixed(1)}s`, dhv: true },
      { lbl: '5v5 ON-ICE POSS %', val: fmtPct(sk.oi_poss_pct), sub: sk.oi_poss_rel != null ? `${fmtSigned(sk.oi_poss_rel, 1, '%')} relative to team` : '5v5 shifts joined', dhv: true },
      { lbl: '5v5 OPP OZ POSS / 60', val: sk.oi_opp_oz_poss_60 != null ? `${Math.round(sk.oi_opp_oz_poss_60)}s` : '—', sub: sk.oi_opp_oz_poss_rel != null ? `${fmtSigned(sk.oi_opp_oz_poss_rel, 0, 's/60')} vs off-ice` : 'Opponent control in our zone', dhv: true },
      { lbl: 'SHOT ASSISTS', val: String(sk.shot_assists ?? 0), sub: `${sk.rr_shot_assists || 0} Royal Road · ${sk.ot_setups || 0} fast releases`, dhv: true },
      { lbl: 'TRANSITIONS (5v5)', val: `${sk.ctrl_entries || 0} Ent · ${sk.ctrl_exits || 0} Ex`, sub: `${sk.passes || 0} passes · ${sk.royal_road || 0} Royal Road`, dhv: true },
      { lbl: 'NHL BOX SCORE', val: `${sk.g || 0}G  ${sk.a || 0}A  ${sk.sog || 0} SOG`, sub: `Game Score ${sk.gs != null ? Number(sk.gs).toFixed(2) : '—'} · 5v5 xG ${Number(sk.xgf || 0).toFixed(2)}–${Number(sk.xga || 0).toFixed(2)}`, dhv: false },
    ];

    tiles.forEach((t, i) => {
      const cx = 36 + (i % 3) * 280, cy = 128 + Math.floor(i / 3) * 165;
      ctx.fillStyle = '#162033';
      ctx.strokeStyle = t.dhv ? 'rgba(34,211,238,0.45)' : 'rgba(148,163,184,0.25)';
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.roundRect(cx, cy, 264, 146, 12); ctx.fill(); ctx.stroke();
      ctx.fillStyle = t.dhv ? '#67e8f9' : '#94a3b8';
      ctx.font = '700 13px Inter, system-ui, sans-serif';
      ctx.fillText(t.lbl, cx + 18, cy + 28, 228);
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 30px Inter, system-ui, sans-serif';
      ctx.fillText(t.val, cx + 18, cy + 80, 228);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '500 13.5px Inter, system-ui, sans-serif';
      ctx.fillText(t.sub, cx + 18, cy + 122, 228);
    });

    const contrib = (G.provenance && G.provenance.contributor) ? ` · Tracked by @${G.provenance.contributor}` : '';
    ctx.fillStyle = '#94a3b8'; ctx.font = '500 14px Inter, system-ui, sans-serif';
    ctx.fillText(`www.deephockey.com · Open Hockey Tracking Data (CC BY 4.0)${contrib}`, 36, H - 22, W - 72);

    document.getElementById('pc-download').onclick = () => {
      const a = document.createElement('a');
      a.download = `deephockey-${sk.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${G.game.date}.png`;
      a.href = canvas.toDataURL('image/png');
      a.click();
    };
    document.getElementById('pc-map-btn').onclick = () => {
      dlg.close();
      if (jumpToPlayerMap) jumpToPlayerMap(pid);
    };
    document.getElementById('pc-close').onclick = () => dlg.close();
    if (!dlg.open) dlg.showModal();
  }

  // =========================================================================
  // 8. EVENT LEDGERS (CLICKABLE TO LAYER 3)
  // =========================================================================
  function initLedgers() {
    const mount = document.getElementById('ledger-mount');
    const L = G.ledgers || {};
    const periods = getPeriods();
    const perLabel = (p) => (p <= 3 ? `P${p}` : (p === 4 ? 'OT' : `${p - 3}OT`));
    const KIND_LABELS = {
      C: 'Carry', P: 'Pass', D: 'Dump', DK: 'Unclassified',
      carry: 'Carry', pass: 'Pass', dump: 'Dump',
      fwd_kept: 'Pass Out', fwd_lost: 'Clear (Lost)', fwd_chip_deep: 'Chip Out',
    };
    const fmtKind = (k) => KIND_LABELS[String(k || '')] || String(k || '—');
    const segAttrs = (r) => {
      const parts = [];
      if (r.seg != null && r.vt != null) parts.push(`data-seg="${r.seg}" data-vt="${r.vt}"`);
      if (r.t != null) parts.push(`data-t="${r.t}"`);
      return parts.join(' ');
    };
    // A clock match alone cannot establish tracking for a shot.
    const mappedShots = new Map(G.tactical_maps.shots.map(x => [x.eid, x]));
    const replayForPlay = (row) => {
      const shot = mappedShots.get(row.eid);
      if (shot) {
        const seg = G.provenance.segments.find(s => s.seg === shot.seg);
        return shot.vt != null && seg?.p === row.p && seg.v &&
          shot.vt >= seg.v[0] && shot.vt <= seg.v[1] ? shot : null;
      }
      if (row.vt == null || row.t == null) return null;
      const seg = (G.provenance.segments || []).find(s => s.p === row.p && s.g && s.v &&
        row.vt >= s.v[0] && row.vt <= s.v[1] && row.t >= s.g[0]-1 && row.t <= s.g[1]+1);
      return seg ? {seg:seg.seg, vt:row.vt} : null;
    };
    const fmtClock = (t, pHint) => {
      if (t == null) return '—';
      const tn = Number(t);
      let pObj = null;
      if (pHint != null) {
        pObj = periods.find((pr) => pr.num === Number(pHint));
      }
      if (!pObj && periods.length) {
        pObj = periods.find((pr) => tn >= pr.start && tn <= pr.start + pr.len) || periods[periods.length - 1];
      }
      if (pObj) {
        const rem = Math.max(0, Math.round(pObj.start + pObj.len - tn));
        return `${perLabel(pObj.num)} ${Math.floor(rem / 60)}:${String(rem % 60).padStart(2, '0')}`;
      }
      const p = pHint != null ? Number(pHint) : (tn >= 3600 ? 4 : Math.floor(tn / 1200) + 1);
      const start = p <= 3 ? (p - 1) * 1200 : 3600 + (p - 4) * 300;
      const len = p <= 3 ? 1200 : 300;
      const rem = Math.max(0, Math.round(start + len - tn));
      return `${perLabel(p)} ${Math.floor(rem / 60)}:${String(rem % 60).padStart(2, '0')}`;
    };

    function render(tab) {
      ui.ledgerTab = tab;
      document.querySelectorAll('#ledger-tabs .gp-tab').forEach((b) => b.classList.toggle('active', b.dataset.ltab === tab));
      if (tab === 'passes') {
        const rows = L.passes || [];
        mount.innerHTML = `<table class="gp-table"><thead><tr><th data-stat="clock">Clock</th><th data-stat="team">Team</th><th data-stat="pass_pair">Passer → Receiver</th><th data-stat="pass_tags">Tags</th><th class="num" data-stat="pass_dist">Dist</th><th class="num" data-stat="pass_speed">Speed</th></tr></thead><tbody>
          ${rows.length ? rows.map((r) => `<tr class="clickable" ${segAttrs(r)} data-lbl="${esc((r.passer || 'Player') + ' → ' + (r.receiver || 'teammate'))}">
            <td>${fmtClock(r.t, r.p)}</td><td><strong>${esc(r.team)}</strong></td>
            <td>${esc(r.passer || 'Player')} → ${esc(r.receiver || 'teammate')}</td>
            <td><div class="gp-tags-cell">${(r.tags || []).map((t) => `<span class="gp-tag-chip">${esc(t)}</span>`).join('')}</div></td>
            <td class="num">${r.dist != null ? Number(r.dist).toFixed(1) + ' ft' : '—'}</td>
            <td class="num">${r.mph != null ? Math.round(Number(r.mph)) + ' mph' : '—'}</td>
          </tr>`).join('') : '<tr><td colspan="6" class="muted">No passes recorded.</td></tr>'}</tbody></table>`;
      } else if (tab === 'entries' || tab === 'exits') {
        const rows = L[tab] || [];
        mount.innerHTML = `<table class="gp-table"><thead><tr><th data-stat="clock">Clock</th><th data-stat="team">Team</th><th data-stat="crossing">Type</th><th data-stat="actor">Actor</th><th data-stat="strength">Strength</th></tr></thead><tbody>
          ${rows.length ? rows.map((r) => `<tr class="clickable" ${segAttrs(r)} data-lbl="${esc(r.team + ' ' + fmtKind(r.kind) + (r.actor ? ' (' + r.actor + ')' : ''))}">
            <td>${fmtClock(r.t, r.p)}</td><td><strong>${esc(r.team)}</strong></td>
            <td><span class="gp-tag-chip">${esc(fmtKind(r.kind))}</span></td>
            <td>${esc(r.actor || '—')}</td><td>${esc(r.str)}</td>
          </tr>`).join('') : '<tr><td colspan="5" class="muted">No events recorded.</td></tr>'}</tbody></table>`;
      } else if (tab === 'turnovers') {
        const rows = L.turnovers || [];
        mount.innerHTML = `<table class="gp-table"><thead><tr><th data-stat="clock">Clock</th><th data-stat="lost_by">Lost By</th><th data-stat="recovered_by">Recovered By</th><th data-stat="strength">Strength</th></tr></thead><tbody>
          ${rows.length ? rows.map((r) => `<tr class="clickable" ${segAttrs(r)} data-lbl="${esc('Takeaway by ' + (r.to_player || 'opponent'))}">
            <td>${fmtClock(r.t, r.p)}</td><td><strong>${esc(r.from_team)}</strong> ${esc(r.from_player || '')}</td>
            <td>${esc(r.to_player || '—')}</td><td>${esc(r.str)}</td>
          </tr>`).join('') : '<tr><td colspan="4" class="muted">No turnovers recorded.</td></tr>'}</tbody></table>`;
      } else {
        const rows = L.pbp || [];
        mount.innerHTML = `<table class="gp-table"><thead><tr><th data-stat="clock">Clock</th><th data-stat="team">Team</th><th data-stat="nhl_event">Event</th><th data-stat="strength">Strength</th></tr></thead><tbody>
          ${rows.length ? rows.map((r) => {
            const seg = replayForPlay(r);
            if (Number.isFinite(mappedShots.get(r.eid)?.recording_vt)) {
              return `<tr><td>${perLabel(Number(r.p))} ${esc(r.clk)}</td><td><strong>${esc(r.team)}</strong></td>
                <td>${esc(r.desc)} <button type="button" class="needs-recording gi-button" data-video-eid="${r.eid}">▶ Video only</button>
                <small class="without-recording muted">No 2D replay</small></td><td>${esc(r.str)}</td></tr>`;
            }
            const attrs = seg ? `class="clickable" ${segAttrs(seg)} data-eid="${r.eid}" data-lbl="${esc(r.desc)}"` : '';
            return `<tr ${attrs}>
              <td>${perLabel(Number(r.p || 1))} ${esc(r.clk)}</td><td><strong>${esc(r.team)}</strong></td>
              <td>${esc(r.desc)}${seg ? '' : ' <small class="muted">No replay</small>'}</td>
              <td>${esc([r.str, r.manpower_note].filter(Boolean).join(' · '))}</td>
            </tr>`;
          }).join('') : '<tr><td colspan="4" class="muted">No play-by-play events recorded.</td></tr>'}</tbody></table>`;
      }

      window.DHStatGlossary?.prepareHeaders(mount);
      mount.querySelectorAll('[data-video-eid]').forEach(btn=>btn.onclick=()=>{
        const row = L.pbp.find(r=>r.eid===Number(btn.dataset.videoEid));
        fullReplay.openAtSegment(null,null,row.desc,row.eid);
      });
      mount.querySelectorAll('tr.clickable').forEach((tr) => {
        tr.addEventListener('click', () => {
          const seg = tr.dataset.seg, vt = tr.dataset.vt, t = tr.dataset.t;
          if (seg != null && seg !== '' && vt != null && vt !== '') {
            fullReplay.openAtSegment(Number(seg), Math.max(0, Number(vt) - 4), tr.dataset.lbl, tr.dataset.eid ? Number(tr.dataset.eid) : undefined);
          } else if (t != null && t !== '') {
            fullReplay.openAtGameSec(Number(t), tr.dataset.lbl);
          }
        });
      });
    }

    document.querySelectorAll('#ledger-tabs .gp-tab').forEach((b) => b.addEventListener('click', () => render(b.dataset.ltab)));
    render('passes');
  }

  // =========================================================================
  // 9. PROVENANCE & OPEN DATASET FOOTER
  // =========================================================================
  function renderProvenance() {
    const p = G.provenance || {}, c = p.coverage || {};
    const gid = G.game.id;
    document.getElementById('provenance-mount').innerHTML = `
      <div class="gp-prov-box">
        <h4>Tracking Coverage &amp; Quality</h4>
        <p>Live play with camera coverage · <strong>${c.live_play_pct ?? '—'}%</strong> (${c.n_segments ?? '—'} segments)</p>
        <p>Valid broadcast camera: <strong>${c.camera_valid_pct ?? '—'}%</strong></p>
        <p>Shots covered: <strong>${c.shots_covered ?? '—'} / ${c.shots_total ?? '—'}</strong> (${c.pre_shot_passes ?? 0} with pre-shot passes)</p>
        <p>Completed passes detected: <strong>${c.passes_detected ?? 0}</strong></p>
      </div>
      <div class="gp-prov-box">
        <h4>Provenance &amp; License</h4>
        ${p.verification_status ? `<p>Dataset verification: <strong>${esc(p.verification_status)}</strong></p>` : ''}
        <p>Bundle schema: <strong>v${esc(p.schema_version || '0.6.0')}</strong> · Run <code>${esc(p.run_id || '')}</code></p>
        <p>Contributed by: <strong>@${esc(p.contributor || 'DeepHockey')}</strong></p>
        <p>Tracking data license: <strong>${esc(p.license || 'CC-BY-4.0')}</strong> (open community dataset, no video included)</p>
        <p>Box scores, shifts &amp; play-by-play: NHL public game feeds.</p>
      </div>
      <div class="gp-prov-box">
        <h4>Use This Game in Python</h4>
        <p>Download this game's Parquet tables directly from the community dataset:</p>
        <pre class="gp-code">deephockeyvision hub download --repo marcsto/deephockeyvision-games --game-id ${esc(gid)} --out ./games${p.verification_status && p.verification_status !== 'verified' ? ' --allow-unverified' : ''}
# players.parquet · puck.parquet · ownership.parquet
# passes.parquet · shots.parquet · events.parquet</pre>
      </div>`;
  }

  function initShareButtons() {
    document.getElementById('btn-open-full-replay').addEventListener('click', () => {
      const firstSeg = ((G.provenance && G.provenance.segments) || [])[0];
      if (firstSeg) fullReplay.openAtSegment(firstSeg.seg, null, `${G.game.teams.away.abbrev} at ${G.game.teams.home.abbrev} — Full-Game 2D Replay`);
    });
    document.getElementById('btn-share-summary').addEventListener('click', () => {
      const a = document.createElement('a');
      a.download = `deephockey-${G.game.date}-${G.game.teams.away.abbrev.toLowerCase()}-at-${G.game.teams.home.abbrev.toLowerCase()}.png`;
      a.href = './og.png';
      a.click();
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
