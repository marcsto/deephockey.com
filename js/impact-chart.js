/* DeepHockey Player Offense & Defense Impact Card (Reddit-style diverging bar chart
 * + clickable play-by-play evidence drawer linked directly to 2D Rink Replay).
 */
'use strict';

window.DHImpactChart = (() => {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtS = (v) => {
    if (v == null || !Number.isFinite(Number(v))) return '0.00';
    const n = Number(v);
    if (Math.abs(n) < 0.005) return '0.00';
    return `${n > 0 ? '+' : '−'}${Math.abs(n).toFixed(2)}`;
  };

  const OFF_COL = '#22d3ee';  // DeepHockey cyan for Offense
  const DEF_COL = '#818cf8';  // Indigo-violet for Defense

  function init(G, COLORS, onJumpReplay, onOpenPlayerCard, onShowOnMap) {
    const mount = document.getElementById('impact-chart-mount');
    const detailMount = document.getElementById('impact-detail-mount');
    if (!mount || !G.player_impact || !G.player_impact.skaters) return;

    const legacy = G.player_impact.skaters;
    const preview = G.player_impact_v3;
    const version = 'V' + (preview?.revision || '3');
    let v3 = preview?.contract === 'player_impact_v003' && !!preview.skaters?.length;
    let allRows = v3 ? preview.skaters : legacy;
    const section = mount.closest('#sec-impact');
    const controls = section.querySelector('.gp-impact-controls');
    if (v3) {
      controls.insertAdjacentHTML('afterbegin', `
        <div class="gp-context-bar" id="impact-version" role="group" aria-label="Impact model">
          <button type="button" class="gp-ctx-btn active" data-version="3" aria-pressed="true">${esc(version)}</button>
          <button type="button" class="gp-ctx-btn" data-version="2" aria-pressed="false">V2 · Original</button>
        </div>`);
      const buttons = controls.querySelectorAll('#impact-version button');
      buttons.forEach(btn => btn.addEventListener('click', () => {
        v3 = btn.dataset.version === '3';
        allRows = v3 ? preview.skaters : legacy;
        buttons.forEach(b => {
          b.classList.toggle('active', b === btn);
          b.setAttribute('aria-pressed', String(b === btn));
        });
        renderBars();
      }));
    } else if (preview?.unavailable) {
      const coverage = G.provenance?.coverage?.live_play_pct;
      const reason = coverage != null && coverage < 75
        ? `Tracking covers ${coverage.toFixed(1)}% of live play. V3.6 needs at least 75% so gaps in the broadcast have less influence on player ratings.`
        : preview.unavailable;
      section.querySelector('.gp-impact-toolbar').insertAdjacentHTML('beforebegin',
        `<p class="gp-sec-sub">Showing V2. ${esc(reason)}</p>`);
    }
    if (!allRows.length) return;

    const state = {
      side: 'both',       // 'both' | 'away' | 'home'
      sortBy: 'total',    // 'total' | 'offense' | 'defense'
      selectedId: allRows[0].player_id,
    };

    // Global symmetric scale across the whole game so bars stay comparable when filtering teams
    let maxExtent = 1.5;
    let maxComp = 1.0;
    for (const r of [...legacy, ...(preview?.skaters || [])]) {
      const posSum = Math.max(0, r.offense) + Math.max(0, r.defense);
      const negSum = Math.max(0, -r.offense) + Math.max(0, -r.defense);
      maxExtent = Math.max(maxExtent, posSum, negSum, Math.abs(r.total));
      const b = r.breakdown || {};
      for (const v of Object.values(b)) {
        if (v != null && Number.isFinite(Number(v))) maxComp = Math.max(maxComp, Math.abs(Number(v)));
      }
    }
    const axisMax = Math.ceil(maxExtent * 2) / 2; // round up to nearest 0.5
    const compMax = Math.ceil(maxComp * 2) / 2;   // dynamic component bar scale (never clips high outliers)

    function filteredRows() {
      return allRows
        .filter((r) => state.side === 'both' || r.team_side === state.side)
        .slice()
        .sort((a, b) => (b[state.sortBy] - a[state.sortBy]));
    }

    function sharedLeaders(rows) {
      if (!v3 || !rows.length || !Number.isInteger(preview.lead_margin_cents)) return [];
      const floor = Math.round(rows[0][state.sortBy] * 100) - preview.lead_margin_cents;
      const group = rows.filter(r => Math.round(r[state.sortBy] * 100) >= floor);
      return group.length > 1 ? group : [];
    }

    function leadMessage(leaders) {
      const metric = {total: 'net impact', offense: 'offense', defense: 'defense'}[state.sortBy];
      return `Shared lead in ${metric} · ${leaders.length} skaters within ${(preview.lead_margin_cents / 100).toFixed(2)} of the top score`;
    }

    const perLabel = (p) => {
      const n = Number(p || 1);
      return n <= 3 ? `P${n}` : n === 4 ? 'OT' : `${n - 3}OT`;
    };
    const fmtPlayClk = (clk) => String(clk || '').replace(/^P(\d+)\b/, (_, n) => perLabel(n));

    function eventLine(sh, text, flagMissing = false) {
      const seg = G.provenance.segments.find(x => x.seg === sh.seg);
      const jump = !sh.conflict && Number.isFinite(sh.vt) && seg?.p === sh.p && sh.vt >= seg.v[0] && sh.vt <= seg.v[1];
      const label = `${perLabel(sh.p)} ${sh.clk}`;
      return `<p>${jump ? `<button type="button" class="imp-event" data-event="${esc(sh.eid)}">▶ ${esc(label)}</button>` : esc(label)} · ${esc(text)}${!jump && flagMissing ? ' · No replay' : ''}</p>`;
    }

    function blockSummary(row) {
      const m = row.inputs;
      const ids = new Set(m.block_ids);
      const events = G.tactical_maps.shots.filter(sh => ids.has(sh.eid)).map(sh => {
        const shooter = G.skaters.find(x => x.player_id === sh.pid)?.name;
        return eventLine(sh, shooter ? `Shot by ${shooter}` : 'Opponent shot', true);
      }).join('');
      return `<details class="gi-detail imp-blocks">
        <summary>${ids.size} shot block${ids.size === 1 ? '' : 's'} at 5-on-5 · ${fmtS(row.breakdown.blocks)}${ids.size >= preview.block_limit ? ' (cap)' : ''}</summary>
        <p>Each confirmed block of an opponent’s shot adds 0.05, up to 0.15 per game. Zero blocks cost nothing.</p>
        ${events}
        <p>Tracking also saw ${m.close || 0} close contests, ${m.lane || 0} lane contests and ${m.gap || 0} nearby dump-ins. These counts don’t affect the score because distance alone can’t tell us who was supposed to cover the shooter.</p>
      </details>`;
    }

    function securitySummary(row) {
      if (!row.security) return '';
      const events = row.security;
      const names = {win:'Direct win', loss:'Direct loss', recovery:'Loose-puck recovery',
        exit:'Exit without control', clear:'Penalty-kill clear'};
      const count = kind => events.filter(e => e.kind === kind).length;
      const list = events.map((e,i) => {
        const seg = G.provenance.segments.find(x => x.seg === e.seg);
        const jump = Number.isFinite(e.vt) && seg?.p === e.p && e.vt >= seg.v[0] && e.vt <= seg.v[1];
        const pr = G.game?.periods.find(p => p.number === e.p);
        const left = pr && e.t != null ? Math.max(0, Math.round(pr.start_sec + pr.length_sec - e.t)) : null;
        const clock = left == null ? 'Segment ' + e.seg : `${perLabel(e.p)} ${Math.floor(left/60)}:${String(left%60).padStart(2,'0')}`;
        const other = G.skaters.find(s => s.player_id === e.other)?.name;
        const why = e.reason === 'faceoff' ? 'Excluded · near a faceoff' :
          e.reason ? 'Excluded · control unconfirmed' :
          e.kind === 'clear' ? 'Included in the penalty-kill adjustment' :
          e.kind === 'exit' ? '5-on-5 · team lost possession on exit' :
          `${e.duration < 1 ? 'Brief touch' : 'Control'} · ${e.duration.toFixed(1)}s`;
        const units = e.units ? (e.units > 0 ? '+' : '−') + Math.abs(e.units) : '';
        return `<button type="button" class="imp-security-play" data-idx="${i}" data-kind="${e.kind}" ${jump ? '' : 'disabled'}>
          <span>${jump ? '▶ ' : ''}${esc(clock)} · ${names[e.kind]}${other ? ' · ' + esc(other) : ''}</span>
          <small>${why}${units ? ' · ' + units + ' units' : ''}${e.risk ? ' · ' + e.risk.toFixed(2) + ' xG charged' : ''}${jump ? '' : ' · No replay'}</small>
        </button>`;
      }).join('');
      const m = row.inputs;
      const skaters = new Map(G.skaters.map(s => [s.player_id,s]));
      const peers = preview.skaters.filter(r => (r.pos === 'D') === (row.pos === 'D'));
      const balance = r => r.inputs.security_units - 15 * (r.inputs.risk || 0);
      const exits = r => skaters.get(r.player_id).failed_exits;
      const minutes = r => r.inputs.tracked_s;
      const five = r => {
        const sk = skaters.get(r.player_id);
        return Math.min(sk.toi_5v5_sec || 0,sk.toi_5v5_obs_s || 0);
      };
      const compare = (measure, time, weight) => {
        const group = peers.filter(r => time(r) > 0);
        const sum = fn => group.reduce((total,r) => total + fn(r),0);
        const expected = sum(measure) * time(row) / (sum(time) || 1);
        const diff = time(row) ? measure(row) - expected : 0;
        return `${Number(measure(row).toFixed(3))} vs ${expected.toFixed(2)} expected · ${fmtS(diff * weight * preview.scales.management)} points`;
      };
      return `<details class="gi-detail imp-security">
        <summary>Puck security · ${fmtS(row.breakdown.management)} · ${events.length} tracked plays</summary>
        <p>Who came away with the puck? Tap a play to watch. A direct loss means tracking saw the other team take control. A short touch in a battle counts less.</p>
        <p>${count('win')} direct wins · ${count('loss')} direct losses · ${count('recovery')} loose-puck recoveries · ${count('exit')} exits without control · ${count('clear')} PK clears</p>
        <details><summary>How the score works</summary>
          <p>Wins and losses count 0.5 units each, or 0.125 for control under one second. We skip changes within one second of a faceoff and plays we can’t verify. A 5-on-5 loose-puck recovery held for at least a second adds 0.25.</p>
          <p>Possession balance ${m.security_units} units. Matched losses cost another 15 units per xG of chances allowed before the team recovers or play stops (${(m.risk || 0).toFixed(2)} xG charged). Each 5-on-5 exit without control costs 0.5 units.</p>
          <p>We compare forwards with forwards and defensemen with defensemen on both teams for similar ice time. Each unit of difference is worth 0.118459 points.</p>
          <p>Balance after chance risk · ${compare(balance, minutes, 1)}</p>
          <p>Exits without control · ${compare(exits, five, -.5)}</p>
          <p>Penalty-kill adjustment · ${fmtS(row.special_teams.adjustments.management)} points. We round the first two parts together before adding this.</p>
        </details>
        ${count('loss') ? '<button type="button" class="gp-btn gp-btn-ghost imp-loss-filter" aria-pressed="false">Show direct losses only</button>' : ''}
        ${list}
      </details>`;
    }

    function setupSummary(row, s) {
      if (!preview.shot_notes) return '';
      const m = row.inputs;
      const count = s.shot_assists - (m.withheld || 0);
      const primary = m.primary || 0;
      const secondary = m.secondary || 0;
      const minimums = m.assist_adjustment != null;
      const unmatched = primary - (m.matched_primary || 0);
      const list = G.tactical_maps.shots.filter(sh => {
        const note = preview.shot_notes[sh.eid];
        return note && (note.primary === row.player_id || note.secondary === row.player_id ||
          (sh.ppid === row.player_id && (note.review?.startsWith('withheld') || note.review === 'uncertain' || note.empty_net)) ||
          (sh.pid === row.player_id && note.empty_net));
      });
      const events = list.map(sh => {
        const note = preview.shot_notes[sh.eid];
        const shooter = G.skaters.find(x => x.player_id === sh.pid)?.name || 'teammate';
        const credited = sh.pass && sh.ppid === row.player_id && !note.review?.startsWith('withheld');
        let text;
        if (note.primary === row.player_id || note.secondary === row.player_id) {
          const first = note.primary === row.player_id;
          const extra = note[first ? 'primary_extra' : 'secondary_extra'];
          text = `${first ? 'Primary' : 'Secondary'} assist on ${shooter}’s goal`;
          if (credited) text += ' · tracked setup counted';
          if (extra > 0) text += ` · +${extra.toFixed(extra < .01 ? 3 : 2)} assist credit before comparison`;
          else if (extra === 0) text += ' · minimum already covered';
          else if (!credited) text += ' · no matching tracked setup';
        } else if (sh.pid === row.player_id) {
          text = sh.t === 'G' ? 'Goal' : 'Shot attempt';
        } else if (note.review === 'withheld') {
          text = `Possible pass to ${shooter} · too close to the shot to confirm, excluded from rating`;
        } else if (note.review === 'withheld_timing') {
          text = `Possible pass to ${shooter} · unreliable one-timer timing, excluded from rating`;
        } else {
          text = `${note.review === 'uncertain' ? 'Uncertain setup' : 'Setup'} for ${shooter} · counted`;
        }
        if (note.empty_net) text += ` · empty net, ${sh.vxg.toFixed(3)} xG → ${note.rating_xg.toFixed(3)} rating xG`;
        return eventLine(sh, text);
      }).join('');
      return `<details class="gi-detail imp-credits">
        <summary>${primary} NHL primary assist${primary === 1 ? '' : 's'}${secondary ? ` · ${secondary} secondary` : ''} · ${count} tracked setup${count === 1 ? '' : 's'} counted${m.withheld ? ' · ' + m.withheld + ' excluded' : ''}${m.uncertain ? ' · ' + m.uncertain + ' uncertain' : ''}${m.empty_setups || m.empty_shots ? ' · empty net adjusted' : ''}</summary>
        <p>The NHL awards a primary assist to the last teammate to help on a goal. A tracked setup is a final pass before a shot attempt, even if it misses. ${minimums ? 'With a goalie in net, a primary assist is worth at least 0.10 and a secondary assist at least 0.05 impact points. We add only what the tracked setup on that goal hasn’t already earned.' : ''}</p>
        ${minimums ? `<p>Assist credit added before comparison <strong>+${m.assist_extra.toFixed(3)}</strong>. After comparing with the same position on both teams for this ice time, it changes Setups by <strong>${fmtS(m.assist_adjustment)}</strong>. These are impact points, separate from xG.</p>` : ''}
        ${unmatched ? `<p>${unmatched} primary assist${unmatched === 1 ? ' has' : 's have'} no matching tracked setup. This can happen on rebounds or when tracking misses a pass.</p>` : ''}
        ${m.empty_shots || m.empty_setups ? '<p>For an empty net, we estimate the same shot with a goalie in place for both shooter and passer. Goals and assists stay on the scoresheet.</p>' : ''}
        ${m.withheld || m.uncertain ? '<p>Tracking was unsure who had the puck. We leave out nearly simultaneous touches and one-timers with unreliable timing unless the separate pass tracker or the NHL primary assist supports the pass. Other uncertain setups still count.</p>' : ''}
        ${events}
      </details>`;
    }

    function playerInputs(id) {
      const sk=G.skaters.find(x=>x.player_id===id);
      if(!sk) return '';
      const time = n => n==null ? '—' : Math.floor(Math.round(n)/60)+':'+String(Math.round(n)%60).padStart(2,'0');
      return `<details class="gi-detail">
        <summary>Player inputs · ${time(sk.toi_5v5_obs_s)} tracked of ${time(sk.toi_5v5_sec)} at 5-on-5</summary>
        <p>Finishing · ${sk.g} G, ${sk.a} A, ${sk.sog} ${sk.sog === 1 ? 'shot' : 'shots'} on goal, ${sk.ixg} individual Vision xG</p>
        <p>Playmaking · ${sk.shot_assists} setups, ${sk.rr_shot_assists} across the Royal Road, ${sk.ot_setups} fast releases</p>
        <p>Possession · ${time(sk.poss_s)} control at all strengths, ${sk.ctrl_entries} controlled entries and ${sk.ctrl_exits} controlled exits at 5-on-5</p>
        <p>On ice at 5-on-5 · ${sk.xgf}–${sk.xga} play-by-play xG, ${time(sk.oi_oz_poss_for_s)}–${time(sk.oi_oz_poss_ag_s)} offensive-zone control</p>
        <p>Defense · ${sk.shots_contested_6ft} close contests, ${sk.lane_contests} lane contests, ${sk.dumps_forced} dumps on ${sk.entries_targeted} entries faced, ${sk.failed_exits} failed exits</p>
      </details>`;
    }

    function specialTeams(st) {
      if (!st) return '';
      const a = st.adjustments;
      const usage = a.shooting + a.creation + a.transition;
      const net = usage + a.management + a.suppression;
      const clock = n => Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
      const pk = st.pk_s ? `
        <p><strong>Chances against ${fmtS(a.suppression)}</strong> · Opponents generated ${st.pk_xga.toFixed(2)} xG. A typical power play would generate ${st.expected_xga.toFixed(2)} xG in those minutes. The penalty killers share this result.</p>
        <p><strong>Clears ${fmtS(a.management)}</strong> · ${st.pk_obs_s ? `${st.clears} verified against ${st.expected_clears.toFixed(1)} expected in ${clock(Math.round(st.pk_obs_s))} of tracked penalty killing. We count carries, passes that kept possession and chips deep out of the zone.` : 'No tracked penalty-kill time to assess clears.'}</p>` : '';
      return `<details class="gi-detail imp-special">
        <summary>Special teams · ${fmtS(net)} impact</summary>
        <p>Power play ${clock(st.pp_s)} · Penalty kill ${clock(st.pk_s)}</p>
        <p><strong>Offensive opportunities ${fmtS(usage)}</strong> · We expect more offense on the power play and less when shorthanded. Goals keep their usual weight.</p>
        <p>Shooting ${fmtS(a.shooting)} · Setups ${fmtS(a.creation)} · Puck movement ${fmtS(a.transition)}</p>
        ${pk}
        <p>These adjustments are already in the eight scores. The comparison includes everyone at the same position, even skaters who only played at even strength.</p>
      </details>`;
    }

    function explainV3(row) {
      const s = G.skaters.find(x => x.player_id === row.player_id);
      const m = row.inputs;
      const counted = s.shot_assists - (m.withheld || 0);
      const sec = n => n == null ? 'unavailable' : Math.round(n) + 's';
      const lines = {
        shooting: `${s.g} goal${s.g === 1 ? '' : 's'}${m.empty_goals ? ' (' + m.empty_goals + ' into an empty net)' : ''} from ${(m.rating_ixg ?? s.ixg).toFixed(2)} ${m.empty_shots ? 'adjusted' : 'individual'} xG`,
        creation: `${counted} setup${counted === 1 ? '' : 's'} worth ${(m.rating_setup_xg ?? s.xg_assisted).toFixed(3)} ${m.empty_setups ? 'adjusted ' : ''}xG${m.assist_adjustment ? ` · ${fmtS(m.assist_adjustment)} for assists after comparison` : ''}`,
        transition: `${sec(s.poss_s)} with the puck, ${s.ctrl_entries} controlled entries and ${s.ctrl_exits} controlled exits`,
        attack: `${s.xgf.toFixed(2)} team xG while on the ice at 5-on-5`,
        blocks: `${m.block_ids.length} confirmed 5-on-5 shot block${m.block_ids.length === 1 ? '' : 's'}${m.block_ids.length >= preview.block_limit ? ' (capped at +0.15)' : ''}`,
        management: row.security ? `${m.won || 0} tracked direct wins, ${m.lost || 0} direct losses, ${row.security.filter(e => e.kind === 'recovery').length} recoveries, ${s.failed_exits} exits without control and ${(m.risk || 0).toFixed(2)} xG charged` : `${m.won || 0} direct wins, ${m.lost || 0} losses, ${s.failed_exits} unsuccessful exits and ${(m.risk || 0).toFixed(2)} capped xG after losses`,
        suppression: `${s.xga.toFixed(2)} opponent xG while on the ice at 5-on-5`,
        zone: `Opponent control in the defensive zone at 5-on-5 · ${sec(s.oi_oz_poss_ag_s)}`,
      };
      const ranked = Object.entries(row.breakdown).sort((a,b) => b[1] - a[1]);
      const best = ranked[0], worst = ranked[ranked.length - 1];
      const reason = ([key, value], label) =>
        `<p><strong class="${value > 0 ? 'gp-pos' : 'gp-neg'}">${label} ${fmtS(value)}</strong> · ${esc(lines[key])}</p>`;
      const summary = `<div class="imp-reasons">${best[1] > 0 ? reason(best, 'Helped') : ''}
        ${worst[1] < 0 ? reason(worst, 'Hurt') : ''}</div>`;
      const weights = preview.shooting_weights;
      const inputs = `<details class="gi-detail"><summary>How the eight scores add up</summary>
        <p>We compare forwards with forwards and defenders with defenders across both teams. Seven scores compare similar opportunities. Shot blocks add a bonus.</p>
        ${weights ? `<p>Shooting blends ${Math.round(weights.ixg * 100)}% shot quality with ${Math.round(weights.goal * 100)}% goals. Each empty-net goal gets a ${Math.round(weights.empty_goal * 100)}% weight instead. Official goal totals stay the same.</p>` : ''}
        <p>Tracked shifts · ${sec(m.tracked_s)} at all strengths. Tracked 5-on-5 · ${sec(s.toi_5v5_obs_s)} of ${sec(s.toi_5v5_sec)}. Missing time can hide plays.</p>
        ${Object.entries(lines).map(([k,text]) => `<p><strong>${fmtS(row.breakdown[k])}</strong> · ${esc(text)}</p>`).join('')}
        <p>Open a component for the calculation. The two on-ice chance numbers come from play-by-play. Teammates share those results and the zone score.</p>
      </details>`;
      return {summary, inputs: securitySummary(row) + blockSummary(row) + specialTeams(row.special_teams) + inputs, credits: setupSummary(row, s)};
    }

    function renderDetail(row) {
      if (!row || !detailMount) return;
      const b = row.breakdown || {};
      const teamCol = row.team_side === 'home' ? COLORS.home : COLORS.away;

      const compRow = (lbl, val, col, statKey) => {
        const n = Number(val || 0);
        const w = Math.min(100, Math.round((Math.abs(n) / compMax) * 100));
        const pos = n >= -0.005;
        const cls = Math.abs(n) < 0.005 ? 'muted' : (n > 0 ? 'gp-pos' : 'gp-neg');
        return `<div class="imp-comp-row">
          <button type="button" class="imp-comp-lbl" data-stat="${statKey}">${esc(lbl)}</button>
          <div class="imp-comp-track">
            <div class="imp-comp-half left">${!pos ? `<span style="width:${w}%; background:${col}; opacity:0.78;"></span>` : ''}</div>
            <div class="imp-comp-zero"></div>
            <div class="imp-comp-half right">${pos && w > 0 ? `<span style="width:${w}%; background:${col};"></span>` : ''}</div>
          </div>
          <span class="imp-comp-val ${cls}">${fmtS(n)}</span>
        </div>`;
      };

      const renderPlayList = (plays, emptyTxt) => {
        if (!plays || !plays.length) return `<p class="muted" style="font-size:0.8rem; padding:0.35rem 0;">${esc(emptyTxt)}</p>`;
        return `<div class="imp-play-list">${plays.map((p, idx) => {
          const held = G.key_plays?.goals?.some(g => g.event_id === p.eid && g.replayUnavailable);
          const canJump = !held && ((p.seg != null && p.vt != null) || p.t != null);
          const direct = p.kind === 'Puck win' ? 'win' : p.kind === 'Puck loss' ? 'loss' : null;
          const reason = direct && row.security?.find(e => e.kind === direct && e.seg === p.seg && Math.abs(e.vt - p.vt) < .011)?.reason;
          return `<button type="button" class="imp-play-btn ${reason ? '' : p.pol === '-' ? 'is-neg' : 'is-pos'}" data-idx="${idx}" ${canJump ? '' : 'disabled'}>
            <div class="imp-play-top">
              <span class="imp-play-kind">${reason ? '○' : p.pol === '+' ? '▲' : '▼'} ${esc(p.kind)}</span>
              <span class="imp-play-clk">${esc(fmtPlayClk(p.clk))}</span>
            </div>
            <div class="imp-play-desc">${reason ? (reason === 'faceoff' ? 'Excluded · near a faceoff' : 'Excluded · control unconfirmed') : esc(p.text)}</div>
            <div class="imp-play-foot">
              <span class="gp-tag-chip">${esc(p.tag || '')}</span>
              ${canJump ? '<span class="imp-watch-pill">▶ Watch 2D</span>' : ''}
            </div>
          </button>`;
        }).join('')}</div>`;
      };

      const why = v3 ? explainV3(row) : null;
      detailMount.innerHTML = `
        <div class="imp-detail-head">
          <div class="imp-detail-who">
            <span class="gp-team-pip" style="background:${teamCol}; height:28px;"></span>
            <div>
              <div class="imp-detail-name">#${esc(row.sweater)} ${esc(row.full || row.name)} <span class="gp-pos-tag">${esc(row.pos)}</span> <span class="muted">${esc(row.team)} · TOI ${esc(row.toi)}</span></div>
              <div class="imp-detail-scores">
                <span data-stat="${v3 ? 'v3_net' : 'imp_net'}">Impact Score <strong class="${row.total >= 0 ? 'gp-pos' : 'gp-neg'}">${fmtS(row.total)}</strong></span>
                <span data-stat="${v3 ? 'v3_offense' : 'imp_offense'}"><i class="imp-sw" style="background:${OFF_COL}"></i> Offense <strong>${fmtS(row.offense)}</strong></span>
                <span data-stat="${v3 ? 'v3_defense' : 'imp_defense'}"><i class="imp-sw" style="background:${DEF_COL}"></i> Defense <strong>${fmtS(row.defense)}</strong></span>
              </div>
            </div>
          </div>
          <div class="imp-detail-actions">
            <button type="button" id="imp-btn-map" class="gp-btn gp-btn-dhv-sm">Tactical Map</button>
            <button type="button" id="imp-btn-card" class="gp-btn gp-btn-ghost">Player PNG</button>
          </div>
        </div>

        ${why?.summary || ''}
        ${why?.credits || ''}
        <div class="imp-breakdown-grid">
          <div class="imp-comp-box">
            <h4><i class="imp-sw" style="background:${OFF_COL}"></i> Offense Components</h4>
            ${v3 ? [
              compRow('Shooting', b.shooting, OFF_COL, 'v3_shooting'),
              compRow('Setups', b.creation, OFF_COL, 'v3_creation'),
              compRow('Puck movement', b.transition, OFF_COL, 'v3_transition'),
              compRow('Team chances', b.attack, OFF_COL, 'v3_attack'),
            ].join('') : `${compRow('Goals, Assists & ixG', b.off_finishing, OFF_COL, 'off_finishing')}
            ${compRow('Shot Assists & RR', b.off_playmaking, OFF_COL, 'off_playmaking')}
            ${compRow('Poss & Transitions', b.off_possession, OFF_COL, 'off_possession')}
            ${compRow('5v5 xGF & OZ Poss', b.off_on_ice, OFF_COL, 'off_on_ice')}`}
          </div>
          <div class="imp-comp-box">
            <h4><i class="imp-sw" style="background:${DEF_COL}"></i> Defense Components</h4>
            ${v3 ? [
              compRow('Shot Blocks', b.blocks, DEF_COL, 'v3_blocks'),
              compRow('Puck security', b.management, DEF_COL, 'v3_management'),
              compRow('Chances against', b.suppression, DEF_COL, 'v3_suppression'),
              compRow('Zone control', b.zone, DEF_COL, 'v3_zone'),
            ].join('') : `${compRow('5v5 xGA Suppression', b.def_xga, DEF_COL, 'def_xga')}
            ${compRow('5v5 DZ Poss Supp.', b.def_oz_suppress, DEF_COL, 'def_oz_suppress')}
            ${compRow('Puck Wins & Contests', b.def_microstats, DEF_COL, 'def_microstats')}`}
          </div>
        </div>

        ${why?.inputs || playerInputs(row.player_id)}
        <p class="gp-sec-sub">${v3 ? 'Up to seven examples per list. Open Puck security above for every tracked win and loss, including excluded plays.' : 'Examples for replay. Sequence risk does not enter the rating. Puck wins and losses do.'}</p>
        <div class="imp-plays-grid">
          <div class="imp-plays-col" id="imp-plays-off">
            <h4>Related Offensive Plays (${(row.plays_off || []).length})</h4>
            ${renderPlayList(row.plays_off, 'No tracked offensive highlight events recorded for this skater.')}
          </div>
          <div class="imp-plays-col" id="imp-plays-def">
            <h4>Related Defensive Plays &amp; On-Ice Chances Against (${(row.plays_def || []).length})</h4>
            ${renderPlayList(row.plays_def, 'No major defensive disruptions or high-danger chances against recorded.')}
          </div>
        </div>`;

      const plays = detailMount.querySelectorAll('.imp-security-play');
      const filter = detailMount.querySelector('.imp-loss-filter');
      filter?.addEventListener('click', () => {
        const active = filter.getAttribute('aria-pressed') !== 'true';
        filter.setAttribute('aria-pressed', String(active));
        filter.textContent = active ? 'Show all puck security plays' : 'Show direct losses only';
        plays.forEach(btn => { btn.hidden = active && btn.dataset.kind !== 'loss'; });
      });
      plays.forEach(btn => btn.addEventListener('click', () => {
        const e = row.security[Number(btn.dataset.idx)];
        const seg = G.provenance.segments.find(x => x.seg === e.seg);
        onJumpReplay?.('seg', e.seg, Math.max(seg.v[0], e.vt - 4),
          row.name + ' · ' + btn.firstElementChild.textContent.replace('▶ ', ''));
      }));
      detailMount.querySelectorAll('.imp-event').forEach(btn => {
        btn.addEventListener('click', () => {
          const sh = G.tactical_maps.shots.find(x => String(x.eid) === btn.dataset.event);
          const seg = G.provenance.segments.find(x => x.seg === sh.seg);
          const lead = preview.shot_notes[sh.eid]?.secondary === row.player_id ? 11 : 6;
          onJumpReplay?.('seg', sh.seg, Math.max(seg.v[0], sh.vt - lead), `${row.name} · ${perLabel(sh.p)} ${sh.clk}`, sh.eid);
        });
      });
      detailMount.querySelectorAll('.imp-play-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const plays = btn.closest('#imp-plays-off') ? row.plays_off : row.plays_def;
          const p = plays[Number(btn.dataset.idx)];
          if (!p || !onJumpReplay) return;
          const lbl = `${row.name} — ${p.kind} (${fmtPlayClk(p.clk)})`;
          const start = G.provenance?.segments?.find(s => s.seg === p.seg)?.v?.[0] ?? 0;
          if (p.seg != null && p.vt != null) onJumpReplay('seg', p.seg, Math.max(start, p.vt - 4.0), lbl, p.eid);
          else if (p.t != null) onJumpReplay('game', p.t, null, lbl);
        });
      });

      const mapBtn = document.getElementById('imp-btn-map');
      if (mapBtn && onShowOnMap) mapBtn.addEventListener('click', () => onShowOnMap(row.player_id));
      const cardBtn = document.getElementById('imp-btn-card');
      if (cardBtn && onOpenPlayerCard) cardBtn.addEventListener('click', () => onOpenPlayerCard(row.player_id));
    }

    function renderBars() {
      section.dataset.model = v3 ? '3' : '2';
      const rows = filteredRows();
      const leaders = sharedLeaders(rows);
      if (!rows.some((r) => r.player_id === state.selectedId) && rows.length) {
        state.selectedId = rows[0].player_id;
      }

      const pctOf = (v) => Math.min(50, (Math.abs(v) / axisMax) * 50);

      const ticks = [-axisMax, -axisMax / 2, 0, axisMax / 2, axisMax];
      const axisHtml = `<div class="imp-axis-row">
        <div class="imp-name-col muted" style="font-size:0.72rem; font-weight:600;">Click any skater</div>
        <div class="imp-track-axis">
          ${ticks.map((t, i) => `<span class="${(i === 1 || i === 3) ? 'imp-mid-tick' : ''}" style="left:${i * 25}%">${t === 0 ? '0' : (t > 0 ? '+' + t.toFixed(1) : '−' + Math.abs(t).toFixed(1))}</span>`).join('')}
        </div>
        <div class="imp-net-col muted" style="font-size:0.72rem; font-weight:600;">Net</div>
      </div>`;

      const rowsHtml = rows.map((r) => {
        const teamCol = r.team_side === 'home' ? COLORS.home : COLORS.away;
        const active = r.player_id === state.selectedId;

        // Stack positive bars right from 50%, negative bars left from 50% (classic HockeyStatCards encoding)
        let posLeft = 50, negRight = 50;
        const segs = [];
        for (const [val, col, lbl] of [[r.offense, OFF_COL, 'Offense'], [r.defense, DEF_COL, 'Defense']]) {
          const w = pctOf(val);
          if (w < 0.25) continue;
          if (val >= 0) {
            segs.push(`<div class="imp-seg" style="left:${posLeft.toFixed(2)}%; width:${w.toFixed(2)}%; background:${col};" title="${lbl}: ${fmtS(val)}"></div>`);
            posLeft += w;
          } else {
            const left = Math.max(0, negRight - w);
            segs.push(`<div class="imp-seg" style="left:${left.toFixed(2)}%; width:${w.toFixed(2)}%; background:${col}; opacity:0.86;" title="${lbl}: ${fmtS(val)}"></div>`);
            negRight = left;
          }
        }
        const dotPct = Math.max(2, Math.min(98, 50 + (r.total / axisMax) * 50));
        const nPlays = (r.plays_off ? r.plays_off.length : 0) + (r.plays_def ? r.plays_def.length : 0);

        return `<button type="button" class="imp-row ${active ? 'active' : ''} ${leaders.includes(r) ? 'imp-tied' : ''}" data-pid="${r.player_id}">
          <div class="imp-name-col">
            ${leaders.includes(r) ? '<span class="imp-tie-label" aria-label="Shared lead">T1</span>' : ''}
            <span class="gp-team-pip" style="background:${teamCol}; height:18px;"></span>
            <span class="imp-nm">${esc(r.name)}</span>
            <span class="imp-meta-mini">${esc(r.team)} · ${esc(r.pos)}</span>
          </div>
          <div class="imp-track">
            <div class="imp-gridline" style="left:25%"></div>
            <div class="imp-gridline imp-zero" style="left:50%"></div>
            <div class="imp-gridline" style="left:75%"></div>
            ${segs.join('')}
            <div class="imp-net-dot" style="left:${dotPct.toFixed(2)}%;" title="Net Impact: ${fmtS(r.total)}"></div>
          </div>
          <div class="imp-net-col">
            <span class="${r.total >= 0 ? 'gp-pos' : 'gp-neg'}">${fmtS(r.total)}</span>
            <span class="imp-play-cnt" title="${nPlays} linked plays">${nPlays}▶</span>
          </div>
        </button>`;
      }).join('');

      const lead = leaders.length ? `<p role="status" class="imp-lead">${esc(leadMessage(leaders))}</p>` : '';
      mount.innerHTML = lead + axisHtml + `<div class="imp-bars-list">${rowsHtml}</div>`;
      mount.querySelectorAll('.imp-row').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.selectedId = Number(btn.dataset.pid);
          mount.querySelectorAll('.imp-row').forEach((b) => b.classList.toggle('active', Number(b.dataset.pid) === state.selectedId));
          const chosen = allRows.find((r) => r.player_id === state.selectedId);
          renderDetail(chosen);
          // On stacked mobile/tablet screens (<=960px matching CSS), smoothly bring the Play Evidence drawer into view
          if (window.innerWidth <= 960 && detailMount) {
            detailMount.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        });
      });

      const selected = allRows.find((r) => r.player_id === state.selectedId) || rows[0];
      renderDetail(selected);
    }

    // Export Reddit-ready 2x high-DPI Impact Card PNG
    function exportRedditPng() {
      const rows = filteredRows();
      const leaders = sharedLeaders(rows);
      const away = G.game.teams.away, home = G.game.teams.home;
      const W = 1200, rowH = 34, topH = 148, botH = 56, scale = 2;
      const H = topH + rows.length * rowH + botH;
      const c = document.createElement('canvas');
      c.width = W * scale; c.height = H * scale;
      const ctx = c.getContext('2d');
      ctx.scale(scale, scale);

      // Background
      ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = COLORS.away; ctx.fillRect(0, 0, W / 2, 8);
      ctx.fillStyle = COLORS.home; ctx.fillRect(W / 2, 0, W / 2, 8);

      // Header
      ctx.fillStyle = '#ffffff'; ctx.font = '800 30px Inter, system-ui, sans-serif';
      ctx.fillText(`${away.common} (${away.score}) at ${home.common} (${home.score}) — Player Impact Card ${v3 ? version : 'V2'} · Beta`, 36, 54, W - 72);
      ctx.fillStyle = '#94a3b8'; ctx.font = '500 16px Inter, system-ui, sans-serif';
      const covRaw = G.provenance && G.provenance.coverage ? G.provenance.coverage.live_play_pct : null;
      const cov = covRaw != null ? `${covRaw}%` : '—';
      const contrib = (G.provenance && G.provenance.contributor) || 'DeepHockey';
      ctx.fillText(`${G.game.date} · Game ${G.game.id || ''} · DeepHockeyVision Tracking (${cov} live play) + DeepHockey xG · Processed by ${contrib}`, 36, 84, W - 72);

      // Legend
      ctx.fillStyle = OFF_COL; ctx.fillRect(36, 108, 16, 12);
      ctx.fillStyle = '#e2e8f0'; ctx.font = '600 14px Inter, system-ui, sans-serif';
      ctx.fillText(v3 ? 'Offense · Shooting, setups, movement, xGF' : 'Offense (Box + Shot Assists + Poss + 5v5 xGF)', 60, 119, 348);
      ctx.fillStyle = DEF_COL; ctx.fillRect(420, 108, 16, 12);
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(v3 ? 'Defense · Shot blocks, puck security, xGA, zone control' : 'Defense (5v5 xGA + DZ Poss Suppression + Takeaways)', 444, 119, 408);
      // Diamond legend
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.moveTo(875, 107); ctx.lineTo(882, 114); ctx.lineTo(875, 121); ctx.lineTo(868, 114); ctx.closePath(); ctx.fill();
      ctx.fillText('Net Impact', 892, 119);

      const barX = 280, barW = 800, zeroX = barX + barW / 2;
      // Grid lines + axis ticks
      for (const frac of [-1, -0.5, 0, 0.5, 1]) {
        const gx = zeroX + frac * (barW / 2);
        ctx.strokeStyle = frac === 0 ? 'rgba(226,232,240,0.45)' : 'rgba(148,163,184,0.16)';
        ctx.lineWidth = frac === 0 ? 1.8 : 1;
        ctx.beginPath(); ctx.moveTo(gx, topH - 6); ctx.lineTo(gx, topH + rows.length * rowH); ctx.stroke();
        ctx.fillStyle = '#94a3b8'; ctx.font = '600 12px Inter, system-ui, sans-serif'; ctx.textAlign = 'center';
        const val = frac * axisMax;
        ctx.fillText(val === 0 ? '0' : (val > 0 ? `+${val.toFixed(1)}` : `−${Math.abs(val).toFixed(1)}`), gx, topH - 12);
      }

      rows.forEach((r, i) => {
        const y = topH + i * rowH;
        if (i % 2 === 0) {
          ctx.fillStyle = 'rgba(30, 41, 59, 0.35)';
          ctx.fillRect(28, y, W - 56, rowH);
        }
        const tCol = r.team_side === 'home' ? COLORS.home : COLORS.away;
        ctx.fillStyle = tCol; ctx.fillRect(36, y + 6, 5, rowH - 12);
        ctx.fillStyle = '#f8fafc'; ctx.font = '700 14.5px Inter, system-ui, sans-serif'; ctx.textAlign = 'left';
        ctx.fillText((leaders.includes(r) ? 'T1 · ' : '') + r.name, 50, y + 22, 152);
        ctx.fillStyle = '#94a3b8'; ctx.font = '500 12px Inter, system-ui, sans-serif';
        ctx.fillText(`${r.team} · ${r.pos}`, 208, y + 22, 66);

        let posX = zeroX, negX = zeroX;
        const bh = 16, by = y + (rowH - bh) / 2;
        for (const [val, col] of [[r.offense, OFF_COL], [r.defense, DEF_COL]]) {
          const pw = Math.min(barW / 2, (Math.abs(val) / axisMax) * (barW / 2));
          if (pw < 1) continue;
          ctx.fillStyle = col;
          ctx.globalAlpha = val >= 0 ? 1 : 0.85;
          if (val >= 0) { ctx.fillRect(posX, by, pw, bh); posX += pw; }
          else { ctx.fillRect(negX - pw, by, pw, bh); negX -= pw; }
          ctx.globalAlpha = 1;
        }
        // Net diamond
        const dx = Math.max(barX + 6, Math.min(barX + barW - 6, zeroX + (r.total / axisMax) * (barW / 2)));
        const dy = y + rowH / 2;
        ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(dx, dy - 6); ctx.lineTo(dx + 6, dy); ctx.lineTo(dx, dy + 6); ctx.lineTo(dx - 6, dy); ctx.closePath();
        ctx.fill(); ctx.stroke();

        // Net score text
        ctx.fillStyle = Math.abs(r.total) < 0.005 ? '#94a3b8' : (r.total > 0 ? '#34d399' : '#f87171');
        ctx.font = '700 14px Inter, system-ui, sans-serif'; ctx.textAlign = 'right';
        ctx.fillText(fmtS(r.total), W - 38, y + 22);
      });

      // Footer
      ctx.textAlign = 'left'; ctx.fillStyle = '#94a3b8'; ctx.font = '600 15px Inter, system-ui, sans-serif';
      ctx.fillText(leaders.length ? 'T1 · ' + leadMessage(leaders) : 'www.deephockey.com · Explore every play behind these bars in interactive 2D replay', 36, H - 20, 770);
      ctx.textAlign = 'right'; ctx.fillStyle = '#60a5fa';
      ctx.fillText(`Open Data · CC BY 4.0 · ${contrib}`, W - 36, H - 20);

      const a = document.createElement('a');
      a.download = `deephockey-impact-${v3 ? version.toLowerCase() + '-preview' : 'v2'}-${G.game.date}-${away.abbrev.toLowerCase()}-at-${home.abbrev.toLowerCase()}.png`;
      a.href = c.toDataURL('image/png');
      a.click();
    }

    // Wire team filter, sort filter & PNG export
    document.querySelectorAll('#impact-team-filter .gp-chip').forEach((b) => {
      b.addEventListener('click', () => {
        state.side = b.dataset.side;
        document.querySelectorAll('#impact-team-filter .gp-chip').forEach((x) => x.classList.toggle('active', x === b));
        renderBars();
      });
    });
    document.querySelectorAll('#impact-sort .gp-ctx-btn').forEach((b) => {
      b.addEventListener('click', () => {
        state.sortBy = b.dataset.sort;
        document.querySelectorAll('#impact-sort .gp-ctx-btn').forEach((x) => x.classList.toggle('active', x === b));
        renderBars();
      });
    });
    const dlBtn = document.getElementById('btn-impact-png');
    if (dlBtn) dlBtn.addEventListener('click', exportRedditPng);

    const query = new URLSearchParams(location.search);
    const linked = v3 && allRows.find(r => r.player_id === Number(query.get('security')) && r.security);
    if (linked) state.selectedId = linked.player_id;
    renderBars();
    if (linked) {
      const panel = detailMount.querySelector('.imp-security');
      panel.open = true;
      requestAnimationFrame(() => {
        panel.scrollIntoView({block:'start'});
        if (query.has('play')) {
          const idx = linked.security.findIndex(e => e.vt === Number(query.get('play')));
          panel.querySelector(`[data-idx="${idx}"]`)?.click();
        }
      });
    }
  }

  return { init };
})();
