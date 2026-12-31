/* DeepHockey Layer 3: On-Demand Full-Game 2D Rink Replay via Parquet HTTP Range Streaming.
 *
 * Streams single-segment row groups from ``players.parquet``, ``puck.parquet``,
 * ``ownership.parquet``, and ``tracks.parquet`` directly from Hugging Face Datasets
 * (or local rehearsal server) using ``hyparquet`` + ``hyparquet-compressors`` (zstd).
 *
 * Zero Parquet bytes are stored inside deephockey.com; each segment jump fetches
 * only the required columns of one segment (~200–400 KB).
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

    let pendingSeek = null;
    const player = window.DHRinkReplay.create(canvas, {
      names: true, trails: true, vectors: false, analysis: false,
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
      .filter(x => Number.isFinite(x.recording_vt)).map(x => [x.eid,x]));
    const rosterById = {};
    for (const p of (gameData.roster && gameData.roster.players) || []) {
      if (p.player_id != null) rosterById[Number(p.player_id)] = p;
    }
    const periodsByNum = {};
    for (const pr of (gameData.roster && gameData.roster.periods) || []) {
      periodsByNum[Number(pr.period)] = pr;
    }

    const fileCache = {}; // name -> { file, metadata }
    const segCache = {};  // seg -> replay payload
    let tracksByUid = null;
    let currentSegIdx = 0;
    let currentSegV0 = 0;
    let currentSegInfo = null;
    let loadSeq = 0;
    let localVideoUrl = null;
    const resetTransport = window.DHRinkReplay.bindTransport(player, 'fr', seekRecording);
    const stage = document.createElement('div');
    stage.className = 'fr-stage';
    const pair = document.createElement('div');
    pair.className = 'fr-pair';
    videoWrap.before(stage);
    stage.append(pair, playBtn.closest('.gp-replay-bar'));
    pair.append(videoWrap, canvas.parentElement);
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
    // Fullscreen the video and its shared controls together. The rink clock
    // keeps running behind the video, so returning to XY never resets a play.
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
        if (dlg.open) player.resize();
      }
      revealControls();
    }
    function exitVideo() {
      if (document.fullscreenElement === stage) document.exitFullscreen().catch(() => {});
      expanded(false);
    }
    expand.onclick = async () => {
      if (stage.classList.contains('fr-expanded')) return exitVideo();
      // Mobile browsers without element fullscreen use the full viewport.
      expanded(true);
      if (document.fullscreenEnabled && stage.requestFullscreen) {
        try { await stage.requestFullscreen(); } catch { /* Keep viewport mode. */ }
      }
    };
    document.addEventListener('fullscreenchange', () => {
      if (document.fullscreenElement !== stage && stage.classList.contains('fr-expanded')) expanded(false);
    });
    dlg.addEventListener('cancel', event => {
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
      videoEl.play().catch(err => {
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
      if (dlg.open) player.resize();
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
    // Only the local preview can opt into a specific, manifest-matched trim.
    if (baseUrl?.startsWith('/_local_hf/') && /^\d{10}$/.test(String(gameData.game.id)) &&
        /^[\w.-]+$/.test(prov.run_id)) {
      const url = `/_local_video/${gameData.game.id}/${prov.run_id}.mp4`;
      fetch(url, {method: 'HEAD'}).then(response => {
        if (!localVideoUrl && response.ok && response.headers.get('Content-Type') === 'video/mp4') {
          attachRecording(url);
        }
      }).catch(() => {});
    }

    // Populate segment selector (supports regular OT & playoff multi-OT from roster periods)
    const fmtClock = (g) => {
      if (g == null || !Number.isFinite(g)) return '';
      const plist = (gameData.roster && gameData.roster.periods) || [];
      let matched = null;
      for (const pr of plist) {
        if (String(pr.type || '').toUpperCase() === 'SO') continue;
        const s = Number(pr.start_game_time_sec || 0);
        const l = Number(pr.length_sec || 1200);
        if (g >= s && g <= s + l + 0.5) { matched = pr; break; }
      }
      if (matched) {
        const p = Number(matched.period);
        const rem = Math.max(0, Math.round(Number(matched.start_game_time_sec) + Number(matched.length_sec) - g));
        const pl = p <= 3 ? `P${p}` : (p === 4 ? 'OT' : `${p - 3}OT`);
        return `${pl} ${Math.floor(rem / 60)}:${String(rem % 60).padStart(2, '0')}`;
      }
      const p = g >= 3600 ? 4 : Math.floor(g / 1200) + 1;
      const pStart = p <= 3 ? (p - 1) * 1200 : 3600;
      const pLen = p <= 3 ? 1200 : 300;
      const rem = Math.max(0, Math.round(pStart + pLen - g));
      return `${p <= 3 ? 'P' + p : 'OT'} ${Math.floor(rem / 60)}:${String(rem % 60).padStart(2, '0')}`;
    };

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
        // A click can precede the segment download. Avoid autoplay on return.
        autoplay = false;
        player.pause();
        if (!videoWrap.hidden) videoEl.pause();
        playBtn.textContent = '▶ Play';
      });
      titleEl.after(clipLink);
    }

    function videoOnly(on) {
      dlg.classList.toggle('fr-video-only',on);
      toggle.hidden = on || !videoEl.getAttribute('src');
    }

    // A review may leave a reliable later clock reading outside all XY
    // segments. Use the recording as the transport clock with no rink data.
    function openRecording(shot,label) {
      if (!document.body.classList.contains('has-game-video')) return;
      loadSeq++;
      player.pause();
      videoEl.pause();
      followClock = false;
      currentSegInfo = null;
      currentSegV0 = Math.max(0, shot.recording_vt - 5);
      showGoalClip(goals.find(g => g.event_id === shot.eid));
      videoOnly(true);
      if (!dlg.open) dlg.showModal();
      titleEl.textContent = label + ' · Video only';
      statusEl.textContent = 'After the offside review. No XY tracking at this time.';
      bytesEl.textContent = '';
      clockEl.textContent = shot.clk;
      player.load({entities:[], frames:[], videoDuration:10});
      resetTransport(0,true,true);
      showRecording(true);
      playRecording();
      player.play();
      playBtn.textContent = '⏸ Pause';
    }

    async function loadSegment(segIdx, seekVideoSec, eventId, label) {
      const sInfo = segments[segIdx];
      if (!sInfo) return;
      videoOnly(false);
      titleEl.textContent = label || `Full-Game 2D Replay — Segment ${sInfo.seg}`;
      const mySeq = ++loadSeq;
      currentSegIdx = segIdx;
      currentSegInfo = sInfo;
      autoplay = true;
      // A selected shot keeps its own highlight. For free playback, follow the clock.
      followClock = false;
      showGoalClip(eventId == null ? null : goals.find(g => g.event_id === eventId));
      segSel.value = String(segIdx);
      player.pause();
      player.load(null);
      videoEl.pause();
      resetTransport();
      playBtn.textContent = '▶ Play';

      if (!baseUrl) {
        statusEl.textContent = 'No dataset bundle URL configured for full-game streaming.';
        return;
      }

      const segNum = sInfo.seg;
      // A null group means this table has no rows for the segment. Only
      // old pages without a per-table index use the shared group number.
      const { players: rgPl, puck: rgPk, ownership: rgOw } = sInfo.rgs ??
        { players: sInfo.rg, puck: sInfo.rg, ownership: sInfo.rg };
      if (rgPl == null) {
        statusEl.textContent = `No player tracking for segment ${segNum}. Choose another segment.`;
        bytesEl.textContent = '';
        return;
      }

      if (!segCache[segNum]) {
        statusEl.textContent = `Streaming segment ${segNum} via Parquet HTTP Range requests…`;
        bytesEl.textContent = '';
        const t0 = performance.now();
        try {
          const [tmap, plRows, pkRows, owRows] = await Promise.all([
            loadTracksMeta(),
            rgPl != null ? readRowGroupCols('players', rgPl, ['segment', 'video_time_sec', 'track_uid', 'team_side', 'player_id', 'x_ft', 'y_ft']) : Promise.resolve([]),
            rgPk != null ? readRowGroupCols('puck', rgPk, ['segment', 'video_time_sec', 'state', 'x_ft', 'y_ft']) : Promise.resolve([]),
            rgOw != null ? readRowGroupCols('ownership', rgOw, ['segment', 'video_time_sec', 'non_broadcast', 'control_player_id', 'control_prob', 'owner_player_id', 'owner_prob', 'period', 'game_time_sec']) : Promise.resolve([]),
          ]);
          if (mySeq !== loadSeq || !dlg.open) return;

          const byT = new Map();
          const entMap = new Map();
          for (const r of plRows) {
            if (r[0] != null && Number(r[0]) !== Number(segNum)) continue;
            if (reviews.some(review => review.segment === segNum && r[1] >= review.cut)) continue;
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
          segCache[segNum] = { seg: segNum, v0, ends, entities, frames, ticks, ms: Math.round(performance.now() - t0), rows: plRows.length };
        } catch (err) {
          if (mySeq !== loadSeq) return;
          console.error(err);
          statusEl.textContent = `Could not stream segment ${segNum}: ${err.message}`;
          return;
        }
      }

      if (mySeq !== loadSeq || !dlg.open) return;
      const rep = segCache[segNum];
      if (!rep.frames.length) {
        statusEl.textContent = `No replay frames for segment ${segNum}. Choose another segment.`;
        return;
      }
      currentSegV0 = rep.v0;
      followClock = eventId == null;
      statusEl.textContent = `Loaded Segment ${segNum} (${rep.rows.toLocaleString()} player rows in ${rep.ms} ms via Parquet Range read)`;
      bytesEl.textContent = `${rep.frames.length.toLocaleString()} frames`;
      player.load(rep, { colors, homeAbbrev: gameData.game.teams.home.abbrev, awayAbbrev: gameData.game.teams.away.abbrev });

      const duration = player.getDuration();
      const offset = seekVideoSec != null ? Math.max(0, seekVideoSec - rep.v0) : 0;
      const rel = offset >= duration ? Math.max(0, duration - 4) : offset;
      // Loop a linked play by default, but let full segments run uninterrupted.
      resetTransport(rel, duration > 0, seekVideoSec != null);
      if (seekVideoSec != null) player.setTime(rel);
      seekRecording(rel);
      if (autoplay && duration > 0) {
        playRecording();
        player.play();
        playBtn.textContent = '⏸ Pause';
      }
    }

    player.onTime((t, dur) => {
      if (followClock && currentSegInfo) {
        const now = currentSegV0 + t;
        showGoalClip(goals.find(g => g.segment === currentSegInfo.seg && g.video_time_sec != null &&
          now >= g.video_time_sec - 6 && now <= g.video_time_sec + 4));
      }
      scrub.value = dur > 0 ? Math.round((t / dur) * 1000) : 0;
      timeEl.textContent = `${t.toFixed(1)}s / ${dur.toFixed(1)}s`;
      // Prefer the clock measured at this frame. Segment interpolation drifts during whistles.
      const tick = segCache[currentSegInfo?.seg]?.ticks.get(Math.round(10 * (currentSegV0 + t)));
      if (Number.isFinite(tick) && currentSegInfo.g && tick >= currentSegInfo.g[0] - 1 && tick <= currentSegInfo.g[1] + 1) {
        clockEl.textContent = fmtClock(tick);
      } else if (currentSegInfo && currentSegInfo.g && currentSegInfo.v && currentSegInfo.v[1] > currentSegInfo.v[0]) {
        const vNow = currentSegV0 + t;
        const frac = Math.max(0, Math.min(1, (vNow - currentSegInfo.v[0]) / (currentSegInfo.v[1] - currentSegInfo.v[0])));
        const gNow = currentSegInfo.g[0] + frac * (currentSegInfo.g[1] - currentSegInfo.g[0]);
        clockEl.textContent = fmtClock(gNow);
      } else if (currentSegInfo && currentSegInfo.g) {
        clockEl.textContent = fmtClock(currentSegInfo.g[0] + t);
      }
    });

    playBtn.addEventListener('click', () => {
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
    segSel.addEventListener('change', () => loadSegment(Number(segSel.value), null));
    document.getElementById('fr-prev-seg').addEventListener('click', () => { if (currentSegIdx > 0) loadSegment(currentSegIdx - 1, null); });
    document.getElementById('fr-next-seg').addEventListener('click', () => { if (currentSegIdx + 1 < segments.length) loadSegment(currentSegIdx + 1, null); });
    document.getElementById('fr-snap').addEventListener('click', () => {
      const segObj = segments[currentSegIdx];
      if (segObj) player.exportPng(`deephockey-seg-${segObj.seg}.png`, titleEl.textContent);
    });
    document.getElementById('fr-close').addEventListener('click', () => { loadSeq++; player.pause(); videoEl.pause(); dlg.close(); });
    dlg.addEventListener('close', () => { loadSeq++; player.pause(); videoEl.pause(); });

    // Optional browser-local video sync (never leaves user's machine)
    document.getElementById('fr-video-file').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      if (localVideoUrl) URL.revokeObjectURL(localVideoUrl);
      localVideoUrl = URL.createObjectURL(f);
      attachRecording(localVideoUrl);
    });

    function openAtSegment(segNum, seekVideoSec, label, eventId) {
      if (videoShots.has(eventId)) return openRecording(videoShots.get(eventId),label);
      if (!segments.length) return;
      const idx = segments.findIndex((s) => s.seg === segNum);
      if (idx < 0) return;
      if (!dlg.open) dlg.showModal();
      player.resize();
      loadSegment(idx, seekVideoSec, eventId, label);
    }

    function openAtGameSec(gameSec, label) {
      if (!segments.length) return;
      const reset = reviews.find(r => gameSec >= r.start && gameSec <= r.end);
      if (reset) {
        const shot = Array.from(videoShots.values()).find(x => x.p === reset.period &&
          x.recording_vt >= reset.resume && gameData.ledgers.pbp.some(r=>r.eid===x.eid && r.t===gameSec));
        if (shot && document.body.classList.contains('has-game-video')) {
          return openRecording(shot,label || fmtClock(gameSec));
        }
      }
      let bestIdx = 0, bestDist = Infinity;
      segments.forEach((s, i) => {
        if (!s.g) return;
        if (reset && s.p === reset.period && s.v?.[1] <= reset.resume) return;
        const d = gameSec < s.g[0] ? s.g[0] - gameSec : (gameSec > s.g[1] ? gameSec - s.g[1] : 0);
        if (d < bestDist) { bestDist = d; bestIdx = i; }
      });
      const s = segments[bestIdx];
      if (!s || !Number.isFinite(bestDist)) return;
      // A scrub in an untracked interval can preview the nearest footage,
      // but must never present it as a replay of the requested event.
      if (bestDist > 1) label = `No replay at ${fmtClock(gameSec)} · Nearest tracked play`;
      let seekV = s.v ? s.v[0] : null;
      if (s.g && s.v && s.g[1] > s.g[0]) {
        const frac = Math.max(0, Math.min(1, (gameSec - s.g[0]) / (s.g[1] - s.g[0])));
        seekV = s.v[0] + frac * (s.v[1] - s.v[0]);
      }
      openAtSegment(s.seg, seekV, label || `Full-Game 2D Replay — ${fmtClock(gameSec)}`);
    }

    return { openAtSegment, openAtGameSec };
  }

  return { create, goalClipLink };
})();
