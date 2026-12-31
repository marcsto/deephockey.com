/* DeepHockey Layer 2: Whole-Game Interactive Tactical Rink Maps.
 *
 * Three switchable spatial views on a unified 200x85 ft rink (Home attacks +X right,
 * Away attacks -X left):
 *  1. shots       — Shots sized by Vision xG + Pre-Shot Pass vectors (Royal Road / 1T)
 *  2. transitions — Blue-Line Entries (Carry/Pass/Dump) & Exits (Controlled/Chipped/Failed)
 *  3. possession  — Team or Individual Skater Puck-Possession Density & Passing Map
 *
 * Clicking any shot, entry, exit, or pass invokes onJump(segment, videoTime, label, eventId)
 * to launch Layer 3 Full-Game 2D Replay at that exact instant.
 */
'use strict';

window.DHTacticalMaps = (() => {
  const L = 200, W = 85; // feet (-100..100, -42.5..42.5)
  const GOAL_X = 89, BLUE_X = 25, CORNER = 28;

  function create(canvas, captionEl, data, colors, onJump) {
    const ctx = canvas.getContext('2d');
    const state = { mode: 'shots', team: 'both', player: 'all', period: 'all', allPasses: false };
    const rosterById = {};
    for (const p of (data.roster && data.roster.players) || []) {
      if (p.player_id != null) rosterById[String(p.player_id)] = p;
    }
    const homeAb = data.game.teams.home.abbrev;
    const awayAb = data.game.teams.away.abbrev;

    let cssW = 0, cssH = 0, scale = 1, padX = 14, padY = 26;
    let hits = [];
    let hovered = null;

    const sx = (xFt) => padX + (xFt + 100) * scale;
    const sy = (yFt) => padY + (42.5 - yFt) * scale;

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      cssW = canvas.clientWidth || 860;
      padX = cssW < 520 ? 6 : 14;
      padY = cssW < 520 ? 22 : 26;
      scale = (cssW - 2 * padX) / L;
      cssH = Math.round(W * scale + padY + 14);
      canvas.style.height = `${cssH}px`;
      canvas.width = Math.max(1, Math.round(cssW * dpr));
      canvas.height = Math.max(1, Math.round(cssH * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw();
    }

    function rinkPath() {
      const l = sx(-100), t = sy(42.5), r = sx(100), b = sy(-42.5), rad = CORNER * scale;
      ctx.beginPath();
      ctx.moveTo(l + rad, t); ctx.lineTo(r - rad, t); ctx.arcTo(r, t, r, t + rad, rad);
      ctx.lineTo(r, b - rad); ctx.arcTo(r, b, r - rad, b, rad);
      ctx.lineTo(l + rad, b); ctx.arcTo(l, b, l, b - rad, rad);
      ctx.lineTo(l, t + rad); ctx.arcTo(l, t, l + rad, t, rad);
      ctx.closePath();
    }

    function drawRinkBase() {
      ctx.clearRect(0, 0, cssW, cssH);
      // Attack direction header labels
      ctx.font = '700 11px Inter, system-ui, sans-serif';
      ctx.fillStyle = '#94a3b8';
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText(`← ${awayAb} attacks left`, padX + 4, 6);
      ctx.textAlign = 'right';
      ctx.fillText(`${homeAb} attacks right →`, cssW - padX - 4, 6);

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

      // Creases
      for (const left of [true, false]) {
        ctx.fillStyle = 'rgba(96, 165, 250, 0.32)';
        ctx.beginPath();
        ctx.arc(sx(left ? -GOAL_X : GOAL_X), sy(0), 6 * scale, -Math.PI / 2, Math.PI / 2, !left);
        ctx.fill();
      }
      line(0, -42.5, 0, 42.5, 'rgba(220,38,38,0.65)', 2);
      circle(0, 0, 15, 'rgba(37,99,235,0.55)', 1.3);
      line(-BLUE_X, -42.5, -BLUE_X, 42.5, 'rgba(29,78,216,0.72)', 2.6);
      line(BLUE_X, -42.5, BLUE_X, 42.5, 'rgba(29,78,216,0.72)', 2.6);
      const off = CORNER - Math.sqrt(CORNER * CORNER - (11 - CORNER) * (11 - CORNER));
      line(-GOAL_X, -(42.5 - off), -GOAL_X, 42.5 - off, 'rgba(220,38,38,0.55)', 1.4);
      line(GOAL_X, -(42.5 - off), GOAL_X, 42.5 - off, 'rgba(220,38,38,0.55)', 1.4);
      for (const x of [-69, 69]) for (const y of [-22, 22]) circle(x, y, 15, 'rgba(220,38,38,0.45)', 1);
      // Royal Road dotted center line in both offensive zones
      ctx.save(); ctx.setLineDash([4, 4]);
      line(-GOAL_X, 0, -BLUE_X, 0, 'rgba(8, 145, 178, 0.35)', 1.2);
      line(BLUE_X, 0, GOAL_X, 0, 'rgba(8, 145, 178, 0.35)', 1.2);
      ctx.restore();
    }

    function drawArrow(x1, y1, x2, y2, col, w, trimEnd) {
      const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
      if (len < 4) return;
      const a = Math.atan2(dy, dx);
      const shrink = Math.min(trimEnd || 0, len * 0.4);
      const ex = x2 - shrink * Math.cos(a), ey = y2 - shrink * Math.sin(a);
      const head = Math.max(6, Math.min(9.5, 5.5 + w * 1.4));
      ctx.save(); ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(x1, y1);
      ctx.lineTo(ex - head * 0.65 * Math.cos(a), ey - head * 0.65 * Math.sin(a)); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(ex, ey);
      ctx.lineTo(ex - head * Math.cos(a - 0.45), ey - head * Math.sin(a - 0.45));
      ctx.lineTo(ex - head * Math.cos(a + 0.45), ey - head * Math.sin(a + 0.45));
      ctx.closePath(); ctx.fill(); ctx.restore();
    }

    function passFilter(item) {
      if (state.team !== 'both' && item.s !== state.team) return false;
      if (state.period !== 'all' && String(item.p) !== state.period) return false;
      if (state.player !== 'all') {
        const pid = String(state.player);
        const match = String(item.pid || '') === pid || String(item.ppid || '') === pid || String(item.rid || '') === pid;
        if (!match) return false;
      }
      return true;
    }

    function nameOf(pid) {
      const r = rosterById[String(pid)];
      return r ? r.name : '';
    }

    function drawShots() {
      const shots = ((data.tactical_maps && data.tactical_maps.shots) || [])
        .filter(sh=>passFilter(sh) && (!state.five || sh.five) &&
          (!state.setups || (sh.pass && (state.player==='all' || String(sh.ppid)===state.player))))
        .map(sh=>state.nhl && sh.conflict ? {...sh,x:sh.conflict[0],y:sh.conflict[1]} : sh);
      const source = document.getElementById('shot-source');
      const differences = ['away','home'].map(side=>{
        const net = data.tactical_maps.shots.filter(x=>x.s===side[0] && ['S','G'].includes(x.t)).length;
        const box = data.box_team[side].sog;
        return net===box ? '' : data.game.teams[side].abbrev+' full game · '+net+' on goal in play-by-play, '+box+' in the box score.';
      }).filter(Boolean).join(' ');
      const disputed = shots.filter(x=>x.conflict).length;
      if (source) source.textContent = `NHL play-by-play · ${shots.filter(x=>x.t==='S'||x.t==='G').length} on goal · ${disputed} ${disputed===1?'location differs':'locations differ'} by over 25 ft. ${disputed?'Dashed rings mark these shots. Switching locations leaves xG unchanged.':''} ${differences}`;
      let nPass = 0, nShownPass = 0, nRR = 0, nGoals = 0;
      const mScale = Math.max(0.58, Math.min(1.0, cssW / 680));
      const showAllPasses = Boolean(state.setups || state.allPasses || state.player !== 'all');

      // Pass vectors first: default shows goals, Royal Road, and high-danger (xG >= 0.12) to keep the rink readable
      for (const sh of shots) {
        if (sh.pass && sh.px != null && sh.py != null) {
          nPass++;
          if (sh.rr) nRR++;
          const isKeyPass = sh.t === 'G' || sh.rr || (sh.vxg || 0) >= 0.12;
          if (!showAllPasses && !isKeyPass) continue;
          nShownPass++;
          const r = Math.max(3.2, Math.min(13, (3.6 + Math.sqrt(sh.vxg || 0.02) * 13) * mScale));
          const col = sh.rr ? 'rgba(8, 145, 178, 0.88)' : (sh.t === 'G' ? 'rgba(217, 119, 6, 0.85)' : 'rgba(217, 119, 6, 0.55)');
          if (sh.rx != null && sh.ry != null && Math.hypot(sh.x - sh.rx, sh.y - sh.ry) > 4.0) {
            drawArrow(sx(sh.px), sy(sh.py), sx(sh.rx), sy(sh.ry), col, sh.rr ? 2.2 * mScale : 1.4 * mScale, 2);
            ctx.save();
            ctx.strokeStyle = col; ctx.lineWidth = 1.2 * mScale; ctx.setLineDash([4, 3]);
            ctx.beginPath(); ctx.moveTo(sx(sh.rx), sy(sh.ry)); ctx.lineTo(sx(sh.x), sy(sh.y)); ctx.stroke();
            ctx.restore();
          } else {
            drawArrow(sx(sh.px), sy(sh.py), sx(sh.x), sy(sh.y), col, sh.rr ? 2.2 * mScale : 1.4 * mScale, r + 2);
          }
        }
      }

      for (const sh of shots) {
        const x = sx(sh.x), y = sy(sh.y);
        const col = sh.s === 'h' ? colors.home : colors.away;
        const r = Math.max(3.2, Math.min(13, (3.6 + Math.sqrt(sh.vxg || 0.02) * 13) * mScale));
        ctx.save();
        if (sh.t === 'G') {
          nGoals++;
          ctx.beginPath(); ctx.arc(x, y, r + 2 * mScale, 0, 2 * Math.PI);
          ctx.fillStyle = '#16a34a'; ctx.fill();
          ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; ctx.stroke();
        } else if (sh.t === 'S') {
          ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI);
          ctx.fillStyle = col; ctx.globalAlpha = 0.82; ctx.fill();
          ctx.globalAlpha = 1; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.2; ctx.stroke();
        } else if (sh.t === 'M') {
          ctx.beginPath(); ctx.arc(x, y, r * 0.85, 0, 2 * Math.PI);
          ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fill();
          ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.stroke();
        } else {
          // Blocked shot: small X
          const d = 3.2 * mScale;
          ctx.strokeStyle = 'rgba(100,116,139,0.75)'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(x - d, y - d); ctx.lineTo(x + d, y + d);
          ctx.moveTo(x + d, y - d); ctx.lineTo(x - d, y + d); ctx.stroke();
        }
        if (sh.conflict) {
          ctx.strokeStyle='#be123c';
          ctx.lineWidth=1.5;
          ctx.setLineDash([3,2]);
          ctx.beginPath(); ctx.arc(x,y,r+4,0,Math.PI*2); ctx.stroke();
        }
        ctx.restore();
        const who = nameOf(sh.pid) || (sh.s === 'h' ? homeAb : awayAb);
        const pwho = sh.ppid ? nameOf(sh.ppid) : '';
        const lbl = `${who} · ${sh.t === 'G' ? 'GOAL' : sh.t === 'S' ? 'Save' : sh.t === 'M' ? 'Miss' : 'Block'} · ${sh.seg==null || sh.vt==null ? 'PBP xG' : 'Vision xG'} ${(sh.vxg || 0).toFixed(2)}${pwho ? ` (pass: ${pwho})` : ''}${sh.rr ? ' · Royal Road' : ''}${sh.ot ? ' · Fast release' : ''}${sh.conflict?' · Location disputed':''}`;
        hits.push({ x, y, r: r + 5, seg: sh.seg, vt: sh.vt, eid: sh.eid, label: lbl, kind: 'shot' });
      }
      const passNote = showAllPasses
        ? `<strong>${nPass}</strong> with pre-shot pass`
        : `<strong>${nShownPass}/${nPass}</strong> key pass arrows (Goals, Royal Road &amp; xG ≥0.12)`;
      captionEl.innerHTML = `<span><strong>${shots.length}</strong> shot attempts (${nGoals} goals · ${passNote} · <strong>${nRR}</strong> Royal Road)</span><span>Green = Goal · Filled = Save · Ring = Miss · × = Block · Cyan arrow = Royal Road</span>`;
    }

    function drawTransitions() {
      const trs = ((data.tactical_maps && data.tactical_maps.transitions) || []).filter(passFilter);
      const mScale = Math.max(0.62, Math.min(1.0, cssW / 680));
      let nEnt = 0, nCtrlEnt = 0, nEx = 0, nCtrlEx = 0, nUnk = 0;
      for (let idx = 0; idx < trs.length; idx++) {
        const tr = trs[idx];
        const k = String(tr.k || '').toUpperCase();
        const isEnt = tr.et === 'en';
        const attSign = tr.s === 'h' ? 1 : -1;
        const jitter = ((idx % 5) - 2) * 0.65;
        const xOff = 2.6 * attSign + jitter;
        const yClamped = Math.max(-39.5, Math.min(39.5, tr.y));
        const x = sx(tr.x + xOff), y = sy(yClamped);
        let col = '#94a3b8';
        let kindTxt = 'Unclassified';
        if (isEnt) {
          nEnt++;
          if (k === 'C' || k === 'CARRY' || k === 'CARRIED') { col = '#10b981'; nCtrlEnt++; kindTxt = 'Carry Entry'; }
          else if (k === 'P' || k === 'PASS' || k === 'PASS_IN') { col = '#06b6d4'; nCtrlEnt++; kindTxt = 'Pass Entry'; }
          else if (k === 'D' || k === 'DUMP' || k === 'DUMP_IN') { col = '#f59e0b'; kindTxt = 'Dump-In'; }
          else { col = '#94a3b8'; nUnk++; kindTxt = 'Unclassified Entry'; }
        } else {
          nEx++;
          if (k === 'CARRY' || k === 'FWD_KEPT') { col = '#3b82f6'; nCtrlEx++; kindTxt = 'Controlled Exit'; }
          else if (k === 'FWD_LOST' || k === 'FWD_CHIP_DEEP') { col = '#ef4444'; kindTxt = 'Surrendered / Chip Exit'; }
          else { col = '#94a3b8'; nUnk++; kindTxt = 'Unclassified Exit'; }
        }
        ctx.save();
        ctx.fillStyle = col;
        ctx.globalAlpha = 0.84;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        if (isEnt) {
          ctx.beginPath(); ctx.arc(x, y, 4.4 * mScale, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
        } else {
          const sz = 7.0 * mScale;
          ctx.beginPath(); ctx.rect(x - sz / 2, y - sz / 2, sz, sz); ctx.fill(); ctx.stroke();
        }
        ctx.restore();
        const who = nameOf(tr.pid) || (tr.s === 'h' ? homeAb : awayAb);
        hits.push({ x, y, r: 9, seg: tr.seg, vt: tr.vt, label: `${who} · ${kindTxt} (P${tr.p})`, kind: 'transition' });
      }
      const totMeta = (data.tactical_maps && data.tactical_maps.transitions_total) || null;
      const covNote = (totMeta && state.team === 'both' && state.period === 'all' && state.player === 'all')
        ? ` (${nEnt}/${totMeta.entries} entries & ${nEx}/${totMeta.exits} exits with XY)` : '';
      captionEl.innerHTML = `<span><strong>${nEnt}</strong> mapped entries (${nCtrlEnt} ctrl) · <strong>${nEx}</strong> mapped exits (${nCtrlEx} ctrl)${covNote}</span><span>● Entries: Green = Carry · Cyan = Pass · Amber = Dump &nbsp;|&nbsp; ■ Exits: Blue = Ctrl · Red = Surrendered · Gray = Unclassified</span>`;
    }

    function drawPossession() {
      const samples = ((data.tactical_maps && data.tactical_maps.possession_samples) || []).filter((s) => {
        if (state.team !== 'both' && s[0] !== state.team) return false;
        if (state.period !== 'all' && String(s[2]) !== state.period) return false;
        if (state.player !== 'all' && String(s[1]) !== String(state.player)) return false;
        return true;
      });
      // Soft radial heat blobs scaled in rink feet so mobile & desktop density match
      const rad = Math.max(6, (state.player === 'all' ? 5.2 : 6.8) * scale);
      for (const s of samples) {
        const x = sx(s[3]), y = sy(s[4]);
        const col = s[0] === 'h' ? colors.home : colors.away;
        const g = ctx.createRadialGradient(x, y, 1, x, y, rad);
        const [r, gr, b] = [parseInt(col.slice(1, 3), 16), parseInt(col.slice(3, 5), 16), parseInt(col.slice(5, 7), 16)];
        const alpha = state.player === 'all' ? 0.08 : 0.20;
        g.addColorStop(0, `rgba(${r},${gr},${b},${alpha})`);
        g.addColorStop(1, `rgba(${r},${gr},${b},0)`);
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, rad, 0, 2 * Math.PI); ctx.fill();
      }
      // Overlay high-value passes (or all passes involving the selected player)
      const passes = ((data.tactical_maps && data.tactical_maps.passes) || []).filter((p) => {
        if (!passFilter(p)) return false;
        if (state.player === 'all') return p.rr || p.slot || p.ze;
        return true;
      });
      for (const p of passes) {
        const col = p.rr ? 'rgba(8, 145, 178, 0.85)' : (p.slot ? 'rgba(217, 119, 6, 0.72)' : 'rgba(59, 130, 246, 0.45)');
        const x1 = sx(p.ox), y1 = sy(p.oy), x2 = sx(p.dx), y2 = sy(p.dy);
        drawArrow(x1, y1, x2, y2, col, p.rr ? 2.1 : 1.3);
        const tagTxt = p.rr ? (p.cross_depth === 'deep' ? ' · Deep cross' : p.cross_depth === 'high' ? ' · High cross' : ' · Royal Road') : (p.slot ? ' · To Slot' : (p.ze ? ' · Zone Entry' : ''));
        const lbl = `${nameOf(p.pid) || (p.s === 'h' ? homeAb : awayAb)} → ${nameOf(p.rid) || 'teammate'}${tagTxt}`;
        hits.push({ x: (x1 + x2) / 2, y: (y1 + y2) / 2, r: 10, seg: p.seg, vt: p.vt, label: lbl, kind: 'pass' });
      }
      const pName = state.player === 'all' ? 'All Skaters' : (nameOf(state.player) || 'Player');
      const passDesc = state.player === 'all' ? 'key passes (RR/Slot/Entry)' : 'passes involved (made & received)';
      captionEl.innerHTML = `<span><strong>${pName}</strong> · ${samples.length} tracked touches + <strong>${passes.length}</strong> ${passDesc}</span><span>Heat = controlled puck territory · Cyan = Royal Road · Amber = To Slot · Blue = Zone Entry · Click pass for 2D replay</span>`;
    }

    function drawTooltip() {
      if (!hovered) return;
      ctx.save();
      ctx.font = '600 11.5px Inter, system-ui, sans-serif';
      const txt = hovered.label + (hovered.seg != null ? '  (click for 2D replay)' : '');
      const tw = ctx.measureText(txt).width + 16, th = 24;
      const bx = Math.max(8, Math.min(cssW - tw - 8, hovered.x - tw / 2));
      const by = Math.max(28, hovered.y - th - 12);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.65)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.roundRect(bx, by, tw, th, 6); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#f8fafc'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(txt, bx + 8, by + th / 2 + 0.5);
      ctx.restore();
    }

    function draw() {
      if (!cssW) return;
      hits = [];
      drawRinkBase();
      ctx.save();
      rinkPath();
      ctx.clip();
      if (state.mode === 'shots') drawShots();
      else if (state.mode === 'transitions') drawTransitions();
      else drawPossession();
      ctx.restore();
      drawTooltip();
    }

    function pickHit(ev) {
      const rect = canvas.getBoundingClientRect();
      const mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
      let best = null, bd = Infinity;
      for (const h of hits) {
        const d = Math.hypot(h.x - mx, h.y - my);
        if (d <= h.r && d < bd) { bd = d; best = h; }
      }
      return best;
    }

    canvas.addEventListener('mousemove', (ev) => {
      const h = pickHit(ev);
      if (h !== hovered) { hovered = h; canvas.style.cursor = h?.seg != null && h.vt != null ? 'pointer' : 'default'; draw(); }
    });
    canvas.addEventListener('mouseleave', () => { hovered = null; draw(); });
    canvas.addEventListener('click', (ev) => {
      const h = pickHit(ev);
      if (h && h.seg != null && h.vt != null && onJump) {
        onJump(h.seg, Math.max(0, h.vt - 4.0), h.label, h.eid);
      }
    });

    function exportPng(filename) {
      const out = document.createElement('canvas');
      const k = Math.max(0.6, canvas.width / 1200);
      const padTop = Math.round(60 * k), padBot = Math.round(44 * k), padX = Math.round(24 * k);
      out.width = canvas.width;
      out.height = canvas.height + padTop + padBot;
      const c = out.getContext('2d');
      c.fillStyle = '#0f172a'; c.fillRect(0, 0, out.width, out.height);
      const titles = { shots: 'Shot & Pre-Shot Pass Map', transitions: 'Blue-Line Entries & Exits Map', possession: 'Puck Possession & Passing Map' };
      c.fillStyle = '#f8fafc'; c.font = `700 ${Math.round(26 * k)}px Inter, system-ui, sans-serif`;
      c.fillText(`${awayAb} at ${homeAb} · ${titles[state.mode]}`, padX, Math.round(40 * k), out.width - padX * 2);
      c.drawImage(canvas, 0, padTop);
      const contrib = (data.provenance && data.provenance.contributor) || 'DeepHockey';
      c.fillStyle = '#94a3b8'; c.font = `500 ${Math.round(18 * k)}px Inter, system-ui, sans-serif`;
      c.fillText(`www.deephockey.com · DeepHockeyVision Optical Tracking · Processed by ${contrib} (CC BY 4.0)`, padX, out.height - Math.round(14 * k), out.width - padX * 2);
      const a = document.createElement('a');
      a.download = filename || `deephockey-${state.mode}-map.png`;
      a.href = out.toDataURL('image/png');
      a.click();
    }

    window.addEventListener('resize', resize);
    resize();

    return {
      setState(patch) { Object.assign(state, patch); hovered = null; draw(); },
      getState: () => Object.assign({}, state),
      resize,
      exportPng,
    };
  }

  return { create };
})();
