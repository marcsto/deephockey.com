/* DeepHockey Stat Glossary, Desktop Hover Popover & Mobile Contextual Guide Sheet.
 *
 * Single source of truth for every DeepHockeyVision tracking metric and standard
 * NHL stat shown across the game report.
 *
 * Column names open a definition on click, tap or keyboard activation.
 * A separate arrow button sorts the player table without opening the guide.
 */
'use strict';

window.DHStatGlossary = (() => {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  const SOURCE_META = {
    dhv: { label: '✦ DeepHockeyVision', cls: 'sg-src-dhv' },
    nhl: { label: 'NHL Box Score / PBP', cls: 'sg-src-nhl' },
    model: { label: 'Analytics Model', cls: 'sg-src-model' },
  };

  const CATEGORIES = [
    { id: 'possession', label: 'Possession & On-Ice Control' },
    { id: 'passing', label: 'Passing, Shots & Transitions' },
    { id: 'xg_impact', label: 'Expected Goals & Impact Ratings' },
    { id: 'defense_goalies', label: 'Defense & Goaltending' },
    { id: 'standard', label: 'Standard NHL Stats' },
  ];

  /** Master dictionary keyed by canonical stat ID. */
  const column = (title, desc, cue = '', source = 'dhv', cat = 'passing') =>
    ({ title, desc, cue, source, cat });
  const nhl = (title, desc, cue) => column(title, desc, cue, 'nhl', 'standard');
  const STATS = {
    st_player: nhl('Skater', 'The player credited with one or more plays in the selected matchup.'),
    st_goals: nhl('Goals', 'Goals scored in this matchup. The player tables show each skater’s goals on the power play or penalty kill.'),
    st_attempts: nhl('Shot attempts', 'Every shot that went in, was saved, missed or was blocked. In the penalty-kill table these are shorthanded attempts.'),
    st_sh_attempts: nhl('Shorthanded shot attempts', 'All goals, saves, misses and blocked shots by the team killing the penalty.'),
    st_sh_goals: nhl('Shorthanded goals', 'Goals scored by the team killing the penalty.'),
    st_sog: nhl('Shots on goal', 'Shots the goalie saved plus goals. The penalty-kill table shows shorthanded shots.'),
    st_xg: column('Expected goals', 'How dangerous were the shots? Add up the estimated scoring chances for the unblocked shots in this matchup.', 'Uses the game’s play-by-play xG model. A 0.20 xG shot scores about once in five comparable attempts. The penalty-kill table shows shorthanded chances.', 'model','xg_impact'),
    st_draws: nhl('Faceoffs won', 'Draws won in any zone during this advantage. The team total gives wins out of draws taken. Each player gets credit for their wins.'),
    st_zone: column('Time in the offensive zone', 'How long was the puck past the attacking blue line? The percentage uses only time when we could locate the puck.', 'The brighter part of the bar shows control by an identified power-play skater. The rest of the zone time includes loose pucks, unidentified players and penalty-kill possession.'),
    st_control: column('Power-play stick control', 'How long did a power-play skater have the puck on their stick inside the zone?', 'We require an identified skater with a control score of at least 0.45. A pass can keep possession for the team even while neither skater is touching the puck.'),
    st_pk_control: column('Penalty-kill stick control', 'How long did a penalty killer control the puck before it left the zone?', 'Includes brief touches that meet the same control threshold as the power play. A contested puck can still be assigned to one skater.'),
    st_flight: column('During power-play passes', 'Time between the release and reception of tracked offensive-zone passes when neither team had clear stick control.', 'Counts each tenth of a second once. These estimates can include a deflection or a battle along the boards.'),
    st_unknown: column('Other or unclear', 'The puck was in the zone but we couldn’t attribute that time to stick control or a completed offensive-zone pass.', 'Includes shots, rebounds, clears, other passes, battles and gaps in player identification.'),
    st_established: column('Successful entries', 'Did the attacking team keep the puck or get a shot away?', 'Within six seconds and before the puck comes out, we look for a second of control, a shot attempt or a completed in-zone pass with control confirmed for both skaters.'),
    st_turned_back: column('Turned back', 'The penalty killers got a second of control or the puck went back deep before the power play got set up.', 'We follow the first six seconds and stop at the next entry.'),
    st_unresolved: column('Unclear outcome', 'We saw the puck enter but could not confirm success or a clear setback.', 'This can happen when tracking stops, the penalty expires or the puck comes right back out.'),
    st_denial: column('Stopped before the line', 'The penalty killers took control for a second before the attackers got into the zone.', 'We require a controlled advance from center to within 13 feet of the blue line and a stop within four seconds. A drop pass alone does not count.'),
    st_passes: column('Offensive-zone passes', 'Completed passes that start and end inside the offensive zone during the advantage.', 'Counts tracked passes. A player receives credit as the passer.'),
    st_seams: column('Passes across the middle', 'How often did the power play move the puck across the middle of the zone?', 'A subset of completed offensive-zone passes flagged as crossing the Royal Road, the center line running out from the goal.'),
    st_entry: column('Entries', 'How often did the power play get the puck over the blue line? Carries, passes and dump-ins can all count.', 'Requires a verified entry and a sustained puck crossing. We show the outcome over the next six seconds. Stops before the line are separate.'),
    st_exit: column('Puck left the zone', 'How often did the puck come back out across the offensive blue line?', 'A sustained crossing counts even if the attacking team intentionally regroups. We require observations on both sides of a four-foot buffer to reduce false crossings.'),
    st_deep: column('Back to own end', 'How many exits sent the puck deep enough to make the power play start again?', 'The puck must reach at least 15 feet inside the attacking team’s own blue line within six seconds before re-entry. Player credit requires a matching verified penalty-kill exit within 0.8 seconds.'),
    st_blocks: nhl('Penalty-kill blocks', 'Opponent shots blocked by a penalty killer identified by the NHL. Shots hitting a teammate of the shooter are excluded.'),
    st_short: nhl('Shorthanded shots on goal', 'How often did the penalty killers test the other goalie? Includes shorthanded goals.'),
    st_sh_xg: column('Shorthanded expected goals', 'The summed play-by-play scoring probabilities for the penalty killers’ unblocked shot attempts.', '', 'model','xg_impact'),
    toi_5v5_obs_s: column('5v5 tracked', 'How much of this skater’s time on the ice could we follow at five-on-five? This is the time behind their on-ice control stats.', 'We count the parts of their shifts with usable tracking, five skaters and a goalie per side. This includes time without the puck. Regular TOI also includes special teams and gaps in tracking.', 'dhv', 'possession'),
    oi_oz_poss_for_s: column('Our OZ control', 'How long did this player’s team control the puck near the other team’s net while the player was on the ice?', 'Counts team control past the offensive blue line during tracked five-on-five play. Any teammate can have the puck.', 'dhv', 'possession'),
    oi_oz_poss_ag_s: column('Opp OZ control', 'How long did the other team control the puck in this skater’s end while the skater was on the ice?', 'Counts opponent control past the blue line during tracked five-on-five play. A skater who plays more minutes has more time to accumulate this total.', 'dhv', 'possession'),
    goals_set_up: column('Goals set up', 'How many of the shots this player set up went in?', 'Counts the last tracked pass before a goal. The NHL can credit two assists and uses different rules.'),
    team: nhl('Team', 'The abbreviation identifies the team for this row.'),
    score_period: nhl('Goals by period', 'How many goals did each team score in this period?', 'OT means overtime. SO shows the one deciding point added to the winner’s score after a shootout.'),
    score_total: nhl('Final score', 'The official result, including overtime or the deciding shootout point.'),
    situation: nhl('Situation', 'How many players were on each side when the shot happened?', 'A power play gives one team a skater advantage. Pulling a goalie lets a team add a skater but leaves its own net open.'),
    five_play: nhl('Five-on-five', 'Compare the teams when each had five skaters and a goalie on the ice.', 'We check the NHL shift chart. Shots also need a matching play-by-play strength.'),
    score_state: nhl('Score before the attempt', 'Was the shooting team tied, leading or trailing right before it shot?', 'A tying goal counts as an attempt while behind. All strengths are included.'),
    attempts: nhl('Shot attempts', 'How often did the team try to score?', 'Counts goals, saves, misses and blocked shots. Each attempt counts separately.'),
    pp_summary: nhl('Power play', 'How often did the team score with a skater advantage?', 'Goals come first, then power-play opportunities. For example, 1/3 means one goal in three chances.'),
    pp_time: nhl('Power-play time', 'Total time with a power-play advantage, in minutes and seconds.'),
    period_sog: nhl('Shots on goal by period', 'How many shots went in or required a save in this period?', 'Uses play-by-play. Shootout attempts are separate.'),
    pbp_sog: nhl('Play-by-play shots', 'Shots on goal counted from individual NHL events. This is the sum of the period columns.'),
    box_sog: nhl('Official shots', 'The final NHL box-score total. Official scoring reviews can leave it different from the event list.'),
    creator: column('Passer', 'Who made the last pass before a teammate shot?', 'Select a name to see the shots ranked by expected goals, watch a replay or open the shot map. This table shows skaters with at least one tracked setup in this game.'),
    entry_type: column('How the puck went in', 'Did the team carry or pass the puck over the offensive blue line, or send it deep and chase it?', 'Only five-on-five entries are included. Select a row to expand every entry of that type with shot outcomes, xG and replays.'),
    entry_total: column('Entries', 'How many times did this team get the puck into the attacking zone this way?', 'Includes entries where the camera lost the play. Each crossing starts a new visit.'),
    entry_known: column('Followed to the end', 'How many visits could we track until the puck left, play stopped or five-on-five ended?', 'This is the total used for Shot during visit. The shorter measure can include more entries if control changed before tracking cut out.'),
    entry_control: column('Got control', 'How often did the attacking team get or keep the puck in the zone?', 'Counts completed visits with at least 0.3 seconds of control. Carrying the puck in or winning it back from a defender both count.'),
    entry_shots: column('Shot during visit', 'Did the team get an unblocked shot while the puck was still in the attacking zone?', 'Winning it back counts. There’s no time limit. We stop at a zone exit, whistle, change in strength or new entry. A goal, save or miss counts once per completed visit.'),
    entry_before_loss: column('Shot before losing possession', 'Did the team get an unblocked shot before the defenders took control?', 'We stop at the first 0.3 seconds of opposing control or the end of the visit, whichever comes first. A later shot after winning the puck back counts only under Shot during visit.'),
    entry_goals: column('Goals after entry', 'How many completed visits ended in a goal for the attacking team?', 'Includes goals after the team won the puck back without leaving the zone.'),
    entry_xg: column('Expected goals after entry', 'How dangerous were the shots from these visits?', 'Adds Vision xG for every unblocked shot on completed visits, including rebounds and shots after winning the puck back.'),
    control_attempts: column('Shot attempts during control', 'How many times did the team shoot while it had the puck in the attacking zone?', 'Includes blocks. A tracked attacking touch must be within half a second of release with no gap or opponent control in between.'),
    control_rate: column('Expected goals per minute', 'How quickly did the team turn attacking time into dangerous shots?', 'Divide the xG from these attempts by minutes of offensive-zone control. We show a rate after at least one minute of control.'),
    last_control: column('Last player in control', 'The last player we saw with the puck before the other team created a chance.', 'The replay can show whether a teammate, a bad bounce or pressure played a part.'),
    loss_evidence: column('Evidence of a turnover', 'Did tracking also detect this player losing the puck?', 'Matched means a turnover by that player was detected within two seconds. Inferred means only the change in control was observed.'),
    loss_shots: column('Shots after the change', 'How many unblocked attempts did the opponents get before the attack ended?'),
    loss_risk: column('Chance of a goal', 'How likely was the other team to score at least once from these shots?', 'We multiply the chances of each shot staying out, then subtract that result from 100%. This is a model estimate.'),
    loss_result: column('Result', 'Did the other team score on any shot in this sequence? A dash means no goal.'),
    chance_shooter: nhl('Shooter', 'Who took the shot?', 'The team, period and time remaining are shown under the player’s name.'),
    chance_result: nhl('Shot result', 'Did the puck go in, get stopped by the goalie or miss the net?', 'Blocks and shootout attempts are excluded from this ranking.'),
    chance_replay: column('Replay', 'Can I watch how the shot developed?', 'Select Replay to open the 2D view. When tracking is missing, we link to an NHL highlight for goals if one is available.'),
    shot_gap: column('Why is there no 2D replay?', 'The NHL recorded the shot, but we don’t have reliable tracking for a replay at that moment.', 'A different camera angle or a break in coverage can cause this. The shot still counts. We use the play-by-play estimate of xG when tracking is missing.'),
    chance_setup: column('Passer', 'Who made the last tracked pass to the shooter? A Royal Road pass crosses the middle in front of the net.', 'This can include a goalie and can differ from an official NHL assist. Unidentified means we saw a pass but couldn’t name the passer. No pass detected means we tracked the shot without finding a pass. Missing tracking or a disputed location leaves the setup unverified.'),
    rr_team: column('Attacking team', 'The team that shot after a pass across the middle of the attacking zone.'),
    blocked_attempts: nhl('Blocked attempts', 'A defending skater stopped the shot before it reached the net.'),
    missed_attempts: nhl('Missed attempts', 'The shot missed the net or hit the goal frame and stayed out.'),
    saved_attempts: nhl('Saved attempts', 'Shots on target that the goalie kept out.'),
    origin: column('Where the chance started', 'What was happening just before the team shot?', 'Each attempt gets one category. Select the row label for its rules.'),
    skater: nhl('Skater', 'The player whose stats are shown in this row. Select a skater to open their game card.'),
    goalie: nhl('Goalie', 'The goalie credited with the saves and goals allowed in this row.'),
    ga: nhl('Goals against', 'How many goals did this goalie allow?', 'Empty-net goals and shootout attempts are excluded.'),
    unit: nhl('Line or defense pair', 'Which three forwards or two defenders played together at five-on-five?', 'The table includes groups with at least one minute together.'),
    opponent: nhl('Opposing skaters', 'Read across to see what happened while these two opponents shared the ice at five-on-five.'),
    matchup_edge: column('Expected goals edge', 'Which side had the better chances while these two players shared the ice?', 'The percentage is that team’s share of their combined play-by-play xG. A 60% share leaves 40% for the opponent.', 'model', 'xg_impact'),
    clock: nhl('Game clock', 'The period and time remaining when the play happened. OT means overtime.'),
    pass_pair: column('Passer and receiver', 'The player on the left sent the puck to the player on the right.'),
    pass_tags: column('Pass tags', 'What made this pass interesting? Deep crosses arrive at least 55 feet past center ice. High crosses arrive nearer the blue line. A pass can also reach the slot or start a breakout.'),
    pass_dist: column('Pass distance', 'How far the puck traveled on the pass, in feet.'),
    pass_speed: column('Pass speed', 'Estimated speed of the puck on the pass, in miles per hour.'),
    crossing: column('Type of crossing', 'How did the puck cross the blue line? A carry keeps it on a stick, a pass sends it to a teammate and a dump sends it deep.'),
    actor: column('Player at the blue line', 'The player tracking linked to this entry or exit. A dash means the player could not be identified.'),
    strength: column('Players on the ice', 'The number of skaters on each side, starting with the listed team.', 'The NHL event list also uses EV for even strength, PP for power play and SH for shorthanded. An extra attacker can replace a goalie.'),
    lost_by: column('Lost by', 'The player who had the puck before an opponent took it directly.'),
    recovered_by: column('Recovered by', 'The opposing player who took control of the puck.'),
    nhl_event: nhl('NHL event', 'What happened on this play and which players were involved.'),

    // --- Expected Goals & Story Ledger ---
    vision_xg: {
      title: 'Vision Expected Goals (Vision xG)',
      short: 'Vision xG',
      source: 'dhv',
      cat: 'xg_impact',
      desc: 'How dangerous were the shots? A shot worth 0.20 expected goals is a chance that goes in about 20 times out of 100. Add the values to compare chances across a game.',
      cue: 'We adjust the NHL event estimate using the goalie’s position, shot distance and nearby defenders when tracking is available. Misses count. Blocks add zero.',
    },
    pbp_xg: {
      title: 'Play-by-Play Expected Goals (PBP xG)',
      short: 'PBP xG',
      source: 'model',
      cat: 'xg_impact',
      desc: 'Deep Hockey expected goals model built from official NHL play-by-play shot coordinates, shot type, rebound timing, and strength state—without optical tracking context.',
      cue: 'Higher is better · Used in the Goal-Margin Ledger for clean situation splits',
    },
    chances: {
      title: 'Chances Edge (PBP xG Margin)',
      short: 'Chances (PBP xG)',
      source: 'model',
      cat: 'xg_impact',
      desc: 'Difference in play-by-play expected goals between the winning team and the opponent across standard manpower situations. Positive means the winner generated better shot quality.',
      cue: 'Positive = winner out-chanced the opponent',
    },
    finishing: {
      title: 'Finishing Above Expected',
      short: 'Finishing',
      source: 'model',
      cat: 'xg_impact',
      desc: 'Goals scored minus expected goals (G − xG) for the winning team. Both shooting and opposing goaltending contribute to this difference.',
      cue: 'Positive = clinical finishing · Negative = snakebitten / tough saves faced',
    },
    goaltending: {
      title: 'Goaltending Above Expected',
      short: 'Goaltending',
      source: 'model',
      cat: 'xg_impact',
      desc: 'Expected goals allowed minus actual goals allowed (xGA − GA) by the winning team’s goalie(s). This difference also reflects opponent shooting and model uncertainty.',
      cue: 'Positive = goalie stole goals',
    },
    unsplit: {
      title: 'Unsplit Situations (Pulled Goalie / 6v5)',
      short: 'Pulled Goalie / Extra Attacker',
      source: 'nhl',
      cat: 'xg_impact',
      desc: 'Net goals scored with an empty net (6v5 extra attacker or empty-net goals), separated out so late empty-net variance does not distort finishing or goaltending numbers.',
      cue: 'Shown only when an empty-net or extra-attacker goal was scored',
    },

    // --- Chance Origins ---
    origin_rush: {
      title: 'Off the Rush (Carry / Pass Entry ≤6s)',
      short: 'Off the Rush',
      source: 'dhv',
      cat: 'passing',
      desc: 'Shot attempts fired within 6 seconds of a controlled carry or pass across the offensive blue line, before the defending team can set up its in-zone structure.',
      cue: 'Higher attempts & xG = dangerous transition attack',
    },
    origin_sustained: {
      title: 'Other tracked play',
      short: 'Other tracked play',
      source: 'dhv',
      cat: 'passing',
      desc: 'Tracked attempts outside the rush, faceoff and power-play categories.',
      cue: 'Possession may have changed before the shot.',
    },
    origin_faceoff: {
      title: 'Off Offensive-Zone Faceoff Win (≤8s)',
      short: 'Off OZ Faceoff',
      source: 'dhv',
      cat: 'passing',
      desc: 'Even-strength or shorthanded shot attempts taken within 8 seconds of winning a faceoff inside the attacking zone—capturing set plays and immediate slot or point looks off the draw.',
      cue: 'Measures set-play execution off draws',
    },
    origin_power_play: {
      title: 'Power Play Chances',
      short: 'Power Play',
      source: 'nhl',
      cat: 'passing',
      desc: 'All shot attempts, expected goals, and goals generated while skating with a manpower advantage (5v4, 5v3, or 4v3).',
      cue: 'Special-teams shot generation',
    },
    origin_untracked: {
      title: 'Untracked / Camera Gap',
      short: 'Untracked',
      source: 'dhv',
      cat: 'passing',
      desc: 'Shot attempts whose preceding sequence occurred during a broadcast cutaway or brief camera-tracking gap, preventing optical origin classification.',
      cue: 'Lower is better · Reflects broadcast coverage',
    },

    // --- Player Impact Card ---
    v3_net: {
      title: 'V3.6 · Impact score', short: 'Impact', source: 'dhv', cat: 'xg_impact',
      desc: 'Add offense and defense to see who stood out in this game. Seven components use a player with similar opportunities as the reference. Shot blocks add a bonus. We compare forwards with forwards and defenders with defenders. Special teams also use historical expectations for each skater advantage. A point is a rating unit.',
      cue: 'Experimental · T1 means skaters share the lead within 0.10 of the top score in the selected view. This is a display rule, not a statistical confidence interval.',
    },
    v3_offense: {
      title: 'V3.6 · Offense', short: 'Offense', source: 'dhv', cat: 'xg_impact',
      desc: 'Who took dangerous shots, set up teammates and moved the puck up ice? Shooting and setups carry the most weight. Team chances count at 5-on-5.',
      cue: 'We adjust shooting, setups and puck control halfway toward the expected production for each mix of power-play and penalty-kill minutes. Goal credit stays the same.',
    },
    v3_defense: {
      title: 'V3.6 · Defense', short: 'Defense', source: 'dhv', cat: 'xg_impact',
      desc: 'Who blocked shots, protected the puck and helped limit pressure? A goal against carries the same chance cost as an identical shot that the goalie saved.',
      cue: 'Penalty killers share credit for limiting dangerous chances. Verified clears also count toward the individual puck security score.',
    },
    v3_shooting: {
      title: 'V3.6 · Shooting', short: 'Shooting', source: 'dhv', cat: 'xg_impact',
      desc: 'Did the skater get dangerous chances and finish them? Shooting counts 55% individual expected goals and 45% goals scored at all strengths. Empty-net goals get a 35% weight instead of 45%. For those chances we estimate shot quality with a goalie in net for both shooter and passer.',
      cue: 'Subtract the position average adjusted for ice time and special teams, then multiply by 1.688796.',
    },
    v3_creation: {
      title: 'V3.6 · Setups', short: 'Setups', source: 'dhv', cat: 'xg_impact',
      desc: 'A pass that sets up a great chance can be worth more than several passes to the perimeter. We add expected goals from shots following tracked final passes. Blocks add zero xG. With a goalie in net, a primary assist earns at least 0.10 impact points and a secondary assist at least 0.05. Only the difference from the tracked setup on that goal is added. Below 5% shooter control, we exclude estimated touches within 6 ft and 0.2 seconds, and apparent one-timers with over 2 seconds of flight, reception at the shot and under 5% release confidence. A matching pass record or primary assist preserves the credit.',
      cue: 'Tracked setup xG is adjusted for playing time and special teams and scaled by 2.636773. Extra assist credit is compared with players at the same position for total ice time.',
    },
    v3_transition: {
      title: 'V3.6 · Puck movement', short: 'Puck movement', source: 'dhv', cat: 'xg_impact',
      desc: 'Who kept the puck and moved it across the blue lines? Count controlled entries and exits at 5-on-5 plus one unit per 15 seconds of puck control at all strengths. Compare each with the position average for the corresponding tracked time.',
      cue: 'Special teams change the expected time with the puck. The blue-line counts stay at 5-on-5. Multiply the combined difference by 0.077920.',
    },
    v3_attack: {
      title: 'V3.6 · Team chances', short: 'Team chances', source: 'dhv', cat: 'xg_impact',
      desc: 'How dangerous was the team with this skater on the ice? All five skaters share the play-by-play expected goals created at 5-on-5. Compare with the position average for the same 5-on-5 ice time.',
      cue: 'Multiply the difference by 0.540023.',
    },
    v3_blocks: {
      title: 'V3.6 · Shot Blocks', short: 'Shot Blocks', source: 'dhv', cat: 'xg_impact',
      desc: 'Who stopped an opponent’s shot at 5-on-5? Each block adds 0.05 to defense, up to 0.15 per game. A player with no blocks loses nothing.',
      cue: 'We check the NHL’s named blocker against the shift chart. Shots blocked by a teammate of the shooter and special teams plays are excluded. Distance to the shooter and the shooting lane never changes this score.',
    },
    v3_management: {
      title: 'V3.6 · Puck security', short: 'Puck security', source: 'dhv', cat: 'xg_impact',
      desc: 'Did the player win and keep the puck? Direct wins help and losses hurt. Brief touches count less. We give credit for secure 5-on-5 loose-puck recoveries and charge more when a direct loss leads to dangerous chances.',
      cue: 'Compare with skaters at the same position for similar ice time. Each win or loss counts 0.5 units, or 0.125 for control under a second. A recovery adds 0.25 after 0.5 to 2 seconds loose and at least one second of control. A 5-on-5 exit without control costs 0.5. Subtract 15 times matched chance risk capped at 0.30 xG per loss and 0.50 per game. Scale the difference by 0.118459. Penalty-kill clears add 0.077920 per clear above expectation, capped at ±0.25.',
    },
    v3_suppression: {
      title: 'V3.6 · Chances against', short: 'Chances against', source: 'dhv', cat: 'xg_impact',
      desc: 'Did opponents get dangerous looks? All five skaters share the play-by-play expected goals allowed at 5-on-5. Fewer than the position average for the same 5-on-5 ice time earns credit.',
      cue: 'At 5-on-5, multiply xG avoided by 0.703985. On the penalty kill, compare with the expected xG for the same time and skater disadvantage at one quarter of that weight. The penalty-kill adjustment is capped before rounding at ±0.125.',
    },
    v3_zone: {
      title: 'V3.6 · Zone control', short: 'Zone control', source: 'dhv', cat: 'xg_impact',
      desc: 'How much time did opponents spend controlling the puck in this skater’s defensive zone? Fewer seconds than average for this position over the same tracked 5-on-5 minutes earns credit.',
      cue: 'Multiply seconds avoided by 0.005996.',
    },
    imp_net: {
      title: 'Net Impact Score (Composite Index)',
      short: 'Impact Score',
      source: 'dhv',
      cat: 'xg_impact',
      desc: 'Composite single-game impact index (Offense + Defense) benchmarked against a position-average skater (Forward or Defenseman) playing the same ice time. Centered around 0.00—note this is a composite impact score, not literal goals.',
      cue: 'Higher is better · +1.00+ is a standout game; −1.00 or lower is a tough night',
    },
    imp_offense: {
      title: 'Offensive Impact',
      short: 'Offense',
      source: 'dhv',
      cat: 'xg_impact',
      desc: 'Combined offensive value from finishing (goals, assists, individual Vision xG), playmaking (shot assists & Royal Road passes), puck possession & zone transitions, and 5v5 on-ice chance generation.',
      cue: 'Higher is better · Benchmarked against TOI-expected position average',
    },
    imp_defense: {
      title: 'Defensive Impact',
      short: 'Defense',
      source: 'dhv',
      cat: 'xg_impact',
      desc: 'Combined defensive value from limiting 5v5 expected goals and goals against, suppressing opponent offensive-zone puck possession at 5v5, plus direct takeaways, shot contests, and lane contests.',
      cue: 'Higher is better · Uses strict 5v5 TOI to prevent low-minute inflation',
    },
    off_finishing: {
      title: 'Goals, Assists & Individual Vision xG',
      short: 'Goals, Assists & ixG',
      source: 'dhv',
      cat: 'xg_impact',
      desc: 'Offensive credit for goals scored, primary/secondary assists, and individual Vision xG generated relative to what an average skater at the same position produces in the same ice time.',
      cue: 'Higher is better',
    },
    off_playmaking: {
      title: 'Shot Assists & Royal Road Playmaking',
      short: 'Shot Assists & RR',
      source: 'dhv',
      cat: 'xg_impact',
      desc: 'Offensive credit for tracked pre-shot passes (shot assists), cross-seam Royal Road passes, and fast setups created for teammates, adjusted for position and TOI.',
      cue: 'Higher is better · Captures playmaking even when teammates miss the net',
    },
    off_possession: {
      title: 'Individual Possession & Zone Transitions',
      short: 'Poss & Transitions',
      source: 'dhv',
      cat: 'xg_impact',
      desc: 'Offensive credit for controlled individual puck possession time plus 5v5 controlled zone entries and clean defensive-zone exits above position/TOI expectation.',
      cue: 'Higher is better',
    },
    off_on_ice: {
      title: '5v5 On-Ice xGF & Offensive-Zone Control',
      short: '5v5 xGF & OZ Poss',
      source: 'dhv',
      cat: 'xg_impact',
      desc: 'Team 5v5 expected goals for and offensive-zone puck possession rate while this skater was on the ice, adjusted for 5v5 ice time.',
      cue: 'Higher is better',
    },
    def_xga: {
      title: '5v5 Expected Goals Against Suppression',
      short: '5v5 xGA Suppression',
      source: 'model',
      cat: 'xg_impact',
      desc: 'How well the team prevented high-danger shots (5v5 xGA) and actual goals against while this skater was on the ice, scaled by exact 5v5 ice time.',
      cue: 'Higher (positive) = fewer chances allowed than expected',
    },
    def_oz_suppress: {
      title: '5v5 Defensive-Zone Possession Suppression',
      short: '5v5 DZ Poss Supp.',
      source: 'dhv',
      cat: 'xg_impact',
      desc: 'Measures whether opponents controlled the puck less in our defensive zone while this skater was on the ice at 5v5 compared to when they sat on the bench.',
      cue: 'Higher (positive) = kept opponents out of our zone',
    },
    def_microstats: {
      title: 'Takeaways, Contests & Blue-Line Gaps',
      short: 'Takeaways & Gaps',
      source: 'dhv',
      cat: 'xg_impact',
      desc: 'Tracked puck wins and losses, zone recoveries, shot and lane contests, dumps, controlled entries allowed and failed exits.',
      cue: 'Estimated sequence risk is displayed separately.',
    },

    // --- Possession & On-Ice Control ---
    poss_s: {
      title: 'Individual Controlled Puck Possession Time',
      short: 'Poss Time',
      source: 'dhv',
      cat: 'possession',
      desc: 'Total time (M:SS) this skater personally controlled the puck on their stick across tracked broadcast play (measured at 10 Hz).',
      cue: 'Higher = primary puck carrier and play driver',
    },
    longest_run_s: {
      title: 'Longest Individual Possession Run',
      short: 'Best Run',
      source: 'dhv',
      cat: 'possession',
      desc: 'Duration in seconds of the skater’s single longest uninterrupted stretch of individual puck control.',
      cue: 'Higher = strong puck protection / extended solo carry',
    },
    oi_poss_pct: {
      title: '5v5 On-Ice Puck Possession Share',
      short: '5v5 On-Ice Poss%',
      source: 'dhv',
      cat: 'possession',
      desc: 'Percentage of controlled puck time belonging to this skater’s team while they were on the ice at 5v5. "Rel" compares on-ice share to when they were off the ice.',
      cue: 'Higher is better · Above 50% means their team controlled the puck more',
    },
    oi_oz_poss_60: {
      title: '5v5 Team Offensive-Zone Possession / 60',
      short: 'Our OZ Poss/60',
      source: 'dhv',
      cat: 'possession',
      desc: 'Seconds per 60 minutes of 5v5 play that this skater’s team held controlled possession inside the attacking zone while they were on the ice.',
      cue: 'Higher is better · Reflects sustained offensive-zone hem-in',
    },
    oi_opp_oz_poss_60: {
      title: '5v5 Opponent Attacking-Zone Possession / 60',
      short: 'Opp OZ Poss/60',
      source: 'dhv',
      cat: 'possession',
      desc: 'Seconds per 60 minutes of 5v5 play that the opponent held controlled possession inside OUR defensive zone while this skater was on the ice. Negative "Rel" means opponents held the puck less than when this skater sat.',
      cue: 'Lower / negative Rel is better · Strong defensive-zone suppression',
    },
    oi_oz_pct: {
      title: '5v5 On-Ice Offensive-Zone Puck Time %',
      short: 'On-Ice OZ%',
      source: 'dhv',
      cat: 'possession',
      desc: 'Percentage of all tracked 5v5 puck time (offensive, neutral, and defensive zones combined) spent in the attacking zone while this skater was on the ice.',
      cue: 'Higher is better · Average is ~41% (since ~17% is neutral zone); 50%+ is dominant territorial tilt',
    },
    oi_oz_share_pct: {
      title: '5v5 On-Ice OZ Share — OZ / (OZ + DZ)',
      short: 'OZ Share',
      source: 'dhv',
      cat: 'possession',
      desc: 'Of all offensive-zone and defensive-zone puck time while this skater was on the ice at 5v5 (excluding neutral-zone time), the percentage spent in the attacking zone. "Rel" compares on-ice share to when they sat.',
      cue: 'Higher is better · 50.0% is exact even balance; >50% tilts play toward the opponent’s end',
    },
    poss_share: {
      title: 'Team Puck Possession Share (All Strengths)',
      short: 'Puck Possession Share',
      source: 'dhv',
      cat: 'possession',
      desc: 'Percentage of all tracked controlled puck time owned by each team across the entire game.',
      cue: 'Higher is better',
    },
    poss_share_5v5: {
      title: '5v5 Team Puck Possession Share',
      short: '5v5 Possession Share',
      source: 'dhv',
      cat: 'possession',
      desc: 'Percentage of tracked controlled puck time owned by each team strictly during 5-on-5 even-strength play.',
      cue: 'Higher is better',
    },
    total_poss: {
      title: 'Total Controlled Puck Time',
      short: 'Total Controlled Puck Time',
      source: 'dhv',
      cat: 'possession',
      desc: 'Cumulative time (M:SS) each team held controlled possession of the puck across all tracked segments.',
      cue: 'Higher is better',
    },
    oz_poss: {
      title: 'Offensive-Zone Controlled Possession',
      short: 'OZ Possession',
      source: 'dhv',
      cat: 'possession',
      desc: 'Time (M:SS) each team held controlled possession of the puck inside its attacking zone (all strengths).',
      cue: 'Higher is better',
    },
    oz_poss_5v5: {
      title: '5v5 Offensive-Zone Controlled Possession',
      short: '5v5 OZ Possession',
      source: 'dhv',
      cat: 'possession',
      desc: 'How long did this team control the puck past the opponent’s blue line at five-on-five? The clock only runs while someone on the team has control.',
      cue: 'Higher is better',
    },
    nz_poss: {
      title: 'Neutral-Zone Controlled Possession',
      short: 'NZ Possession',
      source: 'dhv',
      cat: 'possession',
      desc: 'Time (M:SS) each team controlled the puck between the two blue lines during regrouping and transition play.',
      cue: 'Context-dependent (neutral style indicator)',
    },
    dz_poss: {
      title: 'Defensive-Zone Controlled Possession',
      short: 'DZ Possession',
      source: 'dhv',
      cat: 'possession',
      desc: 'Time (M:SS) each team spent holding the puck in its own defensive zone. Lower generally indicates spending fewer shifts hemmed in your own end.',
      cue: 'Lower is generally better',
    },
    oz_time_pct: {
      title: 'Offensive-Zone Puck Time %',
      short: 'OZ Puck Time %',
      source: 'dhv',
      cat: 'possession',
      desc: 'Share of all tracked live-play puck time (controlled or loose) spent inside each team’s attacking zone.',
      cue: 'Higher is better',
    },

    // --- Passing, Shots & Transitions ---
    shot_assists: {
      title: 'Shot Assists (Pre-Shot Passes)',
      short: 'Shot Assists',
      source: 'dhv',
      cat: 'passing',
      desc: 'How many times did this player pass the puck to a teammate who then shot? Goals, saves, misses and blocked shots all count.',
      cue: 'Each reception counts only once, even on a rebound. Separate from NHL assists. Team counts can include goalie passes and unidentified passers.',
    },
    sog_assists: {
      title: 'Shots on goal set up', short: 'SOG set up', source: 'dhv', cat: 'passing',
      desc: 'Final tracked passes before attempts that scored or were saved.',
      cue: 'Excludes blocks and misses.',
    },
    xg_assisted: {
      title: 'Vision xG set up', short: 'xG set up', source: 'dhv', cat: 'passing',
      desc: 'How much scoring danger did the passer create? A setup for a close shot can be worth more than several passes that lead to long shots.',
      cue: 'We add the expected goals of the shots the passer set up. A 0.30 chance and a 0.10 chance add up to 0.40 xG. Blocks add zero.',
    },
    rr_shot_assists: {
      title: 'Royal Road Shot Assists',
      short: 'RR Shot Ast',
      source: 'dhv',
      cat: 'passing',
      desc: 'Pre-shot passes that cross the middle of the attacking zone, making the goalie move from side to side.',
      cue: 'The pass can make it harder for the goalie to get set.',
    },
    ot_setups: {
      title: 'Fast Release Shot Setups',
      short: 'Fast releases',
      source: 'dhv',
      cat: 'passing',
      desc: 'Passes followed by a release within 0.35 seconds, excluding tips and deflections.',
      cue: 'A timing measure inferred from tracking.',
    },
    passes: {
      title: 'Completed Passes',
      short: 'Passes',
      source: 'dhv',
      cat: 'passing',
      desc: 'Tracked passes received by a teammate anywhere on the ice. We filter likely shots and rebounds when the same player shoots within a second before or a quarter second after the apparent pass. We keep a new pass if the shooter regained control first.',
      cue: 'Higher indicates active puck distribution',
    },
    deep_cross: column('Deep cross-ice passes', 'How often did the puck reach a teammate closer to goal after crossing the middle?', 'The receiver is at least 55 feet past center ice, about 34 feet from the goal line or deeper. This is a subset of Royal Road passes. It can also be a slot pass.'),
    high_cross: column('High cross-ice passes', 'How often did the team switch sides near the blue line?', 'The receiver is in the offensive zone and less than 55 feet past center ice. This is a subset of Royal Road passes.'),
    royal_road: {
      title: 'Royal Road Passes (All OZ Cross-Seam)',
      short: 'Royal Road',
      source: 'dhv',
      cat: 'passing',
      desc: 'Completed passes across the middle of the offensive zone. High crosses arrive nearer the blue line. Deep crosses reach a teammate at least 55 feet past center ice. A pass can also reach the slot.',
      cue: 'Higher is better',
    },
    to_slot: {
      title: 'Passes to the Slot',
      short: 'Passes to Slot',
      source: 'dhv',
      cat: 'passing',
      desc: 'Completed passes received in front of the attacked goal line within 24 feet of the net and ±15 feet of the center-ice line.',
      cue: 'Higher is better',
    },
    off_pass_shots: {
      title: 'Shots off Pre-Shot Pass',
      short: 'Shots off Pass',
      source: 'dhv',
      cat: 'passing',
      desc: 'Number of team shot attempts preceded directly by a completed teammate pass, which convert at a significantly higher rate than unassisted shots.',
      cue: 'Higher is better',
    },
    one_timer: {
      title: 'Fast Release Shots (≤0.35s Hold)',
      short: 'Fast Releases',
      source: 'dhv',
      cat: 'passing',
      desc: 'Attempts within 0.35 seconds of receiving a pass. Tips and deflections are excluded.',
      cue: 'Hold time alone cannot establish shooting technique.',
    },
    quick_release: {
      title: 'Quick-Release Shots (0.35–0.55s Hold)',
      short: 'Quick Release',
      source: 'dhv',
      cat: 'passing',
      desc: 'Catch-and-release shots fired rapidly (0.35–0.55s after reception) while the goalie is still adjusting.',
      cue: 'Higher is better',
    },
    ctrl_entries: {
      title: '5v5 Controlled Zone Entries',
      short: 'Ctrl Entries',
      source: 'dhv',
      cat: 'passing',
      desc: 'Offensive blue-line crossings achieved with control (skating the puck in or passing it across) shown over total 5v5 entries (controlled + dump-ins). Controlled entries generate roughly 2× more shots than dump-ins.',
      cue: 'Higher count & ratio is better',
    },
    ctrl_entry_pct: {
      title: '5v5 Controlled Entry %',
      short: 'Ctrl Entry %',
      source: 'dhv',
      cat: 'passing',
      desc: 'Percentage of a team’s 5v5 offensive blue-line entries accomplished via carry or pass rather than dumping the puck in.',
      cue: 'Higher is better · NHL average ~50–55%',
    },
    entries_5v5: {
      title: '5v5 Total Zone Entries',
      short: '5v5 Zone Entries',
      source: 'dhv',
      cat: 'passing',
      desc: 'Total tracked crossings into the offensive zone at 5-on-5 (carries, pass entries, and dump-ins combined).',
      cue: 'Higher = more frequent offensive-zone access',
    },
    ctrl_exits: {
      title: '5v5 Controlled Zone Exits',
      short: 'Ctrl Exits',
      source: 'dhv',
      cat: 'passing',
      desc: 'Defensive-zone clearances achieved with possession (skating out or tape-to-tape breakout pass kept by a teammate) shown over total 5v5 exits.',
      cue: 'Higher count & ratio is better',
    },
    ctrl_exit_pct: {
      title: '5v5 Controlled Exit %',
      short: 'Ctrl Exit %',
      source: 'dhv',
      cat: 'passing',
      desc: 'Percentage of classified 5v5 defensive-zone exits completed with possession (carry or kept breakout pass) vs chips or clears into opposing possession (unclassified exits excluded).',
      cue: 'Higher is better · Drives clean transition offense',
    },
    exits_5v5: {
      title: '5v5 Total Zone Exits',
      short: '5v5 Zone Exits',
      source: 'dhv',
      cat: 'passing',
      desc: 'Total tracked clearances out of the defensive zone at 5-on-5 across carries, passes, chips, and clears.',
      cue: 'Context-dependent (reflects defensive workload)',
    },
    breakouts: {
      title: 'Breakout Passes',
      short: 'Breakout Passes',
      source: 'dhv',
      cat: 'passing',
      desc: 'Completed passes originating in the defensive zone that cross into the neutral or offensive zone to launch a transition.',
      cue: 'Higher is better',
    },
    ze_passes: {
      title: 'Zone-Entry Passes',
      short: 'Zone-Entry Passes',
      source: 'dhv',
      cat: 'passing',
      desc: 'Completed passes originating in the defensive or neutral zone that cross the offensive blue line into a teammate’s possession.',
      cue: 'Higher is better',
    },

    // --- Defense & Goaltending ---
    direct_takeaways: {
      title: 'Puck Wins (DeepHockeyVision)',
      short: 'Puck Wins',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Optically tracked direct puck steals and battle wins where a skater takes possession from an opposing skater (excluding goalie plays and debounced to merge brief ≤2-second board-battle ping-pongs). Broader and more consistent than official NHL arena takeaways.',
      cue: 'Higher is better',
    },
    oz_forecheck: {
      title: 'Offensive-Zone Forecheck Recoveries',
      short: 'OZ Forecheck',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Direct puck takeaways forced inside the attacking zone—stripping opposing defenders during their breakout.',
      cue: 'Higher is better · Creates instant high-danger chances',
    },
    dz_stops: {
      title: 'Defensive-Zone Stops',
      short: 'DZ Stops',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Direct puck recoveries inside the skater’s own defensive zone that kill opposing cycles or rushes.',
      cue: 'Higher is better',
    },
    entries_targeted: {
      title: 'Zone Entries Faced (Targeted Defender)',
      short: 'Ent Faced',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Number of opposing zone entries where this skater was the closest primary defender defending the blue line.',
      cue: 'Context indicator · Defensemen typically face the most entries',
    },
    avg_gap_ft: {
      title: 'Average Blue-Line Entry Gap',
      short: 'Avg Gap',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Average distance in feet between the targeted defender and the puck carrier at the exact moment the blue line is crossed.',
      cue: 'Lower is tighter · Tighter gaps deny clean carries and force dump-ins',
    },
    forced_dump_pct: {
      title: 'Opponent Dump-In %',
      short: 'Opp Dump%',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Percentage of opposing zone entries (all valid dump/carry entries included) where the attacking team dumped the puck in rather than skating or passing across with control. Reflects both blue-line gap pressure and opposing line-change dumps.',
      cue: 'Higher is generally better for defense',
    },
    odd_man_against: {
      title: 'Odd-Man Rushes Allowed (5v5)',
      short: 'Odd-Man Allowed',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Controlled 5v5 opposing zone entries (carry or pass) where at least 2 attackers outnumbered 2 or fewer defenders back near or inside the defensive zone (e.g., 2-on-1 or 3-on-2).',
      cue: 'Lower is better',
    },
    shots_contested_6ft: {
      title: 'Tight Shot Contests (≤6 ft)',
      short: 'Contests ≤6ft',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Opponent shot attempts where this defender was closing within 6 feet of the shooter at release, applying stick or body pressure.',
      cue: 'Higher = active defensive pressure on shooters',
    },
    tight_contested_shots: {
      title: 'Tight Shot Contests (≤6 ft)',
      short: 'Tight Shot Contests',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Team total of opponent shots where at least one defender closed within 6 feet of the shooter at release.',
      cue: 'Higher = tighter defensive coverage in the zone',
    },
    lane_contests: {
      title: 'Shooting-Lane Contests (≤3.5 ft)',
      short: 'Lane Contests',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Opponent shot attempts where this skater positioned themselves within 3.5 feet of the direct shooting corridor between the shooter and the net.',
      cue: 'Higher = strong shooting-lane disruption',
    },
    costly_to_seqs: {
      title: 'Last control before an opposing shot sequence',
      short: 'Last controls',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Number of times this skater was the last player from their team with controlled puck possession (≥0.3s, excluding possessions ending in their own shot) before the opponent took control and generated one or more unblocked shots—with zero play stoppages and zero teammate regains in between (no arbitrary time limit).',
      cue: 'Check the replay for uncertain attribution.',
    },
    costly_to_xga: {
      title: 'Estimated sequence risk',
      short: 'Sequence risk',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Estimated risk after a player’s last control. Each observed sequence contributes 1 − ∏(1 − Vision xG) over its unblocked attempts. A whistle, regain or tracking break ends the sequence.',
      cue: 'This estimate depends on the shot model and does not establish fault.',
    },
    costly_to_xga_p10: {
      title: 'Sequence risk per 10 Min of Possession',
      short: 'Risk / 10m',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Summed sequence risk divided by tracked individual control time in ten-minute units.',
      cue: 'Check the sample size and total possession time.',
    },
    sv_sa: {
      title: 'Saves / Shots Against',
      short: 'SV/SA',
      source: 'nhl',
      cat: 'defense_goalies',
      desc: 'Total shots stopped out of total shots on goal faced by the goaltender.',
      cue: 'Higher ratio is better',
    },
    sv_pct: {
      title: 'Save Percentage',
      short: 'SV%',
      source: 'nhl',
      cat: 'defense_goalies',
      desc: 'Fraction of shots on goal stopped by the goaltender (Saves ÷ Shots Against).',
      cue: 'Higher is better · NHL average ~.900–.905',
    },
    pbp_gsax: {
      title: 'PBP Goals Saved Above Expected (GSAx)',
      short: 'PBP GSAx',
      source: 'model',
      cat: 'defense_goalies',
      desc: 'Expected goals against (from standard NHL play-by-play shot coordinates) minus actual goals allowed. Positive means the goalie outperformed an average NHL goalie.',
      cue: 'Higher (positive) is better',
    },
    vision_gsax: {
      title: 'Vision Goals Saved Above Expected (Vision GSAx)',
      short: 'Vision GSAx',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Vision xG against minus goals allowed. The model includes goalie position when available, so the result reflects both positioning and shot stopping.',
      cue: 'Positive values mean fewer goals than expected.',
    },
    goalie_depth: {
      title: 'Average Goalie Crease Depth',
      short: 'Depth',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Average distance in feet the goaltender stood out from the goal line at the moment of shot release.',
      cue: 'Style metric · Aggressive challenge (~5–6 ft) vs deep crease (~3–4 ft)',
    },
    avg_slide: {
      title: 'Average Pre-Shot Lateral Slide',
      short: 'Avg Slide',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Average lateral distance in feet (capped at physical crease width ≤8.5 ft) the goalie had to travel across the crease immediately before shot release.',
      cue: 'Context indicator · Higher = harder east-west workload faced',
    },
    big_slides: {
      title: 'Big Lateral Slides (≥2 ft)',
      short: 'Big Slides',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Number of shots where the goaltender was forced to move at least 2 feet laterally across the crease right before release.',
      cue: 'Workload indicator · Reflects cross-seam chances surrendered by defense',
    },
    vs_rr: {
      title: 'Saves vs Royal Road Shots',
      short: 'vs Royal Road',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Saves out of shots on goal faced immediately after a cross-seam Royal Road pass.',
      cue: 'Higher save ratio on high-danger east-west looks is better',
    },
    vs_1t: {
      title: 'Saves vs Fast Releases',
      short: 'vs Fast Releases',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Saves out of shots on goal faced off a fast release (≤0.35s hold after pass reception).',
      cue: 'Higher save ratio is better',
    },
    vs_screened: {
      title: 'Saves vs Shot-Lane Traffic',
      short: 'In Traffic',
      source: 'dhv',
      cat: 'defense_goalies',
      desc: 'Saves out of shots on goal where at least one defending skater stood inside the shooting corridor between the shooter and the net.',
      cue: 'Higher save ratio is better',
    },
    ixg: {
      title: 'Individual Vision Expected Goals (ixG)',
      short: 'ixG',
      source: 'dhv',
      cat: 'xg_impact',
      desc: 'Sum of Vision xG across all unblocked shot attempts taken personally by this skater—accounting for shot location, defender separation and goalie positioning.',
      cue: 'Higher is better · Measures personal scoring-chance quality',
    },
    wp_swing: {
      title: 'Goal Win-Probability Swing',
      short: 'WP Swing',
      source: 'model',
      cat: 'xg_impact',
      desc: 'Model change in win probability on the goal, measured in percentage points.',
      cue: 'A change from 40% to 60% is 20 percentage points.',
    },
    matchup_toi: {
      title: '5v5 Head-to-Head Time on Ice',
      short: '5v5 Matchup TOI',
      source: 'nhl',
      cat: 'standard',
      desc: 'Exact shared 5-on-5 ice time (M:SS) these two opposing skaters spent on the ice against each other from official NHL shift overlaps.',
      cue: 'Reveals coaching line-matching and shutdown assignments',
    },
    matchup_cf: {
      title: '5v5 Head-to-Head Shot Attempts (Corsi)',
      short: 'Matchup Shots',
      source: 'nhl',
      cat: 'standard',
      desc: 'All 5-on-5 shot attempts (goals, saves, misses, blocks) generated by each team while these two opposing skaters were on the ice together.',
      cue: 'Measures shot-volume tilt in the direct head-to-head matchup',
    },
    matchup_xg: {
      title: '5v5 Head-to-Head Expected Goals',
      short: 'Matchup xG',
      source: 'model',
      cat: 'xg_impact',
      desc: '5-on-5 expected goals generated by each team while these two opposing skaters faced each other, plus the resulting xG% edge.',
      cue: 'Shows who won the scoring-chance battle head-to-head',
    },

    // --- 5v5 Lines & D-Pairs ---
    unit_type: {
      title: 'Unit Type (3F Line or 2D Pair)',
      short: 'Type',
      source: 'nhl',
      cat: 'standard',
      desc: '3F = exact three-forward combination skating together at 5v5; 2D = exact two-defenseman pairing together at 5v5 (minimum 1:00 together).',
      cue: 'Derived from exact official NHL shift overlaps',
    },
    unit_toi: {
      title: '5v5 Unit Time on Ice',
      short: '5v5 TOI',
      source: 'nhl',
      cat: 'standard',
      desc: 'Exact minutes this 3-forward line or 2-defenseman pair skated together at 5-on-5.',
      cue: 'Sample size for the unit’s 5v5 results',
    },
    unit_poss_pct: {
      title: '5v5 Unit Puck Possession Share',
      short: 'Poss%',
      source: 'dhv',
      cat: 'possession',
      desc: 'Percentage of controlled puck time owned by the unit’s team while all players in this trio/pair were on the ice together at 5v5.',
      cue: 'Higher is better · Above 50% = territorial control',
    },
    unit_vxg_pct: {
      title: '5v5 Unit Vision xG Share',
      short: 'Vision xG%',
      source: 'dhv',
      cat: 'xg_impact',
      desc: 'Share of combined 5v5 Vision Expected Goals (xGF ÷ (xGF + xGA)) generated while this line or defense pair was on the ice together.',
      cue: 'Higher is better · Above 50% = won the quality chance battle',
    },
    unit_xg: {
      title: '5v5 Unit Expected Goals (For – Against)',
      short: 'xGF–xGA',
      source: 'dhv',
      cat: 'xg_impact',
      desc: 'Vision Expected Goals generated by this unit vs allowed by this unit during their exact 5v5 minutes together.',
      cue: 'Higher xGF and lower xGA is better',
    },
    unit_gf_ga: {
      title: '5v5 Unit Goals (For – Against)',
      short: 'GF–GA',
      source: 'nhl',
      cat: 'standard',
      desc: 'Actual 5-on-5 goals scored for and against while this exact trio or pairing was on the ice together.',
      cue: 'Higher GF and lower GA is better',
    },

    // --- Standard NHL Stats ---
    gp: {
      title: 'Tracked Games Played (GP)',
      short: 'GP',
      source: 'dhv',
      cat: 'standard',
      desc: 'Number of tracked games inside the active window (Full Season, Last 10, Last 5, Home, or Away) in which this skater or goalie dressed.',
      cue: 'Larger sample = more reliable rate estimates',
    },
    imp_pg: {
      title: 'Net Game Impact per Game',
      short: 'Impact / GP',
      source: 'dhv',
      cat: 'xg_impact',
      desc: 'Average single-game Net Impact (Offense + Defense relative to TOI-expected position average) across the games played in the active window.',
      cue: 'Higher is better · +0.50/GP over 10+ games is elite impact',
    },
    rolling_5g: {
      title: '5-Game Rolling Average',
      short: '5G Rolling Avg',
      source: 'model',
      cat: 'xg_impact',
      desc: 'Exact pooled ratio (summed numerators ÷ summed denominators) over each game and its 4 preceding tracked games to smooth out single-game noise and reveal underlying trends.',
      cue: 'Rising slope = improving process; falling slope = cooling off',
    },
    toi: {
      title: 'Time on Ice (TOI)',
      short: 'TOI',
      source: 'nhl',
      cat: 'standard',
      desc: 'Total ice time (M:SS) played across all strength situations from official NHL shift charts.',
      cue: 'Context for counting stats',
    },
    g: {
      title: 'Goals (G)',
      short: 'G',
      source: 'nhl',
      cat: 'standard',
      desc: 'Official goals scored in regulation and overtime (shootout attempts excluded).',
      cue: 'Higher is better',
    },
    a: {
      title: 'Assists (A)',
      short: 'A',
      source: 'nhl',
      cat: 'standard',
      desc: 'Official primary and secondary assists credited on goals.',
      cue: 'Higher is better',
    },
    pts: {
      title: 'Points (P)',
      short: 'P',
      source: 'nhl',
      cat: 'standard',
      desc: 'Total official points (Goals + Assists).',
      cue: 'Higher is better',
    },
    pm: {
      title: 'Plus / Minus (+/-)',
      short: '+/-',
      source: 'nhl',
      cat: 'standard',
      desc: 'Official NHL goal differential while on the ice for even-strength and shorthanded goals (excludes power-play goals).',
      cue: 'Higher is better',
    },
    sog: {
      title: 'Shots on Goal (SOG)',
      short: 'SOG',
      source: 'nhl',
      cat: 'standard',
      desc: 'Official shots that either scored or required a save by the opposing goaltender (excludes missed and blocked shots).',
      cue: 'Higher is better',
    },
    hits: {
      title: 'Hits (HIT)',
      short: 'HIT',
      source: 'nhl',
      cat: 'standard',
      desc: 'Official body checks recorded by NHL arena scorers.',
      cue: 'Physicality indicator',
    },
    blk: {
      title: 'Blocked Shots (BLK)',
      short: 'BLK',
      source: 'nhl',
      cat: 'standard',
      desc: 'Official opposing shot attempts deflected or stopped by a skater before reaching the net.',
      cue: 'Defensive sacrifice indicator',
    },
    blocks: {
      title: 'Blocked Shots (NHL)',
      short: 'Blocked Shots',
      source: 'nhl',
      cat: 'standard',
      desc: 'Team total of opposing shots blocked by skaters before reaching the goal.',
      cue: 'Shot-suppression indicator',
    },
    xgf_xga_5v5: {
      title: '5v5 On-Ice PBP Expected Goals (xGF – xGA)',
      short: '5v5 xGF-xGA',
      source: 'model',
      cat: 'xg_impact',
      desc: 'Team 5v5 play-by-play expected goals generated (xGF) vs allowed (xGA) while this skater was on the ice.',
      cue: 'Higher xGF and lower xGA is better',
    },
    gs: {
      title: 'Game Score (Dom Luszczyszyn Formula)',
      short: 'Game Score',
      source: 'model',
      cat: 'xg_impact',
      desc: 'Classic single-game summary metric combining goals, primary/secondary assists, shots on goal, blocks, penalties drawn/taken, faceoffs, and 5v5 on-ice shot attempts (Corsi) and goals for/against. Roughly 0.7 = average game; 2.0+ = dominant game.',
      cue: 'Higher is better',
    },
    nhl_three_stars: {
      title: 'Official NHL 3 Stars',
      short: 'NHL 3 Stars',
      source: 'nhl',
      cat: 'standard',
      desc: 'The official Three Stars of the Game selected by arena media and recorded in the NHL Official Game Summary.',
      cue: 'Compare against Game Score Stars to see where box-score narratives and all-around impact agree or diverge',
    },
    pim: {
      title:'Penalty minutes', short:'PIM', source:'nhl', cat:'standard',
      desc:'Team penalty minutes including bench penalties. If the NHL summary is missing, minutes come from play-by-play.',
      cue:'Penalty minutes can include time that does not create a power play.',
    },
    pp_opps: {
      title:'Power-play opportunities', short:'PP opportunities', source:'nhl', cat:'standard',
      desc:'Manpower advantages recorded in the NHL game summary.',
      cue:'Coincidental penalties and double minors affect the number of opportunities.',
    },
    fo_pct: {
      title: 'Faceoff Win %',
      short: 'Faceoff Win %',
      source: 'nhl',
      cat: 'standard',
      desc: 'Percentage of official faceoffs won by each team.',
      cue: 'Higher is better',
    },
    takeaways_nhl: {
      title: 'Takeaways (NHL Official)',
      short: 'Takeaways (NHL)',
      source: 'nhl',
      cat: 'standard',
      desc: 'Takeaways credited by arena off-ice officials. Note: NHL arena scorers vary widely by building; compare with optical Puck Wins (DHV).',
      cue: 'Higher is better',
    },
    giveaways_nhl: {
      title: 'Giveaways (NHL Official)',
      short: 'Giveaways (NHL)',
      source: 'nhl',
      cat: 'standard',
      desc: 'Unforced puck turnovers charged by NHL arena officials (lower is cleaner puck management).',
      cue: 'Lower is better',
    },
  };

  let tipEl = null;
  let dlgEl = null;
  let showTimer = null;
  let hideTimer = null;
  let activeTarget = null;
  let initialized = false;
  let guideState = { title: 'Stats Guide', subtitle: '', keys: [], tab: 'view', query: '' };

  const isFineHover = () => window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  function get(key) {
    return STATS[key] || null;
  }

  function renderCardHtml(key, compact = false) {
    const s = STATS[key];
    if (!s) return '';
    const src = SOURCE_META[s.source] || SOURCE_META.dhv;
    return `<div class="sg-item ${compact ? 'sg-item-compact' : ''}">
      <div class="sg-item-top">
        <strong class="sg-item-title">${esc(s.title)}</strong>
        <span class="sg-src-pill ${src.cls}">${esc(src.label)}</span>
      </div>
      <p class="sg-item-desc">${esc(s.desc)}</p>
      ${s.cue ? `<div class="sg-item-cue">${esc(s.cue)}</div>` : ''}
    </div>`;
  }

  function ensureElements() {
    if (!tipEl) {
      tipEl = document.createElement('div');
      tipEl.id = 'dh-stat-tip';
      tipEl.className = 'sg-popover';
      tipEl.setAttribute('role', 'tooltip');
      tipEl.hidden = true;
      document.body.appendChild(tipEl);
    }
    if (!dlgEl) {
      dlgEl = document.createElement('dialog');
      dlgEl.id = 'stat-guide-dialog';
      dlgEl.setAttribute('aria-labelledby','sg-title');
      dlgEl.className = 'gp-dialog gp-guide-dialog';
      dlgEl.innerHTML = `
        <div class="sg-sheet-handle" aria-hidden="true"></div>
        <div class="gp-dialog-head sg-dialog-head">
          <div>
            <h3 id="sg-title">Stats Guide</h3>
            <p id="sg-subtitle" class="gp-dialog-sub"></p>
          </div>
          <button type="button" id="sg-close" class="gp-btn gp-btn-ghost" aria-label="Close stats guide">✕</button>
        </div>
        <div class="sg-toolbar" id="sg-toolbar">
          <div class="gp-tabs sg-tabs" id="sg-tabs">
            <button type="button" class="gp-tab active" data-sgtab="view">This View</button>
            <button type="button" class="gp-tab" data-sgtab="all">All Stats Glossary</button>
          </div>
          <input type="search" id="sg-search" class="sg-search" placeholder="Filter stats (e.g. Royal Road, xG, gap)…" hidden>
        </div>
        <div id="sg-body" class="sg-body"></div>`;
      document.body.appendChild(dlgEl);

      dlgEl.querySelector('#sg-close').addEventListener('click', () => dlgEl.close());
      dlgEl.addEventListener('click', (ev) => {
        if (ev.target === dlgEl) dlgEl.close();
      });
      document.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape' && dlgEl && dlgEl.open) {
          ev.preventDefault();
          dlgEl.close();
        }
      });
      dlgEl.querySelectorAll('#sg-tabs .gp-tab').forEach((btn) => {
        btn.addEventListener('click', () => {
          guideState.tab = btn.dataset.sgtab;
          renderGuideBody();
        });
      });
      dlgEl.querySelector('#sg-search').addEventListener('input', (ev) => {
        guideState.query = ev.target.value || '';
        renderGuideBody();
      });
    }
  }

  function positionPopover(target) {
    if (!tipEl || tipEl.hidden) return;
    const rect = target.getBoundingClientRect();
    const tw = tipEl.offsetWidth;
    const th = tipEl.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gap = 10;

    let top = rect.top - th - gap;
    if (top < 10) top = Math.min(vh - th - 10, rect.bottom + gap);
    let left = rect.left + (rect.width - tw) / 2;
    left = Math.max(12, Math.min(vw - tw - 12, left));

    tipEl.style.top = `${Math.round(top)}px`;
    tipEl.style.left = `${Math.round(left)}px`;
  }

  function showPopover(target, key) {
    const s = STATS[key];
    if (!s) return;
    ensureElements();
    activeTarget = target;
    tipEl.innerHTML = renderCardHtml(key, true);
    tipEl.hidden = false;
    positionPopover(target);
  }

  function hidePopover() {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    activeTarget = null;
    if (tipEl) tipEl.hidden = true;
  }

  function renderGuideBody() {
    if (!dlgEl) return;
    const bodyEl = dlgEl.querySelector('#sg-body');
    const searchEl = dlgEl.querySelector('#sg-search');
    const toolbarEl = dlgEl.querySelector('#sg-toolbar');
    const viewBtn = dlgEl.querySelector('[data-sgtab="view"]');
    const allBtn = dlgEl.querySelector('[data-sgtab="all"]');

    const uniqKeys = Array.from(new Set((guideState.keys || []).filter((k) => Boolean(STATS[k]))));
    const singleMode = uniqKeys.length === 1 && guideState.single;

    toolbarEl.hidden = false;
    viewBtn.textContent = singleMode ? 'Selected Stat' : `This View (${uniqKeys.length})`;
    viewBtn.hidden = uniqKeys.length === 0;
    if (!uniqKeys.length && guideState.tab === 'view') guideState.tab = 'all';

    viewBtn.classList.toggle('active', guideState.tab === 'view');
    allBtn.classList.toggle('active', guideState.tab === 'all');
    searchEl.hidden = guideState.tab !== 'all';

    if (guideState.tab === 'view') {
      bodyEl.innerHTML = `<div class="sg-list">${uniqKeys.map((k) => renderCardHtml(k)).join('')}</div>`;
      return;
    }

    const q = guideState.query.trim().toLowerCase();
    const sections = CATEGORIES.map((cat) => {
      const keys = Object.keys(STATS).filter((k) => {
        const s = STATS[k];
        if (s.cat !== cat.id) return false;
        if (!q) return true;
        return (
          s.title.toLowerCase().includes(q)
          || (s.short || '').toLowerCase().includes(q)
          || s.desc.toLowerCase().includes(q)
          || k.toLowerCase().includes(q)
        );
      });
      if (!keys.length) return '';
      return `<div class="sg-cat-group">
        <h4 class="sg-cat-title">${esc(cat.label)}</h4>
        <div class="sg-list">${keys.map((k) => renderCardHtml(k)).join('')}</div>
      </div>`;
    }).filter(Boolean).join('');

    bodyEl.innerHTML = sections || '<p class="muted" style="padding:1rem 0;">No stats match that search.</p>';
  }

  function openGuide({ title = 'Stats Guide', subtitle = '', keys = [], single = false } = {}) {
    ensureElements();
    clearTimeout(showTimer);
    hidePopover();
    guideState = {
      title,
      subtitle,
      keys: keys || [],
      tab: (keys && keys.length) ? 'view' : 'all',
      query: '',
      single: Boolean(single),
    };
    dlgEl.querySelector('#sg-title').textContent = title;
    dlgEl.querySelector('#sg-subtitle').textContent = subtitle || (single ? 'Tap "All Stats Glossary" to browse every metric on this page.' : 'Plain-English explanations for the metrics shown in this section.');
    dlgEl.querySelector('#sg-search').value = '';
    renderGuideBody();
    if (!dlgEl.open) dlgEl.showModal();
  }

  function openSingle(key) {
    const s = STATS[key];
    if (!s) return;
    openGuide({
      title: s.title,
      subtitle: 'Tap "All Stats Glossary" to browse every metric on this page.',
      keys: [key],
      single: true,
    });
  }

  function renderSortHint(statKey, sortDir, tabCount, separateSort = false) {
    const s = STATS[statKey];
    if (!s) return '';
    const arrow = sortDir < 0 ? '↓' : '↑';
    const srcTag = s.source === 'dhv' ? '<span class="gp-dhv-tag">✦</span> ' : '';
    return `<div class="gp-sort-explain">
      <div class="gp-sort-explain-text">
        <span class="gp-sort-explain-key">Sorted by ${srcTag}<strong>${esc(s.short || s.title)} ${arrow}</strong></span>
        <span>${separateSort ? 'Tap a heading for its meaning or an arrow to sort.' : esc(s.desc)}</span>
      </div>
      <button type="button" class="gp-sort-explain-btn" data-action="open-player-guide">? All ${tabCount} columns</button>
    </div>`;
  }

  function init() {
    if (initialized) return;
    initialized = true;
    ensureElements();

    // Desktop hover popover (fine pointer only; never fights mobile touch!)
    document.addEventListener('mouseover', (ev) => {
      if (!isFineHover()) return;
      const el = ev.target && ev.target.closest ? ev.target.closest('[data-stat]') : null;
      if (!el || el === activeTarget || ev.target.closest('[data-col-sort]') || dlgEl.open) return;
      const key = el.dataset.stat;
      if (!STATS[key]) return;
      clearTimeout(hideTimer);
      clearTimeout(showTimer);
      showTimer = setTimeout(() => showPopover(el, key), 130);
    });

    document.addEventListener('mouseout', (ev) => {
      clearTimeout(showTimer);
      if (!activeTarget) return;
      const related = ev.relatedTarget;
      if (related && activeTarget.contains && activeTarget.contains(related)) return;
      clearTimeout(showTimer);
      hideTimer = setTimeout(hidePopover, 70);
    });

    window.addEventListener('scroll', hidePopover, { passive: true });
    window.addEventListener('resize', hidePopover, { passive: true });

    // The arrow is a separate button. Every column name opens its own card.
    document.addEventListener('click', (ev) => {
      const el = ev.target && ev.target.closest ? ev.target.closest('[data-stat]') : null;
      if (!el) return;
      if (ev.target.closest('[data-col-sort]') || el.hasAttribute('data-sort')) {
        hidePopover();
        return;
      }
      const key = el.dataset.stat;
      if (!STATS[key]) return;
      ev.stopPropagation();
      openSingle(key);
    });
  }

  function prepareHeaders(root) {
    for (const th of root.querySelectorAll('thead th[data-stat]')) {
      if (th.querySelector('button') || !get(th.dataset.stat)) continue;
      const label = document.createElement('button');
      label.type = 'button';
      label.className = 'gp-column-help';
      label.setAttribute('aria-haspopup', 'dialog');
      label.textContent = th.textContent;
      th.replaceChildren(label);
    }
  }

  return { init, get, prepareHeaders, openGuide, openSingle, renderSortHint, STATS };
})();
