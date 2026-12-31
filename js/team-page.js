/* DeepHockey Team Season & Rolling-Window Analytics Controller.
 *
 * Powers /teams/<season>/<team>/ with instant client-side window switching
 * (Full Season, Last 10, Last 5, Home, Away) using exact summed numerators
 * and denominators — never averaging per-game percentages or rates.
 */
'use strict';

(() => {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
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
  const pct = (num, den) => (den > 0 ? (100.0 * num) / den : null);
  const per60 = (val, sec) => (sec >= 60 ? (val * 3600.0) / sec : null);

  let D = null;           // team_data.json
  let TEAM_COL = '#22d3ee';
  const OPP_COL = '#94a3b8';
  const OFF_COL = '#22d3ee';
  const DEF_COL = '#818cf8';
  let ALL_POOL = null;    // Full Season pooled stats (baseline for L10/L5 deltas)
  let CUR_POOL = null;    // Active window pooled stats
  let L10_POOL = null;    // Last-10 pooled stats (for Season story form callouts)
  let trendHitTargets = [];

  const ui = {
    win: 'all',           // 'all' | 'last10' | 'last5' | 'home' | 'away'
    trendMetric: 'vxg_pct',
    hlCat: 'goals',
    mapMode: 'shots',
    mapSide: 'both',
    mapStyle: 'auto',
    mapPlayer: 'all',
    teamGroup: 'overview',
    impMode: 'pg',        // 'pg' | 'tot'
    impSort: 'total',
    impMinGp: 3,
    impSelectedPid: null,
    playerTab: 'possession',
    rateMode: 'pg',       // 'pg' | 'p60' | 'tot'
    ctxMode: 'form',      // 'form' | 'rank' | 'clean'
    playerMinGp: 3,
    lineMinToi: 15,
    sortKey: 'poss_s',
    sortDir: -1,
    userSetMinGp: false,
  };

  function getWindowGameIndices(winKey) {
    const games = D.games || [];
    if (winKey === 'last10') return games.slice(-10).map((g) => g.idx);
    if (winKey === 'last5') return games.slice(-5).map((g) => g.idx);
    if (winKey === 'home') return games.filter((g) => g.side === 'home').map((g) => g.idx);
    if (winKey === 'away') return games.filter((g) => g.side === 'away').map((g) => g.idx);
    return games.map((g) => g.idx);
  }

  function windowLabel(winKey, n) {
    if (winKey === 'last10') return `Last ${n} Games`;
    if (winKey === 'last5') return `Last ${n} Games`;
    if (winKey === 'home') return `Home Games (${n})`;
    if (winKey === 'away') return `Road Games (${n})`;
    return `${D.games[0]?.game_type===3?'Playoffs':'Regular season'} (${n} GP)`;
  }

  // =========================================================================
  // EXACT NUMERATOR / DENOMINATOR POOLING ENGINE
  // =========================================================================
  function poolWindow(winKey) {
    const idxs = getWindowGameIndices(winKey);
    const idxSet = new Set(idxs);
    const games = (D.games || []).filter((g) => idxSet.has(g.idx));
    const n = games.length;
    const gameByIdx = {};
    for (const g of games) gameByIdx[g.idx] = g;

    // 1. Team totals
    const tm = {
      gp: n, w: 0, l: 0, otl: 0, pts: 0, gf: 0, ga: 0,
      vxgf: 0, vxga: 0, pxgf: 0, pxga: 0,
      led_ch: 0, led_fin: 0, led_gt: 0, led_un: 0,
      pf: 0, pa: 0, ozf: 0, nzf: 0, dzf: 0, oza: 0, nza: 0, dza: 0,
      p5f: 0, p5a: 0, oz5f: 0, oz5a: 0,
      zt_f_sum: 0, zt_f_n: 0, zt_a_sum: 0, zt_a_n: 0,
      ent_c: 0, ent_d: 0, opp_ent_c: 0, opp_ent_d: 0,
      ex_c: 0, ex_f: 0, ex_tot: 0, opp_ex_c: 0, opp_ex_f: 0, opp_ex_tot: 0,
      p_tot: 0, p_rr: 0, p_slot: 0, p_bo: 0, p_ze: 0,
      op_tot: 0, op_rr: 0, op_slot: 0, op_bo: 0, op_ze: 0,
      s_cov: 0, s_op: 0, s_rr: 0, s_ot: 0, s_qr: 0,
      os_cov: 0, os_op: 0, os_rr: 0, os_ot: 0, os_qr: 0,
      d_gs: 0, d_gn: 0, d_df: 0, d_ea: 0, d_om: 0, d_tc: 0, d_tk: 0, d_ozfc: 0, d_cto_seq: 0, d_cto_xga: 0, d_cto_g: 0,
      od_gs: 0, od_gn: 0, od_df: 0, od_ea: 0, od_om: 0, od_tc: 0, od_tk: 0, od_ozfc: 0, od_cto_seq: 0, od_cto_xga: 0, od_cto_g: 0,
      sog: 0, opp_sog: 0, pp_g: 0, pp_opps: 0, pk_ga: 0, pk_opps: 0,
      fo_sum: 0, fo_n: 0, ofo_sum: 0, ofo_n: 0,
      hits: 0, opp_hits: 0, blk: 0, opp_blk: 0, tk: 0, opp_tk: 0, gv: 0, opp_gv: 0,
      origins_for: { rush: [0, 0, 0], sustained: [0, 0, 0], faceoff: [0, 0, 0], power_play: [0, 0, 0], untracked: [0, 0, 0] },
      origins_ag: { rush: [0, 0, 0], sustained: [0, 0, 0], faceoff: [0, 0, 0], power_play: [0, 0, 0], untracked: [0, 0, 0] },
    };

    for (const g of games) {
      if (g.res === 'W') tm.w++; else if (g.res === 'OTL') tm.otl++; else tm.l++;
      tm.pts += g.pts || 0;
      if (g.outcome==='SO') tm.shootout=(tm.shootout || 0)+Math.sign(g.gf-g.ga);
      tm.gf += g.gf || 0; tm.ga += g.ga || 0;
      tm.vxgf += g.vxgf || 0; tm.vxga += g.vxga || 0;
      tm.pxgf += g.pxgf || 0; tm.pxga += g.pxga || 0;
      const ld = g.ledger || {};
      tm.led_ch += ld.chances || 0; tm.led_fin += ld.finishing || 0;
      tm.led_gt += ld.goaltending || 0; tm.led_un += ld.unsplit || 0;
      tm.pf += g.poss_for_s || 0; tm.pa += g.poss_ag_s || 0;
      tm.ozf += g.oz_poss_for_s || 0; tm.nzf += g.nz_poss_for_s || 0; tm.dzf += g.dz_poss_for_s || 0;
      tm.oza += g.oz_poss_ag_s || 0; tm.nza += g.nz_poss_ag_s || 0; tm.dza += g.dz_poss_ag_s || 0;
      tm.p5f += g.poss5_for_s || 0; tm.p5a += g.poss5_ag_s || 0;
      tm.oz5f += g.oz_poss5_for_s || 0; tm.oz5a += g.oz_poss5_ag_s || 0;
      if (g.zt_oz_frac != null) { tm.zt_f_sum += g.zt_oz_frac * 100; tm.zt_f_n++; }
      if (g.zt_opp_oz_frac != null) { tm.zt_a_sum += g.zt_opp_oz_frac * 100; tm.zt_a_n++; }
      tm.ent_c += g.ent_c || 0; tm.ent_d += g.ent_d || 0;
      tm.opp_ent_c += g.opp_ent_c || 0; tm.opp_ent_d += g.opp_ent_d || 0;
      tm.ex_c += g.ex_c || 0; tm.ex_f += g.ex_f || 0; tm.ex_tot += g.ex_tot || 0;
      tm.opp_ex_c += g.opp_ex_c || 0; tm.opp_ex_f += g.opp_ex_f || 0; tm.opp_ex_tot += g.opp_ex_tot || 0;
      const p = g.passes || {}, op = g.opp_passes || {};
      tm.p_tot += p.tot || 0; tm.p_rr += p.rr || 0; tm.p_slot += p.slot || 0; tm.p_bo += p.bo || 0; tm.p_ze += p.ze || 0;
      tm.op_tot += op.tot || 0; tm.op_rr += op.rr || 0; tm.op_slot += op.slot || 0; tm.op_bo += op.bo || 0; tm.op_ze += op.ze || 0;
      const s = g.shots || {}, os = g.opp_shots || {};
      tm.s_cov += s.cov || 0; tm.s_op += s.off_pass || 0; tm.s_rr += s.rr || 0; tm.s_ot += s.ot || 0; tm.s_qr += s.qr || 0;
      tm.os_cov += os.cov || 0; tm.os_op += os.off_pass || 0; tm.os_rr += os.rr || 0; tm.os_ot += os.ot || 0; tm.os_qr += os.qr || 0;
      const df = g.def || {}, odf = g.opp_def || {};
      tm.d_gs += df.gap_sum || 0; tm.d_gn += df.gap_n || 0; tm.d_df += df.dumps_forced || 0; tm.d_ea += df.entries_against || 0;
      tm.d_om += df.odd_man || 0; tm.d_tc += df.tight_contests || 0; tm.d_tk += df.tk || 0; tm.d_ozfc += df.oz_fc || 0;
      tm.d_cto_seq += df.cto_seq || 0; tm.d_cto_xga += df.cto_xga || 0; tm.d_cto_g += df.cto_g || 0;
      tm.od_gs += odf.gap_sum || 0; tm.od_gn += odf.gap_n || 0; tm.od_df += odf.dumps_forced || 0; tm.od_ea += odf.entries_against || 0;
      tm.od_om += odf.odd_man || 0; tm.od_tc += odf.tight_contests || 0; tm.od_tk += odf.tk || 0; tm.od_ozfc += odf.oz_fc || 0;
      tm.od_cto_seq += odf.cto_seq || 0; tm.od_cto_xga += odf.cto_xga || 0; tm.od_cto_g += odf.cto_g || 0;
      const b = g.box || {};
      tm.sog += b.sog || 0; tm.opp_sog += b.opp_sog || 0;
      tm.pp_g += b.pp_g || 0; tm.pp_opps += b.pp_opps || 0; tm.pk_ga += b.pk_ga || 0; tm.pk_opps += b.pk_opps || 0;
      if (b.fo_pct != null) { tm.fo_sum += b.fo_pct; tm.fo_n++; }
      if (b.opp_fo_pct != null) { tm.ofo_sum += b.opp_fo_pct; tm.ofo_n++; }
      tm.hits += b.hits || 0; tm.opp_hits += b.opp_hits || 0;
      tm.blk += b.blk || 0; tm.opp_blk += b.opp_blk || 0;
      tm.tk += b.tk || 0; tm.opp_tk += b.opp_tk || 0;
      tm.gv += b.gv || 0; tm.opp_gv += b.opp_gv || 0;
      for (const k of Object.keys(tm.origins_for)) {
        const of_v = (g.origins && g.origins.for && g.origins.for[k]) || [0, 0, 0];
        const oa_v = (g.origins && g.origins.ag && g.origins.ag[k]) || [0, 0, 0];
        tm.origins_for[k][0] += of_v[0]; tm.origins_for[k][1] += of_v[1]; tm.origins_for[k][2] += of_v[2];
        tm.origins_ag[k][0] += oa_v[0]; tm.origins_ag[k][1] += oa_v[1]; tm.origins_ag[k][2] += oa_v[2];
      }
    }

    // 2. Pool Skaters (with exact dressed-games-only off-ice Rel denominators!)
    const skMap = {};
    for (const r of D.skater_games || []) {
      if (!idxSet.has(r.gi)) continue;
      const pid = r.pid;
      let a = skMap[pid];
      if (!a) {
        const info = (D.roster && D.roster[String(pid)]) || {};
        a = skMap[pid] = {
          player_id: pid, name: info.name || String(pid), full: info.full || info.name || String(pid),
          sweater: info.sweater, pos: info.pos || '',
          gp: 0, toi_s: 0, toi5_s: 0, obs5_s: 0,
          g: 0, a: 0, pts: 0, pm: 0, sog: 0, hits: 0, blk: 0, ixg: 0, xgf: 0, xga: 0, cf: 0, ca: 0,
          gs_sum: 0, gs_n: 0, poss_s: 0, best_run: 0,
          pf: 0, pa: 0, ozf: 0, oza: 0, zoz: 0, znz: 0, zdz: 0,
          // Team 5v5 totals strictly across games THIS skater dressed in (exact Rel!)
          t5_obs: 0, t5_pf: 0, t5_pa: 0, t5_ozf: 0, t5_oza: 0, t5_zoz: 0, t5_zdz: 0,
          sa: 0, rr_sa: 0, ot_s: 0, passes: 0, rr: 0, ce: 0, ent5: 0, cx: 0, ex5: 0,
          dtk: 0, ozfc: 0, dzs: 0, ent_t: 0, df: 0, gap_sum: 0, gap_n: 0, c6: 0, lc: 0, cto_seq: 0, cto_xga: 0, cto_g: 0,
          imp_n: 0, imp_off: 0, imp_def: 0, imp_tot: 0,
          b_fin: 0, b_pm: 0, b_pos: 0, b_oi: 0, b_xga: 0, b_sup: 0, b_mic: 0,
          game_rows: [],
        };
      }
      a.gp++;
      a.toi_s += r.toi_s || 0; a.toi5_s += r.toi5_s || 0; a.obs5_s += r.obs5_s || 0;
      a.g += r.g || 0; a.a += r.a || 0; a.pts += r.pts || 0; a.pm += r.pm || 0;
      a.sog += r.sog || 0; a.hits += r.hits || 0; a.blk += r.blk || 0;
      a.ixg += r.ixg || 0; a.xgf += r.xgf || 0; a.xga += r.xga || 0; a.cf += r.cf || 0; a.ca += r.ca || 0;
      if (r.gs != null) { a.gs_sum += r.gs; a.gs_n++; }
      a.poss_s += r.poss_s || 0;
      if ((r.best_run || 0) > a.best_run) a.best_run = r.best_run || 0;
      a.pf += r.pf || 0; a.pa += r.pa || 0; a.ozf += r.ozf || 0; a.oza += r.oza || 0;
      a.zoz += r.zoz || 0; a.znz += r.znz || 0; a.zdz += r.zdz || 0;
      const gg = gameByIdx[r.gi];
      if (gg && gg.t5) {
        a.t5_obs += gg.t5.obs_s || 0;
        a.t5_pf += gg.t5.pf || 0; a.t5_pa += gg.t5.pa || 0;
        a.t5_ozf += gg.t5.ozf || 0; a.t5_oza += gg.t5.oza || 0;
        a.t5_zoz += gg.t5.zoz || 0; a.t5_zdz += gg.t5.zdz || 0;
      }
      a.sa += r.sa || 0; a.rr_sa += r.rr_sa || 0; a.ot_s += r.ot_s || 0;
      a.passes += r.passes || 0; a.rr += r.rr || 0;
      a.ce += r.ce || 0; a.ent5 += r.ent5 || 0; a.cx += r.cx || 0; a.ex5 += r.ex5 || 0;
      a.dtk += r.dtk || 0; a.ozfc += r.ozfc || 0; a.dzs += r.dzs || 0;
      a.ent_t += r.ent_t || 0; a.df += r.df || 0; a.gap_sum += r.gap_sum || 0; a.gap_n += r.gap_n || 0;
      a.c6 += r.c6 || 0; a.lc += r.lc || 0;
      a.cto_seq += r.cto_seq || 0; a.cto_xga += r.cto_xga || 0; a.cto_g += r.cto_g || 0;
      if (r.imp && r.imp.length >= 10) {
        a.imp_n++;
        a.imp_off += r.imp[0]; a.imp_def += r.imp[1]; a.imp_tot += r.imp[2];
        a.b_fin += r.imp[3]; a.b_pm += r.imp[4]; a.b_pos += r.imp[5]; a.b_oi += r.imp[6];
        a.b_xga += r.imp[7]; a.b_sup += r.imp[8]; a.b_mic += r.imp[9];
        a.game_rows.push({ gi: r.gi, g: gg, off: r.imp[0], def: r.imp[1], tot: r.imp[2], pts: r.pts || 0, goals: r.g || 0, ast: r.a || 0, pm: r.pm || 0, poss_s: r.poss_s || 0 });
      }
    }

    const skaters = Object.values(skMap).map((a) => {
      const oi_poss_pct = pct(a.pf, a.pf + a.pa);
      const off_obs = Math.max(0, a.t5_obs - a.obs5_s);
      const off_poss_pct = off_obs >= 60 ? pct(Math.max(0, a.t5_pf - a.pf), Math.max(0, a.t5_pf - a.pf) + Math.max(0, a.t5_pa - a.pa)) : null;
      const oi_poss_rel = (oi_poss_pct != null && off_poss_pct != null) ? (oi_poss_pct - off_poss_pct) : null;

      const oi_oz_poss_60 = per60(a.ozf, a.obs5_s);
      const oi_opp_oz_poss_60 = per60(a.oza, a.obs5_s);
      const off_oza_60 = off_obs >= 60 ? per60(Math.max(0, a.t5_oza - a.oza), off_obs) : null;
      const oi_opp_oz_poss_rel = (oi_opp_oz_poss_60 != null && off_oza_60 != null) ? (oi_opp_oz_poss_60 - off_oza_60) : null;

      const oi_oz_pct = pct(a.zoz, a.zoz + a.znz + a.zdz);
      const oi_oz_share_pct = pct(a.zoz, a.zoz + a.zdz);
      const off_oz_sh = off_obs >= 60 ? pct(Math.max(0, a.t5_zoz - a.zoz), Math.max(0, a.t5_zoz - a.zoz) + Math.max(0, a.t5_zdz - a.zdz)) : null;
      const oi_oz_share_rel = (oi_oz_share_pct != null && off_oz_sh != null) ? (oi_oz_share_pct - off_oz_sh) : null;

      const gp = a.gp || 1;
      const impN = a.imp_n || 1;
      return {
        ...a,
        toi_pg: a.toi_s / gp,
        poss_pg: a.poss_s / gp,
        oi_poss_pct, oi_poss_rel,
        oi_oz_poss_60, oi_opp_oz_poss_60, oi_opp_oz_poss_rel,
        oi_oz_pct, oi_oz_share_pct, oi_oz_share_rel,
        avg_gap_ft: a.gap_n > 0 ? a.gap_sum / a.gap_n : null,
        forced_dump_pct: pct(a.df, a.ent_t),
        cto_xga_p10: a.poss_s >= 60 ? (a.cto_xga / (a.poss_s / 600)) : null,
        gs_pg: a.gs_n > 0 ? a.gs_sum / a.gs_n : null,
        imp_off_pg: a.imp_n ? a.imp_off / impN : 0,
        imp_def_pg: a.imp_n ? a.imp_def / impN : 0,
        imp_tot_pg: a.imp_n ? a.imp_tot / impN : 0,
        bd_tot: [a.b_fin, a.b_pm, a.b_pos, a.b_oi, a.b_xga, a.b_sup, a.b_mic],
        bd_pg: [a.b_fin / impN, a.b_pm / impN, a.b_pos / impN, a.b_oi / impN, a.b_xga / impN, a.b_sup / impN, a.b_mic / impN],
      };
    });

    // 3. Pool Goalies (ours individually + team/opp totals for Team Comparison)
    const glMap = {};
    const glTeam = { t: { sa: 0, sv: 0, ga: 0, vxga: 0, d_s: 0, d_n: 0, bs: 0 }, o: { sa: 0, sv: 0, ga: 0, vxga: 0, d_s: 0, d_n: 0, bs: 0 } };
    for (const r of D.goalie_games || []) {
      if (!idxSet.has(r.gi)) continue;
      const tb = glTeam[r.s];
      if (tb) {
        tb.sa += r.sa || 0; tb.sv += r.sv || 0; tb.ga += r.ga || 0; tb.vxga += r.vxga || 0;
        tb.d_s += r.d_sum || 0; tb.d_n += r.d_n || 0; tb.bs += r.bs || 0;
      }
      if (r.s !== 't') continue;
      let g = glMap[r.pid];
      if (!g) {
        const info = (D.roster && D.roster[String(r.pid)]) || {};
        g = glMap[r.pid] = {
          player_id: r.pid, name: info.name || String(r.pid), sweater: info.sweater,
          gp: 0, toi_s: 0, sa: 0, sv: 0, ga: 0, pxga: 0, vxga: 0,
          d_sum: 0, d_n: 0, s_sum: 0, s_n: 0, bs: 0,
          rr_sv: 0, rr_sa: 0, ot_sv: 0, ot_sa: 0, sc_sv: 0, sc_sa: 0,
        };
      }
      g.gp++;
      g.toi_s += r.toi_s || 0; g.sa += r.sa || 0; g.sv += r.sv || 0; g.ga += r.ga || 0;
      g.pxga += r.pxga || 0; g.vxga += r.vxga || 0;
      g.d_sum += r.d_sum || 0; g.d_n += r.d_n || 0; g.s_sum += r.s_sum || 0; g.s_n += r.s_n || 0;
      g.bs += r.bs || 0;
      g.rr_sv += r.rr_sv || 0; g.rr_sa += r.rr_sa || 0;
      g.ot_sv += r.ot_sv || 0; g.ot_sa += r.ot_sa || 0;
      g.sc_sv += r.sc_sv || 0; g.sc_sa += r.sc_sa || 0;
    }
    const goalies = Object.values(glMap).map((g) => ({
      ...g,
      sv_pct: g.sa > 0 ? g.sv / g.sa : null,
      pbp_gsax: g.pxga - g.ga,
      vision_gsax: g.vxga - g.ga,
      avg_depth_ft: g.d_n > 0 ? g.d_sum / g.d_n : null,
      avg_slide_ft: g.s_n > 0 ? g.s_sum / g.s_n : null,
    })).sort((a, b) => b.toi_s - a.toi_s);

    // 4. Pool 5v5 Units (3F Lines & 2D Pairs)
    const uMap = {};
    for (const u of D.unit_games || []) {
      if (!idxSet.has(u.gi)) continue;
      const key = `${u.k}:${u.uk}`;
      let a = uMap[key];
      if (!a) {
        a = uMap[key] = {
          kind: u.k, uk: u.uk, label: u.lbl, gp: 0,
          toi_s: 0, pf: 0, pa: 0, vxgf: 0, vxga: 0, gf: 0, ga: 0, ce: 0, ent: 0, cx: 0, ex: 0,
        };
      }
      a.gp++;
      a.toi_s += u.toi_s || 0; a.pf += u.pf || 0; a.pa += u.pa || 0;
      a.vxgf += u.vxgf || 0; a.vxga += u.vxga || 0;
      a.gf += u.gf || 0; a.ga += u.ga || 0;
      a.ce += u.ce || 0; a.ent += u.ent || 0; a.cx += u.cx || 0; a.ex += u.ex || 0;
    }
    const units = Object.values(uMap).map((u) => ({
      ...u,
      toi_min: u.toi_s / 60.0,
      poss_pct: pct(u.pf, u.pf + u.pa),
      vxgf_pct: pct(u.vxgf, u.vxgf + u.vxga),
    })).sort((a, b) => b.toi_s - a.toi_s);

    return { winKey, idxs, idxSet, games, tm, skaters, skById: Object.fromEntries(skaters.map((s) => [s.player_id, s])), goalies, glTeam, units };
  }

  // =========================================================================
  // 1. HERO BANNER & KPI STRIP
  // =========================================================================
  function renderHero() {
    const P = CUR_POOL, A = ALL_POOL;
    const t = P.tm, a = A.tm;
    const gp = Math.max(1, t.gp), agp = Math.max(1, a.gp);
    const isSub = ui.win !== 'all';

    document.getElementById('tp-date-span').textContent = P.games.length
      ? `${D.team.season} · ${windowLabel(ui.win, P.games.length)} · ${P.games[0].pretty_date} – ${P.games[P.games.length - 1].pretty_date}`
      : `${D.team.season} · 0 games in this window`;
    document.getElementById('tp-sample-pill').textContent = `✦ ${t.gp} Tracked Games · ${D.provenance.avg_live_play_pct ?? '—'}% Avg Live Play`;
    const record=D.games[0]?.game_type===3 ? `Playoffs <strong>${t.w}–${t.l+t.otl}</strong>` : `Record <strong>${t.w}–${t.l}–${t.otl}</strong> (${t.pts} pts)`;
    document.getElementById('tp-record-line').innerHTML = `${record} · Goals <strong>${t.gf}–${t.ga}</strong> (${fmtSigned(t.gf - t.ga, 0)}) · PP ${t.pp_g}/${t.pp_opps} (${fmtPct(pct(t.pp_g, t.pp_opps))})`;

    const vxgP = pct(t.vxgf, t.vxgf + t.vxga), aVxgP = pct(a.vxgf, a.vxgf + a.vxga);
    const posP = pct(t.pf, t.pf + t.pa), aPosP = pct(a.pf, a.pf + a.pa);
    const ceP = pct(t.ent_c, t.ent_c + t.ent_d), aCeP = pct(a.ent_c, a.ent_c + a.ent_d);
    const rrPg = t.s_rr / gp, aRrPg = a.s_rr / agp;

    const deltaHtml = (cur, base, d = 1, suf = '') => {
      if (!isSub || cur == null || base == null) return '';
      const diff = cur - base;
      const cls = Math.abs(diff) < 0.05 ? 'muted' : (diff > 0 ? 'gp-pos' : 'gp-neg');
      return `<span class="tp-delta-chip ${cls}">${fmtSigned(diff, d, suf)} vs season</span>`;
    };

    document.getElementById('tp-kpi-strip').innerHTML = `
      <div class="tp-kpi-card">
        <div class="tp-kpi-lbl"><span data-stat="vision_xg">✦ Vision xG%</span></div>
        <div class="tp-kpi-val">${fmtPct(vxgP)}</div>
        <div class="tp-kpi-sub">${(t.vxgf / gp).toFixed(2)}–${(t.vxga / gp).toFixed(2)}/GP ${deltaHtml(vxgP, aVxgP, 1, '%')}</div>
      </div>
      <div class="tp-kpi-card">
        <div class="tp-kpi-lbl"><span data-stat="poss_share">✦ Puck Possession</span></div>
        <div class="tp-kpi-val">${fmtPct(posP)}</div>
        <div class="tp-kpi-sub">${mmss(t.ozf / gp)} OZ/GP ${deltaHtml(posP, aPosP, 1, '%')}</div>
      </div>
      <div class="tp-kpi-card">
        <div class="tp-kpi-lbl"><span data-stat="ctrl_entry_pct">✦ 5v5 Ctrl Entry%</span></div>
        <div class="tp-kpi-val">${fmtPct(ceP)}</div>
        <div class="tp-kpi-sub">${(t.ent_c / gp).toFixed(1)} carries/GP ${deltaHtml(ceP, aCeP, 1, '%')}</div>
      </div>
      <div class="tp-kpi-card">
        <div class="tp-kpi-lbl"><span data-stat="rr_shot_assists">✦ Royal Road / GP</span></div>
        <div class="tp-kpi-val">${rrPg.toFixed(1)}</div>
        <div class="tp-kpi-sub">${t.s_rr} cross-seam shots ${deltaHtml(rrPg, aRrPg, 1)}</div>
      </div>`;
  }

  // =========================================================================
  // 2. SEASON / WINDOW STORY & RECENT FORM CALLOUTS
  // =========================================================================
  function renderStory() {
    const P = CUR_POOL, A = ALL_POOL;
    const t = P.tm, gp = Math.max(1, t.gp);
    const ab = D.team.abbrev;
    const diff = t.gf - t.ga;
    document.getElementById('tp-story-heading').textContent = `${windowLabel(ui.win, t.gp)} — Process & Form Story`;

    const pillCls = (v) => (v > 0.5 ? 'gp-pos' : v < -0.5 ? 'gp-neg' : '');
    const callouts = [];

    // 1. Form shift vs full season (always show L10 vs Full Season when on 'all', or active window vs Season on sub-window!)
    const cmpPool = ui.win === 'all' ? L10_POOL : P;
    const cmpLbl = ui.win === 'all' ? 'Last 10 vs Season' : `${windowLabel(ui.win, t.gp)} vs Season`;
    if (cmpPool && cmpPool.tm.gp >= 3 && A.tm.gp > cmpPool.tm.gp) {
      const cVxg = pct(cmpPool.tm.vxgf, cmpPool.tm.vxgf + cmpPool.tm.vxga);
      const aVxg = pct(A.tm.vxgf, A.tm.vxgf + A.tm.vxga);
      const cPos = pct(cmpPool.tm.pf, cmpPool.tm.pf + cmpPool.tm.pa);
      const aPos = pct(A.tm.pf, A.tm.pf + A.tm.pa);
      if (cVxg != null && aVxg != null && cPos != null && aPos != null) {
        callouts.push({
          tag: `Recent Form (${cmpLbl})`,
          html: `<strong>${esc(ab)}</strong> posted <strong>${cVxg.toFixed(1)}% Vision xG%</strong> (${fmtSigned(cVxg - aVxg, 1, ' pp')}) and <strong>${cPos.toFixed(1)}% Puck Possession</strong> (${fmtSigned(cPos - aPos, 1, ' pp')}) across ${cmpPool.tm.gp} games (${cmpPool.tm.w}-${cmpPool.tm.l}-${cmpPool.tm.otl}).`,
        });
      }
    }

    // 2. Top Skater by Net Impact/GP
    const minG = t.gp >= 8 ? 3 : 1;
    const elig = P.skaters.filter((s) => s.gp >= minG);
    if (elig.length) {
      const topImp = elig.slice().sort((a, b) => b.imp_tot_pg - a.imp_tot_pg)[0];
      callouts.push({
        tag: 'Impact Leader (Per Game)',
        html: `<strong>${esc(topImp.name)} (${esc(topImp.pos)})</strong> leads ${esc(ab)} at <strong>${fmtSigned(topImp.imp_tot_pg, 2)} Net/GP</strong> (Off ${fmtSigned(topImp.imp_off_pg, 2)}, Def ${fmtSigned(topImp.imp_def_pg, 2)}) across ${topImp.gp} GP (${topImp.g}G ${topImp.a}A).`,
      });
      const topPoss = elig.slice().sort((a, b) => b.poss_pg - a.poss_pg)[0];
      callouts.push({
        tag: 'Primary Puck Driver',
        html: `<strong>${esc(topPoss.name)}</strong> averages <strong>${mmss(topPoss.poss_pg)}/GP</strong> of controlled possession (${fmtPct(topPoss.oi_poss_pct)} on-ice 5v5, ${fmtPct(topPoss.oi_oz_share_pct)} OZ Share).`,
      });
      const topSA = elig.slice().sort((a, b) => (b.sa / b.gp) - (a.sa / a.gp))[0];
      if (topSA && topSA.sa > 0) {
        callouts.push({
          tag: 'Top Playmaker',
          html: `<strong>${esc(topSA.name)}</strong> creates <strong>${(topSA.sa / topSA.gp).toFixed(1)} shot assists/GP</strong> (${topSA.sa} total · ${topSA.rr_sa} Royal Road · ${topSA.ot_s} fast releases).`,
        });
      }
    }

    // 3. Top 5v5 Line
    const minUnitToi = t.gp >= 15 ? 25 : (t.gp >= 8 ? 10 : 4);
    const topLines = P.units.filter((u) => u.kind === 'line' && u.toi_min >= minUnitToi && u.vxgf_pct != null);
    if (topLines.length) {
      const bestLine = topLines.slice().sort((a, b) => b.vxgf_pct - a.vxgf_pct)[0];
      callouts.push({
        tag: `Top 5v5 Line (≥${minUnitToi}m together)`,
        html: `<strong>${esc(bestLine.label)}</strong> (${bestLine.toi_min.toFixed(1)}m): <strong>${bestLine.vxgf_pct.toFixed(1)}% Vision xG%</strong> (${bestLine.vxgf.toFixed(2)}–${bestLine.vxga.toFixed(2)}), <strong>${bestLine.gf}–${bestLine.ga}</strong> goals, ${fmtPct(bestLine.poss_pct)} possession.`,
      });
    }

    document.getElementById('story-mount').innerHTML = `
      <div class="gp-ledger-box">
        <h3>Goal-Margin Ledger (${esc(ab)} ${fmtSigned(diff, 0)} over ${t.gp} GP)</h3>
        <div class="gp-ledger-headline">
          <span data-stat="vision_xg">Vision xG/GP</span>: <strong>${esc(ab)} ${(t.vxgf / gp).toFixed(2)}</strong> vs <strong>Opp ${(t.vxga / gp).toFixed(2)}</strong>
          <span class="muted" style="font-size:0.82rem; font-weight:400;">(<span data-stat="pbp_xg">PBP xG/GP</span>: ${(t.pxgf / gp).toFixed(2)} – ${(t.pxga / gp).toFixed(2)})</span>
        </div>
        <div class="gp-ledger-pills">
          ${t.shootout ? `<div class="gp-lpill">Shootouts<strong>${fmtSigned(t.shootout,0)}</strong></div>` : ''}
          <div class="gp-lpill" data-stat="chances">Chances (PBP xG)<strong class="${pillCls(t.led_ch)}">${fmtSigned(t.led_ch, 1)}</strong></div>
          <div class="gp-lpill" data-stat="finishing">Finishing<strong class="${pillCls(t.led_fin)}">${fmtSigned(t.led_fin, 1)}</strong></div>
          <div class="gp-lpill" data-stat="goaltending">Goaltending<strong class="${pillCls(t.led_gt)}">${fmtSigned(t.led_gt, 1)}</strong></div>
          ${Math.abs(t.led_un) >= 0.5 ? `<div class="gp-lpill" data-stat="unsplit">EN / 6v5<strong>${fmtSigned(t.led_un, 0)}</strong></div>` : ''}
        </div>
        <table class="gp-table" style="font-size:0.8rem;">
          <thead><tr><th>Summary Metric</th><th class="num">${esc(ab)}</th><th class="num">Opponents</th><th class="num">Edge</th></tr></thead>
          <tbody>
            <tr><td>Goals (Total / Per Game)</td><td class="num">${t.gf} (${(t.gf / gp).toFixed(2)})</td><td class="num">${t.ga} (${(t.ga / gp).toFixed(2)})</td><td class="num ${diff >= 0 ? 'gp-pos' : 'gp-neg'}">${fmtSigned(diff, 0)}</td></tr>
            <tr><td><span data-stat="vision_xg">Vision xG</span> (Total / PG)</td><td class="num">${t.vxgf.toFixed(1)} (${(t.vxgf / gp).toFixed(2)})</td><td class="num">${t.vxga.toFixed(1)} (${(t.vxga / gp).toFixed(2)})</td><td class="num ${t.vxgf >= t.vxga ? 'gp-pos' : 'gp-neg'}">${fmtSigned(t.vxgf - t.vxga, 1)}</td></tr>
            <tr><td>Shots on Goal / GP</td><td class="num">${(t.sog / gp).toFixed(1)}</td><td class="num">${(t.opp_sog / gp).toFixed(1)}</td><td class="num">${fmtSigned((t.sog - t.opp_sog) / gp, 1)}</td></tr>
            <tr><td>Special Teams (PP% / PK%)</td><td class="num">PP ${fmtPct(pct(t.pp_g, t.pp_opps))} (${t.pp_g}/${t.pp_opps})</td><td class="num">PK ${fmtPct(t.pk_opps ? (100 * (t.pk_opps - t.pk_ga) / t.pk_opps) : null)}</td><td class="num">${fmtSigned(t.pp_g - t.pk_ga, 0)} G</td></tr>
          </tbody>
        </table>
      </div>
      <div class="gp-callouts-box">
        <h3><span class="gp-dhv-tag">✦ DeepHockeyVision</span> Key Trends &amp; Standouts</h3>
        <div class="gp-callout-list">
          ${callouts.map((c) => `<div class="gp-callout"><span class="gp-callout-tag">${esc(c.tag)}</span>${c.html}</div>`).join('')}
        </div>
      </div>`;
  }

  // =========================================================================
  // 3. GAME-BY-GAME ROLLING TREND CHART (WITH 5-GAME ROLLING AVG)
  // =========================================================================
  function renderTrendChart() {
    const canvas = document.getElementById('trend-canvas');
    const ctx = canvas.getContext('2d');
    const capEl = document.getElementById('trend-caption');
    const games = D.games || [];
    if (!games.length) return;

    const m = ui.trendMetric;
    const isPct = m !== 'net_goals';

    // Per-game raw numerator/denominator for exact 5-game pooled rolling average!
    const rawPair = (g) => {
      if (m === 'vxg_pct') return [g.vxgf || 0, (g.vxgf || 0) + (g.vxga || 0)];
      if (m === 'poss_pct') return [g.poss_for_s || 0, (g.poss_for_s || 0) + (g.poss_ag_s || 0)];
      if (m === 'ce_pct') return [g.ent_c || 0, (g.ent_c || 0) + (g.ent_d || 0)];
      return [(g.gf || 0) - (g.ga || 0), (g.vxgf || 0) - (g.vxga || 0)];
    };

    const pts = games.map((g, i) => {
      const [num, den] = rawPair(g);
      const val = isPct ? (den > 0 ? 100 * num / den : null) : num;
      const val2 = isPct ? null : den; // Vision xG diff for net_goals mode
      // 5-game exact pooled rolling window ending at i
      const lo = Math.max(0, i - 4);
      let rNum = 0, rDen = 0;
      for (let j = lo; j <= i; j++) {
        const [jn, jd] = rawPair(games[j]);
        rNum += jn; rDen += jd;
      }
      const roll = isPct ? (rDen > 0 ? 100 * rNum / rDen : null) : (rDen / (i - lo + 1)); // rolling avg Vision xG diff!
      return { g, i, val, val2, roll, inWin: CUR_POOL.idxSet.has(g.idx) };
    });

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = canvas.clientWidth || 900;
    const H = W < 540 ? 250 : 300;
    canvas.style.height = `${H}px`;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, W, H);

    const padL = W < 540 ? 40 : 58, padR = 18, padT = 28, padB = 34;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const n = pts.length;
    const gx = (i) => padL + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);

    let yMin, yMax, refY;
    if (isPct) {
      yMin = 25; yMax = 75; refY = 50;
      for (const p of pts) {
        if (p.val != null) { yMin = Math.min(yMin, Math.floor(p.val / 5) * 5 - 5); yMax = Math.max(yMax, Math.ceil(p.val / 5) * 5 + 5); }
      }
      yMin = Math.max(0, yMin); yMax = Math.min(100, yMax);
    } else {
      const mx = Math.max(3, ...pts.map((p) => Math.max(Math.abs(p.val || 0), Math.abs(p.val2 || 0))));
      yMin = -Math.ceil(mx); yMax = Math.ceil(mx); refY = 0;
    }
    const gy = (v) => padT + ((yMax - v) / (yMax - yMin)) * plotH;

    // Gridlines + reference 50% / 0 line
    const yTicks = isPct ? [yMin, 50, yMax] : [yMin, 0, yMax];
    ctx.font = '600 10px Inter, system-ui, sans-serif';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (const tv of yTicks) {
      const y = gy(tv);
      ctx.strokeStyle = tv === refY ? 'rgba(226,232,240,0.35)' : 'rgba(148,163,184,0.14)';
      ctx.lineWidth = tv === refY ? 1.3 : 1;
      if (tv === refY) ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(isPct ? `${tv}%` : fmtSigned(tv, 0), padL - 6, y);
    }

    // Highlight active window band if sub-window is contiguous (L10 / L5)
    if (ui.win === 'last10' || ui.win === 'last5') {
      const firstIn = pts.find((p) => p.inWin);
      if (firstIn) {
        const x0 = Math.max(padL, gx(firstIn.i) - 8);
        ctx.fillStyle = 'rgba(34, 211, 238, 0.08)';
        ctx.fillRect(x0, padT, (W - padR) - x0, plotH);
      }
    }

    // Individual game dots / bars
    trendHitTargets = [];
    for (const p of pts) {
      if (p.val == null) continue;
      const x = gx(p.i), y = gy(p.val);
      const col = p.g.res === 'W' ? '#34d399' : (p.g.res === 'OTL' ? '#fbbf24' : '#f87171');
      ctx.save();
      ctx.globalAlpha = p.inWin ? 0.95 : 0.25;
      if (!isPct) {
        // Stem from 0 to goal diff
        ctx.strokeStyle = col; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(x, gy(0)); ctx.lineTo(x, y); ctx.stroke();
      }
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(x, y, p.inWin ? 4.8 : 3.5, 0, 2 * Math.PI); ctx.fill();
      ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.restore();
      trendHitTargets.push({ x, y, p });
    }

    // 5-Game Rolling Average curve
    ctx.save();
    ctx.beginPath();
    let started = false;
    for (const p of pts) {
      if (p.roll == null) continue;
      const x = gx(p.i), y = gy(p.roll);
      if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 2.6;
    ctx.stroke();
    ctx.restore();

    // X-axis date ticks (evenly spaced, guaranteed no right-edge collision)
    ctx.fillStyle = '#94a3b8'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const step = Math.max(1, Math.floor(n / (W < 540 ? 4 : 7)));
    const lastX = Math.min(W - padR - 16, gx(n - 1));
    for (let i = 0; i < n; i += step) {
      const tx = gx(i);
      if (i < n - 1 && (lastX - tx) < 46) continue;
      const lbl = pts[i].g.date.slice(5); // MM-DD
      ctx.fillText(lbl, i === n - 1 ? lastX : tx, H - 20);
    }
    if (n > 1 && ((n - 1) % step !== 0)) {
      ctx.fillText(pts[n - 1].g.date.slice(5), lastX, H - 20);
    }

    // Header legend
    const titles = {
      vxg_pct: 'Vision xG% per game + 5-Game Rolling Average (cyan line)',
      poss_pct: 'Puck Possession% per game + 5-Game Rolling Average (cyan line)',
      ce_pct: '5v5 Controlled Entry% per game + 5-Game Rolling Average (cyan line)',
      net_goals: 'Goal Margin bars (W/OTL/L) vs 5-Game Rolling Vision xG Margin (cyan line)',
    };
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillStyle = '#cbd5e1';
    ctx.font = W < 540 ? '600 10px Inter, system-ui, sans-serif' : '600 11px Inter, system-ui, sans-serif';
    ctx.fillText(titles[m] || '', padL, 8);

    capEl.innerHTML = `<span><span style="color:#34d399;">●</span> Win · <span style="color:#fbbf24;">●</span> OTL · <span style="color:#f87171;">●</span> Loss · <span style="color:#22d3ee;">━</span> 5-Game Rolling Avg</span><span>Click any game dot to open its full game report</span>`;
  }

  // =========================================================================
  // 4. TOP PLAYS OF THE WINDOW
  // =========================================================================
  function renderHighlights() {
    const grid = document.getElementById('hl-grid');
    document.querySelectorAll('#hl-tabs .gp-tab').forEach((b) => b.classList.toggle('active', b.dataset.cat === ui.hlCat));
    let items = (D.highlights || []).filter((h) => CUR_POOL.idxSet.has(h.gi) && h.cat === ui.hlCat);
    if (ui.hlCat === 'goals' || ui.hlCat === 'saves' || ui.hlCat === 'turnovers') {
      items = items.slice().sort((a, b) => (b.vxg || 0) - (a.vxg || 0) || b.gi - a.gi);
    } else {
      items = items.slice().sort((a, b) => b.gi - a.gi);
    }
    const top = items.slice(0, 8);
    if (!top.length) {
      grid.innerHTML = '<p class="muted" style="font-size:0.84rem;">No tracked plays in this category for the active window.</p>';
      return;
    }
    grid.innerHTML = top.map((h) => `
      <a class="tp-hl-card" href="${esc(h.path)}#sec-theater">
        <div class="tp-hl-top">
          <span>${esc(h.date)} · ${esc(h.score)}</span>
          <span>${h.vxg != null ? `xG ${h.vxg.toFixed(2)}` : esc(h.clk)}</span>
        </div>
        <div class="tp-hl-title">${esc(h.title)}</div>
        <div class="tp-hl-sub">${esc(h.anat || h.sub || '')}</div>
        <div class="tp-hl-foot"><span>${esc(h.clk)}</span><span>Open Game &amp; 2D Replay ↗</span></div>
      </a>`).join('');
  }

  // =========================================================================
  // 5. MULTI-GAME TACTICAL RINK MAPS (HEAT MAP + 3-LANE BLUE-LINE BARS)
  // =========================================================================
  function drawHeatGrid(ctx, toPx, grid, nx, ny, rgb, maxAlpha) {
    let maxV = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i] > maxV) maxV = grid[i];
    if (maxV <= 0) return;
    const cellW = 200 / nx, cellH = 85 / ny;
    const [p0, p1] = [toPx(-100, 0), toPx(-100 + cellW, 0)];
    const rPx = Math.max(12, Math.abs(p1[0] - p0[0]) * 1.35);
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        const v = grid[iy * nx + ix];
        if (!v) continue;
        const frac = Math.pow(v / maxV, 0.72);
        const cx = -100 + (ix + 0.5) * cellW;
        const cy = -42.5 + (iy + 0.5) * cellH;
        const [px, py] = toPx(cx, cy);
        const grad = ctx.createRadialGradient(px, py, 0, px, py, rPx);
        grad.addColorStop(0, `rgba(${rgb}, ${(frac * maxAlpha).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath(); ctx.arc(px, py, rPx, 0, 2 * Math.PI); ctx.fill();
      }
    }
  }

  function hexRgb(hex) {
    const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(String(hex || ''));
    return m ? `${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)}` : '34,211,238';
  }

  function renderTacticalMap() {
    const canvas = document.getElementById('tactical-map-canvas');
    const capEl = document.getElementById('map-caption');
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = canvas.clientWidth || 900;
    const padX = W < 520 ? 6 : 14;
    const padY = W < 520 ? 22 : 26;
    const H = Math.round(((W - 2 * padX) / 200) * 85 + padY + 14);
    canvas.style.height = `${H}px`;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const toPx = window.DHRinkReplay.drawRink(ctx, W, H, {
      homeAbbrev: D.team.abbrev,
      awayAbbrev: 'OPP',
      colors: { home: TEAM_COL, away: OPP_COL },
    });

    const tac = D.tactical || {};
    const idxSet = CUR_POOL.idxSet;
    const ab = D.team.abbrev;
    const pidFilter = ui.mapPlayer === 'all' ? null : Number(ui.mapPlayer);
    const sideFilter = pidFilter != null ? 't' : ui.mapSide;

    if (ui.mapMode === 'shots') {
      const shots = (tac.shots || []).filter((s) => {
        if (!idxSet.has(s[0])) return false;
        const isTeam = s[1] === 1;
        if (sideFilter === 't' && !isTeam) return false;
        if (sideFilter === 'o' && isTeam) return false;
        if (pidFilter != null && s[7] !== pidFilter && s[8] !== pidFilter) return false;
        return true;
      });
      const useHeat = ui.mapStyle === 'heat' || (ui.mapStyle === 'auto' && CUR_POOL.games.length > 10 && pidFilter == null);
      if (useHeat) {
        const nx = 24, ny = 12;
        const gT = new Float32Array(nx * ny), gO = new Float32Array(nx * ny);
        for (const s of shots) {
          const ix = Math.max(0, Math.min(nx - 1, Math.floor((s[3] + 100) / 200 * nx)));
          const iy = Math.max(0, Math.min(ny - 1, Math.floor((s[4] + 42.5) / 85 * ny)));
          const wt = Math.max(0.03, s[5] || 0.04); // Weight by Vision xG!
          if (s[1] === 1) gT[iy * nx + ix] += wt; else gO[iy * nx + ix] += wt;
        }
        ctx.save();
        if (toPx.clipRink) toPx.clipRink();
        if (sideFilter !== 'o') drawHeatGrid(ctx, toPx, gT, nx, ny, hexRgb(TEAM_COL), 0.72);
        if (sideFilter !== 't') drawHeatGrid(ctx, toPx, gO, nx, ny, '100,116,139', 0.58);
        ctx.restore();
        // Overlay actual Goals crisply on top of heat map
        const gR = W < 500 ? 3.8 : 5.2;
        for (const s of shots) {
          if (s[2] !== 'G') continue;
          const [px, py] = toPx(s[3], s[4]);
          ctx.fillStyle = s[1] === 1 ? '#facc15' : '#ef4444';
          ctx.beginPath(); ctx.arc(px, py, gR, 0, 2 * Math.PI); ctx.fill();
          ctx.strokeStyle = '#0f172a'; ctx.lineWidth = W < 500 ? 1.2 : 1.6; ctx.stroke();
        }
      } else {
        // Shot Dots + Pre-shot Pass -> Carry segments
        for (const s of shots) {
          if ((s[6] & 1) && s.length >= 11 && s[9] != null && s[10] != null) {
            const [ox, oy] = toPx(s[9], s[10]);
            const hasRecv = s.length >= 13 && s[11] != null && s[12] != null;
            const [rx, ry] = hasRecv ? toPx(s[11], s[12]) : toPx(s[3], s[4]);
            const [sx, sy] = toPx(s[3], s[4]);
            ctx.strokeStyle = (s[6] & 2) ? 'rgba(8,145,178,0.82)' : 'rgba(217,119,6,0.45)';
            ctx.lineWidth = (s[6] & 2) ? 1.8 : 1.1;
            ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(rx, ry); ctx.stroke();
            if (hasRecv) {
              ctx.setLineDash([3, 3]);
              ctx.strokeStyle = 'rgba(71,85,105,0.55)';
              ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(sx, sy); ctx.stroke();
              ctx.setLineDash([]);
            }
          }
          const [sx, sy] = toPx(s[3], s[4]);
          const r = Math.max(2.6, Math.min(8.5, 2.8 + Math.sqrt(s[5] || 0.04) * 7.5));
          ctx.fillStyle = s[2] === 'G' ? '#facc15' : (s[1] === 1 ? TEAM_COL : OPP_COL);
          ctx.globalAlpha = s[2] === 'G' ? 1 : (s[2] === 'S' ? 0.78 : 0.36);
          ctx.beginPath(); ctx.arc(sx, sy, r, 0, 2 * Math.PI); ctx.fill();
          if (s[2] === 'G') { ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 1.6; ctx.stroke(); }
          ctx.globalAlpha = 1;
        }
      }
      const nG = shots.filter((s) => s[2] === 'G').length;
      const nRR = shots.filter((s) => (s[6] & 2)).length;
      capEl.innerHTML = `<span><strong>${shots.length}</strong> shot attempts (${nG} goals · ${nRR} Royal Road) · ${useHeat ? 'xG-Weighted Heat Density + Goals' : 'Dots sized by Vision xG + Pre-Shot Passes'}</span><span>${esc(ab)} attacks → Right · Opponents attack ← Left</span>`;
    } else if (ui.mapMode === 'transitions') {
      const trans = (tac.transitions || []).filter((tr) => {
        if (!idxSet.has(tr[0])) return false;
        const isTeam = tr[2] === 1;
        if (sideFilter === 't' && !isTeam) return false;
        if (sideFilter === 'o' && isTeam) return false;
        if (pidFilter != null && tr[6] !== pidFilter) return false;
        return true;
      });
      // Translucent crossing dots + 3-lane blue-line entry breakdown (Left / Center / Right)
      const lanes = { t: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] }; // [ctrl, total]
      for (const tr of trans) {
        const [px, py] = toPx(tr[4], tr[5]);
        const k = String(tr[3] || '').toUpperCase();
        const isCtrl = ['C', 'CARRY', 'P', 'PASS', 'FWD_KEPT'].includes(k);
        const isUnk = k === 'DK';
        ctx.fillStyle = isUnk ? 'rgba(100,116,139,0.40)' : (isCtrl ? 'rgba(16,185,129,0.55)' : 'rgba(239,68,68,0.45)');
        ctx.beginPath(); ctx.arc(px, py, 2.8, 0, 2 * Math.PI); ctx.fill();
        if (tr[1] === 1 && !isUnk) { // zone entry
          const li = tr[5] < -14.2 ? 0 : (tr[5] <= 14.2 ? 1 : 2);
          const bk = lanes[tr[2] === 1 ? 't' : 'o'][li];
          bk[1]++; if (isCtrl) bk[0]++;
        }
      }
      // Draw crisp 3-lane callout pills along attacking (+25) and defending (-25) blue lines
      const drawLaneBadges = (sideKey, xFt, lblPrefix) => {
        const yCenters = [-28, 0, 28];
        lanes[sideKey].forEach(([c, tot], i) => {
          if (!tot) return;
          const [px, py] = toPx(xFt, yCenters[i]);
          const txt = `${lblPrefix} ${Math.round(100 * c / tot)}% ctrl (${tot})`;
          ctx.font = W < 520 ? '700 9px Inter, system-ui, sans-serif' : '700 10.5px Inter, system-ui, sans-serif';
          const tw = ctx.measureText(txt).width + 12;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
          ctx.strokeStyle = sideKey === 't' ? '#22d3ee' : '#94a3b8';
          ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.roundRect(px - tw / 2, py - 10, tw, 20, 5); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#f8fafc'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(txt, px, py);
        });
      };
      if (sideFilter !== 'o') drawLaneBadges('t', 25, `${ab} Ent:`);
      if (sideFilter !== 't') drawLaneBadges('o', -25, 'Opp Ent:');
      capEl.innerHTML = `<span><strong>${trans.length}</strong> mapped blue-line crossings · <span style="color:#10b981;">●</span> Controlled (Carry/Pass) · <span style="color:#ef4444;">●</span> Dump/Clear</span><span>3-lane badges show Controlled Entry % by ice third</span>`;
    } else {
      // Possession Territory from pooled 20x9 grids
      const nx = tac.grid_nx || 20, ny = tac.grid_ny || 9;
      const gT = new Float32Array(nx * ny), gO = new Float32Array(nx * ny);
      let totSamples = 0;
      ctx.save();
      if (toPx.clipRink) toPx.clipRink();
      if (pidFilter != null) {
        for (const [gi, pid, ci, cnt] of (tac.poss_players || [])) {
          if (pid === pidFilter && idxSet.has(gi)) { gT[ci] += cnt; totSamples += cnt; }
        }
        drawHeatGrid(ctx, toPx, gT, nx, ny, hexRgb(TEAM_COL), 0.82);
      } else {
        for (const gi of CUR_POOL.idxs) {
          const pf = tac.poss_for && tac.poss_for[gi];
          const pa = tac.poss_ag && tac.poss_ag[gi];
          if (pf && sideFilter !== 'o') for (let i = 0; i < pf.length; i++) { gT[i] += pf[i]; totSamples += pf[i]; }
          if (pa && sideFilter !== 't') for (let i = 0; i < pa.length; i++) { gO[i] += pa[i]; totSamples += pa[i]; }
        }
        if (sideFilter !== 'o') drawHeatGrid(ctx, toPx, gT, nx, ny, hexRgb(TEAM_COL), 0.72);
        if (sideFilter !== 't') drawHeatGrid(ctx, toPx, gO, nx, ny, '100,116,139', 0.58);
      }
      ctx.restore();
      const pName = pidFilter != null && D.roster[String(pidFilter)] ? D.roster[String(pidFilter)].name : `${ab} vs Opponents`;
      capEl.innerHTML = `<span>Puck possession territory for <strong>${esc(pName)}</strong> (${totSamples.toLocaleString()} tracked 1 Hz samples across ${CUR_POOL.games.length} GP)</span><span>${esc(ab)} attacks → Right</span>`;
    }

    // Chance Origins pooled table under map
    const gp = Math.max(1, CUR_POOL.tm.gp);
    const oFor = CUR_POOL.tm.origins_for, oAg = CUR_POOL.tm.origins_ag;
    const labels = {
      rush: 'Off the Rush (Carry / Pass Entry ≤6s)',
      sustained: 'Other tracked play',
      faceoff: 'Off OZ Faceoff Win (≤8s)',
      power_play: 'Power Play',
    };
    if ((oFor.untracked[0] + oAg.untracked[0]) > 0) labels.untracked = 'Untracked / Camera Gap';
    document.getElementById('origins-mount').innerHTML = `
      <div class="gp-table-scroll"><table class="gp-table" style="font-size:0.8rem;">
        <thead><tr>
          <th>Chance Origin (DeepHockeyVision)</th>
          <th class="num">${esc(ab)} Att/GP</th><th class="num">${esc(ab)} xG</th><th class="num">${esc(ab)} G</th>
          <th class="num">Opp Att/GP</th><th class="num">Opp xG</th><th class="num">Opp G</th>
        </tr></thead>
        <tbody>${Object.keys(labels).map((k) => {
          const f = oFor[k] || [0, 0, 0], a = oAg[k] || [0, 0, 0];
          return `<tr>
            <td><span data-stat="origin_${k}"><span class="gp-dhv-tag">✦</span> ${labels[k]}</span></td>
            <td class="num">${(f[0] / gp).toFixed(1)}</td><td class="num">${f[1].toFixed(1)}</td><td class="num">${f[2]}</td>
            <td class="num">${(a[0] / gp).toFixed(1)}</td><td class="num">${a[1].toFixed(1)}</td><td class="num">${a[2]}</td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>`;
  }

  // =========================================================================
  // 6. TEAM VS OPPONENTS DIVERGING BARS
  // =========================================================================
  function getTeamRows(pool) {
    const t = pool.tm, gp = Math.max(1, t.gp);
    const gt = pool.glTeam.t, go = pool.glTeam.o;
    const mySvPct = pct(gt.sv, gt.sa), oppSvPct = pct(go.sv, go.sa);
    const myGsax = (gt.vxga - gt.ga) / gp, oppGsax = (go.vxga - go.ga) / gp;
    const myDep = gt.d_n > 0 ? gt.d_s / gt.d_n : null, oppDep = go.d_n > 0 ? go.d_s / go.d_n : null;

    return [
      { g: ['overview', 'passing'], stat: 'vision_xg', label: 'Vision xG / GP', t: t.vxgf / gp, o: t.vxga / gp, fmt: (v) => v.toFixed(2), scale: 1.0, dhv: true },
      { g: ['standard'], stat: 'pbp_xg', label: 'PBP xG / GP (NHL)', t: t.pxgf / gp, o: t.pxga / gp, fmt: (v) => v.toFixed(2), scale: 1.0, dhv: false },
      { g: ['overview', 'possession'], stat: 'poss_share', label: 'Puck Possession Share', t: pct(t.pf, t.pf + t.pa), o: pct(t.pa, t.pf + t.pa), fmt: fmtPct, scale: 10, dhv: true },
      { g: ['overview', 'possession'], stat: 'oz_poss', label: 'OZ Possession / GP', t: t.ozf / gp, o: t.oza / gp, fmt: mmss, scale: 100, dhv: true },
      { g: ['overview', 'passing'], stat: 'off_pass_shots', label: 'Shots off Pre-Shot Pass / GP', t: t.s_op / gp, o: t.os_op / gp, fmt: (v) => v.toFixed(1), scale: 8, dhv: true },
      { g: ['overview', 'transitions'], stat: 'ctrl_entry_pct', label: 'Controlled Entry % (5v5)', t: pct(t.ent_c, t.ent_c + t.ent_d), o: pct(t.opp_ent_c, t.opp_ent_c + t.opp_ent_d), fmt: fmtPct, scale: 14, dhv: true },
      { g: ['overview', 'standard'], stat: 'sog', label: 'Shots on Goal / GP', t: t.sog / gp, o: t.opp_sog / gp, fmt: (v) => v.toFixed(1), scale: 8, dhv: false },
      { g: ['possession'], stat: 'poss_share_5v5', label: '5v5 Possession Share', t: pct(t.p5f, t.p5f + t.p5a), o: pct(t.p5a, t.p5f + t.p5a), fmt: fmtPct, scale: 10, dhv: true },
      { g: ['possession'], stat: 'total_poss', label: 'Controlled Puck Time / GP', t: t.pf / gp, o: t.pa / gp, fmt: mmss, scale: 140, dhv: true },
      { g: ['possession'], stat: 'oz_poss_5v5', label: '5v5 OZ Possession / GP', t: t.oz5f / gp, o: t.oz5a / gp, fmt: mmss, scale: 80, dhv: true },
      { g: ['possession'], stat: 'nz_poss', label: 'NZ Possession / GP', t: t.nzf / gp, o: t.nza / gp, fmt: mmss, scale: 50, neutral: true, dhv: true },
      { g: ['possession'], stat: 'dz_poss', label: 'DZ Possession / GP (lower = less D-zone)', t: t.dzf / gp, o: t.dza / gp, fmt: mmss, scale: 80, higher: false, dhv: true },
      { g: ['possession'], stat: 'oz_time_pct', label: 'Offensive-Zone Puck Time %', t: t.zt_f_n ? t.zt_f_sum / t.zt_f_n : null, o: t.zt_a_n ? t.zt_a_sum / t.zt_a_n : null, fmt: fmtPct, scale: 10, dhv: true },
      { g: ['passing'], stat: 'passes', label: 'Completed Passes / GP', t: t.p_tot / gp, o: t.op_tot / gp, fmt: (v) => v.toFixed(1), scale: 50, dhv: true },
      { g: ['passing'], stat: 'royal_road', label: 'Royal Road Passes / GP', t: t.p_rr / gp, o: t.op_rr / gp, fmt: (v) => v.toFixed(1), scale: 8, dhv: true },
      { g: ['passing'], stat: 'to_slot', label: 'Passes to Slot / GP', t: t.p_slot / gp, o: t.op_slot / gp, fmt: (v) => v.toFixed(1), scale: 8, dhv: true },
      { g: ['passing'], stat: 'rr_shot_assists', label: 'Royal Road Shot Assists / GP', t: t.s_rr / gp, o: t.os_rr / gp, fmt: (v) => v.toFixed(1), scale: 5, dhv: true },
      { g: ['passing'], stat: 'one_timer', label: 'Fast Release Shots / GP', t: t.s_ot / gp, o: t.os_ot / gp, fmt: (v) => v.toFixed(1), scale: 5, dhv: true },
      { g: ['passing'], stat: 'quick_release', label: 'Quick-Release Shots / GP', t: t.s_qr / gp, o: t.os_qr / gp, fmt: (v) => v.toFixed(1), scale: 5, dhv: true },
      { g: ['transitions'], stat: 'entries_5v5', label: '5v5 Zone Entries / GP', t: (t.ent_c + t.ent_d) / gp, o: (t.opp_ent_c + t.opp_ent_d) / gp, fmt: (v) => v.toFixed(1), scale: 10, dhv: true },
      { g: ['transitions'], stat: 'exits_5v5', label: '5v5 Zone Exits / GP', t: t.ex_tot / gp, o: t.opp_ex_tot / gp, fmt: (v) => v.toFixed(1), scale: 10, dhv: true },
      { g: ['transitions'], stat: 'ctrl_exit_pct', label: 'Controlled Exit % (5v5)', t: pct(t.ex_c, t.ex_c + t.ex_f), o: pct(t.opp_ex_c, t.opp_ex_c + t.opp_ex_f), fmt: fmtPct, scale: 14, dhv: true },
      { g: ['transitions'], stat: 'breakouts', label: 'Breakout Passes / GP', t: t.p_bo / gp, o: t.op_bo / gp, fmt: (v) => v.toFixed(1), scale: 14, dhv: true },
      { g: ['transitions'], stat: 'ze_passes', label: 'Zone-Entry Passes / GP', t: t.p_ze / gp, o: t.op_ze / gp, fmt: (v) => v.toFixed(1), scale: 8, dhv: true },
      { g: ['defense'], stat: 'vision_gsax', label: 'Goalie Vision GSAx / GP', t: myGsax, o: oppGsax, fmt: (v) => fmtSigned(v, 2), scale: 1.0, dhv: true },
      { g: ['defense'], stat: 'sv_pct', label: 'Goalie Save %', t: mySvPct, o: oppSvPct, fmt: fmtPct, scale: 5, dhv: false },
      { g: ['defense'], stat: 'goalie_depth', label: 'Goalie Avg Crease Depth', t: myDep, o: oppDep, fmt: (v) => `${v.toFixed(1)} ft`, scale: 2, neutral: true, dhv: true },
      { g: ['defense'], stat: 'big_slides', label: 'Goalie Big Slides / GP', t: gt.bs / gp, o: go.bs / gp, fmt: (v) => v.toFixed(1), scale: 4, neutral: true, dhv: true },
      { g: ['defense'], stat: 'forced_dump_pct', label: 'Opponent Dump-In %', t: pct(t.d_df, t.d_ea), o: pct(t.od_df, t.od_ea), fmt: fmtPct, scale: 14, dhv: true },
      { g: ['defense'], stat: 'odd_man_against', label: 'Odd-Man Rushes Allowed (5v5) / GP', t: t.d_om / gp, o: t.od_om / gp, fmt: (v) => v.toFixed(1), scale: 3, higher: false, dhv: true },
      { g: ['defense'], stat: 'tight_contested_shots', label: 'Tight Shot Contests / GP', t: t.d_tc / gp, o: t.od_tc / gp, fmt: (v) => v.toFixed(1), scale: 8, dhv: true },
      { g: ['defense'], stat: 'direct_takeaways', label: 'Puck Wins / GP (DHV)', t: t.d_tk / gp, o: t.od_tk / gp, fmt: (v) => v.toFixed(1), scale: 8, dhv: true },
      { g: ['defense'], stat: 'oz_forecheck', label: 'OZ Forecheck Recoveries / GP', t: t.d_ozfc / gp, o: t.od_ozfc / gp, fmt: (v) => v.toFixed(1), scale: 5, dhv: true },
      { g: ['defense'], stat: 'costly_to_xga', label: 'Sequence risk / GP', t: t.d_cto_xga / gp, o: t.od_cto_xga / gp, fmt: (v) => v.toFixed(2), scale: 1.0, higher: false, dhv: true },
      { g: ['standard'], stat: 'fo_pct', label: 'Faceoff Win %', t: t.fo_n ? t.fo_sum / t.fo_n : null, o: t.ofo_n ? t.ofo_sum / t.ofo_n : null, fmt: fmtPct, scale: 10, dhv: false },
      { g: ['standard'], stat: 'hits', label: 'Hits / GP (NHL)', t: t.hits / gp, o: t.opp_hits / gp, fmt: (v) => v.toFixed(1), scale: 8, dhv: false },
      { g: ['standard'], stat: 'blocks', label: 'Blocked Shots / GP (NHL)', t: t.blk / gp, o: t.opp_blk / gp, fmt: (v) => v.toFixed(1), scale: 6, dhv: false },
      { g: ['standard'], stat: 'takeaways_nhl', label: 'Takeaways / GP (NHL)', t: t.tk / gp, o: t.opp_tk / gp, fmt: (v) => v.toFixed(1), scale: 4, dhv: false },
      { g: ['standard'], stat: 'giveaways_nhl', label: 'Giveaways / GP (NHL, lower = better)', t: t.gv / gp, o: t.opp_gv / gp, fmt: (v) => v.toFixed(1), scale: 5, higher: false, dhv: false },
    ];
  }

  function renderTeamStats() {
    const mount = document.getElementById('team-stats-mount');
    const ab = D.team.abbrev;
    document.querySelectorAll('#team-tabs .gp-tab').forEach((b) => b.classList.toggle('active', b.dataset.group === ui.teamGroup));
    const rows = getTeamRows(CUR_POOL).filter((r) => r.g.includes(ui.teamGroup) && r.t != null && r.o != null);
    const baseByStat = Object.fromEntries(getTeamRows(ALL_POOL).map((r) => [r.stat, r.t]));
    const isSub = ui.win !== 'all';

    mount.innerHTML = `<div class="gp-diff-head">
      <span><span style="color:${TEAM_COL};">●</span> ${esc(ab)}</span>
      <span class="muted">Bar grows toward advantaged side · Tap/hover any label for definition</span>
      <span>Opponents <span style="color:${OPP_COL};">●</span></span>
    </div>
    <div class="gp-diff-list">${rows.map((r) => {
      const dir = r.higher === false ? -1 : 1;
      const diff = (r.t - r.o) * dir;
      const wPct = Math.min(100, Math.round((Math.abs(diff) / (r.scale || 1)) * 100));
      const teamW = diff > 0 ? wPct : 0;
      const oppW = diff < 0 ? wPct : 0;
      const tFill = r.neutral ? '#64748b' : TEAM_COL;
      const oFill = r.neutral ? '#64748b' : OPP_COL;
      let deltaSub = '';
      if (isSub && baseByStat[r.stat] != null) {
        const d = (r.t - baseByStat[r.stat]) * dir;
        if (Math.abs(r.t - baseByStat[r.stat]) > 0.05) {
          deltaSub = ` <span class="tp-delta-chip ${d > 0 ? 'gp-pos' : 'gp-neg'}" title="vs Full Season">(${fmtSigned(r.t - baseByStat[r.stat], 1)})</span>`;
        }
      }
      return `<div class="gp-diff-row ${r.dhv ? 'is-dhv' : ''}">
        <div class="gp-diff-val away">${esc(r.fmt(r.t))}${deltaSub}</div>
        <div class="gp-bar-half left"><div class="gp-bar-fill" style="width:${teamW}%; background:${tFill};"></div></div>
        <div class="gp-diff-label"><span data-stat="${r.stat}">${r.dhv ? '<span class="dhv-pip">✦</span>' : ''}${esc(r.label)}</span></div>
        <div class="gp-bar-half right"><div class="gp-bar-fill" style="width:${oppW}%; background:${oFill};"></div></div>
        <div class="gp-diff-val home">${esc(r.fmt(r.o))}</div>
      </div>`;
    }).join('')}</div>`;
  }

  // =========================================================================
  // 7. MULTI-GAME PLAYER IMPACT CARD + SPARKLINE DRAWER
  // =========================================================================
  function renderImpact() {
    const mount = document.getElementById('impact-chart-mount');
    const detailMount = document.getElementById('impact-detail-mount');
    document.querySelectorAll('#impact-mode .gp-ctx-btn').forEach((b) => b.classList.toggle('active', b.dataset.imode === ui.impMode));
    document.querySelectorAll('#impact-sort .gp-ctx-btn').forEach((b) => b.classList.toggle('active', b.dataset.sort === ui.impSort));

    const isPg = ui.impMode === 'pg';
    const rows = CUR_POOL.skaters
      .filter((s) => s.gp >= ui.impMinGp && s.imp_n > 0)
      .map((s) => ({
        ...s,
        off: isPg ? s.imp_off_pg : s.imp_off,
        def: isPg ? s.imp_def_pg : s.imp_def,
        tot: isPg ? s.imp_tot_pg : s.imp_tot,
        bd: isPg ? s.bd_pg : s.bd_tot,
      }))
      .sort((a, b) => {
        const k = ui.impSort === 'offense' ? 'off' : (ui.impSort === 'defense' ? 'def' : 'tot');
        return b[k] - a[k];
      });

    if (!rows.length) {
      mount.innerHTML = '<p class="muted" style="padding:1rem;">No skaters meet the minimum GP filter in this window.</p>';
      detailMount.innerHTML = '';
      return;
    }
    if (!rows.some((r) => r.player_id === ui.impSelectedPid)) ui.impSelectedPid = rows[0].player_id;

    let maxExt = isPg ? 1.5 : 5.0;
    for (const r of rows) {
      const posS = Math.max(0, r.off) + Math.max(0, r.def);
      const negS = Math.abs(Math.min(0, r.off)) + Math.abs(Math.min(0, r.def));
      maxExt = Math.max(maxExt, posS, negS, Math.abs(r.tot));
    }
    const axisMax = Math.ceil(maxExt * 2) / 2;
    const pctOf = (v) => Math.min(50, (Math.abs(v) / axisMax) * 50);
    const ticks = [-axisMax, -axisMax / 2, 0, axisMax / 2, axisMax];

    mount.innerHTML = `<div class="imp-axis-row">
      <div class="imp-name-col muted" style="font-size:0.72rem; font-weight:600;">Click skater (${rows.length})</div>
      <div class="imp-track-axis">${ticks.map((t, i) => `<span class="${(i === 1 || i === 3) ? 'imp-mid-tick' : ''}" style="left:${i * 25}%">${t === 0 ? '0' : fmtSigned(t, 1)}</span>`).join('')}</div>
      <div class="imp-net-col muted" style="font-size:0.72rem; font-weight:600;">${isPg ? 'Net/GP' : 'Total'}</div>
    </div>
    <div class="imp-bars-list">${rows.map((r) => {
      let posL = 50, negR = 50;
      const segs = [];
      for (const [val, col] of [[r.off, OFF_COL], [r.def, DEF_COL]]) {
        const w = pctOf(val);
        if (w < 0.25) continue;
        if (val >= 0) {
          segs.push(`<div class="imp-seg" style="left:${posL.toFixed(2)}%; width:${w.toFixed(2)}%; background:${col};"></div>`);
          posL += w;
        } else {
          const left = Math.max(0, negR - w);
          segs.push(`<div class="imp-seg" style="left:${left.toFixed(2)}%; width:${w.toFixed(2)}%; background:${col}; opacity:0.86;"></div>`);
          negR = left;
        }
      }
      const dotPct = Math.max(2, Math.min(98, 50 + (r.tot / axisMax) * 50));
      return `<button type="button" class="imp-row ${r.player_id === ui.impSelectedPid ? 'active' : ''}" data-pid="${r.player_id}">
        <div class="imp-name-col">
          <span class="gp-team-pip" style="background:${TEAM_COL}; height:18px;"></span>
          <span class="imp-nm">${esc(r.name)}</span>
          <span class="imp-meta-mini">${esc(r.pos)} · ${r.gp}GP</span>
        </div>
        <div class="imp-track">
          <div class="imp-gridline" style="left:25%"></div>
          <div class="imp-gridline imp-zero" style="left:50%"></div>
          <div class="imp-gridline" style="left:75%"></div>
          ${segs.join('')}
          <div class="imp-net-dot" style="left:${dotPct.toFixed(2)}%;"></div>
        </div>
        <div class="imp-net-col"><span class="${r.tot >= 0 ? 'gp-pos' : 'gp-neg'}">${fmtSigned(r.tot, 2)}</span></div>
      </button>`;
    }).join('')}</div>`;

    const renderDetail = (row) => {
      if (!row) return;
      const bd = row.bd;
      const compMax = Math.max(isPg ? 0.8 : 2.5, ...bd.map((v) => Math.abs(v)));
      const compRow = (lbl, val, col, statKey) => {
        const w = Math.min(100, Math.round((Math.abs(val) / compMax) * 100));
        const pos = val >= -0.005;
        const cls = Math.abs(val) < 0.005 ? 'muted' : (val > 0 ? 'gp-pos' : 'gp-neg');
        return `<div class="imp-comp-row">
          <span class="imp-comp-lbl" data-stat="${statKey}">${esc(lbl)}</span>
          <div class="imp-comp-track">
            <div class="imp-comp-half left">${!pos ? `<span style="width:${w}%; background:${col}; opacity:0.78;"></span>` : ''}</div>
            <div class="imp-comp-zero"></div>
            <div class="imp-comp-half right">${pos && w > 0 ? `<span style="width:${w}%; background:${col};"></span>` : ''}</div>
          </div>
          <span class="imp-comp-val ${cls}">${fmtSigned(val, 2)}</span>
        </div>`;
      };

      // Game-by-game Net Impact Sparkline (clickable directly to each game report!)
      const gr = row.game_rows.slice().sort((a, b) => a.gi - b.gi);
      const spMax = Math.max(1.5, ...gr.map((x) => Math.abs(x.tot)));
      const sparkHtml = gr.map((x) => {
        const hPct = Math.min(48, Math.round((Math.abs(x.tot) / spMax) * 48));
        const isP = x.tot >= 0;
        const style = isP ? `bottom:50%; height:${hPct}%; background:#34d399;` : `top:50%; height:${hPct}%; background:#f87171;`;
        const tip = `${x.g.pretty_date} ${x.g.side === 'home' ? 'vs' : '@'} ${x.g.opp} (${x.g.res} ${x.g.gf}-${x.g.ga}): Net ${fmtSigned(x.tot, 2)} (Off ${fmtSigned(x.off, 2)}, Def ${fmtSigned(x.def, 2)}, ${x.goals}G ${x.ast}A)`;
        return `<a class="tp-spark-col" href="${esc(x.g.path)}#sec-impact" title="${esc(tip)}"><span class="tp-spark-zero"></span><span class="tp-spark-bar" style="${style}"></span></a>`;
      }).join('');

      const bestGames = gr.slice().sort((a, b) => b.tot - a.tot).slice(0, 3);
      const toughGames = gr.slice().sort((a, b) => a.tot - b.tot).slice(0, 2).filter((x) => x.tot < 0);
      const gameCard = (x) => `
        <a class="imp-play-btn ${x.tot < 0 ? 'is-neg' : 'is-pos'}" href="${esc(x.g.path)}#sec-impact" style="text-decoration:none; display:block;">
          <div class="imp-play-top">
            <span class="imp-play-kind">${x.tot >= 0 ? '▲' : '▼'} ${esc(x.g.side === 'home' ? 'vs' : '@')} ${esc(x.g.opp)} (${esc(x.g.res)} ${x.g.gf}–${x.g.ga})</span>
            <span class="imp-play-clk">${esc(x.g.date.slice(5))}</span>
          </div>
          <div class="imp-play-desc">Net <strong>${fmtSigned(x.tot, 2)}</strong> (Off ${fmtSigned(x.off, 2)} · Def ${fmtSigned(x.def, 2)}) · ${x.goals}G ${x.ast}A · ${mmss(x.poss_s)} poss</div>
          <div class="imp-play-foot"><span class="gp-tag-chip">${esc(x.g.pretty_date)}</span><span class="imp-watch-pill">Open Game ↗</span></div>
        </a>`;

      detailMount.innerHTML = `
        <div class="imp-detail-head">
          <div class="imp-detail-who">
            <span class="gp-team-pip" style="background:${TEAM_COL}; height:28px;"></span>
            <div>
              <div class="imp-detail-name">#${esc(row.sweater)} ${esc(row.full)} <span class="gp-pos-tag">${esc(row.pos)}</span> <span class="muted">${row.gp} GP · ${mmss(row.toi_pg)}/GP</span></div>
              <div class="imp-detail-scores">
                <span data-stat="imp_net">${isPg ? 'Net/GP' : 'Net Total'} <strong class="${row.tot >= 0 ? 'gp-pos' : 'gp-neg'}">${fmtSigned(row.tot, 2)}</strong></span>
                <span data-stat="imp_offense"><i class="imp-sw" style="background:${OFF_COL}"></i> Off <strong>${fmtSigned(row.off, 2)}</strong></span>
                <span data-stat="imp_defense"><i class="imp-sw" style="background:${DEF_COL}"></i> Def <strong>${fmtSigned(row.def, 2)}</strong></span>
              </div>
            </div>
          </div>
          <div class="imp-detail-actions">
            <button type="button" id="imp-btn-map" class="gp-btn gp-btn-dhv-sm">Tactical Map</button>
            <button type="button" id="imp-btn-card" class="gp-btn gp-btn-ghost">Season PNG</button>
          </div>
        </div>

        <div class="tp-spark-box">
          <div class="tp-spark-head"><span>Game-by-Game Net Impact (${gr.length} GP)</span><span>Click any bar → Game Report</span></div>
          <div class="tp-spark-bars">${sparkHtml}</div>
        </div>

        <div class="imp-breakdown-grid">
          <div class="imp-comp-box">
            <h4><i class="imp-sw" style="background:${OFF_COL}"></i> Offense (${isPg ? 'Per GP' : 'Total'})</h4>
            ${compRow('Goals, Assists & ixG', bd[0], OFF_COL, 'off_finishing')}
            ${compRow('Shot Assists & RR', bd[1], OFF_COL, 'off_playmaking')}
            ${compRow('Poss & Transitions', bd[2], OFF_COL, 'off_possession')}
            ${compRow('5v5 xGF & OZ Poss', bd[3], OFF_COL, 'off_on_ice')}
          </div>
          <div class="imp-comp-box">
            <h4><i class="imp-sw" style="background:${DEF_COL}"></i> Defense (${isPg ? 'Per GP' : 'Total'})</h4>
            ${compRow('5v5 xGA Suppression', bd[4], DEF_COL, 'def_xga')}
            ${compRow('5v5 DZ Poss Supp.', bd[5], DEF_COL, 'def_oz_suppress')}
            ${compRow('Puck Wins & Contests', bd[6], DEF_COL, 'def_microstats')}
          </div>
        </div>

        <div class="imp-plays-grid">
          <div class="imp-plays-col">
            <h4>Best Games in Window</h4>
            <div class="imp-play-list">${bestGames.map(gameCard).join('')}</div>
          </div>
          <div class="imp-plays-col">
            <h4>Toughest Games in Window</h4>
            <div class="imp-play-list">${toughGames.length ? toughGames.map(gameCard).join('') : '<p class="muted" style="font-size:0.8rem;">No negative-impact games in this window.</p>'}</div>
          </div>
        </div>`;

      document.getElementById('imp-btn-map').onclick = () => jumpToPlayerMap(row.player_id);
      document.getElementById('imp-btn-card').onclick = () => openPlayerCard(row.player_id);
    };

    mount.querySelectorAll('.imp-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.impSelectedPid = Number(btn.dataset.pid);
        mount.querySelectorAll('.imp-row').forEach((b) => b.classList.toggle('active', Number(b.dataset.pid) === ui.impSelectedPid));
        renderDetail(rows.find((r) => r.player_id === ui.impSelectedPid));
        if (window.innerWidth <= 960) detailMount.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });
    renderDetail(rows.find((r) => r.player_id === ui.impSelectedPid) || rows[0]);
  }

  function exportImpactPng() {
    const isPg = ui.impMode === 'pg';
    const rows = CUR_POOL.skaters
      .filter((s) => s.gp >= ui.impMinGp && s.imp_n > 0)
      .map((s) => ({ ...s, off: isPg ? s.imp_off_pg : s.imp_off, def: isPg ? s.imp_def_pg : s.imp_def, tot: isPg ? s.imp_tot_pg : s.imp_tot }))
      .sort((a, b) => b.tot - a.tot);
    if (!rows.length) return;
    let maxExt = isPg ? 1.5 : 5.0;
    for (const r of rows) maxExt = Math.max(maxExt, Math.max(0, r.off) + Math.max(0, r.def), Math.abs(Math.min(0, r.off)) + Math.abs(Math.min(0, r.def)), Math.abs(r.tot));
    const axisMax = Math.ceil(maxExt * 2) / 2;

    const W = 1200, rowH = 34, topH = 140, botH = 52, scale = 2;
    const H = topH + rows.length * rowH + botH;
    const c = document.createElement('canvas');
    c.width = W * scale; c.height = H * scale;
    const ctx = c.getContext('2d');
    ctx.scale(scale, scale);

    ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = TEAM_COL; ctx.fillRect(0, 0, W, 8);
    ctx.fillStyle = '#fff'; ctx.font = '800 28px Inter, system-ui, sans-serif';
    ctx.fillText(`${D.team.name} (${D.team.season}) — ${windowLabel(ui.win, CUR_POOL.games.length)} Impact`, 36, 52, W - 72);
    ctx.fillStyle = '#94a3b8'; ctx.font = '600 15px Inter, system-ui, sans-serif';
    ctx.fillText(`${isPg ? 'Per-Game Average' : 'Cumulative Total'} · Min ${ui.impMinGp} GP · Record ${CUR_POOL.tm.w}-${CUR_POOL.tm.l}-${CUR_POOL.tm.otl} · Vision xG% ${fmtPct(pct(CUR_POOL.tm.vxgf, CUR_POOL.tm.vxgf + CUR_POOL.tm.vxga))}`, 36, 80, W - 72);

    const chartL = 290, chartR = W - 110, chartW = chartR - chartL, zeroX = chartL + chartW / 2;
    ctx.strokeStyle = 'rgba(226,232,240,0.45)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(zeroX, topH - 12); ctx.lineTo(zeroX, H - botH + 4); ctx.stroke();

    rows.forEach((r, idx) => {
      const y = topH + idx * rowH;
      if (idx % 2 === 0) { ctx.fillStyle = 'rgba(30,41,59,0.4)'; ctx.fillRect(28, y, W - 56, rowH); }
      ctx.fillStyle = '#f8fafc'; ctx.font = '700 14px Inter, system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(`${r.name} (${r.pos}, ${r.gp}GP)`, 42, y + rowH / 2, 235);
      let posX = zeroX, negX = zeroX;
      for (const [val, col] of [[r.off, OFF_COL], [r.def, DEF_COL]]) {
        const w = Math.min(chartW / 2, (Math.abs(val) / axisMax) * (chartW / 2));
        if (w < 1) continue;
        ctx.fillStyle = col;
        if (val >= 0) { ctx.fillRect(posX, y + 7, w, rowH - 14); posX += w; }
        else { ctx.fillRect(negX - w, y + 7, w, rowH - 14); negX -= w; }
      }
      const dx = Math.max(chartL + 4, Math.min(chartR - 4, zeroX + (r.tot / axisMax) * (chartW / 2)));
      ctx.save(); ctx.translate(dx, y + rowH / 2); ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#fff'; ctx.fillRect(-4.5, -4.5, 9, 9); ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 1.5; ctx.strokeRect(-4.5, -4.5, 9, 9);
      ctx.restore();
      ctx.textAlign = 'right'; ctx.fillStyle = r.tot >= 0 ? '#34d399' : '#f87171';
      ctx.fillText(fmtSigned(r.tot, 2), W - 36, y + rowH / 2);
    });

    ctx.textAlign = 'left'; ctx.fillStyle = '#94a3b8'; ctx.font = '500 13px Inter, system-ui, sans-serif';
    ctx.fillText(`www.deephockey.com${D.team.canonical_path} · Open Hockey Tracking Data (CC BY 4.0)`, 36, H - 20);
    const a = document.createElement('a');
    a.download = `deephockey-${D.team.abbrev.toLowerCase()}-${D.team.season}-${ui.win}-impact.png`;
    a.href = c.toDataURL('image/png');
    a.click();
  }

  // =========================================================================
  // 8. SKATERS, GOALIES & 5v5 LINES TABLES (PER GAME / PER 60 / TOTALS)
  // =========================================================================
  function scaleCount(val, r) {
    if (val == null) return null;
    if (ui.rateMode === 'tot') return val;
    if (ui.rateMode === 'p60') return per60(val, r.toi_s);
    return val / Math.max(1, r.gp);
  }

  function scale5v5(val, r) {
    if (val == null) return null;
    if (ui.rateMode === 'tot') return val;
    if (ui.rateMode === 'p60') return per60(val, r.toi5_s || r.obs5_s);
    return val / Math.max(1, r.gp);
  }

  const rateSuf = () => (ui.rateMode === 'tot' ? '' : (ui.rateMode === 'p60' ? '/60' : '/G'));
  const fmtRate = (v, d = 1) => (v == null ? '—' : (ui.rateMode === 'tot' ? String(Math.round(v)) : Number(v).toFixed(d)));

  const TAB_COLS = {
    possession: {
      defaultSort: 'poss_s',
      cols: [
        { k: 'gp', stat: 'gp', label: 'GP', raw: (r) => r.gp, fmt: (v) => String(v) },
        { k: 'toi', stat: 'toi', label: 'TOI/G', raw: (r) => (ui.rateMode === 'tot' ? r.toi_s : r.toi_pg), fmt: (v) => mmss(v) },
        { k: 'poss_s', stat: 'poss_s', label: () => `✦ Poss${rateSuf()}`, dhv: true, bar: true, raw: (r) => scaleCount(r.poss_s, r), fmt: (v) => mmss(v) },
        { k: 'oi_poss_pct', stat: 'oi_poss_pct', label: '✦ 5v5 Poss%', dhv: true, raw: (r) => r.oi_poss_pct, fmt: fmtPct, sub: (r) => r.oi_poss_rel != null ? { txt: `${fmtSigned(r.oi_poss_rel, 1, '%')} rel`, good: r.oi_poss_rel > 0 } : null },
        { k: 'oi_oz_poss_60', stat: 'oi_oz_poss_60', label: '✦ Our OZ/60', dhv: true, raw: (r) => r.oi_oz_poss_60, fmt: (v) => (v != null ? `${Math.round(v)}s` : '—') },
        { k: 'oi_opp_oz_poss_60', stat: 'oi_opp_oz_poss_60', label: '✦ Opp OZ/60', dhv: true, lowerBetter: true, raw: (r) => r.oi_opp_oz_poss_60, fmt: (v) => (v != null ? `${Math.round(v)}s` : '—'), sub: (r) => r.oi_opp_oz_poss_rel != null ? { txt: `${fmtSigned(r.oi_opp_oz_poss_rel, 0, 's')} rel`, good: r.oi_opp_oz_poss_rel < 0 } : null },
        { k: 'oi_oz_pct', stat: 'oi_oz_pct', label: '✦ On-Ice OZ%', dhv: true, raw: (r) => r.oi_oz_pct, fmt: fmtPct },
        { k: 'oi_oz_share_pct', stat: 'oi_oz_share_pct', label: '✦ OZ Share', dhv: true, raw: (r) => r.oi_oz_share_pct, fmt: fmtPct, sub: (r) => r.oi_oz_share_rel != null ? { txt: `${fmtSigned(r.oi_oz_share_rel, 1, '%')} rel`, good: r.oi_oz_share_rel > 0 } : null },
      ],
    },
    playmaking: {
      defaultSort: 'shot_assists',
      cols: [
        { k: 'gp', stat: 'gp', label: 'GP', raw: (r) => r.gp, fmt: (v) => String(v) },
        { k: 'toi', stat: 'toi', label: 'TOI/G', raw: (r) => r.toi_pg, fmt: (v) => mmss(v) },
        { k: 'shot_assists', stat: 'shot_assists', label: () => `✦ Shot Ast${rateSuf()}`, dhv: true, bar: true, raw: (r) => scaleCount(r.sa, r), fmt: (v) => fmtRate(v, 2) },
        { k: 'rr_shot_assists', stat: 'rr_shot_assists', label: () => `✦ RR Ast${rateSuf()}`, dhv: true, raw: (r) => scaleCount(r.rr_sa, r), fmt: (v) => fmtRate(v, 2) },
        { k: 'ot_setups', stat: 'ot_setups', label: () => `✦ Fast releases${rateSuf()}`, dhv: true, raw: (r) => scaleCount(r.ot_s, r), fmt: (v) => fmtRate(v, 2) },
        { k: 'passes', stat: 'passes', label: () => `✦ Passes${rateSuf()}`, dhv: true, raw: (r) => scaleCount(r.passes, r), fmt: (v) => fmtRate(v, 1) },
        { k: 'royal_road', stat: 'royal_road', label: () => `✦ Royal Road${rateSuf()}`, dhv: true, raw: (r) => scaleCount(r.rr, r), fmt: (v) => fmtRate(v, 2) },
        { k: 'ctrl_entries', stat: 'ctrl_entries', label: () => `✦ Ctrl Ent${rateSuf()}`, dhv: true, raw: (r) => scale5v5(r.ce, r), fmt: (v, r) => (ui.rateMode === 'tot' ? (r.ent5 ? `${r.ce}/${r.ent5}` : '—') : fmtRate(v, 2)) },
        { k: 'ctrl_exits', stat: 'ctrl_exits', label: () => `✦ Ctrl Ex${rateSuf()}`, dhv: true, raw: (r) => scale5v5(r.cx, r), fmt: (v, r) => (ui.rateMode === 'tot' ? (r.ex5 ? `${r.cx}/${r.ex5}` : '—') : fmtRate(v, 2)) },
      ],
    },
    box: {
      defaultSort: 'imp_pg',
      cols: [
        { k: 'gp', stat: 'gp', label: 'GP', raw: (r) => r.gp, fmt: (v) => String(v) },
        { k: 'toi', stat: 'toi', label: 'TOI/G', raw: (r) => r.toi_pg, fmt: (v) => mmss(v) },
        { k: 'g', stat: 'g', label: () => `G${rateSuf()}`, raw: (r) => scaleCount(r.g, r), fmt: (v) => fmtRate(v, 2) },
        { k: 'a', stat: 'a', label: () => `A${rateSuf()}`, raw: (r) => scaleCount(r.a, r), fmt: (v) => fmtRate(v, 2) },
        { k: 'pts', stat: 'pts', label: () => `P${rateSuf()}`, raw: (r) => scaleCount(r.pts, r), fmt: (v) => fmtRate(v, 2) },
        { k: 'pm', stat: 'pm', label: '+/-', raw: (r) => r.pm, fmt: (v) => fmtSigned(v, 0) },
        { k: 'sog', stat: 'sog', label: () => `SOG${rateSuf()}`, raw: (r) => scaleCount(r.sog, r), fmt: (v) => fmtRate(v, 1) },
        { k: 'ixg', stat: 'ixg', label: () => `✦ ixG${rateSuf()}`, dhv: true, raw: (r) => scaleCount(r.ixg, r), fmt: (v) => fmtRate(v, 2) },
        { k: 'xgf', stat: 'xgf_xga_5v5', label: '5v5 xG%', raw: (r) => pct(r.xgf, r.xgf + r.xga), fmt: fmtPct, sub: (r) => ({ txt: `${r.xgf.toFixed(1)}–${r.xga.toFixed(1)}`, good: r.xgf >= r.xga }) },
        { k: 'gs', stat: 'gs', label: 'GS/G', raw: (r) => r.gs_pg, fmt: (v) => (v != null ? v.toFixed(2) : '—') },
        { k: 'imp_pg', stat: 'imp_pg', label: '✦ Impact/G', dhv: true, bar: true, raw: (r) => (ui.rateMode === 'tot' ? r.imp_tot : r.imp_tot_pg), fmt: (v) => fmtSigned(v, 2) },
      ],
    },
    defense: {
      defaultSort: 'direct_takeaways',
      cols: [
        { k: 'gp', stat: 'gp', label: 'GP', raw: (r) => r.gp, fmt: (v) => String(v) },
        { k: 'toi', stat: 'toi', label: 'TOI/G', raw: (r) => r.toi_pg, fmt: (v) => mmss(v) },
        { k: 'direct_takeaways', stat: 'direct_takeaways', label: () => `✦ Puck Wins${rateSuf()}`, dhv: true, bar: true, raw: (r) => scaleCount(r.dtk, r), fmt: (v) => fmtRate(v, 2) },
        { k: 'dz_stops', stat: 'dz_stops', label: () => `✦ DZ Stops${rateSuf()}`, dhv: true, raw: (r) => scaleCount(r.dzs, r), fmt: (v) => fmtRate(v, 2) },
        { k: 'oz_forecheck', stat: 'oz_forecheck', label: () => `✦ OZ FC${rateSuf()}`, dhv: true, raw: (r) => scaleCount(r.ozfc, r), fmt: (v) => fmtRate(v, 2) },
        { k: 'shots_contested_6ft', stat: 'shots_contested_6ft', label: () => `✦ Contests${rateSuf()}`, dhv: true, raw: (r) => scaleCount(r.c6, r), fmt: (v) => fmtRate(v, 2) },
        { k: 'lane_contests', stat: 'lane_contests', label: () => `✦ Lane${rateSuf()}`, dhv: true, raw: (r) => scaleCount(r.lc, r), fmt: (v) => fmtRate(v, 2) },
        { k: 'forced_dump_pct', stat: 'forced_dump_pct', label: '✦ Opp Dump%', dhv: true, raw: (r) => r.forced_dump_pct, fmt: fmtPct },
        { k: 'costly_to_xga', stat: 'costly_to_xga', label: () => `✦ TO→xGA${rateSuf()}`, dhv: true, lowerBetter: true, raw: (r) => scaleCount(r.cto_xga, r), fmt: (v) => (v == null ? '—' : Number(v).toFixed(2)), sub: (r) => ({ txt: `${r.cto_g}G · ${r.cto_seq} seq`, good: r.cto_g === 0 }) },
        { k: 'costly_to_xga_p10', stat: 'costly_to_xga_p10', label: '✦ Sequence risk/10m', dhv: true, lowerBetter: true, raw: (r) => r.cto_xga_p10, fmt: (v) => (v != null ? v.toFixed(2) : '—') },
      ],
    },
  };

  function openPlayersGuide() {
    if (!window.DHStatGlossary) return;
    const keys = ui.playerTab === 'goalies'
      ? ['gp', 'toi', 'sv_sa', 'sv_pct', 'pbp_gsax', 'vision_gsax', 'goalie_depth', 'avg_slide', 'big_slides', 'vs_rr', 'vs_1t', 'vs_screened']
      : ui.playerTab === 'lines'
        ? ['unit_type', 'gp', 'unit_toi', 'unit_poss_pct', 'unit_vxg_pct', 'unit_xg', 'unit_gf_ga', 'ctrl_entries', 'ctrl_exits']
        : TAB_COLS[ui.playerTab].cols.map((c) => c.stat || c.k);
    window.DHStatGlossary.openGuide({
      title: `Stats Guide — ${ui.playerTab.toUpperCase()}`,
      subtitle: 'All multi-game percentages & per-60 rates sum raw numerators and denominators across the active window.',
      keys,
    });
  }

  function renderPlayerTables() {
    const mount = document.getElementById('players-mount');
    const noteEl = document.getElementById('context-note');
    document.querySelectorAll('#player-tabs .gp-tab').forEach((b) => b.classList.toggle('active', b.dataset.ptab === ui.playerTab));
    document.querySelectorAll('#rate-mode-bar .gp-ctx-btn').forEach((b) => b.classList.toggle('active', b.dataset.rate === ui.rateMode));
    document.querySelectorAll('#player-ctx-bar .gp-ctx-btn').forEach((b) => b.classList.toggle('active', b.dataset.ctx === ui.ctxMode));
    document.getElementById('min-gp-wrap').hidden = ui.playerTab === 'lines' || ui.playerTab === 'goalies';
    document.getElementById('min-toi-wrap').hidden = ui.playerTab !== 'lines';

    if (ui.playerTab === 'goalies') {
      noteEl.innerHTML = 'Cumulative & weighted-average goaltending metrics across the active window. <span class="muted">Hover or tap any column header for its definition.</span>';
      const gs = CUR_POOL.goalies;
      const gsaxCls = (v) => (v == null || Math.abs(v) < 0.05 ? '' : (v > 0 ? 'gp-pos' : 'gp-neg'));
      const ratio = (sv, sa) => (sa > 0 ? `${sv}/${sa} (${(100 * sv / sa).toFixed(0)}%)` : '—');
      mount.innerHTML = `<table class="gp-table"><thead><tr>
        <th>Goalie</th><th class="num" data-stat="gp">GP</th><th class="num" data-stat="toi">TOI</th><th class="num" data-stat="sv_sa">SV/SA</th><th class="num" data-stat="sv_pct">SV%</th>
        <th class="num" data-stat="pbp_gsax">PBP GSAx</th><th class="num dhv-col" data-stat="vision_gsax">✦ Vision GSAx</th>
        <th class="num dhv-col" data-stat="goalie_depth">✦ Depth</th><th class="num dhv-col" data-stat="avg_slide">✦ Avg Slide</th><th class="num dhv-col" data-stat="big_slides">✦ Big Slides</th>
        <th class="num dhv-col" data-stat="vs_rr">✦ vs Royal Road</th><th class="num dhv-col" data-stat="vs_1t">✦ vs Fast releases</th><th class="num dhv-col" data-stat="vs_screened">✦ In Traffic</th>
      </tr></thead><tbody>${gs.map((g) => `
        <tr>
          <td><div class="gp-player-cell"><span class="gp-team-pip" style="background:${TEAM_COL}"></span><span class="gp-sw">#${g.sweater || ''}</span><strong>${esc(g.name)}</strong></div></td>
          <td class="num">${g.gp}</td>
          <td class="num">${Math.round(g.toi_s / 60)}m</td>
          <td class="num">${g.sv}/${g.sa}</td>
          <td class="num">${g.sv_pct != null ? g.sv_pct.toFixed(3).replace(/^0/, '') : '—'}</td>
          <td class="num ${gsaxCls(g.pbp_gsax)}">${fmtSigned(g.pbp_gsax, 2)}</td>
          <td class="num ${gsaxCls(g.vision_gsax)}"><strong>${fmtSigned(g.vision_gsax, 2)}</strong></td>
          <td class="num">${g.avg_depth_ft != null ? g.avg_depth_ft.toFixed(1) + ' ft' : '—'}</td>
          <td class="num">${g.avg_slide_ft != null ? g.avg_slide_ft.toFixed(1) + ' ft' : '—'}</td>
          <td class="num">${g.bs}</td>
          <td class="num">${ratio(g.rr_sv, g.rr_sa)}</td>
          <td class="num">${ratio(g.ot_sv, g.ot_sa)}</td>
          <td class="num">${ratio(g.sc_sv, g.sc_sa)}</td>
        </tr>`).join('')}</tbody></table>`;
      return;
    }

    if (ui.playerTab === 'lines') {
      const units = CUR_POOL.units.filter((u) => u.toi_min >= ui.lineMinToi);
      noteEl.innerHTML = `Showing ${units.length} exact 5v5 combinations with ≥${ui.lineMinToi} minutes together in ${windowLabel(ui.win, CUR_POOL.games.length)}. <span class="muted">Hover or tap any column header for its definition.</span>`;
      mount.innerHTML = `<table class="gp-table"><thead><tr>
        <th>Unit (5v5)</th><th data-stat="unit_type">Type</th><th class="num" data-stat="gp">GP</th><th class="num" data-stat="unit_toi">5v5 TOI</th>
        <th class="num dhv-col" data-stat="unit_poss_pct">✦ Poss%</th><th class="num dhv-col" data-stat="unit_vxg_pct">✦ Vision xG%</th>
        <th class="num" data-stat="unit_xg">xGF–xGA</th><th class="num" data-stat="unit_gf_ga">GF–GA</th><th class="num dhv-col" data-stat="ctrl_entries">✦ Ctrl Ent</th><th class="num dhv-col" data-stat="ctrl_exits">✦ Ctrl Ex</th>
      </tr></thead><tbody>${units.length ? units.map((u) => `
        <tr>
          <td><div class="gp-player-cell"><span class="gp-team-pip" style="background:${TEAM_COL}"></span><strong>${esc(u.label)}</strong></div></td>
          <td><span class="gp-pos-tag">${u.kind === 'line' ? '3F' : '2D'}</span></td>
          <td class="num">${u.gp}</td>
          <td class="num">${u.toi_min.toFixed(1)}m</td>
          <td class="num"><strong>${fmtPct(u.poss_pct)}</strong></td>
          <td class="num"><strong>${fmtPct(u.vxgf_pct)}</strong></td>
          <td class="num">${u.vxgf.toFixed(2)}–${u.vxga.toFixed(2)}</td>
          <td class="num">${u.gf}–${u.ga}</td>
          <td class="num">${u.ent ? `${u.ce}/${u.ent} (${Math.round(100 * u.ce / u.ent)}%)` : '—'}</td>
          <td class="num">${u.ex ? `${u.cx}/${u.ex} (${Math.round(100 * u.cx / u.ex)}%)` : '—'}</td>
        </tr>`).join('') : `<tr><td colspan="10" class="muted">No 5v5 combinations reached ${ui.lineMinToi}+ minutes in this window — lower the Min 5v5 TOI filter.</td></tr>`}</tbody></table>`;
      return;
    }

    const spec = TAB_COLS[ui.playerTab];
    const elig = CUR_POOL.skaters.filter((s) => s.gp >= ui.playerMinGp);
    const activeCol = spec.cols.find((c) => c.k === ui.sortKey) || spec.cols[0];
    const sortHintHtml = window.DHStatGlossary
      ? window.DHStatGlossary.renderSortHint(activeCol.stat || activeCol.k, ui.sortDir, spec.cols.length)
      : '';
    const ctxLine = ui.ctxMode === 'form'
      ? (ui.win === 'all' ? 'Showing relative splits & ranks across full tracked season. Switch to Last 10 or Last 5 to see live form deltas vs full season!' : `Showing live delta vs each skater's Full Tracked Season rate (${ALL_POOL.games.length} GP).`)
      : (ui.ctxMode === 'rank' ? `Showing team rank among ${elig.length} qualifying skaters (≥${ui.playerMinGp} GP).` : 'Clean view.');
    noteEl.innerHTML = `${sortHintHtml}<div class="gp-ctx-line">${esc(ctxLine)}</div>`;
    const gBtn = noteEl.querySelector('[data-action="open-player-guide"]');
    if (gBtn) gBtn.addEventListener('click', openPlayersGuide);

    // Competition ranks & maxes
    const ranks = {}, maxes = {};
    for (const c of spec.cols) {
      const vals = elig.map((s) => ({ pid: s.player_id, v: c.raw(s) })).filter((x) => x.v != null)
        .sort((a, b) => c.lowerBetter ? (a.v - b.v) : (b.v - a.v));
      ranks[c.k] = {};
      let lastV = null, lastRk = 0;
      vals.forEach((x, i) => {
        if (i === 0 || Math.abs(x.v - lastV) > 1e-9) { lastRk = i + 1; lastV = x.v; }
        ranks[c.k][x.pid] = lastRk;
      });
      maxes[c.k] = Math.max(1e-6, ...vals.map((x) => Math.abs(x.v)));
    }

    const rows = elig.slice().sort((a, b) => {
      const av = activeCol.raw(a), bv = activeCol.raw(b);
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      return (av - bv) * ui.sortDir;
    });

    const isSub = ui.win !== 'all';
    mount.innerHTML = `<table class="gp-table"><thead><tr>
      <th>Skater</th>
      ${spec.cols.map((c) => {
        const lbl = typeof c.label === 'function' ? c.label() : c.label;
        const arrow = ui.sortKey === c.k ? (ui.sortDir < 0 ? ' ↓' : ' ↑') : '';
        return `<th class="num ${c.dhv ? 'dhv-col' : ''}" data-sort="${c.k}" data-stat="${c.stat || c.k}" data-lower="${c.lowerBetter ? '1' : '0'}">${esc(lbl)}${arrow}</th>`;
      }).join('')}
    </tr></thead><tbody>${rows.map((r) => {
      const baseSk = ALL_POOL.skById[r.player_id];
      return `<tr class="clickable" data-pid="${r.player_id}">
        <td><div class="gp-player-cell">
          <span class="gp-team-pip" style="background:${TEAM_COL}"></span>
          <span class="gp-sw">#${r.sweater || ''}</span>
          <strong>${esc(r.name)}</strong>
          <span class="gp-pos-tag">${esc(r.pos)}</span>
        </div></td>
        ${spec.cols.map((c) => {
          const val = c.raw(r);
          const rk = ranks[c.k][r.player_id];
          const podium = (ui.ctxMode !== 'clean' && c.k !== 'gp' && rk <= 3 && val != null && Math.abs(val) > 1e-6)
            ? `<span class="gp-rank-pill gp-rank-${rk}">#${rk}</span>` : '';
          let subHtml = '';
          if (ui.ctxMode === 'rank' && rk && c.k !== 'gp') {
            subHtml = `<div class="gp-cell-sub">#${rk} of ${elig.length}</div>`;
          } else if (ui.ctxMode === 'form') {
            if (isSub && baseSk && c.k !== 'gp' && c.k !== 'toi' && val != null && ui.rateMode !== 'tot') {
              const bv = c.raw(baseSk);
              if (bv != null && Math.abs(val - bv) > 0.05) {
                const d = val - bv;
                const good = c.lowerBetter ? d < 0 : d > 0;
                const dTxt = c.k === 'poss_s' ? `${d >= 0 ? '+' : '−'}${Math.round(Math.abs(d))}s` : fmtSigned(d, Math.abs(d) >= 10 ? 0 : 1);
                subHtml = `<div class="gp-cell-sub ${good ? 'good' : 'bad'}">${dTxt} vs ssn</div>`;
              }
            } else if (c.sub) {
              const sb = c.sub(r);
              if (sb) subHtml = `<div class="gp-cell-sub ${sb.good ? 'good' : 'bad'}">${esc(sb.txt)}</div>`;
            }
          }
          const barHtml = (c.bar && ui.ctxMode !== 'clean' && val != null)
            ? `<div class="gp-micro-bar ${val < 0 ? 'neg' : ''}"><span style="width:${Math.min(100, Math.round((Math.abs(val) / maxes[c.k]) * 100))}%"></span></div>` : '';
          return `<td class="num"><div class="gp-cell-main">${esc(c.fmt(val, r))}${podium}</div>${subHtml}${barHtml}</td>`;
        }).join('')}
      </tr>`;
    }).join('')}</tbody></table>`;

    mount.querySelectorAll('th[data-sort]').forEach((th) => {
      th.addEventListener('click', () => {
        const sk = th.dataset.sort;
        const lower = th.dataset.lower === '1';
        if (ui.sortKey === sk) ui.sortDir *= -1;
        else { ui.sortKey = sk; ui.sortDir = lower ? 1 : -1; }
        renderPlayerTables();
      });
    });
    mount.querySelectorAll('tr[data-pid]').forEach((tr) => {
      tr.addEventListener('click', () => openPlayerCard(Number(tr.dataset.pid)));
    });
  }

  // =========================================================================
  // SHAREABLE PLAYER SEASON CARD (2x HiDPI PNG)
  // =========================================================================
  function openPlayerCard(pid) {
    const sk = CUR_POOL.skById[pid];
    if (!sk) return;
    const dlg = document.getElementById('player-card-dialog');
    const canvas = document.getElementById('pc-canvas');
    const ctx = canvas.getContext('2d');
    document.getElementById('pc-title').textContent = `${sk.full} — ${windowLabel(ui.win, CUR_POOL.games.length)}`;

    const W = 900, H = 520, dpr = 2;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = TEAM_COL; ctx.fillRect(0, 0, W, 10);

    ctx.fillStyle = '#fff'; ctx.font = '800 32px Inter, system-ui, sans-serif';
    ctx.fillText(`#${sk.sweater || ''} ${sk.full}`, 36, 58, 520);
    ctx.fillStyle = '#94a3b8'; ctx.font = '600 17px Inter, system-ui, sans-serif';
    ctx.fillText(`${D.team.abbrev} · ${sk.pos} · ${sk.gp} Tracked GP · ${mmss(sk.toi_pg)} TOI/G · ${windowLabel(ui.win, CUR_POOL.games.length)}`, 36, 90, W - 72);
    ctx.fillStyle = '#22d3ee'; ctx.font = '700 13.5px Inter, system-ui, sans-serif';
    ctx.fillText('✦ DEEPHOCKEYVISION MULTI-GAME REPORT', W - 340, 48, 310);

    const gp = Math.max(1, sk.gp);
    const tiles = [
      { lbl: 'NET IMPACT / GP', val: fmtSigned(sk.imp_tot_pg, 2), sub: `Off ${fmtSigned(sk.imp_off_pg, 2)} · Def ${fmtSigned(sk.imp_def_pg, 2)} (${fmtSigned(sk.imp_tot, 1)} tot)`, dhv: true },
      { lbl: 'PUCK POSSESSION / GP', val: mmss(sk.poss_pg), sub: `${mmss(sk.poss_s)} total · best run ${sk.best_run.toFixed(1)}s`, dhv: true },
      { lbl: '5v5 ON-ICE POSS %', val: fmtPct(sk.oi_poss_pct), sub: sk.oi_poss_rel != null ? `${fmtSigned(sk.oi_poss_rel, 1, '%')} rel · OZ Share ${fmtPct(sk.oi_oz_share_pct)}` : `OZ Share ${fmtPct(sk.oi_oz_share_pct)}`, dhv: true },
      { lbl: '5v5 OPP OZ POSS / 60', val: sk.oi_opp_oz_poss_60 != null ? `${Math.round(sk.oi_opp_oz_poss_60)}s` : '—', sub: sk.oi_opp_oz_poss_rel != null ? `${fmtSigned(sk.oi_opp_oz_poss_rel, 0, 's/60')} vs off-ice` : 'Opp control in our zone', dhv: true },
      { lbl: 'PLAYMAKING & ENTRIES', val: `${(sk.sa / gp).toFixed(1)} SA/G`, sub: `${sk.sa} Shot Ast (${sk.rr_sa} RR) · ${sk.ce}/${sk.ent5} 5v5 Ent`, dhv: true },
      { lbl: 'BOX SCORE & xG', val: `${sk.g}G  ${sk.a}A  ${sk.pts}P`, sub: `5v5 xG% ${fmtPct(pct(sk.xgf, sk.xgf + sk.xga))} · GS/G ${sk.gs_pg != null ? sk.gs_pg.toFixed(2) : '—'}`, dhv: false },
    ];

    tiles.forEach((t, i) => {
      const cx = 36 + (i % 3) * 280, cy = 128 + Math.floor(i / 3) * 165;
      ctx.fillStyle = '#162033';
      ctx.strokeStyle = t.dhv ? 'rgba(34,211,238,0.45)' : 'rgba(148,163,184,0.25)';
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.roundRect(cx, cy, 264, 146, 12); ctx.fill(); ctx.stroke();
      ctx.fillStyle = t.dhv ? '#67e8f9' : '#94a3b8'; ctx.font = '700 13px Inter, system-ui, sans-serif';
      ctx.fillText(t.lbl, cx + 18, cy + 28, 228);
      ctx.fillStyle = '#fff'; ctx.font = '800 30px Inter, system-ui, sans-serif';
      ctx.fillText(t.val, cx + 18, cy + 80, 228);
      ctx.fillStyle = '#cbd5e1'; ctx.font = '500 13px Inter, system-ui, sans-serif';
      ctx.fillText(t.sub, cx + 18, cy + 122, 228);
    });

    ctx.fillStyle = '#94a3b8'; ctx.font = '500 14px Inter, system-ui, sans-serif';
    ctx.fillText(`www.deephockey.com${D.team.canonical_path} · Open Hockey Tracking Data (CC BY 4.0)`, 36, H - 22, W - 72);

    document.getElementById('pc-download').onclick = () => {
      const a = document.createElement('a');
      a.download = `deephockey-${sk.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${D.team.season}-${ui.win}.png`;
      a.href = canvas.toDataURL('image/png');
      a.click();
    };
    document.getElementById('pc-map-btn').onclick = () => { dlg.close(); jumpToPlayerMap(pid); };
    document.getElementById('pc-close').onclick = () => dlg.close();
    if (!dlg.open) dlg.showModal();
  }

  function jumpToPlayerMap(pid) {
    ui.mapSide = 't';
    ui.mapPlayer = String(pid);
    ui.mapMode = 'possession';
    document.getElementById('map-side').value = 't';
    document.getElementById('map-player').value = String(pid);
    document.querySelectorAll('#map-tabs .gp-tab').forEach((b) => b.classList.toggle('active', b.dataset.map === 'possession'));
    renderTacticalMap();
    document.getElementById('sec-maps').scrollIntoView({ behavior: 'smooth' });
  }

  // =========================================================================
  // 9. TRACKED GAME LOG & PROVENANCE
  // =========================================================================
  function renderGameLog() {
    const mount = document.getElementById('gamelog-mount');
    const games = CUR_POOL.games.slice().reverse(); // newest first
    mount.innerHTML = `<table class="gp-table"><thead><tr>
      <th>Date</th><th>Matchup</th><th>Result</th>
      <th class="num dhv-col" data-stat="vision_xg">✦ Vision xG</th>
      <th class="num dhv-col" data-stat="poss_share">✦ Poss%</th>
      <th class="num dhv-col" data-stat="ctrl_entry_pct">✦ Ctrl Ent%</th>
      <th class="num">SOG</th>
      <th>Top Impact Skater</th>
    </tr></thead><tbody>${games.map((g) => {
      const vxP = pct(g.vxgf, g.vxgf + g.vxga);
      const poP = pct(g.poss_for_s, g.poss_for_s + g.poss_ag_s);
      const ceP = pct(g.ent_c, g.ent_c + g.ent_d);
      const outSuf = g.outcome !== 'REG' ? ` (${g.outcome})` : '';
      return `<tr class="clickable" data-href="${esc(g.path)}">
        <td style="white-space:nowrap;">${esc(g.pretty_date)}</td>
        <td><strong>${g.side === 'home' ? 'vs' : '@'} ${esc(g.opp)}</strong></td>
        <td style="white-space:nowrap;"><span class="tp-res-pill tp-res-${esc(g.res)}">${esc(g.res)}</span> ${g.gf}–${g.ga}${esc(outSuf)}</td>
        <td class="num"><strong>${fmtPct(vxP)}</strong> <span class="muted">(${g.vxgf.toFixed(2)}–${g.vxga.toFixed(2)})</span></td>
        <td class="num">${fmtPct(poP)}</td>
        <td class="num">${fmtPct(ceP)}</td>
        <td class="num">${g.box.sog}–${g.box.opp_sog}</td>
        <td>${g.top_skater ? `${esc(g.top_skater.name)} <strong class="${g.top_skater.net >= 0 ? 'gp-pos' : 'gp-neg'}">${fmtSigned(g.top_skater.net, 2)}</strong>` : '—'}</td>
      </tr>`;
    }).join('')}</tbody></table>`;

    mount.querySelectorAll('tr[data-href]').forEach((tr) => {
      tr.addEventListener('click', () => { window.location.href = tr.dataset.href; });
    });
  }

  function renderProvenance() {
    const p = D.provenance || {};
    const cList = (p.contributors || []).map((c) => `@${c.handle} (${c.games}g)`).join(', ') || '@DeepHockey';
    document.getElementById('provenance-mount').innerHTML = `
      <div class="gp-prov-box">
        <h4>Tracked Sample Honesty</h4>
        <p>Active window: <strong>${windowLabel(ui.win, CUR_POOL.games.length)}</strong> (${CUR_POOL.games.length} of ${p.games_tracked} tracked season games${p.excluded_low_coverage ? ` · ${p.excluded_low_coverage} partial-tracking game(s) &lt;${p.min_coverage_pct || 75}% excluded` : ''})</p>
        <p>All phases · Average camera coverage <strong>${p.avg_live_play_pct ?? '—'}%</strong> · Avg valid camera: <strong>${p.avg_camera_valid_pct ?? '—'}%</strong></p>
        <p>All phases · Tracked volume <strong>${(p.total_passes || 0).toLocaleString()}</strong> completed passes · <strong>${(p.total_shots_covered || 0).toLocaleString()}</strong> covered shot attempts</p>
      </div>
      <div class="gp-prov-box">
        <h4>Pooling Methodology &amp; License</h4>
        <p>Every percentage, per-60 rate, and relative split sums raw numerators &amp; denominators across games first (never averages of daily percentages).</p>
        <p>Bundle schema: <strong>v${esc((p.schema_versions || ['0.6.0']).join(', '))}</strong> · License: <strong>${esc(p.license || 'CC-BY-4.0')}</strong></p>
        <p>Contributors: <strong>${esc(cList)}</strong></p>
      </div>`;
  }

  // =========================================================================
  // GLOBAL WINDOW SWITCH & INIT
  // =========================================================================
  function setWindow(winKey, pushUrl = true) {
    ui.win = winKey;
    CUR_POOL = winKey === 'all' ? ALL_POOL : poolWindow(winKey);
    document.querySelectorAll('#window-switcher .gp-ctx-btn').forEach((b) => b.classList.toggle('active', b.dataset.win === winKey));

    // Smart default Min GP / Min TOI when user hasn't manually overridden
    if (!ui.userSetMinGp) {
      const n = CUR_POOL.games.length;
      ui.impMinGp = n <= 6 ? 1 : (n <= 12 ? 2 : 3);
      ui.playerMinGp = ui.impMinGp;
      ui.lineMinToi = n <= 6 ? 5 : (n <= 12 ? 10 : 15);
      const impSel = document.getElementById('impact-min-gp');
      const plSel = document.getElementById('player-min-gp');
      const lnSel = document.getElementById('line-min-toi');
      if (impSel) impSel.value = String(ui.impMinGp);
      if (plSel) plSel.value = String(ui.playerMinGp);
      if (lnSel && lnSel.querySelector(`option[value="${ui.lineMinToi}"]`)) lnSel.value = String(ui.lineMinToi);
    }

    if (pushUrl && window.history && window.history.replaceState) {
      const url = new URL(window.location.href);
      const phase=document.getElementById('team-phase');
      if (phase?.value) url.searchParams.set('phase',phase.value);
      if (winKey === 'all') url.searchParams.delete('window');
      else url.searchParams.set('window', winKey);
      window.history.replaceState({}, '', url.toString());
    }

    renderHero();
    renderStory();
    renderTrendChart();
    renderHighlights();
    renderTacticalMap();
    renderTeamStats();
    renderImpact();
    renderPlayerTables();
    renderGameLog();
    renderProvenance();
  }

  function populateMapPlayers() {
    const sel = document.getElementById('map-player');
    const items = Object.entries(D.roster || {})
      .filter(([, p]) => p.pos !== 'G')
      .map(([pid, p]) => {
        const clean = String(p.name || '').replace(/^(?:[A-Z]\.\s*)+/, '').trim() || p.name;
        return { pid, last: clean, lbl: `${clean}, ${(p.full || p.name || '')[0] || ''}. (#${p.sweater ?? ''} · ${p.pos || ''})` };
      })
      .sort((a, b) => a.last.localeCompare(b.last, undefined, { sensitivity: 'base' }));
    sel.innerHTML = `<option value="all">All ${esc(D.team.abbrev)} Players (A–Z)</option>`
      + items.map((p) => `<option value="${p.pid}">${esc(p.lbl)}</option>`).join('');
  }

  async function init() {
    const url = document.body.dataset.teamJson;
    if (!url) return;
    const res = await fetch(url);
    D = await res.json();
    const cols = window.DHRinkReplay.teamColors(D.team.abbrev, 'OPP');
    TEAM_COL = cols.home;

    const phase = document.getElementById('team-phase');
    const allGames = D.games;
    const phases = [...new Set(allGames.map(g=>g.game_type))].sort();
    const setPhase = value => {
      D.games = allGames.filter(g=>String(g.game_type)===String(value));
      ALL_POOL = poolWindow('all');
      L10_POOL = poolWindow('last10');
      document.querySelector('[data-win="all"]').textContent = 'All ('+D.games.length+')';
    };
    if (phase && phases.length > 1) {
      phase.hidden = false;
      for (const k of phases) phase.add(new Option(k===3?'Playoffs':k===2?'Regular season':'Other',k));
      phase.value = new URL(location.href).searchParams.get('phase') || phases[0];
      if (!phase.value) phase.selectedIndex = 0;
      phase.onchange = () => {setPhase(phase.value); setWindow('all');};
    }
    setPhase(phase?.value || phases[0]);
    populateMapPlayers();

    if (window.DHStatGlossary) {
      window.DHStatGlossary.init();
      const bindG = (id, fn) => { const b = document.getElementById(id); if (b) b.addEventListener('click', fn); };
      bindG('btn-guide-story', () => window.DHStatGlossary.openGuide({ title: 'Season Story & Form Metrics', keys: ['vision_xg', 'pbp_xg', 'chances', 'finishing', 'goaltending', 'unsplit', 'rolling_5g', 'imp_pg'] }));
      bindG('btn-guide-maps', () => window.DHStatGlossary.openGuide({ title: 'Tactical Maps & Chance Origins', keys: ['origin_rush', 'origin_sustained', 'origin_faceoff', 'origin_power_play', 'vision_xg', 'royal_road', 'ctrl_entries'] }));
      bindG('btn-guide-team', () => window.DHStatGlossary.openGuide({ title: 'Team Comparison Metrics', keys: getTeamRows(CUR_POOL).filter((r) => r.g.includes(ui.teamGroup)).map((r) => r.stat) }));
      bindG('btn-guide-impact', () => window.DHStatGlossary.openGuide({ title: 'Multi-Game Impact Ratings', keys: ['imp_pg', 'imp_net', 'imp_offense', 'imp_defense', 'off_finishing', 'off_playmaking', 'off_possession', 'off_on_ice', 'def_xga', 'def_oz_suppress', 'def_microstats'] }));
      bindG('btn-guide-players', openPlayersGuide);
    }

    // Bind global window switcher
    document.querySelectorAll('#window-switcher .gp-ctx-btn').forEach((b) => {
      b.addEventListener('click', () => setWindow(b.dataset.win, true));
    });
    document.getElementById('btn-share-team').addEventListener('click', () => {
      const a = document.createElement('a');
      a.download = `deephockey-${D.team.abbrev.toLowerCase()}-${D.team.season}.png`;
      a.href = './og.png';
      a.click();
    });

    // Trend chart tabs + click/hover
    document.querySelectorAll('#trend-tabs .gp-tab').forEach((b) => {
      b.addEventListener('click', () => {
        ui.trendMetric = b.dataset.metric;
        document.querySelectorAll('#trend-tabs .gp-tab').forEach((x) => x.classList.toggle('active', x === b));
        renderTrendChart();
      });
    });
    const trendCanvas = document.getElementById('trend-canvas');
    const findTrendHit = (ev) => {
      const rect = trendCanvas.getBoundingClientRect();
      const x = ev.clientX - rect.left, y = ev.clientY - rect.top;
      let best = null, bestD = 18;
      for (const h of trendHitTargets) {
        const d = Math.hypot(h.x - x, h.y - y);
        if (d < bestD) { bestD = d; best = h; }
      }
      return best;
    };
    trendCanvas.addEventListener('click', (ev) => {
      const hit = findTrendHit(ev);
      if (hit) window.location.href = hit.p.g.path;
    });
    trendCanvas.addEventListener('mousemove', (ev) => {
      const hit = findTrendHit(ev);
      trendCanvas.style.cursor = hit ? 'pointer' : 'default';
      if (hit) {
        const g = hit.p.g;
        const vTxt = ui.trendMetric === 'net_goals' ? `Margin ${fmtSigned(hit.p.val, 0)} (5G xG ${fmtSigned(hit.p.roll, 2)})` : `${hit.p.val.toFixed(1)}% (5G Avg ${hit.p.roll != null ? hit.p.roll.toFixed(1) + '%' : '—'})`;
        document.getElementById('trend-caption').innerHTML = `<strong>${esc(g.pretty_date)} ${g.side === 'home' ? 'vs' : '@'} ${esc(g.opp)} (${esc(g.res)} ${g.gf}–${g.ga})</strong> · ${vTxt} <span>Click to open game report →</span>`;
      }
    });
    const exportBrandedPng = (srcCanvas, titleText, filename) => {
      const out = document.createElement('canvas');
      const k = Math.max(0.6, srcCanvas.width / 1200);
      const padTop = Math.round(58 * k), padBot = Math.round(42 * k), padX = Math.round(24 * k);
      out.width = srcCanvas.width;
      out.height = srcCanvas.height + padTop + padBot;
      const c = out.getContext('2d');
      c.fillStyle = '#0f172a'; c.fillRect(0, 0, out.width, out.height);
      c.fillStyle = '#f8fafc'; c.font = `700 ${Math.round(24 * k)}px Inter, system-ui, sans-serif`;
      c.fillText(titleText, padX, Math.round(38 * k), out.width - padX * 2);
      c.drawImage(srcCanvas, 0, padTop);
      c.fillStyle = '#94a3b8'; c.font = `500 ${Math.round(17 * k)}px Inter, system-ui, sans-serif`;
      c.fillText('www.deephockey.com · DeepHockeyVision Optical Tracking · Exact Pooled Ratios (CC BY 4.0)', padX, out.height - Math.round(14 * k), out.width - padX * 2);
      const a = document.createElement('a');
      a.download = filename;
      a.href = out.toDataURL('image/png');
      a.click();
    };
    document.getElementById('btn-trend-png').addEventListener('click', () => {
      exportBrandedPng(
        trendCanvas,
        `${D.team.name} (${D.team.season}) · Rolling Process Timeline`,
        `deephockey-${D.team.abbrev.toLowerCase()}-${D.team.season}-trend.png`
      );
    });

    // Highlights tabs
    document.querySelectorAll('#hl-tabs .gp-tab').forEach((b) => {
      b.addEventListener('click', () => { ui.hlCat = b.dataset.cat; renderHighlights(); });
    });

    // Tactical map controls
    document.querySelectorAll('#map-tabs .gp-tab').forEach((b) => {
      b.addEventListener('click', () => {
        ui.mapMode = b.dataset.map;
        document.querySelectorAll('#map-tabs .gp-tab').forEach((x) => x.classList.toggle('active', x === b));
        document.getElementById('map-style').hidden = ui.mapMode !== 'shots';
        renderTacticalMap();
      });
    });
    document.getElementById('map-side').addEventListener('change', (e) => { ui.mapSide = e.target.value; renderTacticalMap(); });
    document.getElementById('map-style').addEventListener('change', (e) => { ui.mapStyle = e.target.value; renderTacticalMap(); });
    document.getElementById('map-player').addEventListener('change', (e) => { ui.mapPlayer = e.target.value; renderTacticalMap(); });
    document.getElementById('btn-map-png').addEventListener('click', () => {
      const mTitles = { shots: 'Shot & Danger Density Map', transitions: 'Blue-Line Entries & Exits Map', possession: 'Puck Possession Territory Map' };
      exportBrandedPng(
        document.getElementById('tactical-map-canvas'),
        `${D.team.abbrev} ${D.team.season} (${winLabel(ui.win, CUR_POOL.games.length)}) · ${mTitles[ui.mapMode]}`,
        `deephockey-${D.team.abbrev.toLowerCase()}-${D.team.season}-${ui.win}-${ui.mapMode}.png`
      );
    });

    // Team tabs
    document.querySelectorAll('#team-tabs .gp-tab').forEach((b) => {
      b.addEventListener('click', () => { ui.teamGroup = b.dataset.group; renderTeamStats(); });
    });

    // Impact controls
    document.querySelectorAll('#impact-mode .gp-ctx-btn').forEach((b) => {
      b.addEventListener('click', () => { ui.impMode = b.dataset.imode; renderImpact(); });
    });
    document.querySelectorAll('#impact-sort .gp-ctx-btn').forEach((b) => {
      b.addEventListener('click', () => { ui.impSort = b.dataset.sort; renderImpact(); });
    });
    document.getElementById('impact-min-gp').addEventListener('change', (e) => {
      ui.userSetMinGp = true; ui.impMinGp = Number(e.target.value); renderImpact();
    });
    document.getElementById('btn-impact-png').addEventListener('click', exportImpactPng);

    // Player table controls
    document.querySelectorAll('#player-tabs .gp-tab').forEach((b) => {
      b.addEventListener('click', () => {
        ui.playerTab = b.dataset.ptab;
        if (TAB_COLS[ui.playerTab]) { ui.sortKey = TAB_COLS[ui.playerTab].defaultSort; ui.sortDir = -1; }
        renderPlayerTables();
      });
    });
    document.querySelectorAll('#rate-mode-bar .gp-ctx-btn').forEach((b) => {
      b.addEventListener('click', () => { ui.rateMode = b.dataset.rate; renderPlayerTables(); });
    });
    document.querySelectorAll('#player-ctx-bar .gp-ctx-btn').forEach((b) => {
      b.addEventListener('click', () => { ui.ctxMode = b.dataset.ctx; renderPlayerTables(); });
    });
    document.getElementById('player-min-gp').addEventListener('change', (e) => {
      ui.userSetMinGp = true; ui.playerMinGp = Number(e.target.value); renderPlayerTables();
    });
    document.getElementById('line-min-toi').addEventListener('change', (e) => {
      ui.userSetMinGp = true; ui.lineMinToi = Number(e.target.value); renderPlayerTables();
    });

    window.addEventListener('resize', () => { renderTrendChart(); renderTacticalMap(); });

    // Check URL ?window= parameter
    const qWin = new URLSearchParams(window.location.search).get('window');
    const validWins = ['all', 'last10', 'last5', 'home', 'away'];
    setWindow(validWins.includes(qWin) ? qWin : 'all', false);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
