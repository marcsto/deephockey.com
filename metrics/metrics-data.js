/* DeepHockeyVision — Verified Open-Source Metrics & Evolution Dataset
 * Sources: Controlled sealed held-out benchmarks (249 clips / 140 unseen games,
 * 164-clip dev suite, 13-game human-charted event benchmark, 69-game LOGO-CV)
 * and 63 full-game NHL broadcast runs (304 scored sequences, non-frozen).
 */
window.DHV_METRICS_DATA = {
  meta: {
    asOf: 'December 2026',
    pipelineRelease: 'EntityPuck 7.4 · Camera 1.1 · GroundPoint 1.1 · Numbers 1.1',
    fullGamesScored: 63,
    fullGameSequences: 304,
    sealedClips: 249,
    sealedGames: 140,
    bundleSchema: '0.6.0',
  },

  /* =========================================================================
   * TIER 1: THE 6 NORTH STAR METRICS (Executive Scorecard)
   * ========================================================================= */
  northStars: [
    {
      id: 'ns-player-pos',
      stageId: 'stage-players',
      metricId: 'player-xy-median',
      question: 'Where is every skater on the ice?',
      title: 'Player Ice Position',
      headline: '6.0 in',
      unitNote: 'median error (0.50 ft)',
      secondary: '7.1 in across 63 full games · 12.8 in p90',
      intuition: 'About half the length of a hockey skate blade',
      deltaBadge: '−89% error since Jul 2026',
      deltaGood: true,
      direction: 'lower',
      sparkline: [55.7, 15.5, 13.7, 7.6, 7.1, 6.0],
      sparkLabels: ['Jul: BBox', 'Jul: XY v1', 'Jul: E2E', 'Nov: XY v2', 'Dec: 63-Game', 'Dec: XY v3'],
      scaleMin: 0,
      scaleMax: 24,
      currentNumeric: 6.0,
      benchmarkLabel: '24 in (2 ft) target band',
      explanation:
        'Measures the distance between each tracked skater’s predicted on-ice (x, y) position and the optical-tracking reference. GroundPoint 1.1.0 uses exact 3D pinhole camera geometry to place skates cleanly even near the boards or when bodies are partially clipped.',
    },
    {
      id: 'ns-player-id',
      stageId: 'stage-players',
      metricId: 'player-named-cov',
      question: 'Who is each tracked player?',
      title: 'Player Identification',
      headline: '96.8%',
      unitNote: 'correctly named (full games)',
      secondary: '0.0% median wrong names (0.3% mean) · 99.4% team accuracy',
      intuition: 'Nearly every visible skater is matched to the right NHL roster ID',
      deltaBadge: '+25.5 pp since Jul 2026',
      deltaGood: true,
      direction: 'higher',
      sparkline: [71.3, 82.5, 90.2, 92.3, 94.6, 96.8],
      sparkLabels: ['Jul Base', 'Jul Join', 'Jul Splits', 'Jul Graph', 'Sep RT-DETR', 'Dec Fleet'],
      scaleMin: 0,
      scaleMax: 100,
      currentNumeric: 96.8,
      benchmarkLabel: '100% visible skaters',
      explanation:
        'Share of on-ice visible skater frames assigned to the exact right player by combining jersey-number reading, player appearance, team-color calibration, and NHL shift charts. When unsure, the pipeline leaves a track unnamed rather than guessing wrong.',
    },
    {
      id: 'ns-puck-30hz',
      stageId: 'stage-puck',
      metricId: 'puck-30hz-c24',
      question: 'Can we track the puck at 30 frames/sec?',
      title: '30 Hz Tracked Puck',
      headline: '70.7%',
      unitNote: 'within 2 ft · 89.6% precision',
      secondary: '0.37% far errors (>10 ft) · 6.8 in median error',
      intuition: 'Beats single-frame human visibility (~47–60%) using 3D & temporal physics',
      deltaBadge: '+33.6 pp · −93% far errors',
      deltaGood: true,
      direction: 'higher',
      sparkline: [37.1, 47.9, 56.0, 64.3, 69.9, 70.7],
      sparkLabels: ['Jul v8', 'Nov v12', 'Nov Pass-1', 'Dec EP 4.0', 'Dec EP 6.0 (3D)', 'Dec EP 7.x'],
      scaleMin: 0,
      scaleMax: 100,
      currentNumeric: 70.7,
      ceilingNumeric: 60,
      benchmarkLabel: 'Human single-frame visibility ~47–60%',
      explanation:
        'Share of live broadcast frames where the high-precision 30 Hz puck track lands within 24 inches (2 ft) of reference truth. Because a 3-inch puck is often hidden behind skates, sticks, or boards, the tracker abstains instead of hallucinating—delivering ~90% precision whenever it emits.',
    },
    {
      id: 'ns-puck-10hz',
      stageId: 'stage-puck',
      metricId: 'puck-10hz-w72',
      question: 'Where is the puck even when hidden?',
      title: 'Continuous 10 Hz Puck',
      headline: '89.4%',
      unitNote: 'within 6 ft (96.4% full games)',
      secondary: '72.2% within 2 ft · hidden-only frames: 55.9% → 86.0%',
      intuition: 'Tracks the play within one stick-length even through scrums & board occlusions',
      deltaBadge: '+30.1 pp on hidden frames',
      deltaGood: true,
      direction: 'higher',
      sparkline: [55.9, 59.3, 77.2, 86.0, 89.4],
      sparkLabels: ['Nov Occ Peak', 'Dec EP 2.0', 'Dec EP 3.0', 'Dec EP 5.0', 'Dec EP 7.x (All)'],
      scaleMin: 0,
      scaleMax: 100,
      currentNumeric: 89.4,
      benchmarkLabel: '100% live-play frames',
      explanation:
        'Continuous 10 Hz rink-coordinate estimate across every live frame—including moments when the puck is completely hidden from the camera. EntityPuck reads player body posture, stick motion, gaze direction, and scene context to infer where the puck must be.',
    },
    {
      id: 'ns-possession',
      stageId: 'stage-events',
      metricId: 'poss-right-call',
      question: 'Who controls the puck right now?',
      title: 'Possession & Ownership',
      headline: '85.1%',
      unitNote: 'right-call (90.4% full games)',
      secondary: '98.9% control precision · 96.6% right player · 73.4% Turnover F1',
      intuition: 'Accurately distinguishes carried control, loose battles, and turnovers',
      deltaBadge: '+32.5 pp since Sep 2026',
      deltaGood: true,
      direction: 'higher',
      sparkline: [52.6, 56.7, 70.3, 80.5, 84.0, 85.1],
      sparkLabels: ['Sep Rules', 'Sep GF v1', 'Nov GF v2', 'Dec EP 1.0', 'Dec EP 3.0', 'Dec EP 7.x'],
      scaleMin: 0,
      scaleMax: 100,
      currentNumeric: 85.1,
      benchmarkLabel: '100% scored live seconds',
      explanation:
        'Fraction of live-play seconds where our possession state matches reference truth (controlled by the right player, or genuinely loose/contested). Built on EntityPuck’s space-time transformer and probability-mass decoding so quick one-timers and short takeaways aren’t erased.',
    },
    {
      id: 'ns-passes',
      stageId: 'stage-events',
      metricId: 'preshot-pass-f1',
      question: 'How accurately do we capture passes?',
      title: 'Passes & Shot Setups',
      headline: '83.1%',
      unitNote: 'Pre-Shot Pass F1 · 76.1% All-Play',
      secondary: '86.1% one-timer origin ≤6 ft · 82.4% all-pass precision',
      intuition: 'Pinpoints passer, receiver, and release spot within ~1 ft median error',
      deltaBadge: '+23.7 pp All-Pass F1',
      deltaGood: true,
      direction: 'higher',
      sparkline: [52.4, 60.9, 66.0, 68.6, 72.4, 76.1],
      sparkLabels: ['Nov GF v2', 'Dec EP 1.0', 'Dec EP 3.0', 'Dec EP 6.0', 'Dec Neural', 'Dec Refiner 7.3'],
      scaleMin: 0,
      scaleMax: 100,
      currentNumeric: 83.1,
      benchmarkLabel: '100% F1 score',
      explanation:
        'Detects completed passes across full games (76.1% All-Play F1) and causal pre-shot setup passes (83.1% Pre-Shot F1, 79.6% Royal Road cross-ice setups) with median release-location error of 10.7–12.2 inches, enabling rich passing networks and tracking-enhanced xG.',
    },
  ],

  /* =========================================================================
   * TIER 2: INTERACTIVE EVOLUTION SPOTLIGHT CHARTS
   * ========================================================================= */
  evolutionCharts: [
    {
      id: 'evo-puck',
      tabLabel: 'Puck & 3D Tracking',
      title: 'From Pixel Detection to 3D Entity-Guided Puck Tracking',
      subtitle:
        'How combining calibrated detection, hockey-tuned visual context, 2D+Time spatial grids, and monocular 3D camera-ray height doubled puck recall while slashing far errors by 93%.',
      yLabel: 'Accuracy / Share (%)',
      yMin: 0,
      yMax: 100,
      yUnit: '%',
      xLabels: [
        'Jul 2026\nEarly Det',
        'Nov 14\nPuck v12',
        'Dec 2\nEP 2.0',
        'Dec 3\nEP 3.0',
        'Dec 4\nEP 4.0',
        'Dec 5\nEP 5.0',
        'Dec 6\nEP 6.0 (3D)',
        'Dec 7–19\nEP 7.x',
      ],
      milestones: [
        'Early detector + Viterbi tracker (37–39% within 2 ft on validation clips).',
        'Fixed heatmap peak-target bug (0.42% → 100% positive focal draws) + embedded score calibration; Pass-1 reaches 56.0% on sealed 140-game test.',
        'EntityPuck 2.0 (+DINOv2-S + horizontal mirror) lifts hidden-puck tracking to 59.3% within 6 ft.',
        'Hockey-fine-tuned DINOv2-S + 34×80 spatial grid jumps hidden-puck ≤6 ft from 59.3% to 77.2% (+17.9 pp).',
        '5-channel micro-temporal motion + Pass-2 entity-guided 30 Hz retracking jumps 30 Hz puck +8.3 pp and cuts far errors −75%.',
        '2D+Time SpaceTimeGridHead + closed-loop Pass-2 jumps hidden-puck ≤6 ft to 86.0% and fast hidden pucks to 79.5%.',
        'Monocular 3D airborne camera-ray height recovery + GridToEntityFeedback pushes 30 Hz to 69.9% (89.2% precision, 0.51% far).',
        'Tiled 30 Hz PuckTrajNet3D + Viterbi corridor & entity-lock guards reach 70.7% 30 Hz (89.6% prec, 0.37% far) & 89.4% all-frame 10 Hz ≤6 ft.',
      ],
      series: [
        {
          name: '30 Hz Precision (≤2 ft when emitted)',
          color: '#34d399',
          values: [71.7, 81.9, 81.9, 81.9, 85.0, 85.6, 89.2, 89.6],
        },
        {
          name: '10 Hz All-Frame Puck (≤6 ft)',
          color: '#22d3ee',
          values: [null, null, null, 82.1, 84.5, 87.9, 89.0, 89.4],
        },
        {
          name: 'Hidden-Only Puck (≤6 ft on silent frames)',
          color: '#a78bfa',
          values: [null, 55.9, 59.3, 77.2, 78.7, 86.0, null, null],
          dashed: true,
        },
        {
          name: '30 Hz Tracked Puck (≤2 ft of all frames)',
          color: '#60a5fa',
          values: [38.6, 56.0, 56.0, 56.0, 64.3, 64.6, 69.9, 70.7],
        },
        {
          name: '30 Hz Far Errors (>10 ft of emitted — lower is better)',
          color: '#f87171',
          values: [5.9, 5.12, 5.12, 5.12, 1.3, 1.26, 0.51, 0.37],
          lowerBetter: true,
        },
      ],
    },
    {
      id: 'evo-events',
      tabLabel: 'Possession, Passes & Turnovers',
      title: 'Hockey Event Understanding on Sealed 140-Game Benchmark',
      subtitle:
        'Moving from fixed-dwell heuristics and per-frame decision trees to factorized space-time entity transformers with specialized 30 Hz pass, shot, and turnover heads.',
      yLabel: 'Score (%)',
      yMin: 35,
      yMax: 100,
      yUnit: '%',
      xLabels: [
        'Sep 2026\nHeuristic',
        'Nov 16\nGapFill v2',
        'Dec 1\nEP 1.0',
        'Dec 2\nEP 2.0',
        'Dec 3\nEP 3.0',
        'Dec 6\nEP 6.0',
        'Dec 7–10\nEP 7.0–7.2',
        'Dec 11–13\nEP 7.3–7.4',
      ],
      milestones: [
        'Rule-based 0.4 s dwell possession heuristic (52.6% right-call on 2025 clips).',
        'Map-aware GBDT gap-filler on updated tracking stack reaches 70.3% right-call, 52.4% All-Pass F1, 77.5% Pre-Shot F1.',
        'First Factorized Space-Time Entity Transformer jumps possession +10.2 pp (80.5%) and All-Pass F1 +8.4 pp (60.9%).',
        'Corpus scaled 664 → 1,413 clips + exact horizontal-mirror DINOv2-S lifts possession to 81.6% and All-Pass F1 to 62.0%.',
        'Hockey-tuned DINOv2-S + 2,412 clips lifts possession to 84.0%, All-Pass F1 to 66.0%, Pre-Shot F1 to 80.8%.',
        '3D airborne puck + GridToEntityFeedback pushes possession to 84.8% and All-Pass F1 to 68.6%.',
        'Detached ControlTurnoverHead + PreShotPassRefiner jumps Turnover F1 +9.3 pp (70.6%), Pre-Shot F1 to 83.1%, Neural All-Pass to 72.4%.',
        'Detached 30 Hz AllPassRefiner (7.3) lifts All-Pass F1 to 76.1% (82.4% prec); TurnoverRefiner (7.4) lifts Turnover F1 to 73.4%.',
      ],
      series: [
        {
          name: 'Possession Right-Call (%)',
          color: '#22d3ee',
          values: [52.6, 70.3, 80.5, 81.6, 84.0, 84.8, 85.1, 85.1],
        },
        {
          name: 'Pre-Shot Pass F1 (%)',
          color: '#34d399',
          values: [null, 77.5, 79.8, 76.9, 80.8, 80.2, 83.1, 83.1],
        },
        {
          name: 'All-Play Pass F1 (%)',
          color: '#60a5fa',
          values: [null, 52.4, 60.9, 62.0, 66.0, 68.6, 72.4, 76.1],
        },
        {
          name: 'Turnover F1 (%)',
          color: '#fbbf24',
          values: [39.9, 53.9, 54.8, 56.0, null, 61.0, 70.6, 73.4],
        },
      ],
    },
    {
      id: 'evo-players',
      tabLabel: 'Players & Camera',
      title: 'Camera Stability, Skater Position Error & Identification',
      subtitle:
        'Simultaneously driving on-ice skater position error down by 89% while pushing live-play camera gate passes to 96.6% and full-game player naming to 96.8%.',
      yLabel: 'Accuracy (%) / Error (inches)',
      yMin: 0,
      yMax: 100,
      yUnit: '',
      xLabels: [
        'Jul 2026\nEarly Base',
        'Jul 15\nGraph+XY1',
        'Jul 25\nCam v2',
        'Sep 21\nRT-DETRv2',
        'Nov 15\nXY v2+RTS',
        'Dec 12\nGuards+V2',
        'Dec 20–22\nXY3+Cam3+Shift',
      ],
      milestones: [
        'BBox bottom-center ground point (55.7 in p50), early HRNet-W18 camera (63.2% live gate), baseline naming (71.3%).',
        'GroundPoint v1 crop model cuts skater error 55.7 → 13.7 in p50; identity graph & chimera splits lift naming to 92.3%.',
        'Solver-pose camera distillation jumps live camera gate pass 63.2% → 83.4%.',
        'Switched to Apache-2.0 RT-DETRv2-R50 person detector: 94.6% held-out naming, shared single-pass detection cache.',
        'Corrected RTS backward smoother gain + GroundPoint v2 trained on production cameras cuts skater error 13.7 → 7.6 in p50.',
        'Team-mode votes, 3-season Numbers 1.1.0, jersey-color recovery, and collision/ref/crease guards push full-game naming to ~95.6%.',
        'GroundPoint 1.1.0 (3D pinhole scalars) drops skater error to 6.0 in p50 (12.8 in p90); 32-arena Camera 1.1.0 hits 96.6% raw pass; shift-aware join hits 96.8% fleet median naming.',
      ],
      series: [
        {
          name: 'Named Player Coverage (%)',
          color: '#34d399',
          values: [71.3, 92.3, 92.3, 94.6, 95.0, 95.6, 96.8],
        },
        {
          name: 'Raw Live Camera Gate Pass (%)',
          color: '#22d3ee',
          values: [63.2, 63.2, 83.4, 83.7, 85.4, 85.4, 96.6],
        },
        {
          name: 'Player Position Median Error (inches — lower is better)',
          color: '#f472b6',
          values: [55.7, 13.7, 13.7, 13.7, 7.6, 7.1, 6.0],
          lowerBetter: true,
        },
        {
          name: 'Player Position p90 Tail Error (inches — lower is better)',
          color: '#fbbf24',
          values: [null, 30.5, 30.5, 28.0, 18.2, 15.1, 12.8],
          lowerBetter: true,
          dashed: true,
        },
      ],
    },
    {
      id: 'evo-speed',
      tabLabel: 'Processing Speed',
      title: 'Full-Game Runtime: 2.1×–2.5× Faster With Zero Accuracy Loss',
      subtitle:
        'Measured wall-clock hours to run the complete 6-stage pipeline on a ~2.5-hour NHL broadcast before vs. after the December 2026 Fleet Multiplier optimizations (parallel decode, fixed CUDA batch padding, analytical NumPy camera solver, CSR Viterbi, and Pascal native FP32).',
      yLabel: 'Hours per Full NHL Game (lower is better)',
      yMin: 0,
      yMax: 16,
      yUnit: ' h',
      xLabels: [
        'Early Dec\nBaseline',
        'Dec 12\nAsync + Pad',
        'Dec 13\nNumPy + CSR',
        'Dec 15+\nCurrent',
      ],
      milestones: [
        'Full 6-stage pipeline with EntityPuck 7.x before acceleration: 4.6 h on RTX 5090, 12.0 h on Apple M5 Pro, and 15.1 h on a 2017 GTX 1080 Ti (hampered by Pascal FP16/BF16 cliffs).',
        'Pipelined Stage-1/2/4/5 GPU actors, fixed-size CUDA batch-256 padding, and fused single-pass puck scene inference cut ~70–100 min/game.',
        'Replaced PyTorch autograd camera solver with exact analytical NumPy solver (5× faster) + vectorized CSR puck Viterbi + parallel video decode.',
        'Eliminated Pascal SM 6.1 FP16/BF16 precision cliffs + multi-season Camera 1.1.0 (−72% slow cold solves): 2.1 h on RTX 5090, 5.6 h on M5 Pro, 6.1 h on GTX 1080 Ti — bit-identical accuracy.',
      ],
      series: [
        {
          name: 'Desktop RTX 5090 + 16-Core CPU (hours)',
          color: '#34d399',
          values: [4.6, 3.1, 2.3, 2.1],
          lowerBetter: true,
        },
        {
          name: 'Apple M5 Pro Laptop — MPS GPU (hours)',
          color: '#22d3ee',
          values: [12.0, 9.6, 6.2, 5.6],
          lowerBetter: true,
        },
        {
          name: '2017 GTX 1080 Ti + 4-Core i7 (hours)',
          color: '#fbbf24',
          values: [15.1, 12.8, 8.2, 6.1],
          lowerBetter: true,
        },
      ],
    },
  ],

  /* =========================================================================
   * TIER 3: COMPLETE METRICS ORGANIZED BY PIPELINE STAGE
   * Importance tiers: 'key' (North Star), 'core' (Primary), 'guard' (Diagnostic/Guardrail)
   * ========================================================================= */
  stages: [
    {
      id: 'stage-intake',
      num: '01',
      name: 'Broadcast Clock & Video Intake',
      tagline: 'Turning raw broadcast recordings into synchronized live-play segments.',
      models: ['PP-OCRv5 Clock Reader', 'Adaptive Scorebug Tracker', 'Viewport Border Detector'],
      summary:
        'Before any tracking runs, the pipeline reads the on-screen TV scoreboard clock to identify advancing live play (skipping commercials, replays, and intermissions) and automatically detects static borders on windowed captures.',
      metrics: [
        {
          id: 'clock-ocr-cov',
          name: 'Live Game-Clock OCR Coverage',
          importance: 'core',
          value: '93.6–99.8%',
          unit: 'advancing play captured',
          barPct: 97,
          delta: '+3.5 to +36.5 pp',
          deltaGood: true,
          cohort: 'Paired full-game broadcast replays (fullscreen, windowed, & mid-game switch)',
          plain:
            'How much of live game time is reliably read from the TV scoreboard across different broadcast layouts, power-play clock shifts, and windowed captures.',
          detail:
            'Adaptive scorebug tracking handles horizontal power-play bar expansions, small windowed captures, and mid-game windowed-to-fullscreen switches while rejecting webpage clocks and ad timers. Standard fullscreen feeds hit 99.8% (up from 96.3%), windowed feeds hit 93.6%, and mid-game mode-switch recordings jumped from 59.5% to 96.0% while cutting OCR wall time by 11.3 min/game.',
          evolution: [
            { label: 'Legacy fixed ROI (fullscreen)', val: '96.3%' },
            { label: 'Legacy fixed ROI (mode-switch)', val: '59.5%' },
            { label: 'Adaptive strip OCR (mode-switch)', val: '96.0%' },
            { label: 'Adaptive strip OCR (fullscreen)', val: '99.8%' },
          ],
        },
        {
          id: 'clock-sync-offset',
          name: 'Scoreboard Clock vs. Camera Timing Offset',
          importance: 'guard',
          value: '0.82 s',
          unit: 'median offset',
          barPct: 84,
          delta: 'Well under 2.5 s gate',
          deltaGood: true,
          cohort: '63 full-game broadcasts (304 scored goal sequences)',
          plain:
            'How closely the TV scoreboard clock lines up with physical on-ice time before per-game shot calibration refines it to sub-half-second precision.',
          detail:
            'TV scoreboards only tick once per second and sometimes pause slightly after a whistle. Across 63 full games, raw clock alignment sits at 0.82 s median (1.50 s max per game), well inside the 2.5 s Stage-2 community verification limit. Shot alignment then removes remaining per-period broadcast clock lag.',
          evolution: null,
        },
      ],
    },
    {
      id: 'stage-camera',
      num: '02',
      name: 'Camera Calibration & Rink Registration',
      tagline: 'Mapping every broadcast pixel to exact 3D NHL rink coordinates.',
      models: ['DeepHockeyVision-Camera 1.1.0 (HRNet-W18)', 'Analytical Bundle Solver', 'P1 Smoother & Trust Guard'],
      summary:
        'A 7-channel HRNet-W18 network segments painted ice markings (blue lines, red line, goal lines, faceoff circles, boards) and predicts initial camera pose, refined by a game-locked 3D pinhole bundle solver and temporal smoother.',
      metrics: [
        {
          id: 'cam-raw-gate',
          name: 'Raw Live-Play Camera Gate Pass Rate',
          importance: 'core',
          value: '96.6%',
          unit: 'unseen 2026–27 broadcasts',
          barPct: 96.6,
          delta: '+11.2 pp vs v2 · +33.4 pp vs v1',
          deltaGood: true,
          cohort: '4 unseen 2026–27 full games (204.7k broadcast frames) & 164-clip held-out set',
          plain:
            'Percentage of live main-camera frames whose single-frame 3D camera solve immediately passes all geometric quality checks without needing temporal smoothing.',
          detail:
            'Retraining DeepHockeyVision-Camera 1.1.0 across all 32 NHL arenas lifted unseen full-game raw pass rate from 85.4% to 96.6% (and 81.2% → 92.4% on the 164-clip benchmark). Prior-deviation failures dropped 78% and slow cold-solve fallbacks plunged 71.8% (15.7% → 4.4%), also making Stage 2 run 3.1–5.7 min faster per game.',
          evolution: [
            { label: 'Jul 2026 · Camera v1', val: '63.2%' },
            { label: 'Jul 2026 · Camera v2 (solver-pose)', val: '83.4%' },
            { label: 'Dec 2026 · v2 on unseen 2026–27', val: '85.4%' },
            { label: 'Dec 2026 · Camera 1.1.0 (32 arenas)', val: '96.6%' },
          ],
        },
        {
          id: 'cam-smoothed-cov',
          name: 'Smoothed Live-Play Camera Coverage',
          importance: 'core',
          value: '99.7%',
          unit: 'of live broadcast frames',
          barPct: 99.7,
          delta: '−93.7% live outages',
          deltaGood: true,
          cohort: '4 unseen 2026–27 full games (211 segments) + 6-game continuity audit',
          plain:
            'How continuously the pipeline maintains a trusted, smooth camera calibration during live main-broadcast play.',
          detail:
            'Game-locked P1 smoothing bridges brief motion blur and camera pans using physical mount constraints. Adding the pose-continuous cold-split guard eliminated 99.2% of fragmented micro-segments (2,823 → 24) and cut live broadcast outages by 93.7% while still splitting instantly at real camera cuts.',
          evolution: [
            { label: 'Jul 2026 · Unsmoothed v1', val: '78.3%' },
            { label: 'Jul 2026 · P1 Smoother', val: '97.4%' },
            { label: 'Dec 2026 · Continuous Guard + Cam 1.1', val: '99.7%' },
          ],
        },
        {
          id: 'cam-reproj-err',
          name: 'Camera Rink-to-Image Reprojection Error',
          importance: 'core',
          value: '12.4 px',
          unit: 'median (4.2 px line refit)',
          barPct: 88,
          delta: '−14% vs Jul v1',
          deltaGood: true,
          cohort: '164-clip held-out benchmark (45,057 smoothed frames) & 4 unseen 2026–27 games',
          plain:
            'How tightly projected 3D rink markings and reference player footpoints align with the broadcast image in pixels (at 720p/1080p scale).',
          detail:
            'Measured independently against reference player positions projected through the solved camera (12.39 px median on 45,057 smoothed frames, down from 14.48 px in July 2026) and against painted ice-line refit residuals (4.17 px median across 204k unseen broadcast frames).',
          evolution: [
            { label: 'Jul 2026 · Camera v1', val: '14.5 px' },
            { label: 'Jul 2026 · Camera v2', val: '13.7 px' },
            { label: 'Dec 2026 · Camera 1.1.0', val: '12.4 px' },
          ],
        },
        {
          id: 'cam-cutaway-veto',
          name: 'Non-Broadcast Cutaway Leak Rate',
          importance: 'guard',
          value: '0',
          unit: 'leaked player boxes (67,926 → 0)',
          barPct: 100,
          delta: '−100% cutaway leaks',
          deltaGood: true,
          cohort: '4 full games (234 segments, 20,865 non-broadcast frames)',
          plain:
            'Verifies that close-ups, bench shots, and overhead replays are cleanly detected and never emit bogus players, rink lines, or puck coordinates.',
          detail:
            'Camera trust explicitly vetoes non-broadcast angles, refines cutaway split boundaries to 1-frame precision, and strips all player/puck outputs on vetoed frames. False alarms on real live broadcast goal sequences measured 0.0% across 25 goals / 6 games.',
          evolution: [
            { label: 'Pre-trust full games', val: '67,926 leaked detections' },
            { label: 'Dec 2026 · Trust + Cutaway Sanitizer', val: '0 leaked detections' },
          ],
        },
        {
          id: 'cam-viewport-border',
          name: 'Bordered / Windowed Broadcast Recovery',
          importance: 'guard',
          value: '87.9%',
          unit: 'raw gate pass (up from 17–36%)',
          barPct: 88,
          delta: '+55 to +71 pp · 2.1–3.1× faster',
          deltaGood: true,
          cohort: '5 bordered full-game recordings (14 scored goals)',
          plain:
            'Measures how well the pipeline handles recordings with black bars or browser chrome around the video without distorting camera or puck models.',
          detail:
            'Automatic viewport normalization crops static borders before HRNet, RT-DETRv2, and PuckNet and maps predictions back to exact full-frame coordinates (bit-exact 0-diff on fullscreen videos). On bordered broadcasts, player XY error dropped 29% (10.0 → 7.1 in), retracked puck jumped +13.7 pp (56.7% → 70.4%), and possession jumped +10.1 to +17.2 pp.',
          evolution: [
            { label: 'Unnormalized bordered capture', val: '16.7–36.3% raw pass' },
            { label: 'Dec 2026 · Viewport Normalization', val: '83.5–91.7% raw pass' },
          ],
        },
      ],
    },
    {
      id: 'stage-players',
      num: '03',
      name: 'Player Detection, Ice Position & Identification',
      tagline: 'Finding every skater, goalie, and official, placing them on the rink, and naming them.',
      models: [
        'RT-DETRv2-R50 (Apache-2.0)',
        'DeepHockeyVision-GroundPoint 1.1.0',
        'DeepHockeyVision-Players 1.0.0',
        'DeepHockeyVision-Numbers 1.1.0',
        'DeepHockeyVision-HomeAwayRef 1.0.0',
      ],
      summary:
        'A single-pass person detector feeds five specialized models and a shift-aware identity graph: locating each player’s ice contact point, separating officials and spectators from skaters, tracking through occlusions, and resolving roster identities.',
      metrics: [
        {
          id: 'player-xy-median',
          name: 'Skater Ice-Position Error (Median / p90)',
          importance: 'key',
          value: '6.0 / 12.8 in',
          unit: '0.50 / 1.07 ft (7.1 / 15.1 in fleet med)',
          barPct: 92,
          delta: '−89% p50 · −58% p90',
          deltaGood: true,
          cohort: '4 unseen 2026–27 full games (GroundPoint 1.1.0) & 63-game fleet',
          plain:
            'How close each tracked player’s estimated (x, y) coordinates are to their true spot on the ice—both for typical frames (median) and hard frames (90th percentile).',
          detail:
            'Bounding-box bottoms suffer massive parallax error because players lean, crouch, and skate at shallow camera angles. GroundPoint 1.1.0 predicts the true ice point under a skater’s center of mass using 14 closed-form 3D pinhole camera scalars trained on 719,304 crops across 1,053 games, cutting tail error by 15–20% over v002.',
          evolution: [
            { label: 'Jul 2026 · BBox bottom baseline', val: '55.7 in p50' },
            { label: 'Jul 2026 · GroundPoint v1', val: '13.7 in p50 / 30.5 in p90' },
            { label: 'Nov 2026 · GroundPoint v2 + RTS', val: '7.6 in p50 / 18.2 in p90' },
            { label: 'Dec 2026 · GroundPoint 1.1.0 (v3)', val: '6.0 in p50 / 12.8 in p90' },
          ],
        },
        {
          id: 'player-xy-goalie',
          name: 'Goalie & Near-Boards Position Error (p50 / p90)',
          importance: 'core',
          value: '5.6 / 12.8 in',
          unit: 'goalies · 7.5 / 16.8 in near boards',
          barPct: 91,
          delta: '−32.6% goalie p90 · −24.0% boards p90',
          deltaGood: true,
          cohort: '164-clip held-out benchmark (5,917 goalie & 1,143 near-boards crops)',
          plain:
            'Position accuracy on the two hardest slices in hockey: crouched/butterfly goalies inside the crease and skaters clipped by the near-side dasher boards.',
          detail:
            'Goalies drop into low butterfly stances where naive bounding-box projections drift toward the camera. GroundPoint 1.1.0 cut goalie p90 error from 19.0 in to 12.8 in (−32.6%), near-boards p90 from 22.1 in to 16.8 in (−24.0%), and heavily clipped skater p90 from 24.3 in to 19.2 in (−21.1%).',
          evolution: [
            { label: 'Nov 2026 · GroundPoint v2 (goalie)', val: '7.9 / 19.0 in' },
            { label: 'Dec 2026 · GroundPoint 1.1.0 (goalie)', val: '5.6 / 12.8 in' },
          ],
        },
        {
          id: 'player-named-cov',
          name: 'Named Player Coverage (Visible Skaters)',
          importance: 'key',
          value: '96.8%',
          unit: 'fleet median (96.3% out-of-sample)',
          barPct: 96.8,
          delta: '+25.5 pp since Jul 2026',
          deltaGood: true,
          cohort: '63 full-game broadcasts (304 goals; 55 games with fresh out-of-sample naming)',
          plain:
            'Percentage of visible on-ice skater frames where the system correctly identifies the exact player by name and NHL player ID.',
          detail:
            'Combines per-tracklet appearance embeddings, multi-frame sweater-number reading, shift-chart eligibility, global mutual exclusion, and shift-aware line-change splitting. Even on strictly out-of-sample goals never seen by the player appearance model, median naming holds at 96.3%.',
          evolution: [
            { label: 'Jul 2026 · Initial tracker', val: '71.3%' },
            { label: 'Jul 2026 · Exclusivity + splits', val: '90.2%' },
            { label: 'Jul 2026 · Identity graph', val: '92.3%' },
            { label: 'Sep 2026 · RT-DETRv2-R50', val: '94.6%' },
            { label: 'Dec 2026 · Shift-aware + guards', val: '96.8%' },
          ],
        },
        {
          id: 'player-wrong-name',
          name: 'Wrong-Player Misidentification Rate',
          importance: 'core',
          value: '0.0%',
          unit: 'median (0.30% mean across 63 games)',
          barPct: 99.7,
          delta: '−89% vs Jul · −97% vs Nov',
          deltaGood: true,
          cohort: '63 full-game broadcasts (304 scored sequences)',
          plain:
            'How often a tracked player is assigned the wrong player’s name—the most damaging error for downstream player scouting stats.',
          detail:
            'Designed to fail closed: if two skaters cross in a tight scrum and identity evidence is ambiguous, the join withholds a name rather than attaching a wrong one. Shift-aware off-ice gating also eliminated asymmetric alternate-jersey collapses (cutting game 2026020345 wrong names from 7.1% to 0.0% and phantom names from 82 to 0).',
          evolution: [
            { label: 'Jul 2026 · Baseline', val: '2.7%' },
            { label: 'Nov 2026 · Pre-team-mode full games', val: '10.4%' },
            { label: 'Dec 11 · Mid-track ref & overlap guards', val: '0.4%' },
            { label: 'Dec 22 · Shift-aware fleet median', val: '0.0% (0.3% mean)' },
          ],
        },
        {
          id: 'player-team-agree',
          name: 'Team-Side Classification Accuracy',
          importance: 'core',
          value: '99.4%',
          unit: 'fleet median (incl. white-at-home & color-vs-color)',
          barPct: 99.4,
          delta: '+30.2 pp vs pre-fix full games',
          deltaGood: true,
          cohort: '63 full-game broadcasts + blind color-vs-color & white-at-home games',
          plain:
            'How accurately each player is assigned to the home or away team—even on special jersey nights when the home team wears white or both teams wear dark colors.',
          detail:
            'Appearance-only dark/light classifiers break on white-at-home nights (1.3% raw agreement) and color-vs-color matchups (51% coin flip). DeepHockeyVision pools jersey-number + shift-chart votes per game to detect reversed/blind nights, then trains a self-supervised per-game CIE-Lab/HSV jersey-color model (98.5–98.9% crop CV, 100% player CV), lifting team agreement to 99.4% and dropping unknown-team tracks from 1,147 to 0.',
          evolution: [
            { label: 'Nov 2026 · Appearance-only (incl. reversed/blind)', val: '69.2%' },
            { label: 'Dec 8 · Pooled team-mode votes', val: '98.7%' },
            { label: 'Dec 11–22 · Per-game jersey calibration', val: '99.4%' },
          ],
        },
        {
          id: 'player-digit-reader',
          name: 'Unseen-Player Sweater-Number Reader',
          importance: 'core',
          value: '87.5%',
          unit: 'tracklet acc @0.7 (83.8% single-crop @0.5)',
          barPct: 87.5,
          delta: '+15.2 pp crop · +7.5 pp tracklet',
          deltaGood: true,
          cohort: 'Strictly unseen 2026–27 NHL rookies & call-ups (zero training overlap)',
          plain:
            'Ability to read jersey numbers on brand-new players the system has never seen before, so the pipeline keeps working across new NHL seasons and trades.',
          detail:
            'DeepHockeyVision-Numbers 1.1.0 is trained across three seasons (140,883 tracklets) with jersey-color-invariance augmentations (RGB channel swaps, grayscale, polarity inversion) so it reads digits instead of memorizing jersey colors.',
          evolution: [
            { label: 'Nov 2026 · Numbers 1.0.0 (single-crop)', val: '68.6%' },
            { label: 'Dec 2026 · Numbers 1.1.0 (single-crop)', val: '83.8%' },
            { label: 'Nov 2026 · Numbers 1.0.0 (tracklet)', val: '80.0%' },
            { label: 'Dec 2026 · Numbers 1.1.0 (tracklet)', val: '87.5%' },
          ],
        },
        {
          id: 'player-hygiene',
          name: 'Track Integrity: Duplicates, Orphans & Bench Leaks',
          importance: 'guard',
          value: '0 / 0',
          unit: 'duplicate players & orphan track IDs',
          barPct: 99,
          delta: '−100% dups/orphans · −99.4% far-bench OOB',
          deltaGood: true,
          cohort: 'Multi-game Stage-3 audits (up to 10 games / 586 segments)',
          plain:
            'Structural data-hygiene guarantees ensuring the same player never appears twice in one frame, bench players stay off the ice, and refs aren’t hijacked onto skater tracks.',
          detail:
            'Hardened Stage-3 tracking eliminated 5,231 orphan track references (→ 0), 6,426 merged/duplicate untracked boxes (→ 0), 100% of duplicate-player frames across 10 rebuilt games, 99.4% of far-bench out-of-rink tracks (543 → 3), 89.5% of discontinuous cross-team hops, and 41.3% of absorbed referee frames.',
          evolution: [
            { label: 'Pre-hardening (4–8 games)', val: '5,231 orphans · 6,426 dup boxes' },
            { label: 'Dec 2026 · Stage-3 Guards', val: '0 orphans · 0 dup boxes · 0 dup players' },
          ],
        },
      ],
    },
    {
      id: 'stage-puck',
      num: '04–05',
      name: 'Puck Detection, 3D Trajectory & Hidden-Puck Inference',
      tagline: 'Tracking a 3-inch black disc at 100+ mph in 3D—and inferring it when occluded.',
      models: [
        'DeepHockeyVision-Puck 1.0.0 (Calibrated)',
        'DeepHockeyVision-PuckScene 1.0.0',
        'DeepHockeyVision-EntityPuck 7.4.0 (PuckTrajNet3D + SpaceTimeGridHead)',
      ],
      summary:
        'DeepHockeyVision keeps two distinct, provenance-tagged puck lanes: a high-precision 30 Hz tracked/3D-lifted lane (abstains when uncertain) and a continuous 10 Hz full-rink posterior that stays on the play through board occlusions and scrums.',
      metrics: [
        {
          id: 'puck-30hz-c24',
          name: '30 Hz Tracked Puck Accuracy (Within 2 ft)',
          importance: 'key',
          value: '70.7%',
          unit: 'sealed 140-game (70.2% full-game med)',
          barPct: 70.7,
          ceilingPct: 60,
          delta: '+33.6 pp since Jul · +14.7 pp vs Pass-1',
          deltaGood: true,
          cohort: 'Sealed 249-clip / 140-game benchmark (69,694 frames) & 63 full games',
          plain:
            'Percentage of all live broadcast frames where the 30 Hz tracked puck lands within 24 inches (2 ft) of reference truth.',
          detail:
            'Even human labelers can only directly see the puck in ~47–60% of live frames (giving a ~41–53% ceiling for pure single-frame detection). Entity-guided candidate re-tracking + monocular 3D airborne height recovery (PuckTrajNet3D) lifts accuracy to 70.7% overall (and 6.76 in median error when tracked).',
          evolution: [
            { label: 'Jul 2026 · Early tracker', val: '37.1–38.6%' },
            { label: 'Nov 14 · Puck 1.0.0 (Pass-1)', val: '56.0%' },
            { label: 'Dec 4 · EntityPuck 4.0 Retrack', val: '64.3%' },
            { label: 'Dec 6 · EntityPuck 6.0 (3D Ray)', val: '69.9%' },
            { label: 'Dec 7 · EntityPuck 7.0 (TrajNet3D)', val: '70.7%' },
          ],
        },
        {
          id: 'puck-30hz-prec',
          name: '30 Hz Tracked Puck Precision & Far-Error Rate',
          importance: 'core',
          value: '89.6%',
          unit: 'precision · 0.37% far (>10 ft)',
          barPct: 89.6,
          delta: '+7.7 pp prec · −93% far errors',
          deltaGood: true,
          cohort: 'Sealed 140-game test (and 91.8% precision on 12-game full-game replay)',
          plain:
            'When the 30 Hz puck tracker chooses to output a point, how often it is within 2 ft (precision) vs. wildly wrong by more than 10 ft (far errors).',
          detail:
            'A puck tracker that hallucinates distant skate blades or painted faceoff dots poisons analytics. Entity-guided retracking, 3D ray clamping, and skirt-lock guards cut far errors from 5.12% down to 0.37% on sealed clips (0.1% median on 63 full games) while lifting precision from 81.9% to 89.6% (and 91.8% on Dec 19 full-game replays).',
          evolution: [
            { label: 'Nov 14 · Pass-1 Puck 1.0.0', val: '81.9% prec · 5.12% far' },
            { label: 'Dec 4 · EntityPuck 4.0', val: '85.0% prec · 1.30% far' },
            { label: 'Dec 6 · EntityPuck 6.0 (3D)', val: '89.2% prec · 0.51% far' },
            { label: 'Dec 7–19 · EntityPuck 7.x', val: '89.6% prec · 0.37% far' },
          ],
        },
        {
          id: 'puck-30hz-fast',
          name: 'Fast-Moving Puck Accuracy (≥30 ft/s Shots & Passes)',
          importance: 'core',
          value: '58.7%',
          unit: 'within 2 ft · 84.7% precision',
          barPct: 58.7,
          delta: '+15.0 pp recall · +13.5 pp prec',
          deltaGood: true,
          cohort: 'Sealed 140-game test (18,573 high-speed broadcast frames)',
          plain:
            'Tracking accuracy specifically during high-speed passes, rimmed pucks, and shots traveling faster than 30 ft/s (≥360 in/s)—where motion blur and airborne elevation are strongest.',
          detail:
            'Airborne pucks at shallow ~15–22° broadcast angles project 3–4× too far up-ice if assumed to sit on z=0 ice. Solving height along the calibrated pinhole camera ray drove the single largest fast-puck leap (+4.8 pp recall, +6.5 pp precision in v6.0, plus +1.1 pp from PuckTrajNet3D).',
          evolution: [
            { label: 'Nov 14 · Pass-1', val: '43.7% (71.3% prec)' },
            { label: 'Dec 4 · EntityPuck 4.0', val: '50.8% (77.3% prec)' },
            { label: 'Dec 6 · EntityPuck 6.0 (3D)', val: '57.6% (84.1% prec)' },
            { label: 'Dec 7 · EntityPuck 7.0', val: '58.7% (84.7% prec)' },
          ],
        },
        {
          id: 'puck-10hz-w72',
          name: '10 Hz Continuous Puck Accuracy (All / Silent Frames)',
          importance: 'key',
          value: '89.4%',
          unit: 'within 6 ft · 72.2% within 2 ft (96.4% full games)',
          barPct: 89.4,
          delta: '+30.1 pp on hidden frames',
          deltaGood: true,
          cohort: 'Sealed 140-game test (24,547 frames) & 63 full-game broadcasts',
          plain:
            'Continuous 10 Hz puck position accuracy across 100% of live play—including frames where the 30 Hz tracker is silent because the puck is occluded.',
          detail:
            'On sealed clips, all-frame median error is 10.3 inches, with 72.2% within 2 ft and 89.4% within 6 ft. On the hardest tracker-silent frames alone, within-6-ft accuracy surged from 55.9% (scene occupancy peak) to 86.0% (v5.0 active play) and fast hidden pucks more than doubled from 33.4% to 79.5%, cutting median hidden-puck error by over half.',
          evolution: [
            { label: 'Nov 14 · Occupancy Peak (silent)', val: '55.9% ≤6 ft (fast 33.4%)' },
            { label: 'Dec 3 · EntityPuck 3.0 (silent)', val: '77.2% ≤6 ft (fast 62.5%)' },
            { label: 'Dec 5 · EntityPuck 5.0 (silent)', val: '86.0% ≤6 ft (fast 79.5%)' },
            { label: 'Dec 7 · EntityPuck 7.0 (all frames)', val: '89.4% ≤6 ft · 72.2% ≤2 ft' },
          ],
        },
        {
          id: 'puck-physics-guards',
          name: 'Puck Physical Realism: Teleports, Out-of-Rink & Net Mesh',
          importance: 'guard',
          value: '0',
          unit: 'out-of-rink pts & silent >400 in jumps',
          barPct: 98,
          delta: '−100% OOB · −97% teleports · −85% cage spikes',
          deltaGood: true,
          cohort: 'Multi-game full-broadcast physics audits (6–9 games, >300k frames)',
          plain:
            'Guardrails keeping inferred trajectories physically valid: no teleporting across the rink, no drifting into spectator seats, and no tunneling through the back of the goal net.',
          detail:
            'A 2D Viterbi corridor gate, rounded NHL corner-board projection, physical goal-cage barrier, and emitted ray-exit height guards eliminated 100% of out-of-rink points (229 → 0), cut >400 in silent teleports by 97–100%, cut cross-mesh goal-cage tunnels by 78% (45 → 10), and cut >48 in goal-cage height spikes by 84.5% (84 → 13).',
          evolution: [
            { label: 'Pre-guards (Dec 7)', val: '31–46 big teleports · 229 OOB · 84 cage spikes' },
            { label: 'Dec 17 · Full Physics Guard Stack', val: '0 silent teleports · 0 OOB · 13 cage spikes' },
          ],
        },
      ],
    },
    {
      id: 'stage-events',
      num: '05–06',
      name: 'Hockey Events: Possession, Passes, Transitions & Shots',
      tagline: 'Deriving clean, scouting-grade hockey events directly from tracked coordinates.',
      models: [
        'ControlTurnoverHead + TurnoverRefiner (7.4.0)',
        'AllPassRefiner (7.3.0) & PreShotPassRefiner (7.2.0)',
        'Transition Engine v3 · Vision xG v003',
      ],
      summary:
        'Specialized neural and physics-aware heads sit on top of frozen EntityPuck representations to decode puck ownership, turnovers, completed passes, pre-shot setups, blue-line entries/exits, and tracking-enhanced shot quality.',
      metrics: [
        {
          id: 'poss-right-call',
          name: 'Possession Right-Call Accuracy',
          importance: 'key',
          value: '85.1%',
          unit: 'sealed 140-game (90.4% full-game med)',
          barPct: 85.1,
          delta: '+32.5 pp since Sep 2026',
          deltaGood: true,
          cohort: 'Sealed 140-game benchmark (249 clips) & 63 full-game broadcasts',
          plain:
            'Percentage of live-play time where our possession timeline agrees with reference truth on both whether the puck is controlled and who controls it.',
          detail:
            'When our model calls possession, controlled precision is 98.9% (99.7% median on full games) and it identifies the exact right player 96.6% of the time (98.1% on full games; 99.4% right team).',
          evolution: [
            { label: 'Sep 2026 · Heuristic v0', val: '52.6%' },
            { label: 'Sep 2026 · Gap-filler v1', val: '56.7%' },
            { label: 'Nov 2026 · Map gap-filler v2', val: '70.3%' },
            { label: 'Dec 1 · EntityPuck 1.0', val: '80.5%' },
            { label: 'Dec 3 · EntityPuck 3.0', val: '84.0%' },
            { label: 'Dec 7 · EntityPuck 7.x', val: '85.1% (90.4% full-game)' },
          ],
        },
        {
          id: 'turnover-f1',
          name: 'Turnover Detection F1 (Precision / Recall)',
          importance: 'core',
          value: '73.4%',
          unit: '75.8% prec · 71.1% rec · 0.1 s p50 timing',
          barPct: 73.4,
          delta: '+19.5 pp vs GapFill · +12.4 pp vs EP 6.0',
          deltaGood: true,
          cohort: 'Sealed 140-game benchmark (453 reference turnovers)',
          plain:
            'How accurately the system detects changes of possession between opposing teams—and pins the exact moment the turnover happened.',
          detail:
            'Replacing the rigid 0.4 s dwell rule with probability-mass decoding (ControlTurnoverHead) jumped Turnover F1 from 61.0% to 70.6%, and adding the detached 30 Hz physics & crease-aware TurnoverRefiner (7.4.0) lifted it further to 73.4% (with 0.3 s p90 timing accuracy and +6.5 pp F1 on full-game replays).',
          evolution: [
            { label: 'Sep 2026 · Heuristic v0', val: '39.9% F1' },
            { label: 'Nov 2026 · Gap-filler v2', val: '53.9% F1' },
            { label: 'Dec 6 · EntityPuck 6.0', val: '61.0% F1' },
            { label: 'Dec 9 · ControlTurnoverHead 7.1', val: '70.6% F1' },
            { label: 'Dec 13 · TurnoverRefiner 7.4', val: '73.4% F1' },
          ],
        },
        {
          id: 'all-pass-f1',
          name: 'All-Play Pass Detection F1',
          importance: 'core',
          value: '76.1%',
          unit: '82.4% prec · 70.6% rec · 10.7 in origin p50',
          barPct: 76.1,
          delta: '+23.7 pp since Nov 2026',
          deltaGood: true,
          cohort: 'Sealed 140-game benchmark (562 reference passes)',
          plain:
            'Accuracy of finding every completed same-team pass across the entire rink—identifying who passed it, who received it, and where it came from.',
          detail:
            'Detached 30 Hz AllPassRefiner (v002, 296K params) checks 3D puck flight straightness, deflection kinks, and intervening defender/goalie control. It places pass origins within 6 ft on 68.5% of all truth passes (median 10.7 in) and names the exact receiver on 69.9%.',
          evolution: [
            { label: 'Nov 2026 · Gap-filler v2', val: '52.4% F1 (40.9% ≤6 ft)' },
            { label: 'Dec 1 · EntityPuck 1.0', val: '60.9% F1 (55.3% ≤6 ft)' },
            { label: 'Dec 3 · EntityPuck 3.0', val: '66.0% F1' },
            { label: 'Dec 10 · Neural Pass Decoder', val: '72.4% F1 (78.4% prec)' },
            { label: 'Dec 11 · AllPassRefiner 7.3', val: '76.1% F1 (82.4% prec)' },
          ],
        },
        {
          id: 'preshot-pass-f1',
          name: 'Pre-Shot Setup Pass F1 (One-Timers & Royal Road)',
          importance: 'key',
          value: '83.1%',
          unit: '84.4% prec · 81.8% rec · 86.1% one-timer ≤6 ft',
          barPct: 83.1,
          delta: '+11.5 pp vs baseline · 0 dup credits',
          deltaGood: true,
          cohort: 'Sealed 140-game test (235 shots) & 35 unseen 2026–27 full games (80.7% F1)',
          plain:
            'Identifies whether a shot was directly set up by a teammate pass—including rapid one-timers and cross-ice Royal Road passes—strictly without peeking past shot release.',
          detail:
            'Strictly causal (looking only at the 4.8 s leading up to shot release, never after) so goals, saves, misses, and blocks are scored identically for unbiased xG. Achieves 79.6% cross-ice/Royal Road origin ≤6 ft recall, 86.1% one-timer origin ≤6 ft recall, and 12.2 in median origin error. Single-consumption assist credit (Dec 20) eliminated all 50 duplicate rebound assist credits across 35 full games (80.7% shipping-path F1).',
          evolution: [
            { label: 'Nov 2026 · Baseline (dev)', val: '71.6% F1 (42.1% 1T)' },
            { label: 'Nov 2026 · Gap-filler v2 (sealed)', val: '77.5% F1 (72.1% 1T)' },
            { label: 'Dec 3 · EntityPuck 3.0', val: '80.8% F1 (83.7% 1T)' },
            { label: 'Dec 10 · PreShotPassRefiner 7.2', val: '83.1% F1 (86.1% 1T)' },
          ],
        },
        {
          id: 'shot-align-timing',
          name: 'Shot-to-Video Alignment & Goalie Crease Context',
          importance: 'core',
          value: '93.8%',
          unit: 'shots aligned ≤0.5 s · 81.9% goalie crease cov',
          barPct: 91,
          delta: '−58% PBP XY err · −97% window wall hits',
          deltaGood: true,
          cohort: '12–33 held-out full games (up to 3,222 non-empty-net shots)',
          plain:
            'Pins every NHL play-by-play shot attempt to its exact broadcast release frame and captures the defending goalie’s crease depth and lateral slide.',
          detail:
            'Per-game and per-period outcome-blind clock calibration cut median shot-location discrepancy vs. play-by-play from 9.88 ft to 4.16 ft (−57.9%) and boosted ≤0.5 s timing accuracy from 87.5% to 93.8%. Crease-bounded goalie interpolation lifted non-empty-net goalie coverage from 76.1% to 81.9% with 0 false fills on empty-net shots.',
          evolution: [
            { label: 'Pre-calibration', val: '87.5% ≤0.5 s · 9.88 ft PBP err' },
            { label: 'Dec 15 · Calibrated Shot Align', val: '93.8% ≤0.5 s · 4.16 ft PBP err' },
          ],
        },
        {
          id: 'zone-entries',
          name: 'Blue-Line Zone Entry Typing & Actor Credit',
          importance: 'core',
          value: '88.7%',
          unit: 'carry/dump accuracy · 73.8% right player',
          barPct: 88.7,
          delta: '+31.8 pp vs camera-aim baseline',
          deltaGood: true,
          cohort: '13 full-game human-charted event benchmark (1,847 entries)',
          plain:
            'Classifies offensive blue-line entries into controlled carries vs. dump-ins and credits the exact skater who carried, passed, or dumped the puck across.',
          detail:
            'Transition v3 combines 30 Hz retracked puck crossings, 10 Hz EntityPuck ownership, and neural passes to reach 88.7% carry/dump accuracy (up from 56.9% on the original camera-aim heuristic) and 73.8% exact actor attribution while eliminating all 563 wrong-team entry attributions across 61 games.',
          evolution: [
            { label: 'Jul 2026 · Camera-aim baseline', val: '56.9% type' },
            { label: 'Dec 12 · EntityTransitions v1', val: '86.7% type · 70.9% actor' },
            { label: 'Dec 17 · Transition Typing v3', val: '88.7% type · 73.8% actor' },
          ],
        },
        {
          id: 'zone-exits',
          name: 'Defensive Zone Exit Typing & Recall',
          importance: 'core',
          value: '77.3%',
          unit: '3-class typing · 84.3% controlled/clear · 70.2% recall',
          barPct: 77.3,
          delta: '+23.9 pp 3-class · 2× breakout passer credit',
          deltaGood: true,
          cohort: '13 full-game human-charted event benchmark (1,593 exits)',
          plain:
            'Distinguishes defensive-zone carry exits, breakout passes, and dump-out clears—and credits the defenseman who actually made the breakout pass.',
          detail:
            'Connecting the neural pass ledger directly to blue-line crossings fixed the classic bug of mistaking breakout passes for solo carries by the receiver. Three-class exit accuracy climbed from 53.4% to 77.3% on committed exits (74.9% overall), binary controlled-vs-clear hit 84.3%, and breakout passer credit more than doubled.',
          evolution: [
            { label: 'Pre-pass-aware transitions', val: '53.4% 3-class · 18% pass actor' },
            { label: 'Dec 15 · Transition Attribution v2', val: '64.5% 3-class · 57% actor' },
            { label: 'Dec 17 · Transition Typing v3', val: '77.3% 3-class · 84.3% bin · 70.2% rec' },
          ],
        },
        {
          id: 'dead-clock-gating',
          name: 'Dead-Clock Stoppage & Faceoff Gating',
          importance: 'guard',
          value: '87.7%',
          unit: 'faceoff quiet agreement · −93% post-goal TOs',
          barPct: 87.7,
          delta: '+14.7 pp faceoffs · 30 → 2 post-goal TOs',
          deltaGood: true,
          cohort: '16 full games (285 faceoffs, 2,184 live-event anchors)',
          plain:
            'Prevents phantom possession runs, passes, and turnovers from firing while the game clock is stopped before faceoffs or after whistles and goals.',
          detail:
            'Coalescing live OCR clock runs with frozen-clock boundary confirmation cut faceoff overlap errors by 54.6% (73.0% → 87.7% agreement) and eliminated 93.3% of post-goal phantom turnovers (30 → 2) with 0.00 pp drop on live shot, giveaway, and takeaway agreement.',
          evolution: [
            { label: 'Ungated segments', val: '73.0% faceoff · 30 post-goal TOs' },
            { label: 'Dec 20 · Dead-Clock Gating', val: '87.7% faceoff · 2 post-goal TOs' },
          ],
        },
        {
          id: 'vision-xg',
          name: 'Downstream Proof: Tracking-Enhanced Expected Goals (Vision xG)',
          importance: 'core',
          value: '0.2094',
          unit: 'LOGO log-loss · 1.001× calibration (ECE 0.0091)',
          barPct: 93,
          delta: '−0.0062 LL vs PBP xG · −98.6% bias',
          deltaGood: true,
          cohort: '69 full games (5,124 shots, 343 goals, strict leave-one-game-out CV)',
          plain:
            'Shows that our vision features (goalie lateral offset, pre-shot pass geometry, defender pressure) measurably improve real hockey prediction over standard play-by-play xG.',
          detail:
            'When a goalie is pulled ≥2 ft off the shot line, actual NHL shooting percentage triples (13.2% vs. 4.2%). Vision xG v003 achieves 0.2094 leave-one-game-out log-loss (−0.0062 vs. play-by-play xG alone), 0.0566 Brier score, and 1.0007× league calibration (32.5% lower ECE than v002).',
          evolution: [
            { label: 'Play-by-Play xG baseline', val: '0.2156 LL' },
            { label: 'Vision xG v002 (67 games)', val: '0.2113 LL · 1.051× bias' },
            { label: 'Dec 22 · Vision xG v003', val: '0.2094 LL · 1.001× cal' },
          ],
        },
      ],
    },
    {
      id: 'stage-system',
      num: '06',
      name: 'System Performance, Hardware & Community Gates',
      tagline: 'What it takes to process a full NHL game locally—and how community uploads are verified.',
      models: ['Schema 0.6.0 Portable Parquet Bundle', 'Stage-2 Automated Bundle Verifier'],
      summary:
        'Open-source tracking only works if normal community hardware can run it. Every model fits comfortably inside an 11 GB consumer GPU from 2017, runs 2.1–2.5× faster after December optimizations, and exports a ~18–20 MB Parquet bundle.',
      metrics: [
        {
          id: 'sys-runtime-5090',
          name: 'Full-Game Runtime — Modern Desktop GPU (RTX 5090)',
          importance: 'core',
          value: '2.1 h',
          unit: '124 min median per full NHL game',
          barPct: 88,
          delta: '2.2× faster (was 4.6 h)',
          deltaGood: true,
          cohort: '12 recent full-game runs (Dec 15–19, 2026)',
          plain:
            'End-to-end wall-clock time to run all 6 vision, tracking, 3D puck, and event stages on a complete ~2.5-hour NHL broadcast recording.',
          detail:
            'Zero-parity-loss engineering (async video decode, fixed batch-256 CUDA padding, analytical NumPy camera solver, CSR puck Viterbi, and single-pass fused puck inference) cut runtime from ~4.6 hours down to ~2.1 hours with identical tracking accuracy.',
          evolution: [
            { label: 'Nov 2026 baseline', val: '4.6 h (276 min)' },
            { label: 'Dec 15+ production', val: '2.1 h (124 min)' },
          ],
        },
        {
          id: 'sys-runtime-consumer',
          name: 'Full-Game Runtime — Older GPU (GTX 1080 Ti) & Apple Silicon',
          importance: 'core',
          value: '5.6–6.1 h',
          unit: '5.6 h Apple M5 Pro · 6.1 h 2017 GTX 1080 Ti',
          barPct: 78,
          delta: '2.1–2.5× faster (was 12–15 h)',
          deltaGood: true,
          cohort: '33 recent full-game runs across GTX 1080 Ti (n=14) & Apple M5 Pro (n=19)',
          plain:
            'Proves you don’t need datacenter hardware to contribute games: both an 8-year-old consumer NVIDIA card and an Apple Silicon laptop process a full game overnight.',
          detail:
            'Eliminating Pascal SM 6.1 emulated BF16/FP16 precision cliffs + analytical CPU camera solving dropped 2017 GTX 1080 Ti runtimes from 15.1 h to 6.1 h median, while Apple M5 Pro MPS runs dropped from 12.0 h to 5.6 h median.',
          evolution: [
            { label: 'Early Dec · GTX 1080 Ti', val: '15.1 h' },
            { label: 'Dec 15+ · GTX 1080 Ti', val: '6.1 h' },
            { label: 'Early Dec · Apple M5 Pro', val: '12.0 h' },
            { label: 'Dec 15+ · Apple M5 Pro', val: '5.6 h' },
          ],
        },
        {
          id: 'sys-vram-bundle',
          name: 'Peak GPU Memory & Portable Bundle Size',
          importance: 'guard',
          value: '≤ 8.1 GB',
          unit: 'peak VRAM · ~18–20 MB Parquet bundle',
          barPct: 90,
          delta: 'Zero video uploaded · HTTP Range streamable',
          deltaGood: true,
          cohort: 'All 6 production stages + Schema 0.6.0 export',
          plain:
            'Memory footprint needed on your GPU and disk/network size of the final shareable game dataset.',
          detail:
            'Stage-by-stage VRAM peaks stay well below 11 GB (Stage 2 camera ~4.4 GB, Stage 4 puck ~1.9 GB, Stage 5 EntityPuck ~1.2–1.6 GB, worst-case FP32 peak 8.05 GB). Exported CC-BY-4.0 bundles pack 9 Zstd-compressed Parquet tables (~18–20 MB) with one row group per segment for zero-server browser 2D replays.',
          evolution: null,
        },
        {
          id: 'sys-stage2-gates',
          name: 'Community Dataset Stage-2 Verification Gates',
          importance: 'guard',
          value: '5 / 5',
          unit: 'strict pass bars (huge production headroom)',
          barPct: 96,
          delta: 'Automated quality badge on /dataset/',
          deltaGood: true,
          cohort: 'Community dataset Stage-2 bundle verifier (v1.0.0)',
          plain:
            'The exact quality thresholds every community-submitted game bundle must clear to earn the green “Verified” badge on the Open Dataset hub.',
          detail:
            'To pass Stage-2 verification, a contributed bundle must achieve: Player Position median ≤ 1.75 ft (current fleet: 0.59 ft) and ≥ 70% within 2 ft, Player ID accuracy ≥ 60% (current fleet: 96.8%), Puck within 4 ft ≥ 55% (current fleet: 91.6%), and Clock offset ≤ 2.5 s (current fleet: 0.82 s).',
          evolution: null,
        },
      ],
    },
  ],

  /* =========================================================================
   * STAGE-2 COMMUNITY VERIFICATION TABLE (Production vs. Gate Threshold)
   * ========================================================================= */
  verificationGates: [
    {
      metric: 'Player Position Median Error',
      gate: '≤ 1.75 ft (21 in)',
      production: '0.59 ft (7.1 in)',
      latest: '0.50 ft (6.0 in)',
      margin: '3.0× tighter than gate',
    },
    {
      metric: 'Player Identification Accuracy',
      gate: '≥ 60.0%',
      production: '96.8% median',
      latest: '96.3% out-of-sample',
      margin: '+36.8 pp above gate',
    },
    {
      metric: 'Continuous Puck Within 4 ft',
      gate: '≥ 55.0%',
      production: '91.6% median',
      latest: '96.4% within 6 ft',
      margin: '+36.6 pp above gate',
    },
    {
      metric: 'Clock-to-Reference Alignment',
      gate: '≤ 2.50 s',
      production: '0.82 s median',
      latest: '≤ 0.5 s post-shot cal',
      margin: '3.0× tighter than gate',
    },
  ],
};
