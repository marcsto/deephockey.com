/* DeepHockey Layer 3: On-Demand Full-Game 2D Rink Replay via Parquet HTTP Range Streaming.
 *
 * Streams single-segment row groups from ``players.parquet``, ``puck.parquet``,
 * ``ownership.parquet``, and ``tracks.parquet`` directly from Hugging Face Datasets
 * (or local rehearsal server) using ``hyparquet`` + ``hyparquet-compressors`` (zstd).
 *
 * Features:
 * - Seamless continuous segment-to-segment playback with background prefetching
 *   of Segment N+1 and broadcast whistle / period-break interstitials
 * - Full-game 60-minute DVR timeline scrubber with period markers, PP spans,
 *   and clickable Goal / Penalty / High-Danger Chance pins
 * - 1-click "Condensed Game" chronological highlight reel mode
 * - Live TV-style Broadcast Scorebug, live fading tactical overlays, puck comet trail,
 *   Zone Auto-Zoom, PK/Defensive Box hull, Shooting/Passing Lanes, Flip/Lock direction
 * - Live On-Ice Lineup strip (click any player chip to spotlight & show gap tether)
 * - Copy shareable deep link (#replay=seg:N,t:SEC) & browser-side WebM clip recording
 * - Keyboard shortcuts (Space, Left/Right, [/], Z, F, B, M, ?)
 */
'use strict';

window.DHFullReplay = (() => {
  let pqMod = null;
  let compMod = null;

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

  function goalClipLink(goal) {
    const url = goal?.nhl_clip_url;
    if (!url) return null;
    const embedded = /^https:\/\/players\.brightcove\.net\/6415718365001\/D3UCGynRWU_default\/index\.html\?videoId=\d+$/.test(url);
    if (!embedded && !/^https:\/\/www\.nhl\.com\/(?:fr\/)?video\/[a-zA-Z0-9-]+-\d+$/.test(url)) return null;
    const link = document.createElement('a');
    link.className = 'gp-nhl-clip';
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = embedded ? 'Watch NHL clip ↗' : url.includes('/fr/') ? 'Watch on NHL.com (FR) ↗' : 'Watch on NHL.com ↗';
    link.title = `${goal.title} · ${goal.period_label} ${goal.clock_rem} · Opens in a new tab`;
    return link;
  }

  function create(gameData, colors) {
    const dlg = document.getElementById('full-replay-dialog');
    const canvas = document.getElementById('fr-canvas');
    const titleEl = document.getElementById('fr-title');
    const statusEl = document.getElementById('fr-status');
    const bytesEl = document.getElementById('fr-bytes');
    const clockEl = document.getElementById('fr-clock');
    const segSel = document.getElementById('fr-seg-select');
    const playBtn = document.getElementById('fr-play');
    const scrub = document.getElementById('fr-scrub');
    const timeEl = document.getElementById('fr-time');
    const speedSel = document.getElementById('fr-speed');
    const videoWrap = document.getElementById('fr-video-wrap');
    const videoEl = document.getElementById('fr-video');

    const gameState = window.DHRinkReplay.buildGameStateIndex(gameData);
    const homeAbbrev = gameData.game.teams.home.abbrev;
    const awayAbbrev = gameData.game.teams.away.abbrev;

    let pendingSeek = null;
    let continuousMode = true;
    let transitionTimer = 0;

    const player = window.DHRinkReplay.create(canvas, {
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
        (pendingSeek != null || videoEl.seeking || videoEl.readyState < 2
          ? player.getTime() : videoEl.currentTime - currentSegV0),
      seekClock: seekRecording,
    });

    const prov = gameData.provenance || {};
    const baseUrl = prov.bundle_url;
    const segments = prov.segments || [];
    const reviews = prov.coverage?.clock_validation?.offside_reviews || [];
    const videoShots = new Map((gameData.tactical_maps?.shots || [])
      .filter((x) => Number.isFinite(x.recording_vt)).map((x) => [x.eid, x]));
    const rosterById = gameState.rosterById;
    const periodsByNum = {};
    for (const pr of (gameData.roster && gameData.roster.periods) || []) {
      periodsByNum[Number(pr.period)] = pr;
    }

    const fileCache = {};  // name -> { file, metadata }
    const segCache = {};   // seg -> replay payload
    const segPromises = {}; // seg -> in-flight Promise
    let tracksByUid = null;
    let tracksPromise = null;
    let currentSegIdx = 0;
    let currentSegV0 = 0;
    let currentSegInfo = null;
    let currentGameSec = null;
    let loadSeq = 0;
    let localVideoUrl = null;
    let prefetchedSeg = -1;

    // Condensed game playlist state
    let condensedActive = false;
    let condensedIdx = 0;
    let condensedEndRel = null;

    function buildCondensedPlaylist() {
      const kp = gameData.key_plays || {};
      const segSet = new Set(segments.filter((s) => (s.rgs ? s.rgs.players != null : s.rg != null)).map((s) => s.seg));
      const items = [];
      const seenEids = new Set();
      for (const cat of ['goals', 'saves', 'turnovers', 'oz_cycles']) {
        for (const it of kp[cat] || []) {
          if (it.segment == null || it.video_time_sec == null || !segSet.has(it.segment)) continue;
          if (it.event_id != null) {
            if (seenEids.has(it.event_id)) continue;
            seenEids.add(it.event_id);
          }
          items.push({
            cat,
            seg: it.segment,
            vt: Number(it.video_time_sec),
            gameSec: Number(it.game_sec || 0),
            eventId: it.event_id,
            title: it.title || `${it.period_label || ''} ${it.clock_rem || ''}`,
            clock: `${it.period_label || ''} ${it.clock_rem || ''}`.trim(),
            leadSec: cat === 'oz_cycles' ? 2 : 6,
            tailSec: cat === 'oz_cycles' ? 14 : 4,
          });
        }
      }
      items.sort((a, b) => a.gameSec - b.gameSec || a.vt - b.vt);
      return items;
    }
    const condensedList = buildCondensedPlaylist();

    // Build clickable DVR markers (Goals, Penalties, High-Danger Chances)
    const dvrEvents = [];
    for (const g of gameState.goals) {
      dvrEvents.push({
        t: Number(g.t), kind: 'goal', side: g.s,
        label: `${gameState.formatClock(Number(g.t)).text} · ${g.desc}`,
        eid: g.eid,
      });
    }
    for (const pen of gameState.penalties) {
      dvrEvents.push({
        t: Number(pen.t), kind: 'penalty', side: pen.s,
        label: `${gameState.formatClock(Number(pen.t)).text} · ${pen.desc}`,
        eid: pen.eid,
      });
    }
    for (const sh of (gameData.tactical_maps?.shots || [])) {
      if (sh.t === 'G' || Number(sh.vxg || 0) < 0.14 || sh.seg == null || sh.vt == null) continue;
      const pbpRow = gameState.pbp.find((r) => r.eid === sh.eid);
      if (!pbpRow || !Number.isFinite(Number(pbpRow.t))) continue;
      dvrEvents.push({
        t: Number(pbpRow.t), kind: 'chance', side: sh.s,
        label: `${gameState.formatClock(Number(pbpRow.t)).text} · High-Danger Chance (xG ${Number(sh.vxg).toFixed(2)})`,
        eid: sh.eid,
      });
    }
    dvrEvents.sort((a, b) => a.t - b.t);

    const resetTransport = window.DHRinkReplay.bindTransport(player, 'fr', seekRecording);
    const stage = document.createElement('div');
    stage.className = 'fr-stage';
    const pair = document.createElement('div');
    pair.className = 'fr-pair';
    videoWrap.before(stage);
    const replayBar = playBtn.closest('.gp-replay-bar');
    stage.append(pair, replayBar);
    pair.append(videoWrap, canvas.parentElement);

    // ------------------------------------------------------------------
    // Header Action Upgrades (Condensed Game, Copy Link, Record WebM, ?)
    // ------------------------------------------------------------------
    const actionsEl = dlg.querySelector('.gp-dialog-actions');
    const snapBtn = document.getElementById('fr-snap');

    const condensedBtn = document.createElement('button');
    condensedBtn.type = 'button';
    condensedBtn.id = 'fr-condensed';
    condensedBtn.className = 'gp-btn gp-btn-dhv-sm';
    condensedBtn.textContent = condensedList.length ? `✦ Condensed (${condensedList.length})` : '✦ Condensed';
    condensedBtn.title = 'Watch all goals, big saves, turnovers & OZ cycles back-to-back';
    condensedBtn.hidden = condensedList.length < 2;
    condensedBtn.setAttribute('aria-pressed', 'false');

    const copyLinkBtn = document.createElement('button');
    copyLinkBtn.type = 'button';
    copyLinkBtn.id = 'fr-copy-link';
    copyLinkBtn.className = 'gp-btn gp-btn-ghost';
    copyLinkBtn.textContent = 'Copy Link';
    copyLinkBtn.title = 'Copy shareable link to this exact moment';

    const recBtn = document.createElement('button');
    recBtn.type = 'button';
    recBtn.id = 'fr-record';
    recBtn.className = 'gp-btn gp-btn-ghost';
    recBtn.textContent = '● Rec Clip';
    recBtn.title = 'Record up to 15s WebM clip straight from the 2D canvas';

    const helpBtn = document.createElement('button');
    helpBtn.type = 'button';
    helpBtn.id = 'fr-help-keys';
    helpBtn.className = 'gp-btn gp-btn-ghost';
    helpBtn.textContent = '?';
    helpBtn.title = 'Keyboard shortcuts (?)';
    helpBtn.setAttribute('aria-label', 'Keyboard shortcuts');

    snapBtn.before(condensedBtn, copyLinkBtn, recBtn);
    snapBtn.after(helpBtn);

    // Shortcuts popover bar (hidden by default)
    const shortcutsBar = document.createElement('div');
    shortcutsBar.className = 'fr-shortcuts';
    shortcutsBar.hidden = true;
    shortcutsBar.innerHTML =
      '<span><kbd>Space</kbd> Play/Pause</span>' +
      '<span><kbd>←</kbd><kbd>→</kbd> Step frame (paused) / ±2s</span>' +
      '<span><kbd>[</kbd><kbd>]</kbd> Prev / Next seg</span>' +
      '<span><kbd>Z</kbd> Zone Zoom</span>' +
      '<span><kbd>F</kbd> Flip Rink</span>' +
      '<span><kbd>B</kbd> Scorebug</span>' +
      '<span><kbd>M</kbd> Mute video</span>';
    dlg.querySelector('.gp-fr-segbar').before(shortcutsBar);
    helpBtn.onclick = () => {
      shortcutsBar.hidden = !shortcutsBar.hidden;
      helpBtn.setAttribute('aria-pressed', String(!shortcutsBar.hidden));
    };

    // Condensed playlist status banner (hidden unless active)
    const condensedBar = document.createElement('div');
    condensedBar.className = 'fr-condensed-bar';
    condensedBar.hidden = true;
    condensedBar.innerHTML =
      '<span class="fr-cond-badge">✦ CONDENSED GAME</span>' +
      '<span id="fr-cond-info" class="fr-cond-info"></span>' +
      '<div class="fr-cond-btns">' +
      '<button type="button" id="fr-cond-prev" class="gp-btn gp-btn-ghost">◀ Prev Play</button>' +
      '<button type="button" id="fr-cond-next" class="gp-btn gp-btn-ghost">Next Play ▶</button>' +
      '<button type="button" id="fr-cond-exit" class="gp-btn gp-btn-ghost">Exit Condensed</button>' +
      '</div>';
    dlg.querySelector('.gp-fr-segbar').after(condensedBar);

    // Continuous playback toggle & Prev/Next Event in segment bar
    const segBar = dlg.querySelector('.gp-fr-segbar');
    const contBtn = document.createElement('button');
    contBtn.type = 'button';
    contBtn.id = 'fr-continuous';
    contBtn.className = 'gp-btn gp-btn-ghost fr-cont-btn';
    contBtn.textContent = 'Continuous: ON';
    contBtn.title = 'Automatically continue from one segment to the next through the whole game';
    contBtn.setAttribute('aria-pressed', 'true');
    contBtn.onclick = () => {
      continuousMode = !continuousMode;
      player.setOption('loopSegment', !continuousMode);
      contBtn.textContent = continuousMode ? 'Continuous: ON' : 'Loop Segment';
      contBtn.setAttribute('aria-pressed', String(continuousMode));
    };

    const prevEvBtn = document.createElement('button');
    prevEvBtn.type = 'button';
    prevEvBtn.className = 'gp-btn gp-btn-ghost';
    prevEvBtn.textContent = '⏮ Event';
    prevEvBtn.title = 'Jump to previous Goal / Penalty / Big Chance';
    const nextEvBtn = document.createElement('button');
    nextEvBtn.type = 'button';
    nextEvBtn.className = 'gp-btn gp-btn-ghost';
    nextEvBtn.textContent = 'Event ⏭';
    nextEvBtn.title = 'Jump to next Goal / Penalty / Big Chance';
    if (!dvrEvents.length) { prevEvBtn.hidden = nextEvBtn.hidden = true; }
    document.getElementById('fr-next-seg').after(contBtn, prevEvBtn, nextEvBtn);

    // ------------------------------------------------------------------
    // 60-Minute Full-Game DVR Timeline Scrubber
    // ------------------------------------------------------------------
    const dvrWrap = document.createElement('div');
    dvrWrap.className = 'fr-dvr-wrap';
    dvrWrap.innerHTML =
      '<div class="fr-dvr-head">' +
      '<span class="fr-dvr-title">Full-Game Timeline <span class="muted">(click anywhere to jump)</span></span>' +
      '<span class="fr-dvr-legend">' +
      '<span><i class="fr-dot-goal"></i>Goal</span>' +
      '<span><i class="fr-dot-pen"></i>Penalty</span>' +
      '<span><i class="fr-dot-ch"></i>Big Chance</span>' +
      '</span></div>' +
      '<div class="fr-dvr-track-wrap">' +
      '<canvas id="fr-dvr-canvas" class="fr-dvr-canvas" aria-label="Full-game timeline scrubber"></canvas>' +
      '<div id="fr-dvr-tip" class="fr-dvr-tip" hidden></div>' +
      '</div>';
    replayBar.before(dvrWrap);
    const dvrCanvas = dvrWrap.querySelector('#fr-dvr-canvas');
    const dvrTip = dvrWrap.querySelector('#fr-dvr-tip');
    const dvrCtx = dvrCanvas.getContext('2d');

    function drawDvrTimeline() {
      const w = dvrCanvas.clientWidth || 720;
      const h = 34;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (dvrCanvas.width !== Math.round(w * dpr) || dvrCanvas.height !== Math.round(h * dpr)) {
        dvrCanvas.width = Math.round(w * dpr);
        dvrCanvas.height = Math.round(h * dpr);
        dvrCanvas.style.height = `${h}px`;
      }
      dvrCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      dvrCtx.clearRect(0, 0, w, h);

      const maxG = Math.max(3600, gameState.maxGameSec || 3600);
      const tx = (g) => Math.max(0, Math.min(w, (g / maxG) * w));
      const trackY = 14, trackH = 12;

      // Base dark track
      dvrCtx.fillStyle = '#0b1220';
      dvrCtx.beginPath(); dvrCtx.roundRect(0, trackY, w, trackH, 4); dvrCtx.fill();

      // Tracked segment coverage spans
      for (const s of segments) {
        const hasPl = s.rgs ? s.rgs.players != null : s.rg != null;
        if (!hasPl || !s.g || s.g.length < 2) continue;
        const x1 = tx(s.g[0]), x2 = tx(s.g[1]);
        const isCurr = currentSegInfo && s.seg === currentSegInfo.seg;
        dvrCtx.fillStyle = isCurr ? 'rgba(34, 211, 238, 0.45)' : 'rgba(56, 189, 248, 0.22)';
        dvrCtx.fillRect(x1, trackY + 1, Math.max(1.5, x2 - x1), trackH - 2);
      }

      // Power-play spans
      for (const pw of gameState.penWindows) {
        if (!pw.ppSide) continue;
        const x1 = tx(pw.start), x2 = tx(pw.end);
        dvrCtx.fillStyle = 'rgba(245, 158, 11, 0.36)';
        dvrCtx.fillRect(x1, trackY + trackH - 4, Math.max(2, x2 - x1), 3);
      }

      // Period dividers & labels
      const periods = gameState.periods.length
        ? gameState.periods
        : [{ num: 1, start: 0, len: 1200 }, { num: 2, start: 1200, len: 1200 }, { num: 3, start: 2400, len: 1200 }];
      dvrCtx.font = '700 9.5px Inter, system-ui, sans-serif';
      dvrCtx.textBaseline = 'top';
      for (const pr of periods) {
        const x = tx(pr.start);
        if (pr.start > 0) {
          dvrCtx.strokeStyle = 'rgba(148, 163, 184, 0.38)';
          dvrCtx.lineWidth = 1;
          dvrCtx.beginPath(); dvrCtx.moveTo(x, 0); dvrCtx.lineTo(x, h); dvrCtx.stroke();
        }
        const lbl = pr.num <= 3 ? `P${pr.num}` : (pr.num === 4 ? 'OT' : `${pr.num - 3}OT`);
        dvrCtx.fillStyle = '#94a3b8';
        dvrCtx.textAlign = 'left';
        dvrCtx.fillText(lbl, x + 4, 1);
      }

      // Event markers (chances -> penalties -> goals on top)
      for (const ev of dvrEvents) {
        const x = tx(ev.t);
        if (ev.kind === 'chance') {
          dvrCtx.fillStyle = 'rgba(56, 189, 248, 0.78)';
          dvrCtx.fillRect(x - 1, trackY + 2, 2, trackH - 4);
        } else if (ev.kind === 'penalty') {
          dvrCtx.fillStyle = '#fbbf24';
          dvrCtx.fillRect(x - 1.2, trackY - 1, 2.4, trackH + 2);
        } else if (ev.kind === 'goal') {
          const col = ev.side === 'h' ? colors.home : colors.away;
          dvrCtx.fillStyle = col;
          dvrCtx.beginPath(); dvrCtx.arc(x, trackY + trackH / 2, 5, 0, 2 * Math.PI); dvrCtx.fill();
          dvrCtx.strokeStyle = '#ffffff'; dvrCtx.lineWidth = 1.4; dvrCtx.stroke();
        }
      }

      // Live playhead
      if (Number.isFinite(currentGameSec)) {
        const px = tx(currentGameSec);
        dvrCtx.strokeStyle = '#ffffff';
        dvrCtx.lineWidth = 2;
        dvrCtx.beginPath(); dvrCtx.moveTo(px, trackY - 3); dvrCtx.lineTo(px, trackY + trackH + 3); dvrCtx.stroke();
        dvrCtx.fillStyle = '#22d3ee';
        dvrCtx.beginPath(); dvrCtx.arc(px, trackY - 3, 3.2, 0, 2 * Math.PI); dvrCtx.fill();
      }
    }

    function dvrHitInfo(ev) {
      const rect = dvrCanvas.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
      const maxG = Math.max(3600, gameState.maxGameSec || 3600);
      const gSec = (x / rect.width) * maxG;
      // Snap to nearby Goal/Penalty/Chance within 10px
      let near = null, bestPx = 10;
      for (const item of dvrEvents) {
        const px = (item.t / maxG) * rect.width;
        const d = Math.abs(px - x);
        if (d < bestPx && (!near || item.kind === 'goal' || d < bestPx)) {
          bestPx = d; near = item;
        }
      }
      return { x, rectW: rect.width, gSec, near };
    }

    dvrCanvas.addEventListener('pointermove', (ev) => {
      const hit = dvrHitInfo(ev);
      dvrTip.hidden = false;
      dvrTip.textContent = hit.near ? hit.near.label : `Jump to ${gameState.formatClock(hit.gSec).text}`;
      const leftPct = Math.max(8, Math.min(92, (hit.x / hit.rectW) * 100));
      dvrTip.style.left = `${leftPct}%`;
    });
    dvrCanvas.addEventListener('pointerleave', () => { dvrTip.hidden = true; });
    dvrCanvas.addEventListener('click', (ev) => {
      const hit = dvrHitInfo(ev);
      exitCondensed(false);
      if (hit.near) {
        openAtGameSec(Math.max(0, hit.near.t - 4), hit.near.label);
      } else {
        openAtGameSec(hit.gSec, `${awayAbbrev} at ${homeAbbrev} — ${gameState.formatClock(hit.gSec).text}`);
      }
    });

    // ------------------------------------------------------------------
    // Live On-Ice Lineup Strip (click any player chip to spotlight)
    // ------------------------------------------------------------------
    const lineupWrap = document.createElement('div');
    lineupWrap.className = 'fr-lineup';
    lineupWrap.innerHTML =
      `<div class="fr-lineup-side"><span class="fr-lineup-tag" style="border-color:${colors.away}">${awayAbbrev}</span><div id="fr-lineup-a" class="fr-lineup-chips"></div></div>` +
      `<div class="fr-lineup-side"><span class="fr-lineup-tag" style="border-color:${colors.home}">${homeAbbrev}</span><div id="fr-lineup-h" class="fr-lineup-chips"></div></div>`;
    dvrWrap.before(lineupWrap);
    const lineupA = lineupWrap.querySelector('#fr-lineup-a');
    const lineupH = lineupWrap.querySelector('#fr-lineup-h');
    let lastLineupSig = '';

    player.onFramePlayers((ents, ownerKey, selKey) => {
      const awayEnts = ents.filter((e) => e.s === 'a').sort((a, b) => (a.g - b.g) || ((a.num ?? 99) - (b.num ?? 99)));
      const homeEnts = ents.filter((e) => e.s === 'h').sort((a, b) => (a.g - b.g) || ((a.num ?? 99) - (b.num ?? 99)));
      const sig = `${ownerKey || ''}|${selKey || ''}|${awayEnts.map((e) => e.k).join(',')}|${homeEnts.map((e) => e.k).join(',')}`;
      if (sig === lastLineupSig) return;
      lastLineupSig = sig;
      const renderChips = (list, target) => {
        target.innerHTML = '';
        for (const e of list) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'fr-pchip' + (e.k === ownerKey ? ' is-owner' : '') + (e.k === selKey ? ' is-sel' : '') + (e.g ? ' is-g' : '');
          const shortName = e.n ? String(e.n).replace(/^(?:[A-Z]\.\s*)+/, '') : (e.g ? 'G' : 'Skater');
          btn.textContent = `${e.num != null ? '#' + e.num + ' ' : ''}${shortName}`;
          btn.title = `Spotlight ${e.n || 'player'} on the rink`;
          btn.onclick = () => player.selectEntity(e.k);
          target.append(btn);
        }
      };
      renderChips(awayEnts, lineupA);
      renderChips(homeEnts, lineupH);
    });

    // ------------------------------------------------------------------
    // Clean View & Overlays Strip (Scorebug, Puck Tail, Tactical, Zone Zoom, Hull, Lanes, Flip)
    // ------------------------------------------------------------------
    const overlaysBar = document.createElement('div');
    overlaysBar.className = 'fr-overlays-bar';
    replayBar.after(overlaysBar);

    const existingChks = [
      document.getElementById('fr-names')?.closest('label'),
      document.getElementById('fr-trails')?.closest('label'),
      document.getElementById('fr-vectors')?.closest('label'),
    ].filter(Boolean);

    function makeChk(id, label, checked, title, onChange) {
      const lbl = document.createElement('label');
      lbl.className = 'gp-chk';
      lbl.title = title;
      const inp = document.createElement('input');
      inp.type = 'checkbox';
      inp.id = id;
      inp.checked = checked;
      inp.addEventListener('change', () => onChange(inp.checked));
      lbl.append(inp, ' ', label);
      return { lbl, inp };
    }

    const chkBug = makeChk('fr-bug', 'Scorebug', true, 'Show broadcast TV scorebug overlay (B)', (v) => player.setOption('bug', v));
    const chkPuckTail = makeChk('fr-puck-tail', 'Puck Tail', true, 'Show fading puck comet trail', (v) => player.setOption('puckTrail', v));
    const chkTactical = makeChk('fr-tactical', 'Tactical', true, 'Show live pass arrows, Royal Road, entries, shots & event alerts', (v) => player.setOption('analysis', v));
    const chkZoom = makeChk('fr-zoom', 'Zone Zoom', false, 'Auto-zoom smoothly into the active zone (Z)', (v) => player.setOption('zoom', v ? 'auto' : 'full'));
    const chkHull = makeChk('fr-hull', 'Def Box', false, 'Show defending team convex hull / PK box', (v) => player.setOption('hull', v));
    const chkLanes = makeChk('fr-lanes', 'Lanes', false, 'Show shooting cone, open passing lanes & goalie sightline', (v) => player.setOption('lanes', v));

    const orientSel = document.createElement('select');
    orientSel.id = 'fr-orient';
    orientSel.className = 'gp-select';
    orientSel.setAttribute('aria-label', 'Rink orientation');
    orientSel.title = 'Choose broadcast orientation, flip 180°, or lock one team to always attack right';
    orientSel.innerHTML =
      `<option value="broadcast">View: Broadcast</option>` +
      `<option value="flip">View: Flipped 180°</option>` +
      `<option value="lock-away">Lock ${awayAbbrev} →</option>` +
      `<option value="lock-home">Lock ${homeAbbrev} →</option>`;
    orientSel.addEventListener('change', () => {
      const v = orientSel.value;
      if (v === 'broadcast') { player.setOption('lockTeam', null); player.setOption('flip', false); }
      else if (v === 'flip') { player.setOption('lockTeam', null); player.setOption('flip', true); }
      else if (v === 'lock-away') { player.setOption('flip', false); player.setOption('lockTeam', 'away'); }
      else if (v === 'lock-home') { player.setOption('flip', false); player.setOption('lockTeam', 'home'); }
    });

    overlaysBar.append(chkBug.lbl, ...existingChks, chkPuckTail.lbl, chkTactical.lbl, chkZoom.lbl, chkHull.lbl, chkLanes.lbl, orientSel);

    // ------------------------------------------------------------------
    // Existing Video Sync & Fullscreen Controls (Preserved intact)
    // ------------------------------------------------------------------
    videoEl.controls = false;
    videoEl.muted = true;
    const toggle = document.createElement('button');
    toggle.className = 'gp-btn gp-btn-ghost';
    toggle.type = 'button';
    toggle.hidden = true;
    const sound = toggle.cloneNode();
    sound.textContent = 'Unmute';
    document.getElementById('fr-video-file').parentElement.before(toggle, sound);
    sound.onclick = () => {
      videoEl.muted = !videoEl.muted;
      sound.textContent = videoEl.muted ? 'Unmute' : 'Mute';
    };

    const expand = document.createElement('button');
    expand.id = 'fr-fullscreen';
    expand.type = 'button';
    expand.className = 'gp-btn';
    videoWrap.append(expand);
    let hideTimer;
    function revealControls() {
      clearTimeout(hideTimer);
      stage.classList.remove('fr-idle');
      if (stage.classList.contains('fr-expanded') && !videoEl.paused) {
        hideTimer = setTimeout(() => stage.classList.add('fr-idle'), 2600);
      }
    }
    function expanded(on) {
      stage.classList.toggle('fr-expanded', on);
      expand.textContent = on ? '⛶ Exit fullscreen' : '⛶ Fullscreen';
      expand.setAttribute('aria-label', on ? 'Exit fullscreen' : 'Fullscreen video');
      expand.setAttribute('aria-pressed', String(on));
      if (on) stage.querySelector('.gp-replay-bar').append(sound);
      else {
        toggle.after(sound);
        if (dlg.open) { player.resize(); drawDvrTimeline(); }
      }
      revealControls();
    }
    function exitVideo() {
      if (document.fullscreenElement === stage) document.exitFullscreen().catch(() => {});
      expanded(false);
    }
    expand.onclick = async () => {
      if (stage.classList.contains('fr-expanded')) return exitVideo();
      expanded(true);
      if (document.fullscreenEnabled && stage.requestFullscreen) {
        try { await stage.requestFullscreen(); } catch { /* Keep viewport mode. */ }
      }
    };
    document.addEventListener('fullscreenchange', () => {
      if (document.fullscreenElement !== stage && stage.classList.contains('fr-expanded')) expanded(false);
    });
    dlg.addEventListener('cancel', (event) => {
      if (stage.classList.contains('fr-expanded')) {
        event.preventDefault();
        exitVideo();
      }
    });
    dlg.addEventListener('close', exitVideo);
    stage.addEventListener('pointermove', revealControls);
    stage.addEventListener('focusin', revealControls);
    stage.addEventListener('keydown', revealControls);
    videoEl.addEventListener('playing', revealControls);
    videoEl.addEventListener('pause', revealControls);
    expanded(false);

    function seekRecording(t) {
      if (videoWrap.hidden) return;
      pendingSeek = currentSegV0 + t;
      if (videoEl.readyState >= 1) videoEl.currentTime = pendingSeek;
    }
    videoEl.addEventListener('seeked', () => {
      if (pendingSeek != null && !videoEl.seeking) pendingSeek = null;
    });
    function playRecording() {
      if (videoWrap.hidden || !dlg.open || videoEl.readyState < 1) return;
      videoEl.playbackRate = Number(speedSel.value);
      videoEl.play().catch((err) => {
        if (err.name === 'AbortError' || videoWrap.hidden) return;
        player.pause();
        playBtn.textContent = '▶ Play';
      });
    }
    function showRecording(on) {
      if (!on && stage.classList.contains('fr-expanded')) exitVideo();
      videoWrap.hidden = sound.hidden = !on;
      pair.classList.toggle('synced', on);
      toggle.textContent = on ? 'XY only' : 'Video + XY';
      if (dlg.open) { player.resize(); drawDvrTimeline(); }
      if (!on) videoEl.pause();
      else if (dlg.open) {
        seekRecording(player.getTime());
        if (player.isPlaying()) playRecording();
      }
    }
    toggle.onclick = () => showRecording(videoWrap.hidden);
    videoEl.onclick = () => {
      if (stage.classList.contains('fr-idle')) revealControls();
      else playBtn.click();
    };
    videoEl.onloadedmetadata = () => {
      if (!dlg.open) return;
      if (pendingSeek != null) videoEl.currentTime = pendingSeek;
      else seekRecording(player.getTime());
      if (player.isPlaying()) playRecording();
    };
    videoEl.onerror = () => {
      document.body.classList.remove('has-game-video');
      if (dlg.classList.contains('fr-video-only')) {
        player.pause();
        if (dlg.open) dlg.close();
      }
      showRecording(false);
      toggle.hidden = true;
      statusEl.textContent = 'Video unavailable. XY replay is still available.';
    };
    function attachRecording(url) {
      document.body.classList.add('has-game-video');
      pendingSeek = null;
      toggle.hidden = false;
      videoEl.preload = 'metadata';
      videoEl.src = url;
      showRecording(true);
    }
    if (baseUrl?.startsWith('/_local_hf/') && /^\d{10}$/.test(String(gameData.game.id)) &&
        /^[\w.-]+$/.test(prov.run_id)) {
      const url = `/_local_video/${gameData.game.id}/${prov.run_id}.mp4`;
      fetch(url, { method: 'HEAD' }).then((response) => {
        if (!localVideoUrl && response.ok && response.headers.get('Content-Type') === 'video/mp4') {
          attachRecording(url);
        }
      }).catch(() => {});
    }

    const fmtClock = (g) => gameState.formatClock(g).text;

    segSel.innerHTML = segments.map((s, i) => {
      const span = s.g ? `${fmtClock(s.g[0])} → ${fmtClock(s.g[1])}` : `Segment ${s.seg}`;
      return `<option value="${i}">Seg ${s.seg} · ${span}</option>`;
    }).join('');

    async function openParquet(name) {
      if (fileCache[name]) return fileCache[name];
      const { pq } = await ensureParquetLibs();
      const url = `${baseUrl}/${name}.parquet`;
      const file = await pq.asyncBufferFromUrl({ url });
      const metadata = await pq.parquetMetadataAsync(file);
      fileCache[name] = { file, metadata };
      return fileCache[name];
    }

    async function loadTracksMeta() {
      if (tracksByUid) return tracksByUid;
      if (tracksPromise) return tracksPromise;
      tracksPromise = (async () => {
        const { pq, compressors } = await ensureParquetLibs();
        const { file, metadata } = await openParquet('tracks');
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
        tracksByUid = map;
        return map;
      })();
      return tracksPromise;
    }

    async function readRowGroupCols(name, rgIndex, columns) {
      const { pq, compressors } = await ensureParquetLibs();
      const { file, metadata } = await openParquet(name);
      const rg = metadata.row_groups[rgIndex];
      if (!rg) return [];
      let rowStart = 0;
      for (let i = 0; i < rgIndex; i++) rowStart += Number(metadata.row_groups[i].num_rows);
      const rowEnd = rowStart + Number(rg.num_rows);
      let out = [];
      await pq.parquetRead({
        file, metadata, compressors, columns, rowStart, rowEnd,
        onComplete: (rows) => { out = rows; },
      });
      return out;
    }

    function qx(xf) { return xf == null || !Number.isFinite(xf) ? null : Math.max(0, Math.min(2000, Math.round((xf + 100) * 10))); }
    function qy(yf) { return yf == null || !Number.isFinite(yf) ? null : Math.max(0, Math.min(850, Math.round((42.5 - yf) * 10))); }
    const PSTATE = { tracked: 1, coasted: 2, inferred: 3 };

    function isPlayableSeg(segIdx) {
      const sInfo = segments[segIdx];
      if (!sInfo) return false;
      const rgPl = sInfo.rgs ? sInfo.rgs.players : sInfo.rg;
      return rgPl != null;
    }

    function findNextPlayableSeg(fromIdx) {
      for (let i = fromIdx + 1; i < segments.length; i++) {
        if (isPlayableSeg(i)) return i;
      }
      return -1;
    }

    // Promise-deduped segment fetcher (used for both foreground load and background prefetch)
    async function fetchSegmentData(segIdx) {
      const sInfo = segments[segIdx];
      if (!sInfo || !baseUrl) return null;
      const segNum = sInfo.seg;
      if (segCache[segNum]) return segCache[segNum];
      if (segPromises[segNum]) return segPromises[segNum];

      const { players: rgPl, puck: rgPk, ownership: rgOw } = sInfo.rgs ??
        { players: sInfo.rg, puck: sInfo.rg, ownership: sInfo.rg };
      if (rgPl == null) return null;

      segPromises[segNum] = (async () => {
        const t0 = performance.now();
        const [tmap, plRows, pkRows, owRows] = await Promise.all([
          loadTracksMeta(),
          rgPl != null ? readRowGroupCols('players', rgPl, ['segment', 'video_time_sec', 'track_uid', 'team_side', 'player_id', 'x_ft', 'y_ft']) : Promise.resolve([]),
          rgPk != null ? readRowGroupCols('puck', rgPk, ['segment', 'video_time_sec', 'state', 'x_ft', 'y_ft']) : Promise.resolve([]),
          rgOw != null ? readRowGroupCols('ownership', rgOw, ['segment', 'video_time_sec', 'non_broadcast', 'control_player_id', 'control_prob', 'owner_player_id', 'owner_prob', 'period', 'game_time_sec']) : Promise.resolve([]),
        ]);

        const byT = new Map();
        const entMap = new Map();
        for (const r of plRows) {
          if (r[0] != null && Number(r[0]) !== Number(segNum)) continue;
          if (reviews.some((review) => review.segment === segNum && r[1] >= review.cut)) continue;
          const vt = r[1], uid = r[2] != null ? Number(r[2]) : null, side = r[3], pid = r[4] != null ? Number(r[4]) : null;
          const tr = uid != null ? tmap[uid] : null;
          if (tr && (tr.role === 'official' || tr.role === 'off_ice')) continue;
          const effSide = side || (tr && tr.side);
          if (effSide !== 'home' && effSide !== 'away') continue;
          const x = qx(r[5]), y = qy(r[6]);
          if (vt == null || x == null || y == null) continue;
          const key = pid != null ? `p:${pid}` : (uid != null ? `u:${uid}` : `u:${effSide}`);
          if (!entMap.has(key)) {
            const ri = pid != null ? rosterById[pid] : null;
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
        const eidx = new Map(entities.map((e, i) => [e.k, i]));
        const pidIdx = new Map();
        entities.forEach((e, i) => { if (e.pid != null) pidIdx.set(e.pid, i); });

        const pkPts = pkRows.filter((r) => (r[0] == null || Number(r[0]) === Number(segNum)) && r[1] != null && qx(r[3]) != null && qy(r[4]) != null)
          .map((r) => [Number(r[1]), PSTATE[r[2]] || 0, qx(r[3]), qy(r[4])]).sort((a, b) => a[0] - b[0]);
        const owPts = owRows.filter((r) => (r[0] == null || Number(r[0]) === Number(segNum)) && r[1] != null && !r[2]).map((r) => {
          const cpid = r[3] != null && r[4] >= 0.45 ? Number(r[3]) : (r[5] != null && r[6] >= 0.45 ? Number(r[5]) : null);
          return [Number(r[1]), cpid];
        }).sort((a, b) => a[0] - b[0]);

        const ts = Array.from(byT.keys()).sort((a, b) => a - b);
        const v0 = ts.length ? ts[0] : (sInfo.v ? sInfo.v[0] : 0);
        let pkI = 0, owI = 0;
        const frames = [];
        for (const vt of ts) {
          while (pkI + 1 < pkPts.length && Math.abs(pkPts[pkI + 1][0] - vt) <= Math.abs(pkPts[pkI][0] - vt)) pkI++;
          while (owI + 1 < owPts.length && Math.abs(owPts[owI + 1][0] - vt) <= Math.abs(owPts[owI][0] - vt)) owI++;
          const pk = pkPts[pkI] && Math.abs(pkPts[pkI][0] - vt) <= 0.25 ? pkPts[pkI] : null;
          const ow = owPts[owI] && Math.abs(owPts[owI][0] - vt) <= 0.25 ? owPts[owI][1] : null;
          const seen = new Set(), flat = [];
          for (const [k, x, y] of byT.get(vt)) {
            const id = eidx.get(k);
            if (seen.has(id)) continue;
            seen.add(id);
            flat.push(id, x, y);
          }
          frames.push([
            Math.round((vt - v0) * 100),
            ow != null && pidIdx.has(ow) ? pidIdx.get(ow) : -1,
            pk ? pk[1] : 0, pk ? pk[2] : -1, pk ? pk[3] : -1,
            flat,
          ]);
        }

        const pr = periodsByNum[Number(sInfo.p)];
        const ends = (pr && pr.home_attacks === '+x') ? { home: 'left', away: 'right' }
          : ((pr && pr.home_attacks === '-x') ? { home: 'right', away: 'left' } : {});
        const ticks = new Map();
        for (const r of owRows) {
          if (r[0] === segNum && r[7] === sInfo.p && !r[2] && Number.isFinite(r[8])) {
            ticks.set(Math.round(10 * r[1]), r[8]);
          }
        }
        const liveEvents = gameState.buildSegmentEvents(segNum, v0, ends, sInfo.g);
        const payload = { seg: segNum, v0, ends, entities, frames, ticks, liveEvents, ms: Math.round(performance.now() - t0), rows: plRows.length };
        segCache[segNum] = payload;
        return payload;
      })();

      try {
        return await segPromises[segNum];
      } finally {
        delete segPromises[segNum];
      }
    }

    function prefetchSegment(segIdx) {
      if (segIdx < 0 || segIdx >= segments.length) return;
      const segNum = segments[segIdx].seg;
      if (segCache[segNum] || segPromises[segNum] || prefetchedSeg === segNum) return;
      prefetchedSeg = segNum;
      fetchSegmentData(segIdx).catch(() => { /* silent background prefetch */ });
    }

    function computeGameSecAt(relT) {
      if (!currentSegInfo) return null;
      const rep = segCache[currentSegInfo.seg];
      const tick = rep?.ticks.get(Math.round(10 * (currentSegV0 + relT)));
      if (Number.isFinite(tick) && currentSegInfo.g && tick >= currentSegInfo.g[0] - 1 && tick <= currentSegInfo.g[1] + 1) {
        return tick;
      }
      if (currentSegInfo.g && currentSegInfo.v && currentSegInfo.v[1] > currentSegInfo.v[0]) {
        const vNow = currentSegV0 + relT;
        const frac = Math.max(0, Math.min(1, (vNow - currentSegInfo.v[0]) / (currentSegInfo.v[1] - currentSegInfo.v[0])));
        return currentSegInfo.g[0] + frac * (currentSegInfo.g[1] - currentSegInfo.g[0]);
      }
      if (currentSegInfo.g) return currentSegInfo.g[0] + relT;
      return null;
    }

    const goals = gameData.key_plays?.goals || [];
    let linkedGoal = null;
    let clipLink = null;
    let followClock = false;
    let autoplay = true;
    function showGoalClip(goal) {
      if (goal === linkedGoal) return;
      linkedGoal = goal;
      clipLink?.remove();
      clipLink = goalClipLink(goal);
      if (!clipLink) return;
      clipLink.addEventListener('click', () => {
        autoplay = false;
        player.pause();
        if (!videoWrap.hidden) videoEl.pause();
        playBtn.textContent = '▶ Play';
      });
      titleEl.after(clipLink);
    }

    function videoOnly(on) {
      dlg.classList.toggle('fr-video-only', on);
      toggle.hidden = on || !videoEl.getAttribute('src');
    }

    function clearTransition() {
      if (transitionTimer) { clearTimeout(transitionTimer); transitionTimer = 0; }
      player.setBanner(null);
    }

    function openRecording(shot, label) {
      if (!document.body.classList.contains('has-game-video')) return;
      clearTransition();
      loadSeq++;
      player.pause();
      videoEl.pause();
      followClock = false;
      currentSegInfo = null;
      currentSegV0 = Math.max(0, shot.recording_vt - 5);
      showGoalClip(goals.find((g) => g.event_id === shot.eid));
      videoOnly(true);
      if (!dlg.open) dlg.showModal();
      titleEl.textContent = label + ' · Video only';
      statusEl.textContent = 'After the offside review. No XY tracking at this time.';
      bytesEl.textContent = '';
      clockEl.textContent = shot.clk;
      player.load({ entities: [], frames: [], videoDuration: 10 });
      resetTransport(0, true, true);
      showRecording(true);
      playRecording();
      player.play();
      playBtn.textContent = '⏸ Pause';
    }

    async function loadSegment(segIdx, seekVideoSec, eventId, label, opts) {
      const o = opts || {};
      clearTransition();
      const sInfo = segments[segIdx];
      if (!sInfo) return;
      videoOnly(false);
      titleEl.textContent = label || `${awayAbbrev} at ${homeAbbrev} — Segment ${sInfo.seg}`;
      const mySeq = ++loadSeq;
      currentSegIdx = segIdx;
      currentSegInfo = sInfo;
      prefetchedSeg = -1;
      autoplay = o.autoplay !== false;
      followClock = eventId == null;
      showGoalClip(eventId == null ? null : goals.find((g) => g.event_id === eventId));
      segSel.value = String(segIdx);
      player.pause();
      if (!segCache[sInfo.seg]) {
        player.load(null, {
          colors,
          homeAbbrev,
          awayAbbrev,
          bugState: gameState.stateAt(sInfo.g ? sInfo.g[0] : null, sInfo.seg, null),
        });
        player.setBanner({
          kicker: 'STREAMING',
          title: `Loading Segment ${sInfo.seg}…`,
          sub: sInfo.g ? `${fmtClock(sInfo.g[0])} → ${fmtClock(sInfo.g[1])}` : 'Parquet HTTP Range read',
        });
        resetTransport();
      }
      videoEl.pause();
      playBtn.textContent = '▶ Play';

      if (!baseUrl) {
        statusEl.textContent = 'No dataset bundle URL configured for full-game streaming.';
        return;
      }

      const segNum = sInfo.seg;
      if (!isPlayableSeg(segIdx)) {
        if (o.autoAdvance) {
          const nextIdx = findNextPlayableSeg(segIdx);
          if (nextIdx >= 0) return loadSegment(nextIdx, null, null, null, o);
        }
        statusEl.textContent = `No player tracking for segment ${segNum}. Choose another segment.`;
        bytesEl.textContent = '';
        return;
      }

      let rep = segCache[segNum];
      if (!rep) {
        statusEl.textContent = `Streaming segment ${segNum} via Parquet HTTP Range requests…`;
        bytesEl.textContent = '';
        try {
          rep = await fetchSegmentData(segIdx);
        } catch (err) {
          if (mySeq !== loadSeq) return;
          console.error(err);
          statusEl.textContent = `Could not stream segment ${segNum}: ${err.message}`;
          return;
        }
      }

      if (mySeq !== loadSeq || !dlg.open) return;
      if (!rep || !rep.frames.length) {
        if (o.autoAdvance) {
          const nextIdx = findNextPlayableSeg(segIdx);
          if (nextIdx >= 0) return loadSegment(nextIdx, null, null, null, o);
        }
        statusEl.textContent = `No replay frames for segment ${segNum}. Choose another segment.`;
        return;
      }

      currentSegV0 = rep.v0;
      followClock = eventId == null;
      const fromCache = rep.ms != null ? `${rep.rows.toLocaleString()} rows · ${rep.ms} ms` : `${rep.rows.toLocaleString()} rows`;
      statusEl.textContent = `Segment ${segNum} of ${segments.length} (${fromCache})`;
      bytesEl.textContent = `${rep.frames.length.toLocaleString()} frames`;

      player.setOption('loopSegment', !continuousMode && !condensedActive);
      player.load(rep, {
        colors,
        homeAbbrev,
        awayAbbrev,
        boxLineById: gameState.boxLineById,
        getBugState: (t) => {
          const gSec = computeGameSecAt(t);
          return gameState.stateAt(gSec, segNum, currentSegV0 + t);
        },
      });

      const duration = player.getDuration();
      const offset = seekVideoSec != null ? Math.max(0, seekVideoSec - rep.v0) : 0;
      const rel = offset >= duration ? Math.max(0, duration - 4) : offset;

      // Never lock into a 10s loop when watching continuously or in condensed playlist
      const shouldLoop10 = !condensedActive && seekVideoSec != null && o.loop10 === true;
      resetTransport(rel, duration > 0, shouldLoop10);
      if (seekVideoSec != null) player.setTime(rel);
      seekRecording(rel);
      currentGameSec = computeGameSecAt(rel);
      drawDvrTimeline();

      if (condensedActive && o.condensedEndSec != null) {
        condensedEndRel = Math.min(duration, Math.max(rel + 2, o.condensedEndSec - rep.v0));
      } else {
        condensedEndRel = null;
      }

      if (autoplay && duration > 0) {
        playRecording();
        player.play();
        playBtn.textContent = '⏸ Pause';
      }
    }

    // ------------------------------------------------------------------
    // Continuous Segment-to-Segment Auto-Advance & Whistle Interstitials
    // ------------------------------------------------------------------
    function advanceToNextSegment() {
      if (!dlg.open) return;
      if (condensedActive) {
        playCondensedAt(condensedIdx + 1);
        return;
      }
      const nextIdx = findNextPlayableSeg(currentSegIdx);
      if (nextIdx < 0) {
        player.setBanner({
          kicker: 'END OF GAME',
          title: `Final: ${awayAbbrev} ${gameData.game.teams.away.score} – ${gameData.game.teams.home.score} ${homeAbbrev}`,
          sub: 'All tracked segments completed · Click Replay or any point on the timeline',
        });
        playBtn.textContent = '▶ Play';
        return;
      }
      const curSeg = segments[currentSegIdx];
      const nextSeg = segments[nextIdx];
      const periodChange = curSeg && nextSeg && Number(nextSeg.p) > Number(curSeg.p);
      const nextClock = nextSeg.g ? fmtClock(nextSeg.g[0]) : `Segment ${nextSeg.seg}`;

      // Look for a notable PBP stoppage reason right at the end of current segment
      let stoppageSub = '';
      if (periodChange) {
        stoppageSub = `Starting ${nextSeg.p <= 3 ? `Period ${nextSeg.p}` : 'Overtime'} · Teams switch ends`;
      } else if (curSeg && curSeg.g) {
        const endG = curSeg.g[1];
        const nearPbp = gameState.pbp.find((r) => Number(r.t) >= endG - 3 && Number(r.t) <= endG + 3 && ['goal', 'penalty', 'shot-on-goal'].includes(r.type));
        stoppageSub = nearPbp
          ? `${nearPbp.desc} · Next play ${nextClock}`
          : `Next tracked play at ${nextClock} (Seg ${nextSeg.seg})`;
      }

      // Kick off fetch immediately if not already cached
      const fetchP = fetchSegmentData(nextIdx).catch(() => null);
      player.setBanner({
        kicker: periodChange ? 'INTERMISSION' : 'STOPPAGE / WHISTLE',
        title: periodChange ? `End of Period ${curSeg.p}` : `Advancing to ${nextClock}`,
        sub: stoppageSub,
      });

      const mySeq = loadSeq;
      const delayMs = periodChange ? 1350 : 850;
      transitionTimer = setTimeout(async () => {
        transitionTimer = 0;
        if (mySeq !== loadSeq || !dlg.open) return;
        await fetchP;
        if (mySeq !== loadSeq || !dlg.open) return;
        loadSegment(nextIdx, null, null, null, { autoAdvance: true, autoplay: true });
      }, delayMs);
    }

    player.onEnded(() => {
      if (condensedActive || continuousMode) {
        advanceToNextSegment();
      }
    });

    // ------------------------------------------------------------------
    // Condensed Game Mode Controller
    // ------------------------------------------------------------------
    const condInfoEl = condensedBar.querySelector('#fr-cond-info');
    function exitCondensed(keepPlaying = true) {
      if (!condensedActive) return;
      condensedActive = false;
      condensedEndRel = null;
      condensedBar.hidden = true;
      condensedBtn.setAttribute('aria-pressed', 'false');
      player.setOption('loopSegment', !continuousMode);
      if (!keepPlaying) { player.pause(); playBtn.textContent = '▶ Play'; }
    }

    function playCondensedAt(idx) {
      if (!condensedList.length) return;
      if (idx >= condensedList.length) {
        player.pause();
        playBtn.textContent = '▶ Play';
        player.setBanner({
          kicker: 'CONDENSED GAME COMPLETE',
          title: `Final: ${awayAbbrev} ${gameData.game.teams.away.score} – ${gameData.game.teams.home.score} ${homeAbbrev}`,
          sub: `${condensedList.length} key plays watched · Click Replay or Exit Condensed`,
        });
        return;
      }
      if (idx < 0) idx = 0;
      condensedActive = true;
      condensedIdx = idx;
      condensedBar.hidden = false;
      condensedBtn.setAttribute('aria-pressed', 'true');
      const item = condensedList[idx];
      condInfoEl.textContent = `Play ${idx + 1} / ${condensedList.length} · ${item.clock} · ${item.title}`;

      // Prefetch next highlight's segment in background
      if (idx + 1 < condensedList.length) {
        const nextSegIdx = segments.findIndex((s) => s.seg === condensedList[idx + 1].seg);
        if (nextSegIdx >= 0) prefetchSegment(nextSegIdx);
      }

      const segIdx = segments.findIndex((s) => s.seg === item.seg);
      if (segIdx < 0) return playCondensedAt(idx + 1);
      const startVt = Math.max(0, item.vt - item.leadSec);
      const endVt = item.vt + item.tailSec;
      loadSegment(segIdx, startVt, item.eventId, `${item.clock} · ${item.title}`, {
        autoplay: true,
        condensedEndSec: endVt,
      });
    }

    condensedBtn.onclick = () => {
      if (condensedActive) exitCondensed(true);
      else playCondensedAt(0);
    };
    condensedBar.querySelector('#fr-cond-prev').onclick = () => playCondensedAt(condensedIdx - 1);
    condensedBar.querySelector('#fr-cond-next').onclick = () => playCondensedAt(condensedIdx + 1);
    condensedBar.querySelector('#fr-cond-exit').onclick = () => exitCondensed(true);

    // ------------------------------------------------------------------
    // Per-Frame Clock, DVR Playhead & Background Prefetch Trigger
    // ------------------------------------------------------------------
    let lastDvrDrawMs = 0;
    player.onTime((t, dur) => {
      if (followClock && currentSegInfo) {
        const now = currentSegV0 + t;
        showGoalClip(goals.find((g) => g.segment === currentSegInfo.seg && g.video_time_sec != null &&
          now >= g.video_time_sec - 6 && now <= g.video_time_sec + 4));
      }
      scrub.value = dur > 0 ? Math.round((t / dur) * 1000) : 0;
      timeEl.textContent = `${t.toFixed(1)}s / ${dur.toFixed(1)}s`;

      const gSec = computeGameSecAt(t);
      currentGameSec = gSec;
      if (Number.isFinite(gSec)) {
        clockEl.textContent = fmtClock(gSec);
      }

      const nowMs = performance.now();
      if (!player.isPlaying() || nowMs - lastDvrDrawMs >= 200) {
        lastDvrDrawMs = nowMs;
        drawDvrTimeline();
      }

      // Background prefetch Segment N+1 near end of Segment N when in Continuous mode
      if (continuousMode && !condensedActive && dur > 0 && (dur - t <= 6.5 || t >= dur * 0.72)) {
        const nextIdx = findNextPlayableSeg(currentSegIdx);
        if (nextIdx >= 0) prefetchSegment(nextIdx);
      }

      // In Condensed Game mode, advance automatically when clip window ends
      if (condensedActive && condensedEndRel != null && player.isPlaying() && t >= condensedEndRel) {
        condensedEndRel = null;
        player.pause();
        playCondensedAt(condensedIdx + 1);
      }
    });

    // ------------------------------------------------------------------
    // Transport, Copy Link, Record WebM, Event Jumps & Keyboard Shortcuts
    // ------------------------------------------------------------------
    playBtn.addEventListener('click', () => {
      clearTransition();
      if (player.isPlaying()) {
        player.pause(); playBtn.textContent = '▶ Play';
        if (!videoWrap.hidden) videoEl.pause();
      } else {
        player.play(); playBtn.textContent = '⏸ Pause';
        seekRecording(player.getTime());
        playRecording();
      }
    });

    const slow = document.createElement('button');
    slow.type = 'button';
    slow.className = 'gp-btn gp-btn-ghost';
    slow.id = 'fr-slow';
    slow.textContent = 'Slow-mo';
    slow.setAttribute('aria-pressed', 'false');
    slow.title = 'Toggle slow motion and normal speed';
    speedSel.before(slow);
    let slowRate = '0.5';
    function changeSpeed() {
      const isSlow = Number(speedSel.value) < 1;
      if (isSlow) slowRate = speedSel.value;
      slow.setAttribute('aria-pressed', String(isSlow));
      player.setSpeed(speedSel.value);
      videoEl.playbackRate = Number(speedSel.value) || 1;
      revealControls();
    }
    speedSel.addEventListener('change', changeSpeed);
    slow.onclick = () => {
      speedSel.value = Number(speedSel.value) < 1 ? '1' : slowRate;
      changeSpeed();
    };

    document.getElementById('fr-names').addEventListener('change', (e) => player.setOption('names', e.target.checked));
    document.getElementById('fr-trails').addEventListener('change', (e) => player.setOption('trails', e.target.checked));
    document.getElementById('fr-vectors').addEventListener('change', (e) => player.setOption('vectors', e.target.checked));
    segSel.addEventListener('change', () => { exitCondensed(false); loadSegment(Number(segSel.value), null); });
    document.getElementById('fr-prev-seg').addEventListener('click', () => { exitCondensed(false); if (currentSegIdx > 0) loadSegment(currentSegIdx - 1, null); });
    document.getElementById('fr-next-seg').addEventListener('click', () => { exitCondensed(false); if (currentSegIdx + 1 < segments.length) loadSegment(currentSegIdx + 1, null); });

    prevEvBtn.onclick = () => {
      if (!dvrEvents.length) return;
      exitCondensed(false);
      const cur = Number.isFinite(currentGameSec) ? currentGameSec : 0;
      const prev = [...dvrEvents].reverse().find((ev) => ev.t < cur - 4) || dvrEvents[dvrEvents.length - 1];
      openAtGameSec(Math.max(0, prev.t - 4), prev.label);
    };
    nextEvBtn.onclick = () => {
      if (!dvrEvents.length) return;
      exitCondensed(false);
      const cur = Number.isFinite(currentGameSec) ? currentGameSec : -1;
      const next = dvrEvents.find((ev) => ev.t > cur + 4) || dvrEvents[0];
      openAtGameSec(Math.max(0, next.t - 4), next.label);
    };

    copyLinkBtn.onclick = async () => {
      const segObj = segments[currentSegIdx];
      if (!segObj) return;
      const vt = (currentSegV0 + player.getTime()).toFixed(1);
      const url = `${location.origin}${location.pathname}#replay=seg:${segObj.seg},t:${vt}`;
      try {
        await navigator.clipboard.writeText(url);
        copyLinkBtn.textContent = '✓ Copied!';
      } catch {
        prompt('Copy link to this 2D replay moment:', url);
      }
      setTimeout(() => { copyLinkBtn.textContent = 'Copy Link'; }, 1800);
    };

    let recTimer = 0, recStartMs = 0;
    recBtn.onclick = () => {
      if (player.isRecording()) {
        player.stopRecording();
        return;
      }
      const segObj = segments[currentSegIdx];
      const fname = `deephockey-${gameData.game.date}-${awayAbbrev.toLowerCase()}-at-${homeAbbrev.toLowerCase()}-seg${segObj ? segObj.seg : 0}.webm`;
      player.startRecording(fname, 15000, (st) => {
        if (st.error) {
          statusEl.textContent = st.error;
          return;
        }
        if (st.active) {
          recStartMs = performance.now();
          recBtn.classList.add('fr-rec-active');
          playBtn.textContent = '⏸ Pause';
          recTimer = setInterval(() => {
            const s = ((performance.now() - recStartMs) / 1000).toFixed(1);
            recBtn.textContent = `■ Stop ${s}s`;
          }, 120);
        } else {
          if (recTimer) { clearInterval(recTimer); recTimer = 0; }
          recBtn.classList.remove('fr-rec-active');
          recBtn.textContent = st.saved ? '✓ Saved Clip' : '● Rec Clip';
          if (st.saved) setTimeout(() => { recBtn.textContent = '● Rec Clip'; }, 2000);
        }
      });
    };

    snapBtn.addEventListener('click', () => {
      const segObj = segments[currentSegIdx];
      if (segObj) player.exportPng(`deephockey-seg-${segObj.seg}.png`, titleEl.textContent);
    });

    function closeDialog() {
      clearTransition();
      if (player.isRecording()) player.stopRecording();
      exitCondensed(false);
      loadSeq++;
      player.pause();
      videoEl.pause();
    }
    document.getElementById('fr-close').addEventListener('click', () => { closeDialog(); dlg.close(); });
    dlg.addEventListener('close', closeDialog);

    // Keyboard shortcuts while dialog is open
    dlg.addEventListener('keydown', (e) => {
      if (!dlg.open) return;
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' && e.target.type !== 'checkbox' && e.target.type !== 'range') return;
      if (tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault(); playBtn.click();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const step = player.isPlaying() ? 2.0 : 0.1;
        player.setTime(player.getTime() - step);
        seekRecording(player.getTime());
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const step = player.isPlaying() ? 2.0 : 0.1;
        player.setTime(player.getTime() + step);
        seekRecording(player.getTime());
      } else if (e.key === '[') {
        e.preventDefault();
        if (condensedActive) playCondensedAt(condensedIdx - 1);
        else if (currentSegIdx > 0) loadSegment(currentSegIdx - 1, null);
      } else if (e.key === ']') {
        e.preventDefault();
        if (condensedActive) playCondensedAt(condensedIdx + 1);
        else if (currentSegIdx + 1 < segments.length) loadSegment(currentSegIdx + 1, null);
      } else if (e.key.toLowerCase() === 'z') {
        chkZoom.inp.checked = !chkZoom.inp.checked;
        player.setOption('zoom', chkZoom.inp.checked ? 'auto' : 'full');
      } else if (e.key.toLowerCase() === 'f') {
        orientSel.value = orientSel.value === 'flip' ? 'broadcast' : 'flip';
        orientSel.dispatchEvent(new Event('change'));
      } else if (e.key.toLowerCase() === 'b') {
        chkBug.inp.checked = !chkBug.inp.checked;
        player.setOption('bug', chkBug.inp.checked);
      } else if (e.key.toLowerCase() === 'm' && !videoWrap.hidden) {
        sound.click();
      } else if (e.key === '?') {
        helpBtn.click();
      }
    });

    // Optional browser-local video sync (never leaves user's machine)
    document.getElementById('fr-video-file').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      if (localVideoUrl) URL.revokeObjectURL(localVideoUrl);
      localVideoUrl = URL.createObjectURL(f);
      attachRecording(localVideoUrl);
    });

    window.addEventListener('resize', () => { if (dlg.open) drawDvrTimeline(); });

    function openAtSegment(segNum, seekVideoSec, label, eventId, opts) {
      if (videoShots.has(eventId)) return openRecording(videoShots.get(eventId), label);
      if (!segments.length) return;
      const idx = segments.findIndex((s) => s.seg === segNum);
      if (idx < 0) return;
      exitCondensed(false);
      if (!dlg.open) dlg.showModal();
      player.resize();
      drawDvrTimeline();
      loadSegment(idx, seekVideoSec, eventId, label, opts);
    }

    function openAtGameSec(gameSec, label) {
      if (!segments.length) return;
      const reset = reviews.find((r) => gameSec >= r.start && gameSec <= r.end);
      if (reset) {
        const shot = Array.from(videoShots.values()).find((x) => x.p === reset.period &&
          x.recording_vt >= reset.resume && gameData.ledgers.pbp.some((r) => r.eid === x.eid && r.t === gameSec));
        if (shot && document.body.classList.contains('has-game-video')) {
          return openRecording(shot, label || fmtClock(gameSec));
        }
      }
      let bestIdx = 0, bestDist = Infinity;
      segments.forEach((s, i) => {
        if (!s.g || !isPlayableSeg(i)) return;
        if (reset && s.p === reset.period && s.v?.[1] <= reset.resume) return;
        const d = gameSec < s.g[0] ? s.g[0] - gameSec : (gameSec > s.g[1] ? gameSec - s.g[1] : 0);
        if (d < bestDist) { bestDist = d; bestIdx = i; }
      });
      const s = segments[bestIdx];
      if (!s || !Number.isFinite(bestDist)) return;
      if (bestDist > 1) label = `No replay at ${fmtClock(gameSec)} · Nearest tracked play`;
      let seekV = s.v ? s.v[0] : null;
      if (s.g && s.v && s.g[1] > s.g[0]) {
        const frac = Math.max(0, Math.min(1, (gameSec - s.g[0]) / (s.g[1] - s.g[0])));
        seekV = s.v[0] + frac * (s.v[1] - s.v[0]);
      }
      openAtSegment(s.seg, seekV, label || `Full-Game 2D Replay — ${fmtClock(gameSec)}`);
    }

    function openCondensed() {
      if (!condensedList.length) return;
      if (!dlg.open) dlg.showModal();
      player.resize();
      drawDvrTimeline();
      playCondensedAt(0);
    }

    return { openAtSegment, openAtGameSec, openCondensed, hasCondensed: condensedList.length >= 2 };
  }

  return { create, goalClipLink };
})();
