/* DeepHockeyVision — Open Metrics & Benchmarks Interactive Renderer */
'use strict';

(() => {
  const DATA = window.DHV_METRICS_DATA;
  if (!DATA) return;

  const esc = (v) =>
    String(v == null ? '' : v)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');

  const state = {
    evoTabId: DATA.evolutionCharts[0].id,
    evoActiveIdx: DATA.evolutionCharts[0].xLabels.length - 1,
    hiddenSeries: new Set(),
    tierFilter: 'all', // 'all' | 'key' | 'core' | 'guard'
    stageFilter: 'all',
    searchQuery: '',
  };

  /* -------------------------------------------------------------------------
   * HERO SUMMARY STRIP
   * ------------------------------------------------------------------------- */
  function renderHeroStats() {
    const totalMetrics = DATA.stages.reduce((acc, s) => acc + s.metrics.length, 0);
    const asOfEl = document.getElementById('mt-as-of');
    if (asOfEl) asOfEl.textContent = DATA.meta.asOf.toUpperCase();

    const host = document.getElementById('mt-hero-stats');
    if (!host) return;
    host.innerHTML = `
      <div class="mt-hero-stat"><strong>${DATA.meta.fullGamesScored}</strong> full NHL games scored (${DATA.meta.fullGameSequences} sequences)</div>
      <div class="mt-hero-stat"><strong>${DATA.meta.sealedGames}</strong> sealed held-out test games (${DATA.meta.sealedClips} clips)</div>
      <div class="mt-hero-stat"><strong>${totalMetrics}</strong> metrics across ${DATA.stages.length} pipeline groups</div>
      <div class="mt-hero-stat"><strong>Schema ${esc(DATA.meta.bundleSchema)}</strong> open Parquet output</div>
    `;
  }

  /* -------------------------------------------------------------------------
   * TIER 1: NORTH STAR SCORECARD + INLINE SVG SPARKLINES
   * ------------------------------------------------------------------------- */
  function buildSparklineSvg(ns) {
    const vals = ns.sparkline;
    if (!vals || vals.length < 2) return '';
    const w = 112;
    const h = 44;
    const padX = 7;
    const padY = 8;
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = maxV - minV || 1;

    // For lower-is-better (e.g., error in inches), plot downward visually so a drop looks like error falling
    const pts = vals.map((v, i) => {
      const x = padX + (i / (vals.length - 1)) * (w - padX * 2);
      const norm = (v - minV) / span;
      const y = h - padY - norm * (h - padY * 2);
      return [x, y];
    });

    const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const areaPath = `${linePath} L${pts[pts.length - 1][0].toFixed(1)},${(h - 2).toFixed(1)} L${pts[0][0].toFixed(1)},${(h - 2).toFixed(1)} Z`;
    const color = ns.direction === 'lower' ? '#34d399' : '#22d3ee';
    const gradId = `sp-${ns.id}`;
    const last = pts[pts.length - 1];
    const first = pts[0];

    return `
      <svg class="mt-ns-spark" viewBox="0 0 ${w} ${h}" role="img" aria-label="Trend for ${esc(ns.title)}: ${vals[0]} to ${vals[vals.length - 1]}">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${color}" stop-opacity="0.32" />
            <stop offset="100%" stop-color="${color}" stop-opacity="0.02" />
          </linearGradient>
        </defs>
        <path d="${areaPath}" fill="url(#${gradId})" />
        <path d="${linePath}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
        <circle cx="${first[0].toFixed(1)}" cy="${first[1].toFixed(1)}" r="2.4" fill="#94a3b8" />
        <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3.6" fill="${color}" stroke="#0f172a" stroke-width="1.4" />
      </svg>
    `;
  }

  function renderNorthStars() {
    const grid = document.getElementById('mt-north-star-grid');
    if (!grid) return;

    grid.innerHTML = DATA.northStars
      .map(
        (ns) => `
      <article class="mt-ns-card">
        <div class="mt-ns-top">
          <div>
            <div class="mt-ns-question">${esc(ns.question)}</div>
            <h3 class="mt-ns-title">${esc(ns.title)}</h3>
          </div>
          <span class="mt-delta-pill good">${esc(ns.deltaBadge)}</span>
        </div>

        <div class="mt-ns-kpi-row">
          <div>
            <div class="mt-ns-value">${esc(ns.headline)}</div>
            <div class="mt-ns-unit">${esc(ns.unitNote)}</div>
          </div>
          ${buildSparklineSvg(ns)}
        </div>

        <div class="mt-ns-secondary">${esc(ns.secondary)}</div>
        <div class="mt-ns-intuition">${esc(ns.intuition)}</div>
        <p class="mt-ns-explain">${esc(ns.explanation)}</p>

        <div class="mt-ns-foot">
          <span class="mt-ns-bench">${esc(ns.benchmarkLabel)}</span>
          <button type="button" class="mt-ns-jump" data-jump-stage="${esc(ns.stageId)}" data-jump-metric="${esc(ns.metricId)}">
            Full details ↓
          </button>
        </div>
      </article>
    `
      )
      .join('');

    grid.querySelectorAll('.mt-ns-jump').forEach((btn) => {
      btn.addEventListener('click', () => {
        jumpToMetric(btn.dataset.jumpMetric);
      });
    });
  }

  function jumpToMetric(metricId) {
    // Reset filters if the target metric is currently filtered out
    state.tierFilter = 'all';
    state.stageFilter = 'all';
    state.searchQuery = '';
    const searchEl = document.getElementById('mt-search');
    const stageSel = document.getElementById('mt-stage-select');
    if (searchEl) searchEl.value = '';
    if (stageSel) stageSel.value = 'all';
    syncFilterButtons();
    renderStages();

    const card = document.getElementById(`metric-${metricId}`);
    if (!card) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const det = card.querySelector('details');
    if (det) det.open = true;
    card.classList.remove('flash-highlight');
    void card.offsetWidth;
    card.classList.add('flash-highlight');
    setTimeout(() => card.classList.remove('flash-highlight'), 2200);
  }

  /* -------------------------------------------------------------------------
   * TIER 2: INTERACTIVE SVG EVOLUTION CHART
   * ------------------------------------------------------------------------- */
  function getActiveEvoChart() {
    return DATA.evolutionCharts.find((c) => c.id === state.evoTabId) || DATA.evolutionCharts[0];
  }

  function renderEvolutionTabs() {
    const host = document.getElementById('mt-evo-tabs');
    if (!host) return;
    host.innerHTML = DATA.evolutionCharts
      .map(
        (c) => `
      <button type="button" role="tab" aria-selected="${c.id === state.evoTabId}" class="mt-tab${c.id === state.evoTabId ? ' active' : ''}" data-evo-id="${esc(c.id)}">
        ${esc(c.tabLabel)}
      </button>
    `
      )
      .join('');

    host.querySelectorAll('.mt-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.evoTabId = btn.dataset.evoId;
        const chart = getActiveEvoChart();
        state.evoActiveIdx = chart.xLabels.length - 1;
        state.hiddenSeries.clear();
        renderEvolution();
      });
    });
  }

  function renderEvolutionLegend(chart) {
    const host = document.getElementById('mt-evo-legend');
    if (!host) return;
    host.innerHTML = chart.series
      .map((s, idx) => {
        const isHidden = state.hiddenSeries.has(idx);
        const dashStyle = s.dashed ? `background: repeating-linear-gradient(90deg, ${s.color} 0 4px, transparent 4px 7px);` : `background:${s.color};`;
        return `
          <button type="button" class="mt-legend-btn${isHidden ? ' muted' : ''}" data-series-idx="${idx}" title="Click to show or hide series">
            <span class="mt-legend-swatch" style="${dashStyle}"></span>
            <span>${esc(s.name)}</span>
          </button>
        `;
      })
      .join('');

    host.querySelectorAll('.mt-legend-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.seriesIdx);
        if (state.hiddenSeries.has(idx)) {
          state.hiddenSeries.delete(idx);
        } else if (state.hiddenSeries.size < chart.series.length - 1) {
          state.hiddenSeries.add(idx);
        }
        renderEvolutionLegend(chart);
        renderEvolutionSvg(chart);
        renderEvolutionDetail(chart);
      });
    });
  }

  function formatChartVal(v, chart, series) {
    if (v == null) return '—';
    if (chart.id === 'evo-players') {
      return series.name.includes('inches') ? `${v.toFixed(1)} in` : `${v.toFixed(1)}%`;
    }
    if (chart.yUnit === ' h') return `${v.toFixed(1)} h`;
    if (v < 10 && series.lowerBetter) return `${v.toFixed(2)}%`;
    return `${v.toFixed(1)}${chart.yUnit}`;
  }

  function renderEvolutionDetail(chart) {
    const idx = Math.max(0, Math.min(state.evoActiveIdx, chart.xLabels.length - 1));
    const stepLabel = chart.xLabels[idx].replace('\n', ' · ');
    document.getElementById('mt-evo-step-label').textContent = `Step ${idx + 1} of ${chart.xLabels.length}`;
    document.getElementById('mt-evo-milestone-title').textContent = stepLabel;
    document.getElementById('mt-evo-milestone-text').textContent = chart.milestones[idx] || '';

    const listEl = document.getElementById('mt-evo-milestone-vals');
    listEl.innerHTML = chart.series
      .map((s, sIdx) => {
        if (state.hiddenSeries.has(sIdx)) return '';
        const val = s.values[idx];
        return `
          <div class="mt-evo-val-row">
            <span class="mt-evo-val-name">
              <span class="mt-evo-val-dot" style="background:${s.color}"></span>
              <span>${esc(s.name)}</span>
            </span>
            <span class="mt-evo-val-num">${esc(formatChartVal(val, chart, s))}</span>
          </div>
        `;
      })
      .join('');
  }

  function renderEvolutionSvg(chart) {
    const host = document.getElementById('mt-evo-chart');
    if (!host) return;

    const W = 760;
    const H = 316;
    const padL = 52;
    const padR = 64;
    const padT = 18;
    const padB = 52;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const n = chart.xLabels.length;

    const xOf = (i) => padL + (n === 1 ? plotW / 2 : (i / (n - 1)) * plotW);
    const yOf = (v) => padT + plotH - ((v - chart.yMin) / (chart.yMax - chart.yMin)) * plotH;

    // Gridlines (5 horizontal steps)
    const ticks = 4;
    let gridSvg = '';
    for (let t = 0; t <= ticks; t++) {
      const val = chart.yMin + ((chart.yMax - chart.yMin) * t) / ticks;
      const y = yOf(val);
      const label = chart.yUnit === ' h' ? `${val.toFixed(0)}h` : `${val.toFixed(0)}${chart.yUnit}`;
      gridSvg += `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.13)" stroke-width="1" />
        <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#64748b" font-size="11" font-family="Inter, sans-serif">${esc(label)}</text>
      `;
    }

    // Active vertical cursor line
    const activeX = xOf(state.evoActiveIdx);
    const cursorSvg = `
      <line x1="${activeX.toFixed(1)}" y1="${padT}" x2="${activeX.toFixed(1)}" y2="${padT + plotH}" stroke="rgba(34,211,238,0.45)" stroke-width="1.5" stroke-dasharray="4 4" />
    `;

    // Series paths & dots
    let seriesSvg = '';
    chart.series.forEach((s, sIdx) => {
      if (state.hiddenSeries.has(sIdx)) return;
      let d = '';
      let started = false;
      const pts = [];
      s.values.forEach((v, i) => {
        if (v == null) {
          started = false;
          return;
        }
        const x = xOf(i);
        const y = yOf(v);
        d += `${started ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)} `;
        started = true;
        pts.push({ i, x, y, v });
      });

      const dashAttr = s.dashed ? ' stroke-dasharray="6 4"' : '';
      seriesSvg += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"${dashAttr} />`;

      pts.forEach((p) => {
        const isActive = p.i === state.evoActiveIdx;
        const r = isActive ? 6 : 3.6;
        seriesSvg += `
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r}" fill="${s.color}" stroke="#0b1322" stroke-width="${isActive ? 2.2 : 1.5}" />
        `;
      });
    });

    // X-axis labels
    let xAxisSvg = '';
    chart.xLabels.forEach((lbl, i) => {
      const x = xOf(i);
      const lines = lbl.split('\n');
      const isActive = i === state.evoActiveIdx;
      const fillTop = isActive ? '#67e8f9' : '#94a3b8';
      const fillBot = isActive ? '#e2e8f0' : '#64748b';
      xAxisSvg += `
        <text x="${x.toFixed(1)}" y="${padT + plotH + 18}" text-anchor="middle" fill="${fillTop}" font-size="10.5" font-weight="${isActive ? 700 : 500}" font-family="Inter, sans-serif">${esc(lines[0] || '')}</text>
        ${lines[1] ? `<text x="${x.toFixed(1)}" y="${padT + plotH + 32}" text-anchor="middle" fill="${fillBot}" font-size="10" font-weight="${isActive ? 700 : 500}" font-family="Inter, sans-serif">${esc(lines[1])}</text>` : ''}
      `;
    });

    // Invisible interactive column hit zones
    const colW = plotW / Math.max(1, n - 1);
    let hitSvg = '';
    chart.xLabels.forEach((lbl, i) => {
      const cx = xOf(i);
      const rx = Math.max(padL - 10, cx - colW / 2);
      const rw = Math.min(W - padR + 10 - rx, colW);
      hitSvg += `
        <rect class="mt-evo-hit" data-idx="${i}" x="${rx.toFixed(1)}" y="${padT}" width="${Math.max(24, rw).toFixed(1)}" height="${plotH + 38}" fill="transparent" style="cursor:pointer" tabindex="0" role="button" aria-label="Inspect milestone ${esc(lbl.replace('\n', ' '))}" />
      `;
    });

    host.innerHTML = `
      <svg class="mt-chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(chart.title)}">
        ${gridSvg}
        ${cursorSvg}
        ${seriesSvg}
        ${xAxisSvg}
        ${hitSvg}
      </svg>
    `;

    host.querySelectorAll('.mt-evo-hit').forEach((rect) => {
      const activate = () => {
        const idx = Number(rect.dataset.idx);
        if (idx !== state.evoActiveIdx) {
          state.evoActiveIdx = idx;
          renderEvolutionSvg(chart);
          renderEvolutionDetail(chart);
        }
      };
      rect.addEventListener('mouseenter', activate);
      rect.addEventListener('click', activate);
      rect.addEventListener('focus', activate);
    });
  }

  function renderEvolution() {
    const chart = getActiveEvoChart();
    document.getElementById('mt-evo-subtitle').textContent = chart.subtitle;
    renderEvolutionTabs();
    renderEvolutionLegend(chart);
    renderEvolutionSvg(chart);
    renderEvolutionDetail(chart);
  }

  /* -------------------------------------------------------------------------
   * TIER 3: PIPELINE STAGE EXPLORER (SEARCH, IMPORTANCE TIER, STAGE FILTER)
   * ------------------------------------------------------------------------- */
  function populateStageControls() {
    const sel = document.getElementById('mt-stage-select');
    const pills = document.getElementById('mt-stage-pills');
    if (sel) {
      sel.innerHTML =
        `<option value="all">All ${DATA.stages.length} Pipeline Groups</option>` +
        DATA.stages
          .map((s) => `<option value="${esc(s.id)}">Stage ${esc(s.num)} · ${esc(s.name)}</option>`)
          .join('');
      sel.addEventListener('change', () => {
        state.stageFilter = sel.value;
        renderStages();
      });
    }

    if (pills) {
      pills.innerHTML = DATA.stages
        .map(
          (s) => `
        <a href="#${esc(s.id)}" class="mt-stage-pill" data-stage-link="${esc(s.id)}">
          <span class="mt-stage-pill-num">${esc(s.num)}</span>
          <span>${esc(s.name)}</span>
        </a>
      `
        )
        .join('');

      pills.querySelectorAll('.mt-stage-pill').forEach((a) => {
        a.addEventListener('click', (e) => {
          if (state.stageFilter !== 'all' && state.stageFilter !== a.dataset.stageLink) {
            e.preventDefault();
            state.stageFilter = 'all';
            if (sel) sel.value = 'all';
            renderStages();
            const target = document.getElementById(a.dataset.stageLink);
            if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        });
      });
    }

    // Importance filter chips
    const chips = document.getElementById('mt-importance-chips');
    if (chips) {
      const counts = { all: 0, key: 0, core: 0, guard: 0 };
      DATA.stages.forEach((s) =>
        s.metrics.forEach((m) => {
          counts.all += 1;
          if (counts[m.importance] != null) counts[m.importance] += 1;
        })
      );
      const labels = {
        all: `All Metrics (${counts.all})`,
        key: `★ North Star (${counts.key})`,
        core: `● Core Stage (${counts.core})`,
        guard: `○ Guardrails & System (${counts.guard})`,
      };
      chips.querySelectorAll('.mt-chip').forEach((btn) => {
        const tier = btn.dataset.tier;
        if (labels[tier]) btn.textContent = labels[tier];
        btn.addEventListener('click', () => {
          state.tierFilter = tier;
          syncFilterButtons();
          renderStages();
        });
      });
    }

    const search = document.getElementById('mt-search');
    if (search) {
      search.addEventListener('input', () => {
        state.searchQuery = search.value.trim().toLowerCase();
        renderStages();
      });
    }
  }

  function syncFilterButtons() {
    document.querySelectorAll('#mt-importance-chips .mt-chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tier === state.tierFilter);
    });
  }

  function importanceBadgeHtml(imp) {
    if (imp === 'key') return '<span class="mt-imp-badge key">★ North Star</span>';
    if (imp === 'core') return '<span class="mt-imp-badge core">● Core Metric</span>';
    return '<span class="mt-imp-badge guard">○ Guardrail / System</span>';
  }

  function renderEvoStrip(evo) {
    if (!evo || evo.length < 2) return '';
    const first = evo[0];
    const last = evo[evo.length - 1];
    const mid = evo.length > 2 ? `<span class="mt-evo-strip-arrow">→</span><span>${evo.length - 2} intermediate step${evo.length > 3 ? 's' : ''}</span>` : '';
    return `
      <div class="mt-evo-strip">
        <span class="mt-evo-strip-tag">Evolution:</span>
        <span>${esc(first.val)}</span>
        ${mid}
        <span class="mt-evo-strip-arrow">→</span>
        <span class="mt-evo-strip-cur">${esc(last.val)}</span>
      </div>
    `;
  }

  function renderMetricCard(m) {
    const ceilingMarker =
      m.ceilingPct != null
        ? `<div class="mt-bar-ceiling" style="left:${m.ceilingPct}%" title="Human single-frame visibility ceiling (~${m.ceilingPct}%)"><span class="mt-bar-ceiling-label">~${m.ceilingPct}% raw visibility</span></div>`
        : '';

    const evoStepsHtml =
      m.evolution && m.evolution.length
        ? `
          <div class="mt-evo-steps">
            ${m.evolution
              .map(
                (st) => `
              <div class="mt-evo-step">
                <span>${esc(st.label)}</span>
                <span>${esc(st.val)}</span>
              </div>
            `
              )
              .join('')}
          </div>
        `
        : '<div class="mt-details-cohort" style="color:#64748b;margin-top:0.45rem;">Single-point operational metric / verification gate (no multi-generation series).</div>';

    return `
      <article id="metric-${esc(m.id)}" class="mt-metric-card${m.importance === 'key' ? ' is-key' : ''}">
        <div class="mt-metric-top">
          ${importanceBadgeHtml(m.importance)}
          ${m.delta ? `<span class="mt-delta-pill good">${esc(m.delta)}</span>` : ''}
        </div>
        <h4 class="mt-metric-name">${esc(m.name)}</h4>
        <div class="mt-metric-score-line">
          <span class="mt-metric-val">${esc(m.value)}</span>
          <span class="mt-metric-unit">${esc(m.unit)}</span>
        </div>
        <div class="mt-bar-track" style="${m.ceilingPct != null ? 'margin-top:0.8rem;' : ''}">
          <div class="mt-bar-fill" style="width:${Math.max(4, Math.min(100, m.barPct || 50))}%"></div>
          ${ceilingMarker}
        </div>
        <p class="mt-metric-plain">${esc(m.plain)}</p>
        ${renderEvoStrip(m.evolution)}
        <details class="mt-details">
          <summary>${m.evolution ? 'Details, benchmark & full evolution history' : 'Details & benchmark cohort'}</summary>
          <div class="mt-details-body">
            <p>${esc(m.detail)}</p>
            <div class="mt-details-cohort"><strong>Evaluated on:</strong> ${esc(m.cohort)}</div>
            ${evoStepsHtml}
          </div>
        </details>
      </article>
    `;
  }

  function matchesFilters(stage, m) {
    if (state.stageFilter !== 'all' && stage.id !== state.stageFilter) return false;
    if (state.tierFilter !== 'all' && m.importance !== state.tierFilter) return false;
    if (state.searchQuery) {
      const hay = [
        stage.name,
        stage.models.join(' '),
        m.name,
        m.value,
        m.unit,
        m.plain,
        m.detail,
        m.cohort,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(state.searchQuery)) return false;
    }
    return true;
  }

  function renderStages() {
    const host = document.getElementById('mt-stages-container');
    const summaryEl = document.getElementById('mt-active-summary');
    if (!host) return;

    let shownMetrics = 0;
    let totalMetrics = 0;
    const htmlBlocks = [];

    DATA.stages.forEach((stage) => {
      totalMetrics += stage.metrics.length;
      const filtered = stage.metrics.filter((m) => matchesFilters(stage, m));
      if (!filtered.length) return;
      shownMetrics += filtered.length;

      htmlBlocks.push(`
        <section id="${esc(stage.id)}" class="mt-stage-block">
          <div class="mt-stage-header">
            <div class="mt-stage-title-row">
              <div class="mt-stage-heading">
                <span class="mt-stage-num">${esc(stage.num)}</span>
                <h3>${esc(stage.name)}</h3>
              </div>
              <div class="mt-stage-models">
                ${stage.models.map((mod) => `<span class="mt-model-chip">${esc(mod)}</span>`).join('')}
              </div>
            </div>
            <p class="mt-stage-summary">${esc(stage.summary)}</p>
          </div>
          <div class="mt-metric-grid">
            ${filtered.map(renderMetricCard).join('')}
          </div>
        </section>
      `);
    });

    if (summaryEl) {
      summaryEl.textContent =
        shownMetrics === totalMetrics
          ? `Showing all ${totalMetrics} metrics across ${DATA.stages.length} pipeline groups.`
          : `Showing ${shownMetrics} of ${totalMetrics} metrics matching your filters.`;
    }

    if (!htmlBlocks.length) {
      host.innerHTML = `
        <div class="mt-empty-state">
          <p>No metrics match your current filter or search query.</p>
          <button type="button" class="gp-btn gp-btn-dhv" style="margin-top:0.75rem;" id="mt-reset-filters">Reset Filters</button>
        </div>
      `;
      const resetBtn = document.getElementById('mt-reset-filters');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          state.tierFilter = 'all';
          state.stageFilter = 'all';
          state.searchQuery = '';
          document.getElementById('mt-search').value = '';
          document.getElementById('mt-stage-select').value = 'all';
          syncFilterButtons();
          renderStages();
        });
      }
      return;
    }

    host.innerHTML = htmlBlocks.join('');
  }

  /* -------------------------------------------------------------------------
   * STAGE-2 VERIFICATION GATES TABLE
   * ------------------------------------------------------------------------- */
  function renderVerificationGates() {
    const tbody = document.getElementById('mt-gates-tbody');
    if (!tbody) return;
    tbody.innerHTML = DATA.verificationGates
      .map(
        (g) => `
      <tr>
        <td>${esc(g.metric)}</td>
        <td>${esc(g.gate)}</td>
        <td><strong>${esc(g.production)}</strong></td>
        <td>${esc(g.latest)}</td>
        <td><span class="mt-gate-margin">${esc(g.margin)}</span></td>
      </tr>
    `
      )
      .join('');
  }

  /* -------------------------------------------------------------------------
   * INIT
   * ------------------------------------------------------------------------- */
  document.addEventListener('DOMContentLoaded', () => {
    renderHeroStats();
    renderNorthStars();
    renderEvolution();
    populateStageControls();
    renderStages();
    renderVerificationGates();
  });
})();
