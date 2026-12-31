/* DeepHockey 2D Rink Replay Engine (public, zero dependencies).
 *
 * Coordinate convention: 0..2000 along rink (200 ft in decifeet),
 * 0..850 across rink (85 ft in decifeet), top-left origin.
 *
 * Supports:
 * - Smooth 60 FPS linear interpolation from 5-15 Hz tracking samples
 * - Live cyan possession halo around the active puck carrier
 * - Distinct tracked / coasted / inferred puck visuals
 * - Tactical overlays (zone entry ring, pass arrows w/ Royal Road cyan,
 *   shot-to-net line + distance, turnover X)
 * - Click any skater for live telemetry card (speed mph, net dist, puck dist,
 *   nearest opponent, game box line)
 * - 1-click branded PNG snapshot export
 */
'use strict';

window.DHRinkReplay = (() => {
  const L = 2000, W = 850, MID_Y = W / 2;
  const GOAL_X = 110, BLUE_OFF = 250, CORNER = 280; // decifeet (11 ft, 25 ft, 28 ft)
  const MAX_GAP_S = 0.45;
  const TRAIL_S = 1.0, TRAIL_STEP = 0.08;

  const TEAM_COLORS = {
    ANA: '#F47A38', BOS: '#EAB308', BUF: '#2563EB', CGY: '#DC2626', CAR: '#DC2626',
    CHI: '#DC2626', COL: '#9F1239', CBJ: '#2563EB', DAL: '#10B981', DET: '#DC2626',
    EDM: '#F97316', FLA: '#E11D48', LAK: '#94A3B8', MIN: '#16A34A', MTL: '#D62839',
    NSH: '#F59E0B', NJD: '#DC2626', NYI: '#2563EB', NYR: '#2563EB', OTT: '#DC2626',
    PHI: '#F97316', PIT: '#EAB308', SJS: '#0D9488', SEA: '#0891B2', STL: '#2563EB',
    TBL: '#2563EB', TOR: '#2563EB', UTA: '#38BDF8', VAN: '#2563EB', VGK: '#C9A227',
    WSH: '#DC2626', WPG: '#3B82F6',
  };
  const FALLBACKS = ['#1d4ed8', '#0f766e', '#7c3aed', '#b91c1c'];

  function rgb(hex) {
    const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex || '');
    return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [148, 163, 184];
  }
  function rgba(hex, a) {
    const [r, g, b] = rgb(hex);
    return `rgba(${r},${g},${b},${a})`;
  }
  function teamColors(home, away) {
    const h = TEAM_COLORS[home] || '#b91c1c';
    let a = TEAM_COLORS[away] || '#1d4ed8';
    const dist = (x, y) => {
      const A = rgb(x), B = rgb(y);
      return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]);
    };
    if (dist(h, a) < 110) a = FALLBACKS.find((c) => dist(h, c) >= 110) || '#1d4ed8';
    return { home: h, away: a };
  }

  function indexReplay(replay) {
    const nEnt = replay.entities.length;
    const tracks = Array.from({ length: nEnt }, () => ({ t: [], x: [], y: [] }));
    const puck = { t: [], x: [], y: [], s: [] };
    const owner = { t: [], idx: [] };
    for (const f of replay.frames) {
      const t = f[0] / 100.0;
      const ownIdx = f[1], ps = f[2], px = f[3], py = f[4], flat = f[5];
      // Preserve explicit -1 (unowned) frames so sampleOwner never invents possession over loose pucks
      owner.t.push(t); owner.idx.push(ownIdx);
      if (ps > 0 && px >= 0 && py >= 0) { puck.t.push(t); puck.x.push(px); puck.y.push(py); puck.s.push(ps); }
      for (let i = 0; i < flat.length; i += 3) {
        const k = tracks[flat[i]];
        if (k) { k.t.push(t); k.x.push(flat[i + 1]); k.y.push(flat[i + 2]); }
      }
    }
    const dur = replay.frames.length ? replay.frames[replay.frames.length - 1][0] / 100.0 : (replay.videoDuration || 0);
    return { tracks, puck, owner, dur };
  }

  function sampleTrack(tr, t) {
    const ts = tr.t, n = ts.length;
    if (!n) return null;
    if (t <= ts[0]) return ts[0] - t <= MAX_GAP_S ? [tr.x[0], tr.y[0], tr.s ? tr.s[0] : 0] : null;
    if (t >= ts[n - 1]) return t - ts[n - 1] <= MAX_GAP_S ? [tr.x[n - 1], tr.y[n - 1], tr.s ? tr.s[n - 1] : 0] : null;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (ts[mid] <= t) lo = mid; else hi = mid;
    }
    const span = ts[hi] - ts[lo];
    if (span > 2 * MAX_GAP_S) {
      if (t - ts[lo] <= MAX_GAP_S) return [tr.x[lo], tr.y[lo], tr.s ? tr.s[lo] : 0];
      if (ts[hi] - t <= MAX_GAP_S) return [tr.x[hi], tr.y[hi], tr.s ? tr.s[hi] : 0];
      return null;
    }
    const a = span > 0 ? (t - ts[lo]) / span : 0;
    const st = tr.s ? (a < 0.5 ? tr.s[lo] : tr.s[hi]) : 0;
    return [tr.x[lo] + (tr.x[hi] - tr.x[lo]) * a, tr.y[lo] + (tr.y[hi] - tr.y[lo]) * a, st];
  }

  function sampleOwner(ow, t) {
    const ts = ow.t, n = ts.length;
    if (!n) return -1;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (ts[mid] <= t) lo = mid; else hi = mid;
    }
    const best = Math.abs(ts[lo] - t) <= Math.abs(ts[hi] - t) ? lo : hi;
    return Math.abs(ts[best] - t) <= 0.35 ? ow.idx[best] : -1;
  }

  function create(canvas, options) {
    const opt = Object.assign({
      trails: true, names: true, vectors: false, analysis: true, padX: 12, padY: 14,
    }, options || {});
    const ctx = canvas.getContext('2d');
    const bg = document.createElement('canvas');
    const bgCtx = bg.getContext('2d');
    const logos = {};

    let replay = null, idx = null, meta = {}, time = 0, playing = false, speed = 1.0;
    let cssW = 0, cssH = 0, scale = 1, bgDirty = true, rafId = 0, lastTs = 0;
    let hits = [], selKey = null;
    let onTime = null;
    let loop = null;

    const sx = (x) => opt.padX + x * scale;
    const sy = (y) => opt.padY + y * scale;

    const loadedLogoAbbrevs = {};
    function loadLogos(home, away) {
      for (const [side, ab] of [['home', home], ['away', away]]) {
        if (!ab || loadedLogoAbbrevs[side] === ab) continue;
        loadedLogoAbbrevs[side] = ab;
        const img = new Image();
        img.onload = () => { bgDirty = true; draw(); };
        img.src = `/images/logos/${ab}_light.svg`;
        logos[side] = img;
      }
    }

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      cssW = canvas.clientWidth || 720;
      scale = (cssW - 2 * opt.padX) / L;
      cssH = Math.round(W * scale + 2 * opt.padY);
      canvas.style.height = `${cssH}px`;
      const pw = Math.max(1, Math.round(cssW * dpr));
      const ph = Math.max(1, Math.round(cssH * dpr));
      canvas.width = pw; canvas.height = ph;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      bg.width = pw; bg.height = ph;
      bgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      bgDirty = true;
      draw();
    }

    function paintRink(c) {
      c.clearRect(0, 0, cssW, cssH);
      const l = sx(0), t = sy(0), r = sx(L), b = sy(W), rad = CORNER * scale;
      c.beginPath();
      c.moveTo(l + rad, t); c.lineTo(r - rad, t); c.arcTo(r, t, r, t + rad, rad);
      c.lineTo(r, b - rad); c.arcTo(r, b, r - rad, b, rad);
      c.lineTo(l + rad, b); c.arcTo(l, b, l, b - rad, rad);
      c.lineTo(l, t + rad); c.arcTo(l, t, l + rad, t, rad);
      c.closePath();
      c.fillStyle = '#f8fafc'; c.fill();
      c.strokeStyle = '#94a3b8'; c.lineWidth = 2.5; c.stroke();

      const line = (x1, y1, x2, y2, col, w) => {
        c.beginPath(); c.moveTo(sx(x1), sy(y1)); c.lineTo(sx(x2), sy(y2));
        c.strokeStyle = col; c.lineWidth = w || 2; c.stroke();
      };
      const circle = (x, y, rr, col, w) => {
        c.beginPath(); c.arc(sx(x), sy(y), rr * scale, 0, 2 * Math.PI);
        c.strokeStyle = col; c.lineWidth = w || 1.4; c.stroke();
      };
      const dot = (x, y, rr, col) => {
        c.beginPath(); c.arc(sx(x), sy(y), Math.max(1.8, rr * scale), 0, 2 * Math.PI);
        c.fillStyle = col; c.fill();
      };

      // Creases (6 ft radius = 60 decifeet)
      for (const left of [true, false]) {
        c.fillStyle = 'rgba(96, 165, 250, 0.35)';
        c.beginPath();
        c.arc(sx(left ? GOAL_X : L - GOAL_X), sy(MID_Y), 60 * scale, -Math.PI / 2, Math.PI / 2, !left);
        c.fill();
      }
      // Center red + circle + blue lines
      line(L / 2, 0, L / 2, W, '#dc2626', 2.8);
      circle(L / 2, MID_Y, 150, '#2563eb', 1.5);
      dot(L / 2, MID_Y, 10, '#2563eb');
      line(L / 2 - BLUE_OFF, 0, L / 2 - BLUE_OFF, W, '#1d4ed8', 3);
      line(L / 2 + BLUE_OFF, 0, L / 2 + BLUE_OFF, W, '#1d4ed8', 3);

      // Goal lines
      const off = CORNER - Math.sqrt(CORNER * CORNER - (GOAL_X - CORNER) * (GOAL_X - CORNER));
      line(GOAL_X, off, GOAL_X, W - off, '#dc2626', 1.6);
      line(L - GOAL_X, off, L - GOAL_X, W - off, '#dc2626', 1.6);

      // End-zone faceoff circles (20 ft from goal line, 22 ft off center, 15 ft radius)
      for (const x of [GOAL_X + 200, L - GOAL_X - 200]) {
        for (const y of [MID_Y - 220, MID_Y + 220]) {
          circle(x, y, 150, '#dc2626', 1.2);
          dot(x, y, 10, '#dc2626');
        }
      }
      // Nets
      for (const left of [true, false]) {
        const g = left ? GOAL_X : L - GOAL_X;
        const back = left ? GOAL_X - 36 : L - GOAL_X + 36;
        c.beginPath();
        c.moveTo(sx(g), sy(MID_Y - 30)); c.lineTo(sx(back), sy(MID_Y - 30));
        c.lineTo(sx(back), sy(MID_Y + 30)); c.lineTo(sx(g), sy(MID_Y + 30));
        c.strokeStyle = '#64748b'; c.lineWidth = 2; c.stroke();
      }

      // Subtle defended-end team logos
      const ends = (replay && replay.ends) || {};
      for (const side of ['home', 'away']) {
        const img = logos[side];
        if (!img || !img.complete || !img.naturalWidth || !ends[side]) continue;
        const h = 135 * scale, w = h * img.naturalWidth / img.naturalHeight;
        const cx = ends[side] === 'left' ? 420 : L - 420;
        c.save(); c.globalAlpha = 0.14;
        c.drawImage(img, sx(cx) - w / 2, sy(MID_Y) - h / 2, w, h);
        c.restore();
      }
    }

    function arrow(x1, y1, x2, y2, col, w, dash) {
      const a = Math.atan2(y2 - y1, x2 - x1), head = Math.max(6, 7 * w / 2);
      ctx.save(); ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = w;
      if (dash) ctx.setLineDash(dash);
      ctx.beginPath(); ctx.moveTo(x1, y1);
      ctx.lineTo(x2 - head * 0.6 * Math.cos(a), y2 - head * 0.6 * Math.sin(a));
      ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - head * Math.cos(a - 0.45), y2 - head * Math.sin(a - 0.45));
      ctx.lineTo(x2 - head * Math.cos(a + 0.45), y2 - head * Math.sin(a + 0.45));
      ctx.closePath(); ctx.fill(); ctx.restore();
    }

    function pillTag(text, x, y, col) {
      ctx.save();
      ctx.font = '700 10.5px Inter, system-ui, sans-serif';
      const w = ctx.measureText(text).width + 10, h = 17;
      const tx = Math.max(3, Math.min(cssW - w - 3, x - w / 2));
      const ty = Math.max(3, Math.min(cssH - h - 3, y - h / 2));
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.beginPath(); ctx.roundRect(tx, ty, w, h, 4); ctx.fill();
      ctx.fillStyle = col || '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(text, tx + 5, ty + h / 2 + 0.5); ctx.restore();
    }

    function drawAnatomy() {
      const a = replay && replay.anatomy;
      if (!a || !opt.analysis) return;
      if (a.entry && a.entry.xy && time >= a.entry.t - 0.2) {
        const [x, y] = a.entry.xy;
        ctx.save(); ctx.strokeStyle = '#059669'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(sx(x), sy(y), 9, 0, 2 * Math.PI); ctx.stroke(); ctx.restore();
        if (time < a.entry.t + 2.5) pillTag('zone entry', sx(x), sy(y) - 18, '#6ee7b7');
      }
      if (a.turnover && a.turnover.xy && time >= a.turnover.t - 0.2) {
        const [x, y] = a.turnover.xy;
        ctx.save(); ctx.strokeStyle = '#dc2626'; ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(sx(x) - 7, sy(y) - 7); ctx.lineTo(sx(x) + 7, sy(y) + 7);
        ctx.moveTo(sx(x) + 7, sy(y) - 7); ctx.lineTo(sx(x) - 7, sy(y) + 7);
        ctx.stroke(); ctx.restore();
        if (time < a.turnover.t + 2.5) pillTag('takeaway', sx(x), sy(y) - 18, '#fca5a5');
      }
      for (const p of a.passes || []) {
        if (!p.from || !p.to || time < p.t0 - 0.1) continue;
        const age = Math.max(0, time - p.t1);
        const col = p.rr
          ? `rgba(8, 145, 178, ${age < 2.5 ? 0.95 : 0.45})`
          : `rgba(217, 119, 6, ${age < 2.5 ? 0.92 : 0.42})`;
        arrow(sx(p.from[0]), sy(p.from[1]), sx(p.to[0]), sy(p.to[1]), col, p.rr ? 3 : 2.2, [7, 4]);
        if (p.rr && time >= p.t0 && time <= p.t1 + 2.0) {
          pillTag('Royal Road', (sx(p.from[0]) + sx(p.to[0])) / 2, (sy(p.from[1]) + sy(p.to[1])) / 2 - 12, '#67e8f9');
        }
      }
      const s = a.shot;
      if (s && s.xy && s.net && time >= s.t - 0.08) {
        ctx.save();
        ctx.strokeStyle = s.is_goal ? 'rgba(220, 38, 38, 0.9)' : 'rgba(37, 99, 235, 0.85)';
        ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.moveTo(sx(s.xy[0]), sy(s.xy[1])); ctx.lineTo(sx(s.net[0]), sy(s.net[1])); ctx.stroke();
        ctx.restore();
        if (s.dist_ft != null) {
          const lbl = `${Math.round(s.dist_ft)} ft${s.ot ? ' · 1T' : ''}`;
          pillTag(lbl, (sx(s.xy[0]) + sx(s.net[0])) / 2, (sy(s.xy[1]) + sy(s.net[1])) / 2 - 12, s.is_goal ? '#fca5a5' : '#bfdbfe');
        }
      }
    }

    function drawCard(players, puckPos) {
      const sel = players.find((p) => p.e.k === selKey);
      if (!sel) return;
      const e = sel.e;
      // Instant speed (mph) using actual clamped time window so clip edges don't under-report by 50%
      const tr = idx.tracks[sel.i];
      const tA = Math.max(tr.t[0], time - 0.2);
      const tB = Math.min(tr.t[tr.t.length - 1], time + 0.2);
      const a = sampleTrack(tr, tA);
      const b = sampleTrack(tr, tB);
      let mph = null;
      if (a && b && tB - tA >= 0.08) {
        const ftPerSec = Math.hypot(b[0] - a[0], b[1] - a[1]) / 10.0 / (tB - tA);
        mph = (ftPerSec * 0.6818).toFixed(1);
      }
      let nearOpp = null;
      for (const q of players) {
        if (q.e.s === e.s || q.e.g) continue;
        const d = Math.hypot(q.p[0] - sel.p[0], q.p[1] - sel.p[1]) / 10.0;
        if (nearOpp === null || d < nearOpp) nearOpp = d;
      }
      const puckDist = puckPos ? (Math.hypot(puckPos[0] - sel.p[0], puckPos[1] - sel.p[1]) / 10.0).toFixed(1) : null;

      const lines = [
        `${e.n || 'Player'} ${e.num != null ? '#' + e.num : ''} (${e.pos || (e.g ? 'G' : '')})`,
        [mph ? `${mph} mph` : null, puckDist ? `Puck ${puckDist} ft` : null, nearOpp != null ? `Opp ${nearOpp.toFixed(1)} ft` : null].filter(Boolean).join(' · '),
      ];
      if (e.line) {
        if (e.line.sa != null) lines.push(`Game: ${e.line.sv}/${e.line.sa} SV · TOI ${e.line.toi || ''}`);
        else lines.push(`Game: ${e.line.g}G ${e.line.a}A · ${e.line.sog} SOG · TOI ${e.line.toi || ''}`);
      }
      ctx.save();
      ctx.font = '600 11.5px Inter, system-ui, sans-serif';
      const bw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 20;
      const bh = lines.length * 16 + 14;
      const bx = 14, by = 14;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.6)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 7); ctx.fill(); ctx.stroke();
      lines.forEach((txt, i) => {
        ctx.fillStyle = i === 0 ? '#ffffff' : (i === 1 ? '#67e8f9' : '#cbd5e1');
        ctx.font = i === 0 ? '700 12px Inter, system-ui, sans-serif' : '500 11px Inter, system-ui, sans-serif';
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.fillText(txt, bx + 10, by + 8 + i * 16);
      });
      ctx.restore();
    }

    function draw() {
      if (!cssW) return;
      if (bgDirty) { paintRink(bgCtx); bgDirty = false; }
      ctx.clearRect(0, 0, cssW, cssH);
      ctx.drawImage(bg, 0, 0, cssW, cssH);
      hits = [];
      if (!replay || !idx) return;

      drawAnatomy();
      const R = Math.max(8, Math.min(14, cssW * 0.0155));
      const font = Math.max(8.5, Math.round(R * 0.96));
      const ownerIdx = sampleOwner(idx.owner, time);
      const colors = meta.colors || { home: '#b91c1c', away: '#1d4ed8' };
      const hlSet = new Set(replay.hl || []);

      const players = [];
      replay.entities.forEach((e, i) => {
        const p = sampleTrack(idx.tracks[i], time);
        if (p) players.push({ e, i, p });
      });

      // 1. Trails
      if (opt.trails) {
        const steps = Math.round(TRAIL_S / TRAIL_STEP);
        for (const q of players) {
          const col = q.e.s === 'h' ? colors.home : colors.away;
          for (let k = steps; k >= 1; k--) {
            const tp = sampleTrack(idx.tracks[q.i], time - k * TRAIL_STEP);
            if (!tp) continue;
            const f = 1 - k / (steps + 1);
            ctx.beginPath();
            ctx.arc(sx(tp[0]), sy(tp[1]), R * 0.85 * f, 0, 2 * Math.PI);
            ctx.fillStyle = rgba(col, 0.04 + 0.16 * f);
            ctx.fill();
          }
        }
      }

      // 2. Skaters & Goalies
      for (const q of players) {
        const e = q.e, x = sx(q.p[0]), y = sy(q.p[1]);
        const isHome = e.s === 'h';
        const col = isHome ? colors.home : colors.away;

        // Live puck-carrier cyan halo
        if (q.i === ownerIdx) {
          ctx.save();
          ctx.beginPath(); ctx.arc(x, y, R + 5.5, 0, 2 * Math.PI);
          ctx.fillStyle = 'rgba(34, 211, 238, 0.24)'; ctx.fill();
          ctx.strokeStyle = '#06b6d4'; ctx.lineWidth = 2.4; ctx.stroke();
          ctx.restore();
        }

        // Key-play highlighted actor ring
        if (e.pid != null && hlSet.has(e.pid)) {
          ctx.save();
          ctx.beginPath(); ctx.arc(x, y, R + 3, 0, 2 * Math.PI);
          ctx.strokeStyle = '#16a34a'; ctx.lineWidth = 2.4; ctx.stroke();
          ctx.restore();
        }

        ctx.beginPath(); ctx.arc(x, y, R, 0, 2 * Math.PI);
        ctx.fillStyle = isHome ? col : '#ffffff';
        ctx.fill();
        ctx.strokeStyle = isHome ? 'rgba(255,255,255,0.85)' : col;
        ctx.lineWidth = 2.2; ctx.stroke();

        if (e.num != null) {
          ctx.fillStyle = isHome ? '#ffffff' : col;
          ctx.font = `800 ${font}px Inter, system-ui, sans-serif`;
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(String(e.num), x, y + 0.5);
        }

        if (opt.vectors) {
          const tr = idx.tracks[q.i];
          const tA = Math.max(tr.t[0], time - 0.15);
          const tB = Math.min(tr.t[tr.t.length - 1], time + 0.15);
          const a = sampleTrack(tr, tA);
          const b = sampleTrack(tr, tB);
          if (a && b && tB - tA >= 0.06) {
            const vx = (b[0] - a[0]) / (tB - tA), vy = (b[1] - a[1]) / (tB - tA);
            const sp = Math.hypot(vx, vy);
            if (sp > 30) {
              const ang = Math.atan2(vy, vx), len = sp * 0.35 * scale;
              arrow(x + R * Math.cos(ang), y + R * Math.sin(ang), x + (R + len) * Math.cos(ang), y + (R + len) * Math.sin(ang), '#f59e0b', 2.2);
            }
          }
        }

        const showName = opt.names || q.i === ownerIdx || (e.pid != null && hlSet.has(e.pid));
        if (showName && e.n) {
          const short = String(e.n).replace(/^(?:[A-Z]\.\s*)+/, '');
          const nameFont = cssW < 460 ? Math.max(7.2, font - 2.2) : Math.max(8.5, font - 1.5);
          ctx.font = `600 ${nameFont}px Inter, system-ui, sans-serif`;
          ctx.textAlign = 'center';
          const tw = ctx.measureText(short).width;
          const clampedX = Math.max(opt.padX + tw / 2 + 2, Math.min(cssW - opt.padX - tw / 2 - 2, x));
          const above = (y + R + nameFont + 4 > cssH - opt.padY);
          ctx.textBaseline = above ? 'bottom' : 'top';
          const ny = above ? (y - R - 2) : (y + R + 2);
          ctx.lineWidth = 2.6; ctx.strokeStyle = 'rgba(255,255,255,0.92)';
          ctx.strokeText(short, clampedX, ny);
          ctx.fillStyle = '#0f172a';
          ctx.fillText(short, clampedX, ny);
        }

        if (selKey === e.k) {
          ctx.save(); ctx.beginPath(); ctx.arc(x, y, R + 7, 0, 2 * Math.PI);
          ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2.4; ctx.setLineDash([4, 3]); ctx.stroke(); ctx.restore();
        }
        hits.push({ x, y, r: R + 5, e });
      }

      // 3. Puck (distinct tracked / coasted / inferred states)
      const pp = sampleTrack(idx.puck, time);
      if (pp) {
        const px = sx(pp[0]), py = sy(pp[1]), st = pp[2], pr = Math.max(4, R * 0.44);
        ctx.save();
        ctx.beginPath(); ctx.arc(px, py, pr, 0, 2 * Math.PI);
        if (st === 3) {
          // Inferred puck: cyan dashed halo
          ctx.fillStyle = 'rgba(6, 182, 212, 0.35)'; ctx.fill();
          ctx.strokeStyle = '#0891b2'; ctx.lineWidth = 2; ctx.setLineDash([3, 2]); ctx.stroke();
        } else if (st === 2) {
          // Coasted puck: dark fill with amber ring
          ctx.fillStyle = '#111827'; ctx.fill();
          ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2; ctx.stroke();
        } else {
          // Tracked puck: crisp solid black with white rim
          ctx.fillStyle = '#020617'; ctx.fill();
          ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.6; ctx.stroke();
        }
        ctx.restore();
      }

      if (selKey) drawCard(players, pp);
    }

    function step(ts) {
      if (!playing) return;
      if (lastTs) {
        const dt = Math.min(0.1, (ts - lastTs) / 1000) * speed;
        // A synced recording is the clock, including while it is buffering.
        const external = opt.readClock?.();
        time = Number.isFinite(external) ? Math.max(0, external) : time + dt;
        if ((loop && (time < loop.start - .05 || time >= loop.end)) || (idx && time >= idx.dur)) {
          time = loop ? loop.start : 0;
          opt.seekClock?.(time);
        }
        draw();
        if (onTime) onTime(time, idx ? idx.dur : 0);
      }
      lastTs = ts;
      rafId = requestAnimationFrame(step);
    }

    canvas.addEventListener('click', (ev) => {
      const rect = canvas.getBoundingClientRect();
      const mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
      let hit = null, best = Infinity;
      for (const h of hits) {
        const d = Math.hypot(h.x - mx, h.y - my);
        if (d <= h.r && d < best) { best = d; hit = h; }
      }
      selKey = hit ? (selKey === hit.e.k ? null : hit.e.k) : null;
      draw();
    });

    function exportPng(filename, titleText) {
      const out = document.createElement('canvas');
      const k = Math.max(0.6, canvas.width / 1200);
      const padTop = Math.round(62 * k), padBot = Math.round(44 * k), padX = Math.round(24 * k);
      out.width = canvas.width;
      out.height = canvas.height + padTop + padBot;
      const c = out.getContext('2d');
      c.fillStyle = '#0f172a'; c.fillRect(0, 0, out.width, out.height);
      c.fillStyle = '#f8fafc'; c.font = `700 ${Math.round(26 * k)}px Inter, system-ui, sans-serif`;
      c.fillText(titleText || 'DeepHockeyVision 2D Replay', padX, Math.round(42 * k), out.width - padX * 2);
      c.drawImage(canvas, 0, padTop);
      c.fillStyle = '#94a3b8'; c.font = `500 ${Math.round(18 * k)}px Inter, system-ui, sans-serif`;
      c.fillText('www.deephockey.com · DeepHockeyVision Optical Tracking (CC BY 4.0)', padX, out.height - Math.round(14 * k), out.width - padX * 2);
      const a = document.createElement('a');
      a.download = filename || 'deephockey-replay.png';
      a.href = out.toDataURL('image/png');
      a.click();
    }

    window.addEventListener('resize', resize);

    return {
      load(rep, m) {
        loop = null;
        replay = rep;
        meta = m || {};
        idx = rep ? indexReplay(rep) : null;
        time = 0; lastTs = 0; selKey = null; bgDirty = true;
        if (meta.homeAbbrev || meta.awayAbbrev) loadLogos(meta.homeAbbrev, meta.awayAbbrev);
        resize();
        if (onTime) onTime(0, idx ? idx.dur : 0);
      },
      setLoop(range) { loop = range; },
      setTime(t) {
        time = Math.max(0, Math.min(idx ? idx.dur : 0, t));
        draw();
        if (onTime) onTime(time, idx ? idx.dur : 0);
      },
      play() {
        if (playing) return;
        playing = true; lastTs = 0;
        rafId = requestAnimationFrame(step);
      },
      pause() {
        playing = false;
        if (rafId) cancelAnimationFrame(rafId);
      },
      isPlaying: () => playing,
      setSpeed(s) { speed = Number(s) || 1; },
      setOption(k, v) { opt[k] = v; draw(); },
      onTime(fn) { onTime = fn; },
      getDuration: () => (idx ? idx.dur : 0),
      getTime: () => time,
      resize,
      exportPng,
    };
  }

  // Reusable 200x85 ft NHL tactical rink renderer (home attacks +X right, away attacks -X left)
  function drawRink(ctx, cssW, cssH, opts) {
    const o = opts || {};
    const homeAb = o.homeAbbrev || 'HOME';
    const awayAb = o.awayAbbrev || 'OPP';
    const padX = cssW < 520 ? 6 : 14;
    const padY = cssW < 520 ? 22 : 26;
    const padB = 12;
    const scale = Math.min((cssW - 2 * padX) / 200, (cssH - padY - padB) / 85);
    const offX = (cssW - 200 * scale) / 2;
    const offY = padY + ((cssH - padY - padB) - 85 * scale) / 2;

    const sx = (xFt) => offX + (xFt + 100) * scale;
    const sy = (yFt) => offY + (42.5 - yFt) * scale;

    function rinkPath() {
      const l = sx(-100), t = sy(42.5), r = sx(100), b = sy(-42.5), rad = 28 * scale;
      ctx.beginPath();
      ctx.moveTo(l + rad, t); ctx.lineTo(r - rad, t); ctx.arcTo(r, t, r, t + rad, rad);
      ctx.lineTo(r, b - rad); ctx.arcTo(r, b, r - rad, b, rad);
      ctx.lineTo(l + rad, b); ctx.arcTo(l, b, l, b - rad, rad);
      ctx.lineTo(l, t + rad); ctx.arcTo(l, t, l + rad, t, rad);
      ctx.closePath();
    }

    ctx.clearRect(0, 0, cssW, cssH);
    ctx.font = '700 11px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText(`← ${awayAb} attacks left`, offX + 4, 5);
    ctx.textAlign = 'right';
    ctx.fillText(`${homeAb} attacks right →`, offX + 200 * scale - 4, 5);

    rinkPath();
    ctx.fillStyle = '#f8fafc'; ctx.fill();
    ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 2; ctx.stroke();

    const line = (x1, y1, x2, y2, col, w) => {
      ctx.beginPath(); ctx.moveTo(sx(x1), sy(y1)); ctx.lineTo(sx(x2), sy(y2));
      ctx.strokeStyle = col; ctx.lineWidth = w || 1.5; ctx.stroke();
    };
    const circle = (x, y, rr, col, w) => {
      ctx.beginPath(); ctx.arc(sx(x), sy(y), rr * scale, 0, 2 * Math.PI);
      ctx.strokeStyle = col; ctx.lineWidth = w || 1.2; ctx.stroke();
    };

    for (const left of [true, false]) {
      ctx.fillStyle = 'rgba(96, 165, 250, 0.32)';
      ctx.beginPath();
      ctx.arc(sx(left ? -89 : 89), sy(0), 6 * scale, -Math.PI / 2, Math.PI / 2, !left);
      ctx.fill();
    }
    line(0, -42.5, 0, 42.5, 'rgba(220,38,38,0.65)', 2);
    circle(0, 0, 15, 'rgba(37,99,235,0.55)', 1.3);
    line(-25, -42.5, -25, 42.5, 'rgba(29,78,216,0.72)', 2.6);
    line(25, -42.5, 25, 42.5, 'rgba(29,78,216,0.72)', 2.6);
    const goalOff = 28 - Math.sqrt(28 * 28 - (11 - 28) * (11 - 28));
    line(-89, -(42.5 - goalOff), -89, 42.5 - goalOff, 'rgba(220,38,38,0.55)', 1.4);
    line(89, -(42.5 - goalOff), 89, 42.5 - goalOff, 'rgba(220,38,38,0.55)', 1.4);
    for (const x of [-69, 69]) for (const y of [-22, 22]) circle(x, y, 15, 'rgba(220,38,38,0.45)', 1);
    ctx.save(); ctx.setLineDash([4, 4]);
    line(-89, 0, -25, 0, 'rgba(8, 145, 178, 0.35)', 1.2);
    line(25, 0, 89, 0, 'rgba(8, 145, 178, 0.35)', 1.2);
    ctx.restore();

    const toPx = (xFt, yFt) => [sx(xFt), sy(yFt)];
    toPx.clipRink = () => { rinkPath(); ctx.clip(); };
    return toPx;
  }

  // Full segments can span several minutes. Keep the original jump point
  // independent of the thumb position so Replay always returns to the play.
  function bindTransport(player, prefix, syncVideo) {
    const play = document.getElementById(prefix + '-play');
    const scrub = document.getElementById(prefix + '-scrub');
    const bar = document.createElement('div');
    bar.className = 'gp-transport';
    play.before(bar);
    bar.append(play);
    let start = 0, range = null;
    function button(name, label, title, handler) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = prefix + '-' + name;
      btn.className = 'gp-btn gp-btn-ghost';
      btn.textContent = label;
      btn.title = title;
      btn.setAttribute('aria-label', title);
      btn.addEventListener('click', handler);
      bar.append(btn);
      return btn;
    }
    function setLoop(next) {
      range = next;
      player.setLoop(next);
      if (loopBtn) loopBtn.setAttribute('aria-pressed', String(!!next));
    }
    function seek(t) {
      if (range && (t < range.start || t >= range.end)) setLoop(null);
      player.setTime(t);
      syncVideo?.(player.getTime());
    }
    function replay() {
      seek(start);
      if (!player.isPlaying()) play.click();
    }
    button('replay', 'Replay', 'Replay from the original start', replay);
    button('back', '−1s', 'Back one second', () => seek(player.getTime() - 1));
    button('ahead', '+1s', 'Forward one second', () => seek(player.getTime() + 1));
    const loopBtn = prefix === 'fr' ? button('loop', 'Loop', 'Repeat up to 10 seconds from the original start', () => {
      if (range) return setLoop(null);
      setLoop({start, end: Math.min(start + 10, player.getDuration())});
      replay();
    }) : null;
    scrub.addEventListener('input', () => seek(Number(scrub.value) / 1000 * player.getDuration()));
    return function reset(origin = 0, ready = false, repeatPlay = false) {
      start = origin;
      const loopable = loopBtn && ready && player.getDuration() > start;
      setLoop(loopable && repeatPlay ? {start, end: Math.min(start + 10, player.getDuration())} : null);
      for (const btn of bar.children) btn.disabled = !ready;
      scrub.disabled = !ready;
      if (loopBtn) loopBtn.disabled = !loopable;
    };
  }
  return { create, drawRink, teamColors, TEAM_COLORS, bindTransport };
})();
