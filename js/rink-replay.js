/* DeepHockey 2D Rink Replay Engine (public, zero dependencies).
 *
 * Coordinate convention: 0..2000 along rink (200 ft in decifeet),
 * 0..850 across rink (85 ft in decifeet), top-left origin.
 *
 * Supports:
 * - Broadcast TV-style Scorebug (logos, live score, period, ticking clock,
 *   attacking arrows, PP/EN/strength badge with countdown, running SOG)
 * - Live carrier & OZ cycle HUD + broadcast lower-third event callouts + goal light
 * - Smooth 60 FPS linear interpolation from 5-15 Hz tracking samples
 * - Puck comet trail + distinct tracked / coasted / inferred puck visuals
 * - Live tactical overlays (Key Play anatomy + Full-Game live passes, Royal Road,
 *   entries, shots, goals, and takeaways)
 * - Coaching spatial overlays: Defensive Box / PK Hull & Shooting/Passing Lanes + Goalie Sightline
 * - Smart Zone Auto-Zoom camera & Flip Rink / Lock Attacking Direction
 * - Click any skater (or lineup chip) for spotlight, nearest-defender gap tether & live telemetry card
 * - Continuous playback (onEnded) + interstitial whistle/period banners
 * - 1-click branded PNG snapshot & client-side WebM video clip export
 */
'use strict';

window.DHRinkReplay = (() => {
  const L = 2000, W = 850, MID_Y = W / 2;
  const GOAL_X = 110, BLUE_OFF = 250, CORNER = 280; // decifeet (11 ft, 25 ft, 28 ft)
  const MAX_GAP_S = 0.45;
  const TRAIL_S = 1.0, TRAIL_STEP = 0.08;
  const PUCK_TRAIL_S = 0.56, PUCK_TRAIL_STEPS = 14;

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

  function perLabel(p) {
    const n = Number(p || 1);
    return n <= 3 ? `P${n}` : (n === 4 ? 'OT' : `${n - 3}OT`);
  }

  function fmtMMSS(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  function decodeSituationCode(code) {
    const s = String(code || '');
    if (!/^\d{4}$/.test(s)) return null;
    return {
      awayG: Number(s[0]),
      awaySk: Number(s[1]),
      homeSk: Number(s[2]),
      homeG: Number(s[3]),
    };
  }

  // Build a lightweight, zero-fetch game-state index from game_data.json
  // Used by BOTH Key Plays Theater and Full-Game Explorer for scorebug, PP, SOG, and live events.
  function buildGameStateIndex(gameData) {
    const game = (gameData && gameData.game) || {};
    const teams = game.teams || {};
    const homeAbbrev = (teams.home && teams.home.abbrev) || 'HOME';
    const awayAbbrev = (teams.away && teams.away.abbrev) || 'AWAY';
    const rawPeriods = (game.periods && game.periods.length ? game.periods : (gameData?.roster?.periods || []))
      .filter((pr) => String(pr.type || pr.period_type || '').toUpperCase() !== 'SO')
      .map((pr) => ({
        num: Number(pr.number ?? pr.period ?? 1),
        type: String(pr.type ?? pr.period_type ?? 'REG'),
        start: Number(pr.start_sec ?? pr.start_game_time_sec ?? 0),
        len: Number(pr.length_sec ?? pr.duration_sec ?? 1200),
        homeDefending: pr.home_defending_side || (pr.home_attacks === '+x' ? 'left' : (pr.home_attacks === '-x' ? 'right' : null)),
      }))
      .sort((a, b) => a.start - b.start);

    const maxGameSec = rawPeriods.length
      ? rawPeriods[rawPeriods.length - 1].start + rawPeriods[rawPeriods.length - 1].len
      : 3600;

    const pbp = ((gameData && gameData.ledgers && gameData.ledgers.pbp) || [])
      .filter((r) => r && Number.isFinite(Number(r.t)))
      .slice()
      .sort((a, b) => Number(a.t) - Number(b.t));

    const goals = pbp.filter((r) => r.type === 'goal');
    const sogs = pbp.filter((r) => r.type === 'shot-on-goal' || r.type === 'goal');
    const penalties = pbp.filter((r) => r.type === 'penalty');

    // Infer penalty windows for PP countdown (truncating 2-min minors on opposing PP goals)
    const rawPenWindows = [];
    for (const pen of penalties) {
      const desc = String(pen.desc || '');
      const m = /\((\d+)\s*min\)/i.exec(desc);
      const mins = m ? Number(m[1]) : 2;
      if (mins >= 10) continue; // Misconducts don't change manpower
      const start = Number(pen.t);
      const dur = mins * 60;
      const penSide = pen.s; // 'h' or 'a' (team taking penalty)
      const ppSide = penSide === 'h' ? 'a' : 'h';
      const isMajor = mins >= 5;
      rawPenWindows.push({ start, end: start + dur, origEnd: start + dur, penSide, ppSide, isMajor, mins, desc });
    }
    // Cancel offsetting simultaneous penalties of equal length
    const penWindows = [];
    const used = new Set();
    for (let i = 0; i < rawPenWindows.length; i++) {
      if (used.has(i)) continue;
      const a = rawPenWindows[i];
      let matchedOpp = -1;
      for (let j = i + 1; j < rawPenWindows.length; j++) {
        if (used.has(j)) continue;
        const b = rawPenWindows[j];
        if (b.penSide !== a.penSide && Math.abs(b.start - a.start) <= 1.5 && b.mins === a.mins) {
          matchedOpp = j; break;
        }
      }
      if (matchedOpp >= 0) {
        used.add(i); used.add(matchedOpp);
        // Simultaneous 2-min penalties can create 4v4; ignore 5-min fights
        if (a.mins === 2) {
          penWindows.push({ start: a.start, end: a.end, ppSide: null, kind: '4v4' });
        }
      } else {
        // Truncate minor penalty on opposing PP goal
        if (!a.isMajor) {
          const ppGoal = goals.find((g) => g.s === a.ppSide && Number(g.t) > a.start + 0.5 && Number(g.t) <= a.end + 0.5);
          if (ppGoal) a.end = Number(ppGoal.t);
        }
        penWindows.push(a);
      }
    }

    // Build special teams PP windows from special_teams.{away,home}.spans as secondary authority
    const stSpans = [];
    for (const side of ['away', 'home']) {
      const spans = (gameData?.special_teams?.[side]?.spans) || [];
      if (!spans.length) continue;
      const sCode = side === 'home' ? 'h' : 'a';
      const bySeg = new Map();
      for (const sp of spans) {
        const seg = Number(sp.seg);
        const t0 = Number(sp.vt);
        const t1 = t0 + Number(sp.n || 1) * 0.1;
        if (!Number.isFinite(t0)) continue;
        if (!bySeg.has(seg)) bySeg.set(seg, []);
        bySeg.get(seg).push([t0, t1]);
      }
      for (const [seg, ivs] of bySeg) {
        ivs.sort((x, y) => x[0] - y[0]);
        const merged = [];
        for (const iv of ivs) {
          if (merged.length && iv[0] <= merged[merged.length - 1][1] + 2.5) {
            merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], iv[1]);
          } else {
            merged.push([iv[0], iv[1]]);
          }
        }
        for (const [v0, v1] of merged) stSpans.push({ seg, v0, v1, ppSide: sCode });
      }
    }

    // Build roster name lookup
    const rosterById = {};
    for (const p of (gameData?.roster?.players || [])) {
      if (p.player_id != null) rosterById[Number(p.player_id)] = p;
    }

    // Build skater/goalie game stats lookup for click cards
    const boxLineById = {};
    for (const s of (gameData?.skaters || [])) {
      if (s.player_id != null) {
        boxLineById[Number(s.player_id)] = { g: s.g || 0, a: s.a || 0, sog: s.sog || 0, toi: s.toi || '' };
      }
    }
    for (const g of (gameData?.goalies || [])) {
      if (g.player_id != null) {
        boxLineById[Number(g.player_id)] = { sv: g.sv || 0, sa: g.sa || 0, toi: g.toi || '' };
      }
    }

    function periodForGameSec(gSec) {
      if (!Number.isFinite(gSec)) return null;
      for (const pr of rawPeriods) {
        if (gSec >= pr.start - 0.5 && gSec <= pr.start + pr.len + 0.5) return pr;
      }
      return rawPeriods[rawPeriods.length - 1] || null;
    }

    function formatClock(gSec) {
      if (!Number.isFinite(gSec)) return { periodLabel: '', clockRem: '', text: '' };
      const pr = periodForGameSec(gSec);
      if (pr) {
        const rem = Math.max(0, Math.round(pr.start + pr.len - gSec));
        const pl = perLabel(pr.num);
        const clk = fmtMMSS(rem);
        return { periodLabel: pl, clockRem: clk, text: `${pl} ${clk}`, periodNum: pr.num };
      }
      const p = gSec >= 3600 ? 4 : Math.floor(gSec / 1200) + 1;
      const pStart = p <= 3 ? (p - 1) * 1200 : 3600;
      const pLen = p <= 3 ? 1200 : 300;
      const rem = Math.max(0, Math.round(pStart + pLen - gSec));
      const pl = perLabel(p);
      const clk = fmtMMSS(rem);
      return { periodLabel: pl, clockRem: clk, text: `${pl} ${clk}`, periodNum: p };
    }

    function stateAt(gSec, segNum, vt) {
      const clk = formatClock(gSec);
      let homeScore = 0, awayScore = 0, homeSog = 0, awaySog = 0;
      if (Number.isFinite(gSec)) {
        for (const g of goals) {
          if (Number(g.t) <= gSec + 0.35) {
            if (g.s === 'h') homeScore++;
            else if (g.s === 'a') awayScore++;
          } else break;
        }
        for (const s of sogs) {
          if (Number(s.t) <= gSec + 0.35) {
            if (s.s === 'h') homeSog++;
            else if (s.s === 'a') awaySog++;
          } else break;
        }
      }

      // Strength / PP / Empty Net detection
      let strength = { label: '5v5', advSide: null, ppRemSec: null, enSide: null, detail: '5v5' };
      if (Number.isFinite(gSec)) {
        // 1. Check active penalty windows
        const activeHomePP = penWindows.filter((w) => w.ppSide === 'h' && gSec >= w.start && gSec < w.end);
        const activeAwayPP = penWindows.filter((w) => w.ppSide === 'a' && gSec >= w.start && gSec < w.end);
        const active4v4 = penWindows.find((w) => w.kind === '4v4' && gSec >= w.start && gSec < w.end);

        // 2. Check nearest PBP situation code within +-18s for empty net or exact skaters
        let nearCode = null;
        let nearDist = Infinity;
        for (const ev of pbp) {
          const d = Math.abs(Number(ev.t) - gSec);
          if (d < nearDist && ev.code) { nearDist = d; nearCode = decodeSituationCode(ev.code); }
        }
        const enSide = (nearCode && nearDist <= 25)
          ? (nearCode.homeG === 0 ? 'h' : (nearCode.awayG === 0 ? 'a' : null))
          : null;

        if (activeHomePP.length > activeAwayPP.length) {
          const rem = Math.max(0, Math.min(...activeHomePP.map((w) => w.end - gSec)));
          const skH = 5, skA = Math.max(3, 5 - (activeHomePP.length - activeAwayPP.length));
          strength = { label: `${homeAbbrev} PP`, advSide: 'h', ppRemSec: rem, enSide, detail: `${skH}v${skA}` };
        } else if (activeAwayPP.length > activeHomePP.length) {
          const rem = Math.max(0, Math.min(...activeAwayPP.map((w) => w.end - gSec)));
          const skA = 5, skH = Math.max(3, 5 - (activeAwayPP.length - activeHomePP.length));
          strength = { label: `${awayAbbrev} PP`, advSide: 'a', ppRemSec: rem, enSide, detail: `${skA}v${skH}` };
        } else if (activeHomePP.length > 0 || active4v4) {
          strength = { label: '4v4', advSide: null, ppRemSec: null, enSide, detail: '4v4' };
        } else if (segNum != null && Number.isFinite(vt)) {
          const sp = stSpans.find((x) => x.seg === Number(segNum) && vt >= x.v0 - 0.5 && vt <= x.v1 + 0.5);
          if (sp) {
            const ab = sp.ppSide === 'h' ? homeAbbrev : awayAbbrev;
            strength = { label: `${ab} PP`, advSide: sp.ppSide, ppRemSec: null, enSide, detail: 'PP' };
          }
        }
        if (enSide && !strength.advSide) {
          const ab = enSide === 'h' ? homeAbbrev : awayAbbrev;
          strength = { label: `${ab} EN`, advSide: enSide, ppRemSec: null, enSide, detail: '6v5' };
        } else if (clk.periodNum >= 4 && game.game_type === 2 && !strength.advSide && !enSide) {
          strength = { label: '3v3', advSide: null, ppRemSec: null, enSide: null, detail: '3v3' };
        }
      }

      return {
        homeAbbrev, awayAbbrev,
        homeScore, awayScore,
        homeSog, awaySog,
        periodLabel: clk.periodLabel,
        clockRem: clk.clockRem,
        clockText: clk.text,
        periodNum: clk.periodNum,
        gameSec: gSec,
        strength,
      };
    }

    // Build live tactical events & broadcast alerts for a specific segment (in relative seconds t = vt - v0)
    function buildSegmentEvents(segNum, v0, ends, segG) {
      const flipFromNorm = ends && ends.home === 'right';
      const normToRaw = (xf, yf) => {
        if (xf == null || yf == null || !Number.isFinite(Number(xf)) || !Number.isFinite(Number(yf))) return null;
        const rx = flipFromNorm ? -Number(xf) : Number(xf);
        const ry = flipFromNorm ? -Number(yf) : Number(yf);
        return [
          Math.max(0, Math.min(L, Math.round((rx + 100) * 10))),
          Math.max(0, Math.min(W, Math.round((42.5 - ry) * 10))),
        ];
      };
      const targetNet = (side) => {
        // side === 'h' attacks opposite of ends.home
        const defEnd = side === 'h' ? (ends && ends.home) : (ends && ends.away);
        return defEnd === 'left' ? [L - GOAL_X, MID_Y] : [GOAL_X, MID_Y];
      };

      const passes = [];
      const shots = [];
      const entries = [];
      const turnovers = [];
      const alerts = [];

      // Match ledger passes for mph & names
      const lPasses = (gameData?.ledgers?.passes || []).filter((p) => Number(p.seg) === Number(segNum));
      const tPasses = (gameData?.tactical_maps?.passes || []).filter((p) => Number(p.seg) === Number(segNum));
      for (const p of tPasses) {
        const from = normToRaw(p.ox, p.oy);
        const to = normToRaw(p.dx, p.dy);
        if (!from || !to || p.vt == null) continue;
        const t = Number(p.vt) - v0;
        const lp = lPasses.find((x) => x.vt != null && Math.abs(Number(x.vt) - Number(p.vt)) <= 0.6);
        const passer = (lp && lp.passer) || (p.pid != null && rosterById[Number(p.pid)]?.name) || '';
        const receiver = (lp && lp.receiver) || (p.rid != null && rosterById[Number(p.rid)]?.name) || '';
        const mph = lp && lp.mph != null ? Math.round(Number(lp.mph)) : null;
        passes.push({ t, from, to, rr: !!p.rr, slot: !!p.slot, s: p.s, mph, passer, receiver });
        if (p.rr || p.slot) {
          alerts.push({
            t, prio: p.rr ? 3 : 2,
            kicker: p.rr ? 'ROYAL ROAD PASS' : 'SLOT PASS',
            text: `${passer || 'Player'} → ${receiver || 'teammate'}${mph ? ` · ${mph} mph` : ''}`,
            color: '#22d3ee',
          });
        }
      }

      // Shots & Goals
      const tShots = (gameData?.tactical_maps?.shots || []).filter((s) => Number(s.seg) === Number(segNum) && s.vt != null);
      for (const sh of tShots) {
        const xy = normToRaw(sh.x, sh.y);
        if (!xy) continue;
        const t = Number(sh.vt) - v0;
        const net = targetNet(sh.s);
        const isGoal = sh.t === 'G';
        const distFt = Math.hypot(xy[0] - net[0], xy[1] - net[1]) / 10.0;
        const shooter = sh.pid != null && rosterById[Number(sh.pid)] ? rosterById[Number(sh.pid)].name : '';
        const team = sh.s === 'h' ? homeAbbrev : awayAbbrev;
        const passFrom = sh.pass ? normToRaw(sh.px, sh.py) : null;
        shots.push({ t, xy, net, isGoal, vxg: sh.vxg, ot: !!sh.ot, rr: !!sh.rr, distFt, shooter, team, s: sh.s, eid: sh.eid, passFrom });
        if (isGoal) {
          const gRow = (gameData?.key_plays?.goals || []).find((g) => Number(g.event_id) === Number(sh.eid));
          alerts.push({
            t, prio: 10, isGoal: true, net, side: sh.s,
            kicker: `GOAL · ${team}`,
            text: gRow ? `${gRow.title}${gRow.subtitle ? ' · ' + gRow.subtitle : ''}` : `${shooter || team} scores!`,
            sub: sh.vxg != null ? `Vision xG ${Number(sh.vxg).toFixed(2)} · ${Math.round(distFt)} ft${sh.ot ? ' · One-Timer' : ''}` : '',
            color: '#f87171',
          });
        } else if (sh.t === 'S' && (Number(sh.vxg || 0) >= 0.08 || sh.ot || sh.rr)) {
          alerts.push({
            t, prio: 5,
            kicker: sh.ot ? `ONE-TIMER SAVE · ${team}` : `SCORING CHANCE · ${team}`,
            text: `${shooter || team} · ${Math.round(distFt)} ft · Vision xG ${Number(sh.vxg || 0).toFixed(2)}`,
            color: '#60a5fa',
          });
        }
      }

      // Entries & Exits
      const tTrans = (gameData?.tactical_maps?.transitions || []).filter((tr) => Number(tr.seg) === Number(segNum) && tr.vt != null);
      for (const tr of tTrans) {
        if (tr.et !== 'en') continue;
        const xy = normToRaw(tr.x, tr.y);
        if (!xy) continue;
        const t = Number(tr.vt) - v0;
        const actor = tr.pid != null && rosterById[Number(tr.pid)] ? rosterById[Number(tr.pid)].name : '';
        const team = tr.s === 'h' ? homeAbbrev : awayAbbrev;
        const kindLabel = tr.k === 'carry' || tr.k === 'C' ? 'Carry Entry' : (tr.k === 'pass' || tr.k === 'P' ? 'Pass Entry' : 'Dump-In');
        entries.push({ t, xy, kind: tr.k, kindLabel, actor, team, s: tr.s });
        if (tr.k === 'carry' || tr.k === 'C' || tr.k === 'pass' || tr.k === 'P') {
          alerts.push({
            t, prio: 2,
            kicker: `${kindLabel.toUpperCase()} · ${team}`,
            text: actor || `${team} controlled entry`,
            color: '#34d399',
          });
        }
      }

      // Turnovers (ledger has vt + player names; position resolved from puck/player at draw time if needed)
      const lTurn = (gameData?.ledgers?.turnovers || []).filter((to) => Number(to.seg) === Number(segNum) && to.vt != null);
      for (const to of lTurn) {
        const t = Number(to.vt) - v0;
        turnovers.push({ t, fromTeam: to.from_team, fromPlayer: to.from_player, toPlayer: to.to_player });
        alerts.push({
          t, prio: 3,
          kicker: 'TAKEAWAY',
          text: `${to.to_player || 'Opponent'} off ${to.from_player || to.from_team || ''}`,
          color: '#fbbf24',
        });
      }

      // Penalties inside segment
      if (segG && segG.length === 2) {
        for (const pen of penalties) {
          if (pen.vt != null && Number(pen.t) >= segG[0] - 1 && Number(pen.t) <= segG[1] + 1) {
            const t = Number(pen.vt) - v0;
            if (t >= -2 && t <= 600) {
              alerts.push({
                t: Math.max(0, t), prio: 8,
                kicker: `PENALTY · ${pen.team || ''}`,
                text: String(pen.desc || '').replace(/^Penalty\s+\w+\s+—\s*/i, ''),
                color: '#f59e0b',
              });
            }
          }
        }
      }

      alerts.sort((a, b) => a.t - b.t);
      return { passes, shots, entries, turnovers, alerts };
    }

    return {
      homeAbbrev, awayAbbrev,
      periods: rawPeriods,
      maxGameSec,
      goals, sogs, penalties, penWindows, stSpans,
      rosterById, boxLineById,
      formatClock, stateAt, buildSegmentEvents,
      pbp,
    };
  }

  function indexReplay(replay) {
    const nEnt = replay.entities.length;
    const tracks = Array.from({ length: nEnt }, () => ({ t: [], x: [], y: [] }));
    const puck = { t: [], x: [], y: [], s: [] };
    const owner = { t: [], idx: [] };
    for (const f of replay.frames) {
      const t = f[0] / 100.0;
      const ownIdx = f[1], ps = f[2], px = f[3], py = f[4], flat = f[5];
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

  // 2D Convex Hull (Andrew's monotone chain) for Defensive Box / PK Hull overlay
  function convexHull(pts) {
    if (pts.length < 3) return pts;
    const s = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [];
    for (const p of s) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    const upper = [];
    for (let i = s.length - 1; i >= 0; i--) {
      const p = s[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    upper.pop(); lower.pop();
    return lower.concat(upper);
  }

  function pointSegDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const l2 = dx * dx + dy * dy;
    if (l2 < 1e-6) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function create(canvas, options) {
    const opt = Object.assign({
      trails: true,
      puckTrail: true,
      names: true,
      vectors: false,
      analysis: true,
      bug: true,
      hull: false,
      lanes: false,
      zoom: 'full',      // 'full' | 'auto'
      flip: false,
      lockTeam: null,    // null | 'home' | 'away' (always attack right)
      loopSegment: true, // false -> fires onEnded instead of wrapping to 0
      padX: 10,
      padY: 10,
    }, options || {});
    const ctx = canvas.getContext('2d');
    const bg = document.createElement('canvas');
    const bgCtx = bg.getContext('2d');
    const logos = {};

    let replay = null, idx = null, meta = {}, time = 0, playing = false, speed = 1.0;
    let cssW = 0, cssH = 0, hudH = 0, rinkH = 0, footH = 0, scale = 1, bgDirty = true, rafId = 0, lastTs = 0;
    let hits = [], selKey = null;
    let onTime = null, onEnded = null, onFramePlayers = null;
    let loop = null;
    let banner = null;

    // Smooth auto-zoom camera state in rink decifeet coordinates
    let camX = L / 2, camY = W / 2, camZ = 1.0;
    let ozCycle = { side: null, startT: 0, passes: 0, lastT: -1 };
    let lastPlayersEmitTs = 0;

    // WebM recorder state
    let recorder = null, recChunks = [], recStopTimer = 0, recCallback = null;

    function isFlipped() {
      if (opt.lockTeam && replay && replay.ends) {
        // Locked team should attack RIGHT (+x), meaning it defends LEFT
        const defEnd = replay.ends[opt.lockTeam];
        if (defEnd === 'right') return true;
        if (defEnd === 'left') return false;
      }
      return !!opt.flip;
    }

    function effectiveEnds() {
      const e = (replay && replay.ends) || {};
      if (!isFlipped()) return e;
      const swap = (v) => (v === 'left' ? 'right' : (v === 'right' ? 'left' : v));
      return { home: swap(e.home), away: swap(e.away) };
    }

    const fx = (x) => (isFlipped() ? L - x : x);
    const fy = (y) => (isFlipped() ? W - y : y);
    const sxBase = (x) => opt.padX + x * scale;
    const syBase = (y) => opt.padY + y * scale;

    // Screen transform with active HUD offset & auto-zoom camera
    const sx = (x) => {
      const rx = fx(x);
      return cssW / 2 + (rx - camX) * scale * camZ;
    };
    const sy = (y) => {
      const ry = fy(y);
      return hudH + rinkH / 2 + (ry - camY) * scale * camZ;
    };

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

    function computeHudH() {
      const hasBug = opt.bug && (meta.getBugState || meta.bugState || (meta.homeAbbrev && meta.awayAbbrev));
      if (!hasBug) return 0;
      return cssW < 500 ? 34 : 42;
    }

    function computeFootH() {
      const hasHud = opt.bug || opt.analysis;
      if (!hasHud) return 0;
      return cssW < 520 ? 24 : 26;
    }

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      cssW = canvas.clientWidth || 720;
      hudH = computeHudH();
      footH = computeFootH();
      scale = (cssW - 2 * opt.padX) / L;
      rinkH = Math.round(W * scale + 2 * opt.padY);
      cssH = hudH + rinkH + footH;
      canvas.style.height = `${cssH}px`;
      const pw = Math.max(1, Math.round(cssW * dpr));
      const ph = Math.max(1, Math.round(cssH * dpr));
      canvas.width = pw; canvas.height = ph;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      bg.width = pw; bg.height = Math.max(1, Math.round(rinkH * dpr));
      bgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      bgDirty = true;
      draw();
    }

    function paintRink(c) {
      c.clearRect(0, 0, cssW, rinkH);
      const l = sxBase(0), t = syBase(0), r = sxBase(L), b = syBase(W), rad = CORNER * scale;
      c.beginPath();
      c.moveTo(l + rad, t); c.lineTo(r - rad, t); c.arcTo(r, t, r, t + rad, rad);
      c.lineTo(r, b - rad); c.arcTo(r, b, r - rad, b, rad);
      c.lineTo(l + rad, b); c.arcTo(l, b, l, b - rad, rad);
      c.lineTo(l, t + rad); c.arcTo(l, t, l + rad, t, rad);
      c.closePath();
      c.fillStyle = '#f8fafc'; c.fill();
      c.strokeStyle = '#94a3b8'; c.lineWidth = 2.5; c.stroke();

      const line = (x1, y1, x2, y2, col, w) => {
        c.beginPath(); c.moveTo(sxBase(x1), syBase(y1)); c.lineTo(sxBase(x2), syBase(y2));
        c.strokeStyle = col; c.lineWidth = w || 2; c.stroke();
      };
      const circle = (x, y, rr, col, w) => {
        c.beginPath(); c.arc(sxBase(x), syBase(y), rr * scale, 0, 2 * Math.PI);
        c.strokeStyle = col; c.lineWidth = w || 1.4; c.stroke();
      };
      const dot = (x, y, rr, col) => {
        c.beginPath(); c.arc(sxBase(x), syBase(y), Math.max(1.8, rr * scale), 0, 2 * Math.PI);
        c.fillStyle = col; c.fill();
      };

      // Creases (6 ft radius = 60 decifeet)
      for (const left of [true, false]) {
        c.fillStyle = 'rgba(96, 165, 250, 0.35)';
        c.beginPath();
        c.arc(sxBase(left ? GOAL_X : L - GOAL_X), syBase(MID_Y), 60 * scale, -Math.PI / 2, Math.PI / 2, !left);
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

      // End-zone faceoff circles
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
        c.moveTo(sxBase(g), syBase(MID_Y - 30)); c.lineTo(sxBase(back), syBase(MID_Y - 30));
        c.lineTo(sxBase(back), syBase(MID_Y + 30)); c.lineTo(sxBase(g), syBase(MID_Y + 30));
        c.strokeStyle = '#64748b'; c.lineWidth = 2; c.stroke();
      }

      // Subtle defended-end team logos (respecting flip)
      const ends = effectiveEnds();
      for (const side of ['home', 'away']) {
        const img = logos[side];
        if (!img || !img.complete || !img.naturalWidth || !ends[side]) continue;
        const h = 135 * scale, w = h * img.naturalWidth / img.naturalHeight;
        const cx = ends[side] === 'left' ? 420 : L - 420;
        c.save(); c.globalAlpha = 0.14;
        c.drawImage(img, sxBase(cx) - w / 2, syBase(MID_Y) - h / 2, w, h);
        c.restore();
      }
    }

    function updateCamera(puckPos, players, dt, instant) {
      if (opt.zoom !== 'auto' || !replay || !idx) {
        if (instant || Math.abs(camZ - 1.0) < 0.005) { camX = L / 2; camY = W / 2; camZ = 1.0; }
        else {
          const a = 1 - Math.exp(-Math.max(0.016, dt) * 6);
          camX += (L / 2 - camX) * a; camY += (W / 2 - camY) * a; camZ += (1.0 - camZ) * a;
        }
        return;
      }
      let focusX = L / 2, focusY = W / 2, hasFocus = false;
      if (puckPos) { focusX = fx(puckPos[0]); focusY = fy(puckPos[1]); hasFocus = true; }
      else if (players.length) {
        let sxSum = 0, sySum = 0;
        for (const q of players) { sxSum += fx(q.p[0]); sySum += fy(q.p[1]); }
        focusX = sxSum / players.length; focusY = sySum / players.length; hasFocus = true;
      }
      let targetZ = 1.0, targetX = L / 2, targetY = W / 2;
      if (hasFocus) {
        const inZone = focusX < L / 2 - BLUE_OFF + 80 || focusX > L / 2 + BLUE_OFF - 80;
        targetZ = inZone ? 1.58 : 1.18;
        const halfW = L / (2 * targetZ);
        const halfH = W / (2 * targetZ);
        targetX = Math.max(halfW, Math.min(L - halfW, focusX));
        targetY = Math.max(halfH, Math.min(W - halfH, focusY));
      }
      if (instant) { camX = targetX; camY = targetY; camZ = targetZ; }
      else {
        const a = 1 - Math.exp(-Math.max(0.016, dt) * 2.6);
        camX += (targetX - camX) * a;
        camY += (targetY - camY) * a;
        camZ += (targetZ - camZ) * a;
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

    function pillTag(text, x, y, col, opts) {
      const allowMobile = !!(opts && opts.allowMobile);
      // Keep the ice uncluttered on mobile; tactical labels appear in the dedicated bottom ticker instead.
      if (cssW < 520 && !allowMobile) return;
      ctx.save();
      const compact = cssW < 520;
      ctx.font = compact ? '700 8.5px Inter, system-ui, sans-serif' : '700 9.5px Inter, system-ui, sans-serif';
      const padH = compact ? 7 : 9;
      const w = ctx.measureText(text).width + padH, h = compact ? 13 : 15;
      const tx = Math.max(3, Math.min(cssW - w - 3, x - w / 2));
      const ty = Math.max(hudH + 3, Math.min(hudH + rinkH - h - 3, y - h / 2));
      ctx.fillStyle = 'rgba(15, 23, 42, 0.80)';
      ctx.beginPath(); ctx.roundRect(tx, ty, w, h, 3.5); ctx.fill();
      ctx.fillStyle = col || '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(text, tx + padH / 2, ty + h / 2 + 0.5); ctx.restore();
    }

    function drawScorebug() {
      if (hudH <= 0) return;
      const st = (meta.getBugState ? meta.getBugState(time) : meta.bugState) || {
        homeAbbrev: meta.homeAbbrev || 'HOME',
        awayAbbrev: meta.awayAbbrev || 'AWAY',
        homeScore: meta.homeScore,
        awayScore: meta.awayScore,
        periodLabel: meta.periodLabel || '',
        clockRem: meta.clockRem || '',
      };
      const colors = meta.colors || { home: '#b91c1c', away: '#1d4ed8' };
      const ends = effectiveEnds();
      const compact = cssW < 520;
      const midY = hudH / 2;

      ctx.save();
      // Background bar
      const grad = ctx.createLinearGradient(0, 0, 0, hudH);
      grad.addColorStop(0, '#0f172a');
      grad.addColorStop(1, '#090f1d');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, cssW, hudH);
      ctx.fillStyle = 'rgba(34, 211, 238, 0.28)';
      ctx.fillRect(0, hudH - 1, cssW, 1);

      const awayAb = st.awayAbbrev || meta.awayAbbrev || 'AWAY';
      const homeAb = st.homeAbbrev || meta.homeAbbrev || 'HOME';
      const awayAtk = ends.away === 'left' ? '→' : (ends.away === 'right' ? '←' : '');
      const homeAtk = ends.home === 'left' ? '→' : (ends.home === 'right' ? '←' : '');

      // Center clock + period + strength block
      const centerW = compact ? Math.min(116, cssW * 0.32) : Math.min(230, cssW * 0.34);
      const centerL = (cssW - centerW) / 2;
      ctx.fillStyle = 'rgba(30, 41, 59, 0.92)';
      ctx.beginPath(); ctx.roundRect(centerL, 4, centerW, hudH - 8, 6); ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)'; ctx.lineWidth = 1; ctx.stroke();

      const str = st.strength || {};
      const hasSpecial = str.label && str.label !== '5v5' && str.label !== '3v3';
      const clkStr = st.clockRem ? `${st.periodLabel || ''} ${st.clockRem}`.trim() : (st.periodLabel || `${time.toFixed(1)}s`);

      if (hasSpecial) {
        const ppTxt = str.ppRemSec != null
          ? (compact ? `${str.label.replace(/^[A-Z]+\s+/, '')} ${fmtMMSS(str.ppRemSec)}` : `${str.label} ${fmtMMSS(str.ppRemSec)}`)
          : (compact ? str.label.replace(/^[A-Z]+\s+/, '') : str.label);
        const isEn = str.label.includes('EN');
        const pillBg = isEn ? 'rgba(239, 68, 68, 0.26)' : (str.advSide ? 'rgba(245, 158, 11, 0.26)' : 'rgba(100, 116, 139, 0.32)');
        const pillBorder = isEn ? '#f87171' : (str.advSide ? '#fbbf24' : '#94a3b8');
        const pillText = isEn ? '#fecaca' : (str.advSide ? '#fde68a' : '#e2e8f0');
        ctx.font = `800 ${compact ? 8 : 10.5}px Inter, system-ui, sans-serif`;
        const pw = Math.min(centerW * (compact ? 0.42 : 0.52), ctx.measureText(ppTxt).width + (compact ? 8 : 12));
        const ph = hudH - 14;
        const px = centerL + centerW - pw - 4;
        const availClkW = Math.max(24, px - centerL - 6);
        const clockX = centerL + 3 + availClkW / 2;

        ctx.fillStyle = '#f8fafc';
        ctx.font = `800 ${compact ? 9.5 : 13.5}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(clkStr, clockX, midY + 0.5, availClkW);

        ctx.fillStyle = pillBg;
        ctx.beginPath(); ctx.roundRect(px, (hudH - ph) / 2, pw, ph, 4); ctx.fill();
        ctx.strokeStyle = pillBorder; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = pillText;
        ctx.font = `800 ${compact ? 8 : 10.5}px Inter, system-ui, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(ppTxt, px + pw / 2, midY + 0.5, pw - 4);
      } else {
        ctx.fillStyle = '#f8fafc';
        ctx.font = `800 ${compact ? 11 : 13.5}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(clkStr, cssW / 2, midY + 0.5);
        if (!compact && str.label) {
          ctx.fillStyle = '#94a3b8';
          ctx.font = '700 9.5px Inter, system-ui, sans-serif';
          ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
          ctx.fillText(str.label, centerL + centerW - 8, midY + 0.5);
        }
      }

      // Team blocks (Away on left, Home on right)
      const logoSz = compact ? 15 : 24;
      const scoreBoxW = compact ? 20 : 28;
      const scoreBoxH = hudH - 10;

      // AWAY (left of center)
      const aRight = centerL - (compact ? 6 : 12);
      const aBarX = 5;
      ctx.fillStyle = colors.away;
      ctx.beginPath(); ctx.roundRect(aBarX, 5, 3.5, hudH - 10, 2); ctx.fill();

      let curX = aBarX + (compact ? 6 : 8);
      const aImg = logos.away;
      if (aImg && aImg.complete && aImg.naturalWidth) {
        ctx.drawImage(aImg, curX, midY - logoSz / 2, logoSz, logoSz);
        curX += logoSz + (compact ? 4 : 5);
      }
      ctx.fillStyle = '#f8fafc';
      ctx.font = `800 ${compact ? 10.5 : 13.5}px Inter, system-ui, sans-serif`;
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(awayAb, curX, st.awaySog != null && !compact ? midY - 4.5 : midY + 0.5);
      if (awayAtk && (!compact || curX + ctx.measureText(awayAb).width + 14 < aRight - scoreBoxW)) {
        const abW = ctx.measureText(awayAb).width;
        ctx.fillStyle = '#67e8f9';
        ctx.font = `700 ${compact ? 9.5 : 11.5}px Inter, system-ui, sans-serif`;
        ctx.fillText(awayAtk, curX + abW + 3, st.awaySog != null && !compact ? midY - 4.5 : midY + 0.5);
      }
      if (st.awaySog != null && !compact) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 9px Inter, system-ui, sans-serif';
        ctx.fillText(`SOG ${st.awaySog}`, curX, midY + 9);
      }
      if (st.awayScore != null) {
        ctx.fillStyle = rgba(colors.away, 0.25);
        ctx.beginPath(); ctx.roundRect(aRight - scoreBoxW, 5, scoreBoxW, scoreBoxH, 5); ctx.fill();
        ctx.strokeStyle = rgba(colors.away, 0.7); ctx.lineWidth = 1.2; ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = `800 ${compact ? 12 : 16}px Inter, system-ui, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(st.awayScore), aRight - scoreBoxW / 2, midY + 0.5);
      }

      // HOME (right of center)
      const hLeft = centerL + centerW + (compact ? 6 : 12);
      const hBarX = cssW - 8.5;
      ctx.fillStyle = colors.home;
      ctx.beginPath(); ctx.roundRect(hBarX, 5, 3.5, hudH - 10, 2); ctx.fill();

      let hCurX = hBarX - (compact ? 4 : 5);
      const hImg = logos.home;
      if (hImg && hImg.complete && hImg.naturalWidth) {
        ctx.drawImage(hImg, hCurX - logoSz, midY - logoSz / 2, logoSz, logoSz);
        hCurX -= logoSz + (compact ? 4 : 5);
      }
      ctx.fillStyle = '#f8fafc';
      ctx.font = `800 ${compact ? 10.5 : 13.5}px Inter, system-ui, sans-serif`;
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(homeAb, hCurX, st.homeSog != null && !compact ? midY - 4.5 : midY + 0.5);
      if (homeAtk && (!compact || hCurX - ctx.measureText(homeAb).width - 14 > hLeft + scoreBoxW)) {
        const abW = ctx.measureText(homeAb).width;
        ctx.fillStyle = '#67e8f9';
        ctx.font = `700 ${compact ? 9.5 : 11.5}px Inter, system-ui, sans-serif`;
        ctx.fillText(homeAtk, hCurX - abW - 3, st.homeSog != null && !compact ? midY - 4.5 : midY + 0.5);
      }
      if (st.homeSog != null && !compact) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 9px Inter, system-ui, sans-serif';
        ctx.fillText(`SOG ${st.homeSog}`, hCurX, midY + 9);
      }
      if (st.homeScore != null) {
        ctx.fillStyle = rgba(colors.home, 0.25);
        ctx.beginPath(); ctx.roundRect(hLeft, 5, scoreBoxW, scoreBoxH, 5); ctx.fill();
        ctx.strokeStyle = rgba(colors.home, 0.7); ctx.lineWidth = 1.2; ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = `800 ${compact ? 12 : 16}px Inter, system-ui, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(st.homeScore), hLeft + scoreBoxW / 2, midY + 0.5);
      }

      ctx.restore();
    }

    function drawAnatomy() {
      if (!opt.analysis || !replay) return;
      const a = replay.anatomy;
      if (a) {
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
          if (s.is_goal && time <= s.t + 2.2) drawGoalFlash(s.net[0], s.net[1], time - s.t);
          if (s.dist_ft != null) {
            const lbl = `${Math.round(s.dist_ft)} ft${s.ot ? ' · 1T' : ''}`;
            pillTag(lbl, (sx(s.xy[0]) + sx(s.net[0])) / 2, (sy(s.xy[1]) + sy(s.net[1])) / 2 - 12, s.is_goal ? '#fca5a5' : '#bfdbfe');
          }
        }
      }

      // Full-Game live tactical events (fading cleanly in real time)
      const le = replay.liveEvents;
      if (!le) return;

      for (const en of le.entries || []) {
        const dt = time - en.t;
        if (dt < -0.15 || dt > 2.6) continue;
        const alpha = dt < 1.6 ? 0.92 : Math.max(0, 0.92 * (1 - (dt - 1.6) / 1.0));
        ctx.save(); ctx.globalAlpha = alpha;
        ctx.strokeStyle = en.kind === 'D' || en.kind === 'dump' ? '#f59e0b' : '#059669';
        ctx.lineWidth = 2.8;
        ctx.beginPath(); ctx.arc(sx(en.xy[0]), sy(en.xy[1]), 9, 0, 2 * Math.PI); ctx.stroke();
        ctx.restore();
        if (dt >= 0 && dt < 2.0) pillTag(en.kindLabel, sx(en.xy[0]), sy(en.xy[1]) - 18, '#6ee7b7');
      }

      for (const p of le.passes || []) {
        const dt = time - p.t;
        if (dt < -0.1 || dt > 2.6) continue;
        const alpha = dt < 1.5 ? 0.92 : Math.max(0, 0.92 * (1 - (dt - 1.5) / 1.1));
        const col = p.rr ? `rgba(8, 145, 178, ${alpha})` : `rgba(217, 119, 6, ${alpha * 0.85})`;
        arrow(sx(p.from[0]), sy(p.from[1]), sx(p.to[0]), sy(p.to[1]), col, p.rr ? 3 : 2.1, [7, 4]);
        if ((p.rr || p.mph >= 42) && dt >= 0 && dt < 2.0) {
          const lbl = p.rr ? `Royal Road${p.mph ? ` · ${p.mph} mph` : ''}` : `${p.mph} mph pass`;
          pillTag(lbl, (sx(p.from[0]) + sx(p.to[0])) / 2, (sy(p.from[1]) + sy(p.to[1])) / 2 - 12, p.rr ? '#67e8f9' : '#fde68a');
        }
      }

      for (const s of le.shots || []) {
        const dt = time - s.t;
        if (dt < -0.1 || dt > 3.2) continue;
        const alpha = dt < 2.0 ? 0.92 : Math.max(0, 0.92 * (1 - (dt - 2.0) / 1.2));
        ctx.save(); ctx.globalAlpha = alpha;
        if (s.passFrom) {
          arrow(sx(s.passFrom[0]), sy(s.passFrom[1]), sx(s.xy[0]), sy(s.xy[1]), s.rr ? '#0891b2' : '#d97706', 2.6, [6, 4]);
        }
        ctx.strokeStyle = s.isGoal ? '#dc2626' : '#2563eb';
        ctx.lineWidth = s.isGoal ? 3.2 : 2.4;
        ctx.beginPath(); ctx.moveTo(sx(s.xy[0]), sy(s.xy[1])); ctx.lineTo(sx(s.net[0]), sy(s.net[1])); ctx.stroke();
        ctx.restore();
        if (s.isGoal && dt >= -0.05 && dt <= 2.4) drawGoalFlash(s.net[0], s.net[1], dt);
        if (dt >= 0 && dt < 2.6) {
          const xgTxt = s.vxg != null ? ` · xG ${Number(s.vxg).toFixed(2)}` : '';
          const lbl = `${s.isGoal ? 'GOAL · ' : ''}${Math.round(s.distFt)} ft${xgTxt}${s.ot ? ' · 1T' : ''}`;
          pillTag(lbl, (sx(s.xy[0]) + sx(s.net[0])) / 2, (sy(s.xy[1]) + sy(s.net[1])) / 2 - 12, s.isGoal ? '#fca5a5' : '#bfdbfe');
        }
      }
    }

    function drawGoalFlash(netX, netY, dt) {
      const pulse = 0.5 + 0.5 * Math.sin(dt * 14);
      const nx = sx(netX), ny = sy(netY);
      const rad = (24 + pulse * 14) * camZ;
      ctx.save();
      const grad = ctx.createRadialGradient(nx, ny, 2, nx, ny, rad);
      grad.addColorStop(0, `rgba(239, 68, 68, ${0.72 * (1 - Math.min(1, dt / 2.4))})`);
      grad.addColorStop(1, 'rgba(239, 68, 68, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(nx, ny, rad, 0, 2 * Math.PI); ctx.fill();
      ctx.restore();
    }

    function drawDefensiveHull(players, ownerIdx, colors) {
      if (!opt.hull) return;
      const ownerSide = ownerIdx >= 0 && replay.entities[ownerIdx] ? replay.entities[ownerIdx].s : null;
      const sides = ownerSide ? [ownerSide === 'h' ? 'a' : 'h'] : ['h', 'a'];
      for (const side of sides) {
        const pts = players
          .filter((q) => q.e.s === side && !q.e.g)
          .map((q) => [sx(q.p[0]), sy(q.p[1])]);
        if (pts.length < 3) continue;
        const hull = convexHull(pts);
        const col = side === 'h' ? colors.home : colors.away;
        ctx.save();
        ctx.beginPath();
        hull.forEach((pt, i) => { if (i === 0) ctx.moveTo(pt[0], pt[1]); else ctx.lineTo(pt[0], pt[1]); });
        ctx.closePath();
        ctx.fillStyle = rgba(col, ownerSide ? 0.12 : 0.06);
        ctx.fill();
        ctx.strokeStyle = rgba(col, ownerSide ? 0.58 : 0.34);
        ctx.lineWidth = 1.8;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.restore();
      }
    }

    function drawLanes(players, ownerIdx, puckPos, colors) {
      if (!opt.lanes) return;
      const ends = (replay && replay.ends) || {};

      // Goalie sightline to puck
      if (puckPos) {
        const px = sx(puckPos[0]), py = sy(puckPos[1]);
        const gxNear = players.filter((q) => q.e.g).sort((a, b) =>
          Math.hypot(a.p[0] - puckPos[0], a.p[1] - puckPos[1]) - Math.hypot(b.p[0] - puckPos[0], b.p[1] - puckPos[1])
        )[0];
        if (gxNear && Math.hypot(gxNear.p[0] - puckPos[0], gxNear.p[1] - puckPos[1]) < 950) {
          ctx.save();
          ctx.strokeStyle = 'rgba(14, 165, 233, 0.38)';
          ctx.lineWidth = 1.4;
          ctx.setLineDash([3, 4]);
          ctx.beginPath(); ctx.moveTo(sx(gxNear.p[0]), sy(gxNear.p[1])); ctx.lineTo(px, py); ctx.stroke();
          ctx.restore();
        }
      }

      if (ownerIdx < 0) return;
      const carrier = players.find((q) => q.i === ownerIdx);
      if (!carrier || carrier.e.g) return;
      const side = carrier.e.s;
      const defEnd = side === 'h' ? ends.home : ends.away;
      const atkRight = defEnd === 'left';
      const netX = atkRight ? L - GOAL_X : GOAL_X;

      const cx = carrier.p[0], cy = carrier.p[1];
      const inAttackHalf = atkRight ? cx > L / 2 - 120 : cx < L / 2 + 120;
      const opps = players.filter((q) => q.e.s !== side && !q.e.g);
      const mates = players.filter((q) => q.e.s === side && q.i !== carrier.i && !q.e.g);

      // Shooting lane cone to goal posts when in attacking half
      if (inAttackHalf && defEnd) {
        const blocked = opps.some((o) => pointSegDist(o.p[0], o.p[1], cx, cy, netX, MID_Y) < 22);
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(sx(cx), sy(cy));
        ctx.lineTo(sx(netX), sy(MID_Y - 30));
        ctx.lineTo(sx(netX), sy(MID_Y + 30));
        ctx.closePath();
        ctx.fillStyle = blocked ? 'rgba(245, 158, 11, 0.14)' : 'rgba(16, 185, 129, 0.16)';
        ctx.fill();
        ctx.strokeStyle = blocked ? 'rgba(245, 158, 11, 0.45)' : 'rgba(16, 185, 129, 0.52)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
      }

      // Open passing lanes to teammates within 85 ft
      for (const m of mates) {
        const dist = Math.hypot(m.p[0] - cx, m.p[1] - cy);
        if (dist < 60 || dist > 850) continue;
        const laneBlocked = opps.some((o) => pointSegDist(o.p[0], o.p[1], cx, cy, m.p[0], m.p[1]) < 24);
        if (laneBlocked) continue;
        ctx.save();
        ctx.strokeStyle = rgba(side === 'h' ? colors.home : colors.away, 0.36);
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(sx(cx), sy(cy));
        ctx.lineTo(sx(m.p[0]), sy(m.p[1]));
        ctx.stroke();
        ctx.restore();
      }
    }

    function drawPuckTrail() {
      if (!opt.puckTrail || !idx || !idx.puck.t.length) return;
      const pts = [];
      for (let k = PUCK_TRAIL_STEPS; k >= 0; k--) {
        const tp = sampleTrack(idx.puck, time - (k / PUCK_TRAIL_STEPS) * PUCK_TRAIL_S);
        if (tp) pts.push(tp);
      }
      if (pts.length < 2) return;
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        const stepDist = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (stepDist > 420) continue; // never connect teleports
        const frac = i / (pts.length - 1);
        const fast = stepDist > 20; // > ~34 mph
        ctx.strokeStyle = fast
          ? `rgba(245, 158, 11, ${0.12 + 0.65 * frac})`
          : (b[2] === 3
            ? `rgba(8, 145, 178, ${0.10 + 0.45 * frac})`
            : `rgba(15, 23, 42, ${0.08 + 0.42 * frac})`);
        ctx.lineWidth = Math.max(1.2, (1.5 + 3.4 * frac) * Math.min(1.4, camZ));
        ctx.beginPath();
        ctx.moveTo(sx(a[0]), sy(a[1]));
        ctx.lineTo(sx(b[0]), sy(b[1]));
        ctx.stroke();
      }
      ctx.restore();
    }

    function updateOzCycle(ownerIdx, puckPos) {
      if (!replay || !replay.ends) { ozCycle = { side: null, startT: 0, passes: 0, lastT: time }; return; }
      if (Math.abs(time - ozCycle.lastT) > 0.6) {
        ozCycle = { side: null, startT: time, passes: 0, lastT: time };
      }
      ozCycle.lastT = time;
      const ownSide = ownerIdx >= 0 && replay.entities[ownerIdx] ? replay.entities[ownerIdx].s : null;
      const px = puckPos ? puckPos[0] : null;
      let activeOzSide = null;
      if (px != null) {
        // Home OZ is the end Home attacks (opposite of ends.home)
        const homeInOz = (replay.ends.home === 'left' && px > L / 2 + BLUE_OFF) ||
                         (replay.ends.home === 'right' && px < L / 2 - BLUE_OFF);
        const awayInOz = (replay.ends.away === 'left' && px > L / 2 + BLUE_OFF) ||
                         (replay.ends.away === 'right' && px < L / 2 - BLUE_OFF);
        if (homeInOz && (ownSide === 'h' || (ownSide == null && ozCycle.side === 'h'))) activeOzSide = 'h';
        else if (awayInOz && (ownSide === 'a' || (ownSide == null && ozCycle.side === 'a'))) activeOzSide = 'a';
      }
      if (activeOzSide) {
        if (ozCycle.side !== activeOzSide) {
          ozCycle = { side: activeOzSide, startT: time, passes: 0, lastT: time };
        }
      } else {
        ozCycle = { side: null, startT: time, passes: 0, lastT: time };
      }
    }

    function computeSelectedTelemetry(players, puckPos) {
      if (!selKey) return null;
      const sel = players.find((p) => p.e.k === selKey);
      if (!sel) return null;
      const e = sel.e;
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
      let nearOpp = null, nearOppObj = null;
      for (const q of players) {
        if (q.e.s === e.s || q.e.g) continue;
        const d = Math.hypot(q.p[0] - sel.p[0], q.p[1] - sel.p[1]) / 10.0;
        if (nearOpp === null || d < nearOpp) { nearOpp = d; nearOppObj = q; }
      }
      const puckDist = puckPos ? (Math.hypot(puckPos[0] - sel.p[0], puckPos[1] - sel.p[1]) / 10.0).toFixed(1) : null;
      const lineObj = e.line || (e.pid != null && meta.boxLineById ? meta.boxLineById[e.pid] : null);
      return { sel, e, mph, nearOpp, nearOppObj, puckDist, lineObj };
    }

    function activeBroadcastAlert() {
      if (!replay || !opt.analysis) return null;
      // 1. Live full-game event alerts
      const alerts = replay.liveEvents && replay.liveEvents.alerts;
      if (alerts && alerts.length) {
        let best = null;
        for (const al of alerts) {
          const dt = time - al.t;
          if (dt >= -0.05 && dt <= 2.8) {
            if (!best || al.prio > best.prio || (al.prio === best.prio && al.t > best.t)) best = al;
          }
        }
        if (best) return best;
      }
      // 2. Key-Play anatomy highlights (so mobile still sees Royal Road / Entry / Shot in bottom bar)
      const a = replay.anatomy;
      if (a) {
        if (a.shot && time >= a.shot.t - 0.08 && time <= a.shot.t + 2.8) {
          const d = a.shot.dist_ft != null ? `${Math.round(a.shot.dist_ft)} ft` : '';
          return {
            kicker: a.shot.is_goal ? 'GOAL' : 'SHOT',
            text: [d, a.shot.ot ? 'One-Timer' : null].filter(Boolean).join(' · ') || 'Shot on goal',
            color: a.shot.is_goal ? '#f87171' : '#60a5fa',
          };
        }
        const rrPass = (a.passes || []).find((p) => p.rr && time >= p.t0 && time <= p.t1 + 2.0);
        if (rrPass) {
          return { kicker: 'ROYAL ROAD', text: 'Cross-ice pass', color: '#22d3ee' };
        }
        if (a.turnover && time >= a.turnover.t - 0.2 && time < a.turnover.t + 2.5) {
          return { kicker: 'TAKEAWAY', text: 'Turnover forced', color: '#fca5a5' };
        }
        if (a.entry && time >= a.entry.t - 0.2 && time < a.entry.t + 2.5) {
          return { kicker: 'ZONE ENTRY', text: 'Blue-line entry', color: '#34d399' };
        }
      }
      return null;
    }

    // Dedicated bottom broadcast ticker bar (completely off the ice — never obscures play!)
    function drawBottomTicker(ownerIdx, selInfo, colors) {
      if (footH <= 0) return;
      const y0 = hudH + rinkH;
      const midY = y0 + footH / 2;
      const compact = cssW < 520;

      ctx.save();
      ctx.fillStyle = '#090f1d';
      ctx.fillRect(0, y0, cssW, footH);
      ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.fillRect(0, y0, cssW, 1);

      // On mobile, show selected player's telemetry right here so no card covers the ice
      if (compact && selInfo) {
        const { e, mph, nearOpp, puckDist } = selInfo;
        const shortName = e.n ? String(e.n).replace(/^(?:[A-Z]\.\s*)+/, '') : 'Player';
        const txt = [
          `${e.num != null ? '#' + e.num + ' ' : ''}${shortName}`,
          mph ? `${mph} mph` : null,
          puckDist ? `Puck ${puckDist}ft` : null,
          nearOpp != null ? `Opp ${nearOpp.toFixed(1)}ft` : null,
        ].filter(Boolean).join(' · ');
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath(); ctx.arc(10, midY, 3.5, 0, 2 * Math.PI); ctx.fill();
        ctx.fillStyle = '#fef3c7';
        ctx.font = '700 10px Inter, system-ui, sans-serif';
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(txt, 18, midY + 0.5, cssW - 26);
        ctx.restore();
        return;
      }

      if (!replay || !idx) { ctx.restore(); return; }

      const alert = activeBroadcastAlert();
      const ownerEnt = ownerIdx >= 0 ? replay.entities[ownerIdx] : null;
      const cycleDur = ozCycle.side ? Math.max(0, time - ozCycle.startT) : 0;

      // On mobile when a high-priority broadcast event fires, give it the full clean ticker width
      if (compact && alert) {
        const kTxt = alert.kicker || '';
        const mTxt = alert.text || '';
        ctx.fillStyle = alert.color || '#22d3ee';
        ctx.fillRect(0, y0 + 1, 3.5, footH - 1);
        ctx.font = '800 9px Inter, system-ui, sans-serif';
        const kw = ctx.measureText(kTxt).width;
        ctx.fillStyle = alert.color || '#67e8f9';
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(kTxt, 9, midY + 0.5);
        ctx.fillStyle = '#f1f5f9';
        ctx.font = '600 9.5px Inter, system-ui, sans-serif';
        ctx.fillText(mTxt, 15 + kw, midY + 0.5, Math.max(40, cssW - kw - 22));
        ctx.restore();
        return;
      }

      // Left: active puck carrier + OZ cycle
      let leftEnd = 10;
      if (ownerEnt || cycleDur >= 3.0) {
        const parts = [];
        const dotCol = ownerEnt ? (ownerEnt.s === 'h' ? colors.home : colors.away) : '#22d3ee';
        if (ownerEnt) {
          const ab = ownerEnt.s === 'h' ? (meta.homeAbbrev || 'H') : (meta.awayAbbrev || 'A');
          const rawNm = ownerEnt.n ? String(ownerEnt.n) : 'Player';
          const nm = compact ? rawNm.replace(/^(?:[A-Z]\.\s*)+/, '') : rawNm;
          parts.push(`${ab} ${ownerEnt.num != null ? '#' + ownerEnt.num + ' ' : ''}${nm}`);
        }
        if (cycleDur >= 3.0) {
          const cAb = ozCycle.side === 'h' ? (meta.homeAbbrev || 'H') : (meta.awayAbbrev || 'A');
          const nPass = (replay.liveEvents?.passes || []).filter((p) => p.s === ozCycle.side && p.t >= ozCycle.startT && p.t <= time).length;
          parts.push(`${cAb} OZ ${Math.floor(cycleDur)}s${nPass ? ` · ${nPass}p` : ''}`);
        }
        const lTxt = parts.join('  ·  ');
        const maxLeftW = alert ? cssW * 0.45 : cssW - 26;
        ctx.fillStyle = dotCol;
        ctx.beginPath(); ctx.arc(11, midY, 3.6, 0, 2 * Math.PI); ctx.fill();
        ctx.fillStyle = '#e2e8f0';
        ctx.font = compact ? '600 9.5px Inter, system-ui, sans-serif' : '600 10.5px Inter, system-ui, sans-serif';
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(lTxt, 19, midY + 0.5, Math.max(40, maxLeftW));
        leftEnd = Math.min(19 + ctx.measureText(lTxt).width + 14, cssW * 0.52);
      } else if (!alert) {
        ctx.fillStyle = '#64748b';
        ctx.font = compact ? '500 9.5px Inter, system-ui, sans-serif' : '500 10px Inter, system-ui, sans-serif';
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(compact ? 'Tap any player for live stats' : 'Loose puck · Click any player dot for live speed & gap stats', 10, midY + 0.5, cssW - 20);
      }

      // Right: active broadcast event callout (desktop)
      if (alert && !compact) {
        const kTxt = alert.kicker || '';
        const mTxt = alert.text || '';
        const maxRightW = Math.max(120, cssW - leftEnd - 12);
        ctx.font = '600 10.5px Inter, system-ui, sans-serif';
        const mw = Math.min(maxRightW * 0.72, ctx.measureText(mTxt).width);
        ctx.font = '800 9px Inter, system-ui, sans-serif';
        const kw = ctx.measureText(kTxt).width + 10;
        const pillX = Math.max(leftEnd, cssW - 10 - mw - 8 - kw);
        ctx.fillStyle = rgba(alert.color || '#22d3ee', 0.18);
        ctx.beginPath(); ctx.roundRect(pillX, y0 + 5, kw, footH - 10, 4); ctx.fill();
        ctx.strokeStyle = rgba(alert.color || '#22d3ee', 0.65); ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = alert.color || '#67e8f9';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(kTxt, pillX + kw / 2, midY + 0.5);

        ctx.fillStyle = '#f8fafc';
        ctx.font = '600 10.5px Inter, system-ui, sans-serif';
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(mTxt, pillX + kw + 7, midY + 0.5, Math.max(40, cssW - (pillX + kw + 14)));
      }

      ctx.restore();
    }

    function drawBanner() {
      if (!banner) return;
      ctx.save();
      ctx.fillStyle = 'rgba(9, 15, 29, 0.62)';
      ctx.fillRect(0, hudH, cssW, rinkH);
      const bw = Math.min(cssW - 32, 420);
      const bh = banner.sub ? 84 : 64;
      const bx = (cssW - bw) / 2;
      const by = hudH + (rinkH - bh) / 2;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.96)';
      ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 10); ctx.fill();
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.65)'; ctx.lineWidth = 1.6; ctx.stroke();

      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      if (banner.kicker) {
        ctx.fillStyle = '#22d3ee';
        ctx.font = '800 10px Inter, system-ui, sans-serif';
        ctx.fillText(banner.kicker, cssW / 2, by + 12, bw - 24);
      }
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 14.5px Inter, system-ui, sans-serif';
      ctx.fillText(banner.title || '', cssW / 2, by + (banner.kicker ? 29 : 18), bw - 24);
      if (banner.sub) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '500 11.5px Inter, system-ui, sans-serif';
        ctx.fillText(banner.sub, cssW / 2, by + 53, bw - 24);
      }
      ctx.restore();
    }

    function drawCard(selInfo) {
      if (!selInfo) return;
      const { sel, e, mph, nearOpp, nearOppObj, puckDist, lineObj } = selInfo;

      // Draw live gap tether to nearest opponent
      if (nearOppObj && nearOpp <= 45) {
        const x1 = sx(sel.p[0]), y1 = sy(sel.p[1]);
        const x2 = sx(nearOppObj.p[0]), y2 = sy(nearOppObj.p[1]);
        ctx.save();
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([4, 3]);
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        ctx.restore();
        pillTag(`${nearOpp.toFixed(1)} ft`, (x1 + x2) / 2, (y1 + y2) / 2 - 10, '#fde68a');
      }

      // On mobile, telemetry is rendered cleanly in the dedicated bottom ticker bar (never covering the ice)
      if (cssW < 520) return;

      const lines = [
        `${e.n || 'Player'} ${e.num != null ? '#' + e.num : ''} (${e.pos || (e.g ? 'G' : '')})`,
        [mph ? `${mph} mph` : null, puckDist ? `Puck ${puckDist} ft` : null, nearOpp != null ? `Opp ${nearOpp.toFixed(1)} ft` : null].filter(Boolean).join(' · '),
      ];
      if (lineObj) {
        if (lineObj.sa != null) lines.push(`Game: ${lineObj.sv}/${lineObj.sa} SV · TOI ${lineObj.toi || ''}`);
        else lines.push(`Game: ${lineObj.g}G ${lineObj.a}A · ${lineObj.sog} SOG · TOI ${lineObj.toi || ''}`);
      }
      ctx.save();
      ctx.font = '600 11.5px Inter, system-ui, sans-serif';
      const bw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 20;
      const bh = lines.length * 16 + 14;
      const bx = 12, by = hudH + 10;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.65)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 7); ctx.fill(); ctx.stroke();
      lines.forEach((txt, i) => {
        ctx.fillStyle = i === 0 ? '#ffffff' : (i === 1 ? '#67e8f9' : '#cbd5e1');
        ctx.font = i === 0 ? '700 12px Inter, system-ui, sans-serif' : '500 11px Inter, system-ui, sans-serif';
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.fillText(txt, bx + 10, by + 8 + i * 16);
      });
      ctx.restore();
    }

    function draw(dt) {
      if (!cssW) return;
      const nextHud = computeHudH();
      const nextFoot = computeFootH();
      if (nextHud !== hudH || nextFoot !== footH) { resize(); return; }
      if (bgDirty) { paintRink(bgCtx); bgDirty = false; }

      ctx.clearRect(0, 0, cssW, cssH);
      hits = [];

      const players = [];
      let pp = null;
      let ownerIdx = -1;
      let selInfo = null;
      const colors = meta.colors || { home: '#b91c1c', away: '#1d4ed8' };
      if (replay && idx) {
        ownerIdx = sampleOwner(idx.owner, time);
        pp = sampleTrack(idx.puck, time);
        replay.entities.forEach((e, i) => {
          const p = sampleTrack(idx.tracks[i], time);
          if (p) players.push({ e, i, p });
        });
        if (selKey) selInfo = computeSelectedTelemetry(players, pp);
      }

      updateCamera(pp, players, dt || 0.016, !playing);

      // Clip rink region below scorebug so zoomed drawing never leaks into HUD
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, hudH, cssW, rinkH);
      ctx.clip();

      // Draw static rink canvas under active camera transform
      const rinkX = cssW / 2 - (camX * scale + opt.padX) * camZ;
      const rinkY = hudH + rinkH / 2 - (camY * scale + opt.padY) * camZ;
      ctx.drawImage(bg, rinkX, rinkY, cssW * camZ, rinkH * camZ);

      if (replay && idx) {
        const hlSet = new Set(replay.hl || []);
        const R = Math.max(8, Math.min(15.5, cssW * 0.0155 * Math.min(1.28, Math.sqrt(camZ))));
        const font = Math.max(8.5, Math.round(R * 0.94));
        const hasSel = selKey && players.some((q) => q.e.k === selKey);

        updateOzCycle(ownerIdx, pp);
        drawDefensiveHull(players, ownerIdx, colors);
        drawLanes(players, ownerIdx, pp, colors);
        drawAnatomy();

        // 1. Skater Trails
        if (opt.trails) {
          const steps = Math.round(TRAIL_S / TRAIL_STEP);
          for (const q of players) {
            if (hasSel && q.e.k !== selKey) continue;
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

        // 1b. Puck Comet Trail
        drawPuckTrail();

        // 2. Skaters & Goalies
        for (const q of players) {
          const e = q.e, x = sx(q.p[0]), y = sy(q.p[1]);
          const isHome = e.s === 'h';
          const col = isHome ? colors.home : colors.away;
          const dimmed = hasSel && selKey !== e.k && q.i !== ownerIdx;

          ctx.save();
          if (dimmed) ctx.globalAlpha = 0.56;

          // Live puck-carrier cyan halo
          if (q.i === ownerIdx) {
            ctx.beginPath(); ctx.arc(x, y, R + 5.5, 0, 2 * Math.PI);
            ctx.fillStyle = 'rgba(34, 211, 238, 0.24)'; ctx.fill();
            ctx.strokeStyle = '#06b6d4'; ctx.lineWidth = 2.4; ctx.stroke();
          }

          // Key-play highlighted actor ring
          if (e.pid != null && hlSet.has(e.pid)) {
            ctx.beginPath(); ctx.arc(x, y, R + 3, 0, 2 * Math.PI);
            ctx.strokeStyle = '#16a34a'; ctx.lineWidth = 2.4; ctx.stroke();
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
              const vx = (fx(b[0]) - fx(a[0])) / (tB - tA);
              const vy = (fy(b[1]) - fy(a[1])) / (tB - tA);
              const sp = Math.hypot(vx, vy);
              if (sp > 30) {
                const ang = Math.atan2(vy, vx), len = sp * 0.35 * scale * camZ;
                arrow(x + R * Math.cos(ang), y + R * Math.sin(ang), x + (R + len) * Math.cos(ang), y + (R + len) * Math.sin(ang), '#f59e0b', 2.2);
              }
            }
          }

          const showName = opt.names || q.i === ownerIdx || selKey === e.k || (e.pid != null && hlSet.has(e.pid));
          if (showName && e.n) {
            const short = String(e.n).replace(/^(?:[A-Z]\.\s*)+/, '');
            const nameFont = cssW < 460 ? Math.max(7.2, font - 2.2) : Math.max(8.5, font - 1.5);
            ctx.font = `600 ${nameFont}px Inter, system-ui, sans-serif`;
            ctx.textAlign = 'center';
            const tw = ctx.measureText(short).width;
            const clampedX = Math.max(opt.padX + tw / 2 + 2, Math.min(cssW - opt.padX - tw / 2 - 2, x));
            const above = (y + R + nameFont + 4 > hudH + rinkH - opt.padY);
            ctx.textBaseline = above ? 'bottom' : 'top';
            const ny = above ? (y - R - 2) : (y + R + 2);
            ctx.lineWidth = 2.6; ctx.strokeStyle = 'rgba(255,255,255,0.92)';
            ctx.strokeText(short, clampedX, ny);
            ctx.fillStyle = '#0f172a';
            ctx.fillText(short, clampedX, ny);
          }

          if (selKey === e.k) {
            ctx.beginPath(); ctx.arc(x, y, R + 7, 0, 2 * Math.PI);
            ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2.5; ctx.setLineDash([4, 3]); ctx.stroke();
          }
          ctx.restore();
          hits.push({ x, y, r: R + 5, e });
        }

        // 3. Puck (distinct tracked / coasted / inferred states)
        if (pp) {
          const px = sx(pp[0]), py = sy(pp[1]), st = pp[2], pr = Math.max(4.2, R * 0.44);
          ctx.save();
          ctx.beginPath(); ctx.arc(px, py, pr, 0, 2 * Math.PI);
          if (st === 3) {
            ctx.fillStyle = 'rgba(6, 182, 212, 0.38)'; ctx.fill();
            ctx.strokeStyle = '#0891b2'; ctx.lineWidth = 2; ctx.setLineDash([3, 2]); ctx.stroke();
          } else if (st === 2) {
            ctx.fillStyle = '#111827'; ctx.fill();
            ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2; ctx.stroke();
          } else {
            ctx.fillStyle = '#020617'; ctx.fill();
            ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.6; ctx.stroke();
          }
          ctx.restore();
        }

        if (selInfo) drawCard(selInfo);

        // Emit active on-ice players at ~4 Hz for live lineup strip
        if (onFramePlayers) {
          const nowMs = performance.now();
          if (!playing || nowMs - lastPlayersEmitTs >= 240) {
            lastPlayersEmitTs = nowMs;
            onFramePlayers(players.map((q) => q.e), ownerIdx >= 0 ? replay.entities[ownerIdx]?.k : null, selKey);
          }
        }
      }

      drawBanner();
      ctx.restore();

      // Broadcast Scorebug (top) & Live Ticker (bottom) drawn crisp off the ice
      drawScorebug();
      drawBottomTicker(ownerIdx, selInfo, colors);
    }

    function step(ts) {
      if (!playing) return;
      if (lastTs) {
        const dt = Math.min(0.1, (ts - lastTs) / 1000) * speed;
        const external = opt.readClock?.();
        time = Number.isFinite(external) ? Math.max(0, external) : time + dt;
        if (loop && (time < loop.start - 0.05 || time >= loop.end)) {
          time = loop.start;
          opt.seekClock?.(time);
        } else if (idx && time >= idx.dur) {
          if (opt.loopSegment || !onEnded) {
            time = 0;
            opt.seekClock?.(time);
          } else {
            time = idx.dur;
            playing = false;
            draw(dt);
            if (onTime) onTime(time, idx.dur);
            onEnded();
            return;
          }
        }
        draw(dt);
        if (onTime) onTime(time, idx ? idx.dur : 0);
      }
      lastTs = ts;
      rafId = requestAnimationFrame(step);
    }

    canvas.addEventListener('click', (ev) => {
      const rect = canvas.getBoundingClientRect();
      const mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
      if (my < hudH || my > hudH + rinkH) return;
      let hit = null, best = Infinity;
      for (const h of hits) {
        const d = Math.hypot(h.x - mx, h.y - my);
        if (d <= h.r && d < best) { best = d; hit = h; }
      }
      selKey = hit ? (selKey === hit.e.k ? null : hit.e.k) : null;
      lastPlayersEmitTs = 0;
      draw();
    });

    function exportPng(filename, titleText) {
      const out = document.createElement('canvas');
      const k = Math.max(0.6, canvas.width / 1200);
      const padTop = Math.round(54 * k), padBot = Math.round(40 * k), padX = Math.round(22 * k);
      out.width = canvas.width;
      out.height = canvas.height + padTop + padBot;
      const c = out.getContext('2d');
      c.fillStyle = '#0f172a'; c.fillRect(0, 0, out.width, out.height);
      c.fillStyle = '#f8fafc'; c.font = `700 ${Math.round(24 * k)}px Inter, system-ui, sans-serif`;
      c.fillText(titleText || 'DeepHockeyVision 2D Replay', padX, Math.round(37 * k), out.width - padX * 2);
      c.drawImage(canvas, 0, padTop);
      c.fillStyle = '#94a3b8'; c.font = `500 ${Math.round(17 * k)}px Inter, system-ui, sans-serif`;
      c.fillText('www.deephockey.com · DeepHockeyVision Optical Tracking (CC BY 4.0)', padX, out.height - Math.round(13 * k), out.width - padX * 2);
      const a = document.createElement('a');
      a.download = filename || 'deephockey-replay.png';
      a.href = out.toDataURL('image/png');
      a.click();
    }

    function stopRecording() {
      if (recStopTimer) { clearTimeout(recStopTimer); recStopTimer = 0; }
      if (recorder && recorder.state !== 'inactive') {
        try { recorder.stop(); } catch (_e) { /* noop */ }
      }
    }

    function startRecording(filename, maxMs, onState) {
      if (recorder && recorder.state !== 'inactive') { stopRecording(); return false; }
      if (!canvas.captureStream || typeof MediaRecorder === 'undefined') {
        onState?.({ active: false, error: 'Clip recording is not supported in this browser.' });
        return false;
      }
      const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
        .find((m) => MediaRecorder.isTypeSupported(m)) || '';
      try {
        const stream = canvas.captureStream(30);
        recChunks = [];
        recCallback = onState || null;
        recorder = mime ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3500000 }) : new MediaRecorder(stream);
        recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) recChunks.push(e.data); };
        recorder.onstop = () => {
          if (recStopTimer) { clearTimeout(recStopTimer); recStopTimer = 0; }
          const blob = new Blob(recChunks, { type: mime || 'video/webm' });
          if (blob.size > 0) {
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.download = filename || 'deephockey-clip.webm';
            a.href = url;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 4000);
          }
          recorder = null; recChunks = [];
          recCallback?.({ active: false, saved: blob.size > 0 });
        };
        recorder.start(250);
        recCallback?.({ active: true });
        if (!playing && idx && idx.dur > 0) { playing = true; lastTs = 0; rafId = requestAnimationFrame(step); }
        recStopTimer = setTimeout(stopRecording, maxMs || 15000);
        return true;
      } catch (err) {
        onState?.({ active: false, error: err.message });
        return false;
      }
    }

    window.addEventListener('resize', resize);

    return {
      load(rep, m) {
        loop = null;
        banner = null;
        replay = rep;
        meta = m || {};
        idx = rep ? indexReplay(rep) : null;
        time = 0; lastTs = 0; selKey = null; bgDirty = true;
        camX = L / 2; camY = W / 2; camZ = 1.0;
        ozCycle = { side: null, startT: 0, passes: 0, lastT: -1 };
        lastPlayersEmitTs = 0;
        if (meta.homeAbbrev || meta.awayAbbrev) loadLogos(meta.homeAbbrev, meta.awayAbbrev);
        resize();
        if (onTime) onTime(0, idx ? idx.dur : 0);
      },
      setLoop(range) { loop = range; },
      setBanner(b) { banner = b || null; draw(); },
      selectEntity(key) { selKey = key === selKey ? null : key; lastPlayersEmitTs = 0; draw(); },
      getSelectedEntity: () => selKey,
      setTime(t) {
        time = Math.max(0, Math.min(idx ? idx.dur : 0, t));
        lastPlayersEmitTs = 0;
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
      setOption(k, v) {
        opt[k] = v;
        if (k === 'flip' || k === 'lockTeam' || k === 'bug') { bgDirty = true; resize(); return; }
        draw();
      },
      getOption: (k) => opt[k],
      onTime(fn) { onTime = fn; },
      onEnded(fn) { onEnded = fn; },
      onFramePlayers(fn) { onFramePlayers = fn; },
      getDuration: () => (idx ? idx.dur : 0),
      getTime: () => time,
      resize,
      exportPng,
      startRecording,
      stopRecording,
      isRecording: () => !!(recorder && recorder.state !== 'inactive'),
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
    const loopBtn = prefix === 'fr' ? button('loop', 'Loop 10s', 'Repeat up to 10 seconds from the original start', () => {
      if (range) return setLoop(null);
      setLoop({ start, end: Math.min(start + 10, player.getDuration()) });
      replay();
    }) : null;
    scrub.addEventListener('input', () => seek(Number(scrub.value) / 1000 * player.getDuration()));
    return function reset(origin = 0, ready = false, repeatPlay = false) {
      start = origin;
      const loopable = loopBtn && ready && player.getDuration() > start;
      setLoop(loopable && repeatPlay ? { start, end: Math.min(start + 10, player.getDuration()) } : null);
      for (const btn of bar.children) btn.disabled = !ready;
      scrub.disabled = !ready;
      if (loopBtn) loopBtn.disabled = !loopable;
    };
  }

  return { create, drawRink, teamColors, TEAM_COLORS, bindTransport, buildGameStateIndex };
})();
