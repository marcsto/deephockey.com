/* Per-game context is recomputed locally so older pages can use new season files. */
window.DHGameInsights = (() => {
  function context(game, doc) {
    const ctx = doc?.phases?.[game.game.game_type];
    if (!ctx || !ctx.game_ids?.includes(String(game.game.id)) ||
        game.provenance.coverage.live_play_pct < ctx.min_coverage_pct) return null;
    for (const sk of game.skaters) {
      const p = ctx.players[sk.player_id];
      if (!p || !p.totals || !sk.toi_sec) {
        delete ctx.players[sk.player_id];
        continue;
      }
      delete p.pct;
      p.gp--;
      for (const [key, total] of Object.entries(p.totals)) {
        if (key === 'gs_n') continue;
        const n = key === 'gs' ? p.totals.gs_n - Number(sk.gs != null) : p.gp;
        const here = sk[key === 'toi_s' ? 'toi_sec' : key] ?? 0;
        p[key] = n >= ctx.min_gp_for_delta && (key !== 'gs' || n === p.gp) ? (total - here) / n : null;
      }
    }
    return ctx;
  }

  function render(G, { esc, mmss, play, map, replay }) {
    const I = G.insights;
    const mount = document.getElementById('game-insights');
    if (!I || !mount) return;
    const sides = ['away','home'];
    const teams = G.game.teams;
    const ab = s => esc(teams[s].abbrev);
    const both = f => sides.map(f).join('');
    const players = new Map(G.skaters.map(p => [p.player_id,p]));
    const shots = G.tactical_maps.shots;
    const pct = (n,d) => d ? Math.round(100*n/d)+'%' : '—';
    const partial = G.provenance.coverage.live_play_pct < 75;
    const warn = partial ? '<p class="gi-warning">Partial tracking · Totals below cover observed play only.</p>' : '';
    const actions = [];
    function button(label, fn, cls='') {
      return `<button type="button" class="gi-button ${cls}" data-gi="${actions.push(fn)-1}">${label}</button>`;
    }
    const clip = (x,label,text,lead=4) => x?.vt == null || x.seg == null ? `${text} · No replay` :
      button(text, () => replay.openAtSegment(x.seg, Math.max(0,x.vt-lead),label,x.eid));
    function table(head,keys,rows) {
      return `<div class="gi-scroll"><table><thead><tr>${head.map((x,i)=>`<th scope="col" data-stat="${keys[i]}">${x}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(row=>`<tr>${row.map(x=>`<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    }
    const detail = (title,body) => `<details class="gi-detail"><summary>${title}</summary>${body}</details>`;
    const how = (title,body) => `<details class="gi-how"><summary>${title}</summary>${body}</details>`;
    const stat = (key,name) => `<button type="button" class="gp-column-help" data-stat="${key}" aria-haspopup="dialog">${name}</button>`;
    const period = n => n <= 3 ? 'P'+n : n === 4 ? 'OT' : 'OT'+(n-3);
    const goals = G.key_plays.goals;
    const strength = g => {
      const play=G.ledgers.pbp.find(x=>x.eid===g.event_id);
      const code=play?.manpower_note ? play.display_code : play?.code;
      if (!/^\d{4}$/.test(code)) return esc(g.strength || 'EV');
      const [ag,a,h,hg] = code, home = g.team_side==='home';
      const label = home ? h+'v'+a : a+'v'+h;
      if ((home?ag:hg)==='0') return label+' EN';
      if ((home?hg:ag)==='0') return label+' extra attacker';
      return label+(g.strength && g.strength!=='EV'?' '+esc(g.strength):'');
    };
    function goalLocation(g) {
      const x = shots.find(s=>s.eid===g.event_id);
      if(!x) return '';
      const [px,py] = x.conflict || [x.x,x.y];
      return detail('Shot location · '+esc(g.title),`
        <svg viewBox="0 0 200 85" width="100%" role="img" aria-label="Goal location for ${esc(g.title)}">
          <rect width="200" height="85" rx="27" fill="#dceafa"/>
          <path d="M100 0V85 M11 7V78 M189 7V78" stroke="#ce526b"/>
          <path d="M75 0V85 M125 0V85" stroke="#4273c4" stroke-width="1.8"/>
          <circle cx="100" cy="42.5" r="15" fill="none" stroke="#4273c4"/>
          <circle cx="${100+px}" cy="${42.5-py}" r="3.5" fill="#148056" stroke="white"/>
        </svg><p>${ab('away')} attacks left · ${ab('home')} attacks right · ${x.conflict?'NHL location shown due to tracking disagreement':'Shot map location'}</p>`);
    }
    const nhlLink = g => window.DHFullReplay?.goalClipLink(g)?.outerHTML || 'No replay';
    const goalsHtml = goals.map(g => {
      const body = `<span>${esc(g.period_label)} · ${esc(g.clock_rem)}<small>${strength(g)} ${esc(g.shot_type || '')}</small></span>
        <span><b>${esc(g.title)}</b><small>${esc(g.subtitle || 'Unassisted')}</small></span>
        <span>${esc(g.score_after)}<small>${g.replay?.frames?.length ? '▶ Replay' : nhlLink(g)}</small></span>`;
      return g.replay?.frames?.length ? button(body,()=>play(g),'gi-goal') : `<div class="gi-goal">${body}</div>${goalLocation(g)}`;
    }).join('');
    const start = goals.find(g=>g.event_id===I.moment);
    const tyingGoal = start && goals.filter(g=>g.game_sec>=start.game_sec && g.team!==start.team)
      .findLast(g=>{const score=g.score_after?.match(/(\d+)–(\d+)/); return score && score[1]===score[2];});
    const shortcuts = [
      start?.replay?.frames?.length ? button('▶ Before the comeback',()=>play(start)) : '',
      tyingGoal?.replay?.frames?.length ? button('▶ Tying goal',()=>play(tyingGoal)) : '',
      G.provenance.segments.some(x=>x.g && x.g[0]<=3300 && x.g[1]>=3300) ?
        button('▶ Final five of regulation',()=>replay.openAtGameSec(3300,'Final five minutes of regulation')) : ''
    ].join(' ');
    const so = I.shootout.length ? '<h3>Shootout</h3>'+I.shootout.map(x=>
      `<p>${x.decisive ? '<b>Deciding goal</b> · ' : ''}${esc(x.desc)}</p>`).join('') : '';
    const periods = G.game.periods.filter(p=>p.type!=='SO');
    const penalties = G.ledgers.pbp.filter(p=>p.type==='penalty');
    const special = table(['Team','PP','PP time','PIM'],['team','pp_summary','pp_time','pim'],sides.map(s=>{
      const b=G.box_team[s];
      return [ab(s),`${b.pp_goals}/${b.pp_opps ?? '–'}`,b.pp_time ?? '—',b.pim];
    }));
    const sog = table(['Team',...periods.map(p=>period(p.number)),'Events','Box'],['team',...periods.map(()=>'period_sog'),'pbp_sog','box_sog'],sides.map(s=>{
      const counts=periods.map(p=>I.period_sog[p.number]?.[s] ?? 0);
      return [ab(s),...counts,counts.reduce((x,y)=>x+y,0),G.box_team[s].sog];
    }));
    const z = G.deep_summary.zonal_possession['5v5'];
    const disputed = G.ledgers.pbp.filter(p=>p.manpower_note).length;
    const manpowerNote = disputed ? `<p>${disputed} ${disputed===1?'attempt was':'attempts were'} listed as 5-on-5 in NHL play-by-play but excluded here because the shifts did not confirm it. Extra-attacker labels use the shift chart.</p>` : '';
    const five = table(['5-on-5',...sides.map(ab)],['five_play','team','team'],[
      [stat('poss_share_5v5','Control share'),...sides.map(s=>z[s].share_pct == null?'—':z[s].share_pct+'%')],
      [stat('oz_poss_5v5','O-zone control'),...sides.map(s=>z.observed_s ? mmss(z[s].oz_s) : '—')],
      ...[['Shot attempts','attempts'],['Shots on goal','sog'],['Vision xG','xg']].map(([name,k])=>
        [stat(k==='xg'?'vision_xg':k,name),...sides.map(s=>k==='xg'?I.states[s].five.xg.toFixed(2):I.states[s].five[k])])
    ]);
    const score = table(['Score before attempt','Shot attempts','Shots on goal','Vision xG'],['score_state','attempts','sog','vision_xg'],
      ['tied','ahead','behind'].flatMap((k,i)=>sides.map((s,j)=>{
        const state=j ? ['tied','behind','ahead'][i] : k;
        const x=I.states[s][state];
        return [ab(s)+' '+state,x.attempts,x.sog,x.xg.toFixed(2)];
      })));
    mount.innerHTML = `<div class="gi-grid"><div><h3>Scoring summary</h3>${goalsHtml || '<p>Scoreless through overtime</p>'}${so}<div>${shortcuts}</div></div>
      <div><h3>Who drove play at 5-on-5?</h3>${warn}
      <p>Who had the puck longer, and who got the better shots when both teams were at full strength?</p>${five}
      ${z.observed_s ? '' : '<p>No verified 5-on-5 tracking available.</p>'}
      ${how('How we count five-on-five play',`<p>We tracked ${mmss(z.observed_s)} of play with five skaters and a goalie on each side. Control share only counts time when a team had the puck. Shot totals use NHL events confirmed by the shift chart.</p>${manpowerNote}`)}
      ${button('See 5-on-5 shots ↗',()=>map(true))}
      ${detail('When tied, ahead or behind · All strengths',score)}
      ${detail('Shots by period and special teams','<h4>Shots on goal</h4>'+sog+'<p>Period totals come from play-by-play and may differ from the final box score.</p>'+special)}
      ${detail(`Penalties (${penalties.length})`,penalties.map(x=>`<p>${period(x.p)} ${esc(x.clk)} · ${esc(x.desc)}</p>`).join('') || 'No penalties')}
      </div></div>`;

    const creators = Object.fromEntries(sides.map(s=>[s,G.skaters.filter(p=>p.team_side===s && p.shot_assists)]));
    const rankBy = (key) => (a,b) => b[key]-a[key] || b.xg_assisted-a.xg_assisted || b.shot_assists-a.shot_assists;
    // The same attributed attempts drive the skater totals and the shot map.
    const attemptsByPasser = new Map();
    for (const shot of shots) {
      if (!shot.pass || !players.has(shot.ppid)) continue;
      if (!attemptsByPasser.has(shot.ppid)) attemptsByPasser.set(shot.ppid, []);
      attemptsByPasser.get(shot.ppid).push(shot);
    }
    for (const list of attemptsByPasser.values()) list.sort((a,b)=>b.vxg-a.vxg);
    const segments = new Map(G.provenance.segments.map(x=>[x.seg,x]));
    const outcomes = {G:'Goal', S:'Saved', M:'Missed', B:'Blocked'};
    function replaySegment(x) {
      const seg=segments.get(x.seg);
      return G.provenance.bundle_url && x.vt!=null && seg?.p===x.p &&
        seg.v && seg.v[0]<=x.vt && x.vt<=seg.v[1] ? seg : null;
    }
    function attemptList(p) {
      const attempts=attemptsByPasser.get(p.player_id) || [];
      const items=attempts.map(x=>{
        const shooter=players.get(x.pid)?.name || 'Unknown shooter';
        const clock=period(x.p)+' '+x.clk;
        const result=outcomes[x.t];
        const seg=replaySegment(x);
        const label=`${clock} · ${p.name} → ${shooter} · ${result} · ${x.vxg.toFixed(3)} xG`;
        const body=`<span class="gi-attempt-player">${esc(shooter)}<small>${esc(clock)} · <span class="gi-outcome-${x.t}">${result}</span></small></span>
          <strong>${x.vxg.toFixed(3)} xG</strong><span class="gi-watch">${seg?'▶ Replay':nhlLink(goals.find(g=>g.event_id===x.eid))}</span>`;
        return `<li>${seg ? button(body,()=>replay.openAtSegment(x.seg,Math.max(seg.v[0],x.vt-4),label,x.eid),'gi-attempt') :
          `<div class="gi-attempt">${body}</div>`}</li>`;
      }).join('');
      return `<td colspan="5"><div class="gi-attempt-list">
        <div class="gi-attempt-heading"><strong>${attempts.length} ${attempts.length===1?'attempt':'attempts'} · Highest xG first</strong>
          ${button('Shot map ↗',()=>map(false,p.player_id))}</div>
        <ol aria-label="Attempts set up by ${esc(p.name)}">${items}</ol>
      </div></td>`;
    }
    const setupRows = s => creators[s].sort(rankBy('xg_assisted')).map(p=>[
      `<button type="button" class="gi-button gi-passer" aria-expanded="false">${esc(p.name)}</button>`,
      p.xg_assisted.toFixed(2),p.shot_assists,p.sog_assists,p.goals_set_up
    ]);
    const credited = s => {
      const all=shots.filter(x=>x.s===s[0] && x.pass);
      const unknown=all.filter(x=>x.ppid==null).length;
      const other=all.filter(x=>x.ppid!=null && !players.has(x.ppid)).length;
      return `<p>${all.length} setups · ${all.length-other-unknown} skater · ${other} goalie · ${unknown} unidentified</p>`;
    };
    const top = both(s=>`<div data-passers="${s}"><h3>${ab(s)} passers</h3>
      ${creators[s].length ? table(['Passer','xG set up','Setups','SOG','Goals'],
        ['creator','xg_assisted','shot_assists','sog_assists','goals_set_up'],setupRows(s)) : '<p>No skater setups tracked.</p>'}
      ${creators[s].length>5 ? `<button type="button" class="gi-button gi-expand" aria-expanded="false">Show all ${creators[s].length} passers</button>` : ''}
      ${detail('Most frequent connections',I.pairs[s].map(r=>{
        const pair=esc(r.passer)+' → '+esc(r.receiver);
        const links=r.events.map(id=>shots.find(x=>x.eid===id)).filter(Boolean);
        return `<p>${pair} · ${r.count} passes · ${r.attempts} linked attempts<br>${links.length ?
          links.map(x=>clip(x,pair,`▶ ${period(x.p)} ${esc(x.clk)}`)).join(' ') : clip(r,pair,'▶ First pass')}</p>`;
      }).join('')+'<p>Each direction is counted separately. Linked attempts require matching players and release times within half a second.</p>')}
      </div>`);
    const matched=table(['5-on-5','Time in control','Shot attempts','Shots on goal','xG','xG / min'],['five_play','oz_poss_5v5','control_attempts','sog','vision_xg','control_rate'],sides.map(s=>{
      const r=I.control_chances[s], seconds=z[s].oz_s;
      if (!z.observed_s) return [ab(s),'—','—','—','—','—'];
      return [ab(s),mmss(seconds),r.attempts,r.sog,r.xg.toFixed(2),seconds>=60?(60*r.xg/seconds).toFixed(2):'—'];
    }));
    function entryRate(row) {
      if (!row?.known) return '—';
      const percent = Math.round(1000 * row.chances / row.known) / 10;
      return `${percent}% <small>(${row.chances} of ${row.known})</small>`;
    }
    const roster=new Map([...players, ...G.goalies.map(p=>[p.player_id,p])]);
    const shotById=new Map(shots.map(x=>[x.eid,x]));
    const fmtEntryClock = e => {
      const pr=periods.find(p=>p.number===e.p);
      const start=pr?.start_sec ?? (e.p<=3 ? (e.p-1)*1200 : 3600+(e.p-4)*300);
      const len=pr?.length_sec ?? (e.p<=3 ? 1200 : 300);
      const rem=Math.max(0,Math.round(start+len-e.t));
      return `${period(e.p)} ${Math.floor(rem/60)}:${String(rem%60).padStart(2,'0')}`;
    };
    const entryGroups = new Map();
    function buildEntryGroup(s, k, r, name) {
      const ledger = (G.ledgers?.entries || []).filter(e =>
        e.s === s[0] && e.str === '5v5' && (k === 'dump' ? e.kind === 'D' : (e.kind === 'C' || e.kind === 'P'))
      );
      const remainingVisits = (r.visits || []).slice();
      const items = ledger.map((e, idx) => {
        let visit = null;
        if (e.vt != null && remainingVisits.length) {
          let bestIdx = -1, bestDiff = 0.1;
          for (let i = 0; i < remainingVisits.length; i++) {
            const v = remainingVisits[i];
            if (v.seg !== e.seg || v.vt == null) continue;
            const diff = Math.abs(v.vt - e.vt);
            if (diff <= bestDiff) { bestDiff = diff; bestIdx = i; }
          }
          if (bestIdx >= 0) visit = remainingVisits.splice(bestIdx, 1)[0];
        }
        const visitShots = (visit?.shots || []).map(id => shotById.get(id)).filter(Boolean);
        const xg = visitShots.reduce((sum, x) => sum + (x.vxg || 0), 0);
        const hasGoal = visitShots.some(x => x.t === 'G');
        const seg = segments.get(e.seg);
        const hasReplay = Boolean(G.provenance.bundle_url && e.vt != null && seg?.v);
        const startVt = hasReplay ? Math.max(seg.v[0], e.vt - 2) : null;
        const clock = fmtEntryClock(e);
        return {
          idx, e, clock, actor: e.actor || '', visitShots,
          shotCount: visitShots.length, xg, hasGoal,
          firstEid: visitShots[0]?.eid, hasReplay, startVt,
        };
      });
      return { s, k, r, name, items };
    }
    function renderEntryPanel(panel, group) {
      const { r, name, items } = group;
      const shotCountTotal = items.filter(x => x.shotCount > 0).length;
      const unfollowed = Math.max(0, (r.total || items.length) - (r.known ?? items.length));
      let filter = 'all';
      let sortBy = shotCountTotal > 0 ? 'xg' : 'clock';
      const draw = () => {
        const list = (filter === 'shots' ? items.filter(x => x.shotCount > 0) : items.slice());
        if (sortBy === 'xg') {
          list.sort((a, b) => (b.shotCount > 0) - (a.shotCount > 0) || b.xg - a.xg || Number(b.hasGoal) - Number(a.hasGoal) || a.idx - b.idx);
        } else {
          list.sort((a, b) => a.idx - b.idx);
        }
        const bodyRows = list.map(it => {
          let outcomeHtml = '<span class="muted">No shot</span>';
          if (it.shotCount === 1) {
            const s0 = it.visitShots[0];
            const shooter = roster.get(s0.pid)?.name || 'Unknown shooter';
            outcomeHtml = `<span class="gi-outcome-${s0.t}">${outcomes[s0.t]}</span><small>${esc(shooter)}</small>`;
          } else if (it.shotCount > 1) {
            const head = it.hasGoal
              ? `<span class="gi-outcome-G">Goal</span> <span class="gi-entry-shots">(${it.shotCount} shots)</span>`
              : `${it.shotCount} shots`;
            const detailTxt = it.visitShots
              .map(s => `${roster.get(s.pid)?.name || 'Unknown'} (${outcomes[s.t]})`)
              .join(', ');
            outcomeHtml = `${head}<small>${esc(detailTxt)}</small>`;
          }
          const actorHtml = it.actor
            ? `${esc(it.actor)}${group.k === 'controlled' && it.e.kind === 'P' ? '<small>Pass</small>' : ''}`
            : `<span class="muted">—</span>${group.k === 'controlled' && it.e.kind === 'P' ? '<small>Pass</small>' : ''}`;
          const xgHtml = it.shotCount > 0 ? `<strong>${it.xg.toFixed(3)}</strong>` : '<span class="muted">—</span>';
          const replayHtml = it.hasReplay
            ? `<button type="button" class="gi-button gi-entry-play" data-entry-idx="${it.idx}">▶ Replay</button>`
            : '<span class="muted">No replay</span>';
          return `<tr${it.shotCount > 0 ? ' class="gi-entry-has-shot"' : ''}>
            <td>${esc(it.clock)}</td>
            <td>${actorHtml}</td>
            <td class="gi-entry-outcome">${outcomeHtml}</td>
            <td>${xgHtml}</td>
            <td>${replayHtml}</td>
          </tr>`;
        }).join('');
        const summaryParts = [
          `${items.length} ${items.length === 1 ? 'entry' : 'entries'}`,
          `${shotCountTotal} led to ${shotCountTotal === 1 ? 'a shot' : 'shots'}${r.known ? ` (${r.xg.toFixed(2)} xG)` : ''}`,
        ];
        const filterControls = shotCountTotal > 0 ? `<div class="gi-entry-pills" role="group" aria-label="Filter entries">
          <button type="button" data-entry-filter="all" aria-pressed="${filter === 'all'}">All (${items.length})</button>
          <button type="button" data-entry-filter="shots" aria-pressed="${filter === 'shots'}">Led to shot (${shotCountTotal})</button>
        </div>` : '';
        const sortControls = shotCountTotal > 0 ? `<div class="gi-entry-pills" role="group" aria-label="Sort entries">
          <button type="button" data-entry-sort="xg" aria-pressed="${sortBy === 'xg'}">Highest xG</button>
          <button type="button" data-entry-sort="clock" aria-pressed="${sortBy === 'clock'}">Game clock</button>
        </div>` : '';
        const noteHtml = unfollowed
          ? `<p class="gi-entry-note">${unfollowed} ${unfollowed === 1 ? 'entry was' : 'entries were'} not followed to the end due to a tracking gap; shot and xG columns reflect completed visits.</p>`
          : '';
        panel.innerHTML = `<td colspan="8"><div class="gi-entry-detail">
          <div class="gi-entry-head">
            <strong>${summaryParts.join(' · ')}</strong>
            <div class="gi-entry-controls">${filterControls}${sortControls}</div>
          </div>
          <div class="gi-entry-table-wrap">
            <table class="gi-entry-table" aria-label="${esc(name)} five-on-five entries">
              <thead><tr><th>Clock</th><th>Player</th><th>Visit shot</th><th>xG</th><th>Replay</th></tr></thead>
              <tbody>${bodyRows}</tbody>
            </table>
          </div>
          ${noteHtml}
        </div></td>`;
      };
      draw();
      panel.addEventListener('click', ev => {
        const fBtn = ev.target.closest('[data-entry-filter]');
        if (fBtn) { filter = fBtn.dataset.entryFilter; draw(); return; }
        const sBtn = ev.target.closest('[data-entry-sort]');
        if (sBtn) { sortBy = sBtn.dataset.entrySort; draw(); return; }
        const pBtn = ev.target.closest('[data-entry-idx]');
        if (pBtn) {
          const it = items[Number(pBtn.dataset.entryIdx)];
          if (!it || !it.hasReplay) return;
          const parts = [it.clock, name, it.actor, it.shotCount > 0 ? `${it.xg.toFixed(3)} xG` : ''].filter(Boolean);
          replay.openAtSegment(it.e.seg, it.startVt, parts.join(' · '), it.firstEid);
        }
      });
    }
    const visits=table(
      ['5-on-5 entry','Shot during visit','Shot before losing possession','Entries','Followed','Got control','Goals','xG'],
      ['entry_type','entry_shots','entry_before_loss','entry_total','entry_known','entry_control','entry_goals','entry_xg'],
      sides.flatMap(s=>['controlled','dump'].map(k=>{
        const r=I.entries[s][k], name=ab(s)+(k==='dump'?' dump-in':' carry or pass');
        if (!z.observed_s) return [name,'—','—','—','—','—','—','—'];
        const key=`${s}:${k}`;
        const group=buildEntryGroup(s, k, r, name);
        const canExpand=group.items.length > 0;
        if (canExpand) entryGroups.set(key, group);
        const firstCell=canExpand
          ? `<button type="button" class="gi-button gi-passer gi-entry-toggle" data-entry-group="${key}" aria-expanded="false">${name}</button>`
          : (r.examples.length ? clip(r.examples[0],name,'▶ '+name,2) : name);
        // Older game files only describe the first possession.
        if (!r.before_loss) return [firstCell,'—',entryRate(r),r.total,'—','—','—','—'];
        return [firstCell,
          entryRate(r),entryRate(r.before_loss),r.total,r.known,r.known?r.retained:'—',
          r.known?r.goals:'—',r.known?r.xg.toFixed(2):'—'];
      })));
    const unknown=sides.map(s=>{
      const n=G.deep_summary.entries_5v5[teams[s].abbrev]?.DK;
      return n ? ab(s)+' · '+n+' unclassified '+(n===1?'entry':'entries')+' excluded' : '';
    }).filter(Boolean).join(' · ');
    const losses=I.losses.slice().sort((a,b)=>b.seq_xga-a.seq_xga);
    const risk=detail('After a change of control · Shot sequences',
      '<p>Who last had the puck before the other team got a shot? Watch the play to see what led to the change.</p>'+
      how('How we estimate risk','<p>We follow the attack until the defending team regains control, play stops or tracking cuts out. Risk estimates the chance of at least one goal. For each shot we take the chance it stays out, multiply those chances together and subtract the result from 100%.</p>')+
      table(['Last control','Evidence','Shots','Risk','Result'],['last_control','loss_evidence','loss_shots','loss_risk','loss_result'],losses.map(x=>[
        clip(x,'Change of control',`▶ ${period(x.period)} · ${esc(players.get(x.player_id)?.name || ab(x.def_side))}`),
        x.matched?'Matched':'Inferred',x.n_shots,pct(x.seq_xga,1),x.had_goal?'Goal':'—'])));
    const crossLabel=x=>x.cross_depth==='deep'?'Deep cross':x.cross_depth==='high'?'High cross':'Royal Road';
    const crosses=G.ledgers.passes.filter(x=>x.tags.some(t=>t==='Deep cross'||t==='High cross'));
    const crossDetails=crosses.length ? detail('High and deep cross-ice passes',
      '<p>A high cross switches sides near the blue line. A deep cross reaches a teammate closer to goal, at least 55 feet past center ice. These totals include plays without a shot.</p>'+
      table(['Team','High crosses','Deep crosses'],['team','high_cross','deep_cross'],sides.map(s=>{
        const totals=G.deep_summary.passes[s];
        return [ab(s),totals.high_cross||0,totals.deep_cross||0];
      }))+['Deep cross','High cross'].map(tag=>{
        const group=crosses.filter(x=>x.tags.includes(tag));
        return detail(tag+' replays · '+group.length,group.map(x=>{
          const pr=periods.find(p=>p.number===x.p);
          const left=Math.max(0,Math.round(pr.start_sec+pr.length_sec-x.t));
          const label=`${period(x.p)} ${Math.floor(left/60)}:${String(left%60).padStart(2,'0')} · ${x.team} · ${x.passer || 'Unknown'} → ${x.receiver || 'Unknown'}`;
          return clip(x,tag+' · '+label,'▶ '+esc(label));
        }).join(' '));
      }).join('')) : '';
    const rr=table(['Attacking','Shot attempts','Blocked','Missed','Saved','Goals'],['rr_team','attempts','blocked_attempts','missed_attempts','saved_attempts','g'],sides.map(s=>{
      const arr=shots.filter(x=>x.s===s[0] && x.rr);
      return [ab(s),arr.length,...['B','M','S','G'].map(k=>arr.filter(x=>x.t===k).length)];
    }));
    const road=detail('Shot attempts after a pass across the middle',
      '<p>A Royal Road pass goes across the middle in front of the net and can make the goalie move from side to side. Here’s what happened on the shots that followed those passes.</p>'+rr+
      shots.filter(x=>x.rr).sort((a,b)=>b.vxg-a.vxg).map(x=>{
        const name=players.get(x.pid)?.name || 'Unknown shooter';
        const label=`${period(x.p)} ${x.clk} · ${name} · ${outcomes[x.t]} · ${crossLabel(x)}`;
        return clip(x,label,'▶ '+esc(label));
      }).join(' '));

    // Rank all unblocked attempts, including shots without an optical replay.
    const ranked=shots.filter(x=>x.t!=='B').sort((a,b)=>b.vxg-a.vxg);
    const chances=document.createElement('section');
    chances.id='biggest-chances';
    chances.className='gp-card gp-card-dhv';
    // Goalies can make the last pass too, even though the setup leaderboard lists skaters.
    const chanceRows=ranked.map(x=>{
      const shooter=players.get(x.pid)?.name || 'Unknown shooter';
      const clock=period(x.p)+' '+x.clk;
      const seg=replaySegment(x);
      const goal=x.t==='G' && goals.find(g=>g.event_id===x.eid);
      const hasSetup=x.pass && x.seg!=null && x.vt!=null && !x.conflict;
      const passer=hasSetup && x.ppid!=null && x.ppid!==x.pid ? roster.get(x.ppid) : null;
      const name=passer?.team_side?.[0]===x.s ? passer.name : null;
      const label=`${clock} · ${name ? name+' → ' : ''}${shooter} · ${outcomes[x.t]} · ${x.vxg.toFixed(3)} xG`;
      const watch=Number.isFinite(x.recording_vt) ?
        button('▶ Video only',()=>replay.openAtSegment(null,null,label,x.eid),'needs-recording')+
          '<span class="without-recording">'+stat('shot_gap','No 2D replay')+'</span>' :
        seg ? button('▶ Replay',()=>replay.openAtSegment(x.seg,Math.max(seg.v[0],x.vt-4),label,x.eid)) :
        goal?.nhl_clip_url ? nhlLink(goal) : stat('shot_gap','No 2D replay');
      const setup=hasSetup
        ? `<strong>${esc(name || 'Unidentified')}</strong><small>${x.rr ? crossLabel(x) : 'Other pass'}</small>`
        : `<span class="muted">${x.seg==null || x.vt==null ? 'Tracking gap' : x.conflict ? 'Unverified' : 'No pass detected'}</span>`;
      return [
        `<strong>${esc(shooter)}</strong><small>${ab(x.s==='a'?'away':'home')} · ${esc(clock)}</small>`,
        setup, `<strong>${x.vxg.toFixed(3)}</strong>`,
        `<span class="gi-outcome-${x.t}">${outcomes[x.t]}</span>`, watch
      ];
    });
    chances.innerHTML=`<h2>Biggest chances by xG</h2>
      <p>Which shots were most likely to go in? A shot worth 0.300 expected goals (xG) goes in about 30 times out of 100.</p>
      <div class="gi-ranking" role="group" aria-label="Filter biggest chances">
        <button type="button" data-chance="all" aria-pressed="true">All chances</button>
        <button type="button" data-chance="saves" aria-pressed="false">Saves only</button>
      </div>
      ${table(['Shooter','Passer','xG','Result','Replay'],
        ['chance_shooter','chance_setup','vision_xg','chance_result','chance_replay'],chanceRows)}
      <p class="gi-empty" hidden></p>
      <button class="gi-button gi-expand" type="button" aria-expanded="false" hidden></button>
      ${how('How we rank shots and when replays are available',`<p>We rank goals, saves and misses from both teams at all strengths, including overtime. We leave out blocks and shootouts. A shot can come from a pass, a rebound or a player skating the puck to the net.</p>
        <p>When tracking is missing, we estimate xG from NHL play-by-play. We can still rank the shot, but we can’t recreate it in 2D. A tracking gap also means we can’t tell whether there was a setup pass.</p>
        <p>Key Plays features a selection of tracked saves. Use <strong>Saves only</strong> here to see saves ranked strictly by xG, including those without a replay.</p>`)}`;
    const chanceFilters=chances.querySelectorAll('[data-chance]');
    const chanceMore=chances.querySelector('.gi-expand');
    const chanceEmpty=chances.querySelector('.gi-empty');
    const rows=chances.querySelectorAll('tbody tr');
    let savesOnly=false;
    function showChances(expanded) {
      let n=0;
      rows.forEach((tr,i)=>{
        const match=!savesOnly || ranked[i].t==='S';
        if (match) n++;
        tr.hidden=!match || (!expanded && n>5);
      });
      chanceEmpty.hidden=n>0;
      chanceEmpty.textContent=savesOnly?'No saves recorded.':'No unblocked shots recorded.';
      chanceMore.hidden=n<=5;
      chanceMore.setAttribute('aria-expanded',String(expanded));
      chanceMore.textContent=expanded?'Show top 5':`Show all ${n} ${savesOnly?'saves':'chances'}`;
    }
    chanceFilters.forEach(el=>el.addEventListener('click',()=>{
      savesOnly=el.dataset.chance==='saves';
      chanceFilters.forEach(x=>x.setAttribute('aria-pressed',String(x===el)));
      showChances(false);
    }));
    chanceMore.addEventListener('click',()=>showChances(chanceMore.getAttribute('aria-expanded')!=='true'));
    showChances(false);
    const section = document.createElement('section');
    section.id='creation';
    section.className='gp-card gp-card-dhv';
    section.innerHTML=`<h2>Who set up the best chances?</h2>${warn}
      <p class="gi-lead">A <strong>setup</strong> is the last pass before a teammate shoots. A pass that leads to an easy scoring chance earns more <strong>expected goals (xG)</strong> than one that leads to a long shot.</p>
      <div class="gi-ranking" role="group" aria-label="Rank passers by">
        <span>Rank by</span>
        <button type="button" data-rank="xg_assisted" aria-pressed="true">Most xG set up</button>
        <button type="button" data-rank="shot_assists" aria-pressed="false">Most setups</button>
      </div>
      <div class="gi-leaders" aria-live="polite"></div>
      <p class="gi-passer-hint">Select a passer to see each shot they set up and watch the replays.</p>
      <div class="gi-grid">${top}</div>${crossDetails}${road}
      ${how('How setups and expected goals work',`<p>One close-range chance can be worth more than several long shots. A shot with 0.30 xG scores about 30 times in 100. We add the values of the shots each skater set up at all strengths in this game.</p>
        <p>A blocked shot counts as a setup and adds zero xG. A rebound needs another pass to count again. A setup can count without a goal, and NHL assists use different rules. Ties go to the higher value in the other ranking.</p>
        <p>The tables show skaters only. Team totals also include goalies and unidentified passers.</p>${both(s=>`<strong>${ab(s)}</strong>${credited(s)}`)}`)}
      <h3>What did teams do with the puck in the attacking zone?</h3>
      <p>Compare how long each team controlled the puck near the other net with how many shots they created. The last column shows how much danger they created per minute.</p>
      ${matched}
      ${how('Which shots count here?', '<p>At five-on-five, we look back half a second from each attempt for control by the shooting team in the offensive zone. We leave out tracking gaps, conflicting shot locations and plays where the other team took control first. A rate needs at least one minute of control.</p>')}
      <h3 id="zone-entries">Which zone entries created offense?</h3>
      <p>After a carry, pass or dump-in, did the team get an unblocked shot before the puck came back out or play stopped? <strong>Winning it back in the zone counts.</strong></p>
      <p class="gi-passer-hint">Select a row to inspect every five-on-five entry, see which visits led to shots and xG, and watch the replays.</p>
      <div class="gi-entry-results">${visits}</div>
      <p>The totals can differ. Sometimes we see the defenders take control, then lose track of the puck before it leaves the zone.</p>
      ${how('How to read the entry numbers',`<p><strong>Shot during visit</strong> follows the whole five-on-five visit. There’s no time limit. We stop at a zone exit, a whistle, a change in strength or a new entry.</p>
        <p><strong>Shot before losing possession</strong> stops sooner if the defending team controls the puck for at least 0.3 seconds. If the defenders get it first, then lose it to a forechecker who shoots, only the full visit gets credit.</p>
        <p>A goal, save or miss counts. A block alone doesn’t. Two shots on the same visit count once in the percentage, but both add to expected goals (xG).</p>
        <p><strong>Entries</strong> includes incomplete plays. <strong>Followed</strong> counts full visits we could track to the end. <strong>Got control</strong> counts those visits where the attacking team held the puck for at least 0.3 seconds, including after winning it back. Select any row to expand every five-on-five entry of that type with shot outcomes, xG and replays.</p>${unknown ? '<p>'+unknown+'</p>' : ''}`)}
      ${risk}`;

    // Wire expandable entry tables for each 5v5 zone-entry row.
    section.querySelectorAll('.gi-entry-toggle').forEach(toggle => {
      const key = toggle.dataset.entryGroup;
      const group = entryGroups.get(key);
      if (!group) return;
      const row = toggle.closest('tr');
      const panel = document.createElement('tr');
      panel.hidden = true;
      panel.id = `gi-entries-${key.replace(':', '-')}`;
      panel.className = 'gi-entry-panel';
      row.after(panel);
      toggle.setAttribute('aria-controls', panel.id);
      toggle.addEventListener('click', () => {
        if (!panel.hasChildNodes()) renderEntryPanel(panel, group);
        panel.hidden = !panel.hidden;
        toggle.setAttribute('aria-expanded', String(!panel.hidden));
      });
    });

    // Reorder the original rows so the replay actions stay with their players.
    const tables = sides.map(s=>{
      const box=section.querySelector(`[data-passers="${s}"]`);
      const tbody=box.querySelector('tbody');
      const expand=box.querySelector('.gi-expand');
      const rows=creators[s].map((p,i)=>{
        const row=tbody.rows[i];
        const toggle=row.querySelector('.gi-passer');
        const panel=document.createElement('tr');
        panel.hidden=true;
        panel.id=`gi-attempts-${p.player_id}`;
        panel.className='gi-attempts';
        toggle.setAttribute('aria-controls',panel.id);
        toggle.addEventListener('click',()=>{
          if (!panel.hasChildNodes()) panel.innerHTML=attemptList(p);
          panel.hidden=!panel.hidden;
          toggle.setAttribute('aria-expanded', String(!panel.hidden));
        });
        return {p,row,panel,toggle};
      });
      const show = () => {
        const all=expand?.getAttribute('aria-expanded')==='true';
        rows.forEach(({row,panel,toggle},i)=>{
          row.hidden=!all && i>=5;
          panel.hidden=row.hidden || toggle.getAttribute('aria-expanded')!=='true';
        });
        if(expand) expand.textContent=all?'Show top five':`Show all ${rows.length} passers`;
      };
      expand?.addEventListener('click',()=>{
        expand.setAttribute('aria-expanded',String(expand.getAttribute('aria-expanded')!=='true'));
        show();
      });
      return key=>{
        if(!rows.length) return;
        rows.sort((a,b)=>rankBy(key)(a.p,b.p));
        tbody.replaceChildren(...rows.flatMap(x=>[x.row,x.panel]));
        box.querySelectorAll('th').forEach(th=>{
          if (th.dataset.stat===key) th.setAttribute('aria-sort','descending');
          else th.removeAttribute('aria-sort');
        });
        show();
      };
    });
    const rank = key=>{
      section.querySelectorAll('[data-rank]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.rank===key)));
      tables.forEach(sort=>sort(key));
      const leaders=sides.map(s=>{
        const danger=creators[s][0], count=[...creators[s]].sort(rankBy('shot_assists'))[0];
        if(!danger || count===danger) return '';
        const phrase = p=>`${esc(p.name)} set up ${p.shot_assists} ${p.shot_assists===1?'shot':'shots'} worth ${p.xg_assisted.toFixed(2)} xG`;
        const best=attemptsByPasser.get(danger.player_id)?.[0];
        const target=players.get(best?.pid);
        if (key==='xg_assisted' && target && Number(best.vxg.toFixed(2))>Number(count.xg_assisted.toFixed(2))) {
          const play=`${esc(danger.name)}’s pass to ${esc(target.name)}`;
          return `<strong>${ab(s)}</strong> · ${play} led to a shot worth <strong>${best.vxg.toFixed(2)} xG</strong>. That one chance was worth more than all ${count.shot_assists} of ${esc(count.name)}’s setups combined (${count.xg_assisted.toFixed(2)} xG).`;
        }
        const [first,second]=key==='xg_assisted'?[danger,count]:[count,danger];
        return `<strong>${ab(s)}</strong> · ${phrase(first)}. ${phrase(second)}.`;
      }).filter(Boolean);
      section.querySelector('.gi-leaders').innerHTML=leaders.join('<br>');
    };
    section.querySelectorAll('[data-rank]').forEach(el=>el.addEventListener('click',()=>rank(el.dataset.rank)));
    rank('xg_assisted');
    document.getElementById('sec-theater').before(chances,section);
    for (const parent of [mount,chances,section]) {
      parent.addEventListener('click',e=>{
        const btn=e.target.closest('[data-gi]');
        if(btn) actions[Number(btn.dataset.gi)]();
      });
    }
  }
  return {context,render};
})();
