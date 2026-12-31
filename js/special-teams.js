/* Power plays and penalty kills share a matchup. All replay links use the game player. */
'use strict';
window.DHSpecialTeams = (() => {
  function render(G, {esc, replay}) {
    const root = document.getElementById('special-teams');
    if (!root || !G.special_teams) return;
    root.hidden = false;
    const choices = root.querySelector('#st-teams');
    const report = root.querySelector('#st-report');
    const ab = s => esc(G.game.teams[s].abbrev);
    const other = s => s === 'away' ? 'home' : 'away';
    const sides = ['away','home'];
    const players = new Map(G.skaters.map(p => [p.player_id,p]));
    const name = id => esc(players.get(id)?.name || '');
    const shots = new Map(G.tactical_maps.shots.map(s => [s.eid,s]));
    const windows = new Map(G.provenance.segments.map(s => [s.seg,s]));
    const time = sec => Math.floor(Math.round(sec)/60) + ':' + String(Math.round(sec)%60).padStart(2,'0');
    const xg = n => Number(n || 0).toFixed(2);
    const link = (key,text) => `<button type="button" class="gp-column-help" data-stat="st_${key}" aria-haspopup="dialog">${text}</button>`;
    const value = (key,title,val,pid='') => `<button type="button" class="st-value" data-plays="${key}"
      data-player="${pid}" data-title="${title}" aria-label="${title} · ${val} · Show plays" aria-expanded="false">${val}</button>`;
    const line = (key,label,val) => `<div>${link(key,label)}${value(key,label,val)}</div>`;
    const stat = (key,label,val) => `<div>${value(key,label,val)}${link(key,label)}</div>`;
    const pct = (x,n) => n ? Math.round(100*x/n)+'%' : '—';
    const label = n => n<=3 ? 'P'+n : (n===4 ? 'OT' : (n-3)+'OT');
    const buttons = [];
    const indexed = new Map();
    choices.innerHTML = sides.map(s => {
      const b = G.box_team[s];
      const goals = b.pp_goals ?? '—';
      return `<button type="button" data-pp="${s}" aria-controls="st-report">
        <span>${ab(s)} PP <small>vs ${ab(other(s))} PK</small></span>
        <strong>${b.pp_opps === 0 ? 'No opportunities' : b.pp_opps == null ? goals+' PP goals' : goals+' for '+b.pp_opps}</strong>
        <small>${esc(b.pp_time || '—')} power play</small>
      </button>`;
    }).join('');

    function play(e, title, sub) {
      const videoOnly = Number.isFinite(e.recording_vt);
      const segment = windows.get(e.seg);
      const valid = !e.conflict && Number.isFinite(e.vt) && segment?.p === e.p && segment.v &&
        e.vt >= segment.v[0] && e.vt <= segment.v[1];
      const period = G.game.periods.find(pr => pr.number === e.p);
      const clock = label(e.p)+' '+(e.clk || time(Math.max(0,period.length_sec - e.tick/10)));
      const key = [e.seg,e.vt,title,e.eid].join('|');
      if ((valid || videoOnly) && !indexed.has(key)) {
        indexed.set(key,buttons.push(() => replay.openAtSegment(e.seg, videoOnly ? null : Math.max(segment.v[0],e.vt-4),
          clock+' · '+title, e.eid)) - 1);
      }
      const idx = valid || videoOnly ? indexed.get(key) : -1;
      const body = `<span>${esc(clock)}</span><span>${esc(title)}${sub ? '<small>'+esc(sub)+'</small>' : ''}</span>`;
      if (videoOnly) return `<button class="st-event needs-recording" type="button" data-st-event="${idx}">${body}<span>▶ Video only</span></button>
        <div class="st-event without-recording">${body}<span>No 2D replay</span></div>`;
      return `<button class="st-event" type="button" data-st-event="${idx}" ${valid ? '' : 'disabled'}>${body}
        <span>${valid ? '▶ Replay' : 'No replay'}</span></button>`;
    }
    function crossing(e, s) {
      const actor = players.get(e.pid)?.name;
      const who = actor ? ' · '+actor : '';
      if (e.kind === 'denial') return play(e, 'Stopped before the line'+who, 'Penalty killers took control before entry');
      if (e.kind === 'exit') {
        const change = e.change ? 'Prior change of control · '+e.change.join(' → ') : '';
        return play(e, (e.deep ? 'Back to '+G.game.teams[s].abbrev+'’s end' : 'Puck left the zone')+who, change);
      }
      const via = ({C:'Carry',P:'Pass',D:'Dump-in'})[e.via] || 'Entry';
      const result = {established:'Successful',turned_back:'Turned back',unresolved:'Outcome unclear'}[e.outcome];
      const reason = {pass:e.pair?.map(id=>players.get(id)?.name || 'Teammate').join(' → '),
        hold:'One second of control',shot:'Shot attempt',pk:'Penalty killers held the puck',
        deep:'Puck went back deep',out:'Puck came out before a setup was confirmed',
        cut:'Continuous tracking or the advantage ended early',timeout:'No clear result in six seconds'};
      return play(e, result+who, [via,reason[e.reason]].filter(Boolean).join(' · '));
    }
    function shotRow(a) {
      const e = shots.get(a.eid);
      const result = {G:'Goal',S:'Shot on goal',M:'Miss',B:'Blocked shot'}[e.t];
      const who = players.get(e.pid)?.name;
      const desc = a.blocker ? 'Blocked by '+(players.get(a.blocker)?.name || 'penalty killer') :
        e.t === 'B' ? '' : e.pxg.toFixed(3)+' xG';
      return play(e, (a.short ? 'Shorthanded · ' : '')+result+(who ? ' · '+who : ''),desc);
    }

    function intervals(spans, key, title) {
      const runs = [];
      let last = null;
      for (const e of spans) {
        if (key!=='observed' && (key==='zone' ? e.kind==='outside' : e.kind!==key)) {
          last = null;
          continue;
        }
        if (last && last.seg===e.seg && last.p===e.p && last.tick+last.n===e.tick &&
            Math.abs(last.vt+last.n/10-e.vt)<.6) {
          last.n+=e.n;
        } else {
          last = {...e};
          runs.push(last);
        }
      }
      return runs.map(e=>play(e,title,(e.n/10).toFixed(1)+' s tracked'));
    }

    function playsFor(data,s,ordered,key,pid,title) {
      const actor = id => players.get(id)?.name || 'Unidentified skater';
      if (['zone','control','flight','pk_control','unknown','observed'].includes(key)) {
        return intervals(data.spans,key,title);
      }
      if (key==='draws') {
        return data.draws.filter(e=>!pid || e.pid===pid).map(e=>play(e,
          actor(e.pid)+' won the faceoff',e.loser ? 'Against '+actor(e.loser) : ''));
      }
      if (key==='passes' || key==='seams') {
        return data.passes.filter(e=>(!pid || e.pid===pid) && (key==='passes'||e.seam))
          .map(e=>play(e,actor(e.pid)+' → '+actor(e.to),e.cross_depth === 'deep' ? 'Deep cross' : e.cross_depth === 'high' ? 'High cross' : e.seam ? 'Across the middle' : 'Offensive-zone pass'));
      }
      if (['entry','deep','exit','denial','established','turned_back','unresolved'].includes(key)) {
        return data.plays.filter(e=>(!pid || e.pid===pid) &&
          (key==='deep' ? e.deep : e.kind===key || e.outcome===key)).map(e=>crossing(e,s));
      }
      return ordered.filter(a=>{
        if (key==='blocks') return a.blocker && (!pid || a.blocker===pid);
        const e = shots.get(a.eid);
        if (pid ? e.pid!==pid : a.short!==(key==='short'||key.startsWith('sh_'))) return false;
        switch (key) {
          case 'goals': case 'sh_goals': return e.t==='G';
          case 'sog': case 'short': return e.t==='G' || e.t==='S';
          case 'xg': case 'sh_xg': return e.t!=='B';
          default: return true;
        }
      }).map(shotRow);
    }

    function expand(btn,data,s,ordered) {
      const wasOpen = btn.getAttribute('aria-expanded')==='true';
      report.querySelector('.st-expanded')?.remove();
      report.querySelector('.st-value[aria-expanded=true]')?.setAttribute('aria-expanded','false');
      if (wasOpen) return;
      const {plays:key,player,title} = btn.dataset;
      const rows = playsFor(data,s,ordered,key,Number(player),title);
      const body = `<div class="st-panel">
        <div><b>${esc(title)}</b><button type="button" aria-label="Close plays">×</button></div>
        <div class="st-list">${rows.join('') || '<p>No recorded plays for this stat.</p>'}</div></div>`;
      const row = btn.closest('tr');
      const anchor = row || btn.closest('.st-numbers,.st-lines > div,.st-zone > div:first-child,.st-coverage');
      const wrapper = document.createElement(row ? 'tr' : 'section');
      wrapper.className = 'st-expanded';
      wrapper.innerHTML = row ? `<td colspan="${row.cells.length}">${body}</td>` : body;
      anchor.after(wrapper);
      btn.setAttribute('aria-expanded','true');
      wrapper.querySelector('button').onclick=()=>{btn.click();btn.focus({preventScroll:true});};
      if (row) row.closest('.gi-scroll').scrollLeft = 0;
      if (wrapper.getBoundingClientRect().top > window.innerHeight-120 || btn.getBoundingClientRect().top < 0) {
        anchor.scrollIntoView({block:'center'});
      }
    }

    function skaters(data, s, pp) {
      const cols = [['player','Skater'],['goals','G'],['attempts','Shot attempts'],['sog','SOG'],['xg','xG'],
        ...(pp ? [['passes','OZ passes']] : [['blocks','Blocks'],['deep','Deep exits']]),['draws','FO wins']];
      const rows = Object.entries(data.players).map(([id,row]) => ({id:+id,...row}))
        .filter(p => players.get(p.id)?.team_side===s)
        .sort((a,b) => pp ? b.xg-a.xg || (b.passes||0)-(a.passes||0) :
          (b.deep||0)+(b.blocks||0)-(a.deep||0)-(a.blocks||0) || b.xg-a.xg);
      if (!rows.length) return '';
      const cell = (r,k,title) => {
        if (k==='player') return name(r.id);
        if (['passes','deep'].includes(k) && !data.tracking.observed) return '—';
        const val = k==='xg' ? xg(r.xg) : r[k] || 0;
        return r[k] ? value(k,name(r.id)+' · '+title,val,r.id) : val;
      };
      return `<h4>${ab(s)} ${pp ? 'power play' : 'penalty kill'}</h4>
        <div class="gi-scroll"><table><thead><tr>${cols.map(([key,title]) =>
          '<th scope="col" data-stat="st_'+key+'">'+title+'</th>').join('')}</tr></thead><tbody>
        ${rows.map(r => '<tr>'+cols.map(([k,title])=>'<td>'+cell(r,k,title)+'</td>').join('')+'</tr>').join('')}
        </tbody></table></div>`;
    }

    function select(s) {
      buttons.length = 0;
      indexed.clear();
      for (const btn of choices.children) btn.setAttribute('aria-pressed',String(btn.dataset.pp===s));
      const data = G.special_teams[s], t=data.tracking, o=data.official;
      const pk = other(s), b = G.box_team[s];
      if (b.pp_opps===0 && !o.attempts && !t.seconds) {
        report.innerHTML=`<p>${ab(s)} had no power plays in this game.</p>`;
        return;
      }
      const tracked = t.observed > 0;
      const coverage = pct(t.observed,10*t.seconds);
      const visits = t.entry || 0;
      const exits = data.plays.filter(x => x.kind==='exit');
      const entries = data.plays.filter(x => x.kind!=='exit');
      const ordered = [...data.attempts].sort((a,b)=>shots.get(b.eid).pxg-shots.get(a.eid).pxg);
      const duration = n => ((n||0)/10).toFixed(1)+' s';
      const zone = tracked ? `<div class="st-zone">
        <div>${link('zone','Time in the offensive zone')}${value('zone','Offensive zone',time(t.zone/10)+' · '+pct(t.zone,t.observed))}</div>
        <div class="st-bar" aria-hidden="true"><i style="width:${100*t.control/t.observed}%"></i><i style="width:${100*(t.zone-t.control)/t.observed}%"></i></div>
        <div class="st-lines st-breakdown">
          ${line('control',ab(s)+' stick control',duration(t.control))}
          ${line('flight','During '+ab(s)+' passes',duration(t.flight))}
          ${line('pk_control',ab(pk)+' stick control',duration(t.pk_control))}
          ${line('unknown','Other or unclear',duration(t.unknown))}
        </div></div>` : '';
      report.innerHTML = `
        <p class="st-guide">Tap a number to replay the plays behind it. Tap a label for its definition.</p>
        <div class="st-numbers">
          ${stat('attempts','Shot attempts',o.attempts||0)}
          ${stat('sog','Shots on goal',o.sog||0)}
          ${stat('xg','Expected goals',xg(o.xg))}
          ${stat('draws','Faceoffs won',o.draws ? (o.won||0)+' / '+o.draws : '—')}
        </div>
        <div class="st-split">
          <div>
            <h3>${ab(s)} · Power play</h3>
            <div class="st-lines">${line('goals','Power-play goals',o.goals||0)}</div>
            ${zone}
            ${tracked ? `<div class="st-lines">
              ${line('passes','Offensive-zone passes',t.passes||0)}
              ${line('seams','Across the middle',t.seams||0)}
              ${line('entry','Entries',visits)}
              ${visits ? line('established','Successful entries',(t.established||0)+' / '+visits) : ''}
              ${t.turned_back ? line('turned_back','Turned back',t.turned_back) : ''}
              ${t.unresolved ? line('unresolved','Unclear outcome',t.unresolved) : ''}
              ${t.denial ? line('denial','Stopped before the line',t.denial) : ''}</div>` : ''}
          </div>
          <div>
            <h3>${ab(pk)} · Penalty kill</h3>
            <div class="st-lines">
              ${line('blocks','Shots blocked',o.blocks||0)}
              ${tracked ? line('exit','Puck left the zone',t.exit||0)+line('deep','Back to '+ab(s)+'’s end',t.deep||0) : ''}
              ${line('sh_attempts','Shorthanded shot attempts',o.sh_attempts||0)}
              ${line('short','Shorthanded shots on goal',o.sh_sog||0)}
              ${line('sh_xg','Shorthanded xG',xg(o.sh_xg))}
              ${line('sh_goals','Shorthanded goals',o.sh_goals||0)}
            </div>
          </div>
        </div>
        <p class="st-coverage ${!tracked || t.observed<7.5*t.seconds ? 'st-limited' : ''}">${tracked ?
          'Puck tracked for '+value('observed','Tracked power play',time(t.observed/10))+' of '+time(t.seconds)+' with both goalies in net ('+coverage+'). Zone time, passes, entries and exits cover only the play we tracked.' :
          'No usable puck tracking for this advantage. Zone and entry stats are unavailable.'}</p>
        <details class="gi-how"><summary>What counts as a successful entry or a clear?</summary>
          <p>We watch the first six seconds after the puck goes in. A second of control, a completed pass between two identified teammates in the zone or a shot attempt before the puck comes out counts as a success. If the penalty killers get a second of control first or the puck goes deep into the attackers’ own end first, we count it as turned back. A whistle, a gap in tracking or a quick regroup can leave the outcome unclear.</p>
          <p>Skating up to the blue line and dropping the puck back for a teammate is a common regroup. We count a stop before the line separately, and only if we see the attackers advance from center to within 13 feet of the line and the penalty killers take control for a second within the next four seconds, before entry. This misses quick poke checks and plays where we lose sight of the puck.</p>
          <p>A deep exit reaches 15 feet inside the attacking team’s own blue line within six seconds, before re-entry. A team can also send the puck back itself. We name a penalty killer only when a tracked exit matches. If the puck changed hands in the previous four seconds, we show who had it so you can judge the play yourself.</p>
          <p>The NHL supplies power-play results, time, shots and draws. Tracking uses shift-confirmed 5-on-4, 5-on-3 and 4-on-3 play with both goalies. Extra attackers and differences in shift records can make the clocks disagree. Tap any stat for its definition.</p>
        </details>
        <details class="gi-detail st-replays"><summary>Replay entries, exits and shots</summary>
          <div class="st-picker" role="group" aria-label="Play type">
          ${[['exits','Exits',exits],['entries','Entries',entries],['shots','Shots',ordered]].map(([id,title,rows]) =>
            `<button type="button" class="gp-chip" data-list="${id}">${title} · ${rows.length}</button>`).join('')}</div>
          <div class="st-list"></div>
        </details>
        <details class="gi-detail"><summary>Player contributions · ${ab(s)} PP and ${ab(pk)} PK</summary>
          <p>Skaters who contributed to the stats below. Passes and deep exits without an identified player appear only in team totals.</p>
          ${skaters(data,s,true)}${skaters(data,pk,false)}
        </details>`;
      window.DHStatGlossary.prepareHeaders(report);
      report.querySelectorAll('.st-value').forEach(btn=>btn.onclick=()=>expand(btn,data,s,ordered));
      const lists = {
        exits: exits.map(e=>crossing(e,s)), entries: entries.map(e=>crossing(e,s)), shots: ordered.map(shotRow)
      };
      function list(key) {
        for (const btn of report.querySelectorAll('[data-list]')) {
          btn.setAttribute('aria-pressed', String(btn.dataset.list===key));
          btn.classList.toggle('active',btn.dataset.list===key);
        }
        const hint = {exits:'All observed exits in game order. Deep exits are marked “Back to '+ab(s)+'’s end”.',
          entries:'Confirmed entries and stops before the line in game order.',shots:'Shot attempts from both teams, highest xG first.'};
        report.querySelector('.st-replays .st-list').innerHTML = lists[key].length ?
          '<p>'+hint[key]+'</p>'+lists[key].join('') : '<p>No recorded plays in this group.</p>';
      }
      report.querySelectorAll('[data-list]').forEach(btn=>btn.onclick=()=>list(btn.dataset.list));
      list(exits.length ? 'exits' : entries.length ? 'entries' : 'shots');
    }
    choices.querySelectorAll('[data-pp]').forEach(btn=>btn.onclick=()=>select(btn.dataset.pp));
    report.addEventListener('click',ev=>{
      const btn=ev.target.closest('[data-st-event]');
      if (btn && !btn.disabled) buttons[+btn.dataset.stEvent]();
    });
    select(G.box_team.away.pp_opps===0 ? 'home' : 'away');
  }
  return {render};
})();
