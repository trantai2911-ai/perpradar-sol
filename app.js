import { fetchPerpRadarSnapshot } from './src/markets.mjs';
import { formatRiskBriefMarkdown, rankMarketMatrix, simulatePerpPosition } from './src/risk-engine.mjs';

const els = {
  anchorBadge: document.getElementById('anchorBadge'),
  pdaBadge: document.getElementById('pdaBadge'),
  errorBanner: document.getElementById('errorBanner'),
  marketCards: document.getElementById('marketCards'),
  marketSelect: document.getElementById('marketSelect'),
  sideSelect: document.getElementById('sideSelect'),
  collateralInput: document.getElementById('collateralInput'),
  leverageRange: document.getElementById('leverageRange'),
  leverageLabel: document.getElementById('leverageLabel'),
  daysRange: document.getElementById('daysRange'),
  daysLabel: document.getElementById('daysLabel'),
  chartDaysLabel: document.getElementById('chartDaysLabel'),
  refreshBtn: document.getElementById('refreshBtn'),
  kpiInitLiq: document.getElementById('kpiInitLiq'),
  kpiInitBuf: document.getElementById('kpiInitBuf'),
  kpiDriftLiq: document.getElementById('kpiDriftLiq'),
  kpiBufLost: document.getElementById('kpiBufLost'),
  kpiBleed: document.getElementById('kpiBleed'),
  kpiSurvival: document.getElementById('kpiSurvival'),
  kpiVenue: document.getElementById('kpiVenue'),
  kpiCarryDiff: document.getElementById('kpiCarryDiff'),
  svgChartHost: document.getElementById('svgChartHost'),
  stressBody: document.getElementById('stressBody'),
  matrixBody: document.getElementById('matrixBody'),
  copyBriefBtn: document.getElementById('copyBriefBtn'),
  downloadJsonBtn: document.getElementById('downloadJsonBtn')
};

let latestSnapshot = null;
let latestSimulation = null;
let latestMatrix = null;

function fmtUsd(v, digits = 2) {
  return `$${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: digits })}`;
}

function renderDriftSvg(sim) {
  const W = 560;
  const H = 220;
  const padL = 62;
  const padR = 20;
  const padT = 22;
  const padB = 32;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const prices = [sim.entryPrice, sim.initialLiqPrice, sim.driftedLiqPrice, ...sim.driftCurve.map((d) => d.liqPrice)];
  const minRaw = Math.min(...prices);
  const maxRaw = Math.max(...prices);
  const span = Math.max(0.01, (maxRaw - minRaw) * 1.18);
  const minY = minRaw - span * 0.08;
  const maxY = minY + span;

  const xOf = (day) => padL + (day / Math.max(1, sim.holdDays)) * plotW;
  const yOf = (px) => padT + (1 - (px - minY) / Math.max(0.0001, maxY - minY)) * plotH;

  const entryY = yOf(sim.entryPrice).toFixed(1);
  const initY = yOf(sim.initialLiqPrice).toFixed(1);
  const pathPoints = sim.driftCurve.map((pt) => `${xOf(pt.day).toFixed(1)},${yOf(pt.liqPrice).toFixed(1)}`).join(' ');

  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${W}" height="${H}" fill="#080d16" rx="8" />
    <line x1="${padL}" y1="${entryY}" x2="${W - padR}" y2="${entryY}" stroke="#14f195" stroke-width="1.5" stroke-dasharray="5,4" />
    <text x="${padL + 4}" y="${Math.max(13, Number(entryY) - 5)}" fill="#14f195" font-size="11" font-family="monospace">Entry ${fmtUsd(sim.entryPrice, 2)}</text>

    <line x1="${padL}" y1="${initY}" x2="${W - padR}" y2="${initY}" stroke="#38bdf8" stroke-width="1.2" stroke-dasharray="3,4" />
    <text x="${W - padR - 140}" y="${Math.min(H - padB - 6, Number(initY) + 12)}" fill="#38bdf8" font-size="10.5" font-family="monospace">T=0 Liq ${fmtUsd(sim.initialLiqPrice, 2)}</text>

    <polyline fill="none" stroke="#f59e0b" stroke-width="3" points="${pathPoints}" />
    <circle cx="${xOf(0).toFixed(1)}" cy="${initY}" r="4" fill="#38bdf8" />
    <circle cx="${xOf(sim.holdDays).toFixed(1)}" cy="${yOf(sim.driftedLiqPrice).toFixed(1)}" r="5" fill="#ef4444" />

    <text x="${padL}" y="${H - 10}" fill="#90a4c2" font-size="11" font-family="monospace">Day 0</text>
    <text x="${W - padR - 46}" y="${H - 10}" fill="#f59e0b" font-size="11" font-family="monospace">Day ${sim.holdDays}</text>
  </svg>`;
}

function renderMarketCards(markets) {
  els.marketCards.innerHTML = markets
    .map((m) => {
      const chgClass = m.priceChange24hPct >= 0 ? 'pos' : 'neg';
      const longBarClass = m.longUtilizationPct >= 75 ? 'bar-crit' : m.longUtilizationPct >= 50 ? 'bar-warn' : '';
      const shortBarClass = m.shortUtilizationPct >= 75 ? 'bar-crit' : m.shortUtilizationPct >= 50 ? 'bar-warn' : '';
      return `<div class="m-card">
        <div class="m-top">
          <span class="m-pair">${m.pair}</span>
          <span class="m-px">${fmtUsd(m.priceUsd, m.priceUsd > 500 ? 0 : 2)}</span>
        </div>
        <div class="m-sub">
          <span class="${chgClass}">24h ${m.priceChange24hPct >= 0 ? '+' : ''}${m.priceChange24hPct.toFixed(2)}%</span>
          <span>24h Vol ${fmtUsd(m.volume24hUsd / 1e6, 1)}M</span>
        </div>
        <div class="util-row">
          <div class="util-hdr"><span>JLP Long Util (${m.longBorrowAprPct}% APR)</span><strong>${m.longUtilizationPct}%</strong></div>
          <div class="bar-bg"><div class="bar-fill ${longBarClass}" style="width:${Math.min(100, m.longUtilizationPct)}%"></div></div>
        </div>
        <div class="util-row">
          <div class="util-hdr"><span>JLP Short Util (${m.shortBorrowAprPct}% APR)</span><strong>${m.shortUtilizationPct}%</strong></div>
          <div class="bar-bg"><div class="bar-fill ${shortBarClass}" style="width:${Math.min(100, m.shortUtilizationPct)}%"></div></div>
        </div>
        <div class="m-sub" style="margin-top:8px;margin-bottom:0">
          <span>OB Funding APR:</span>
          <strong>${m.orderbook.fundingAprPct >= 0 ? '+' : ''}${m.orderbook.fundingAprPct}%</strong>
        </div>
      </div>`;
    })
    .join('');
}

function renderSimulation() {
  if (!latestSnapshot) return;
  const sym = els.marketSelect.value;
  const m = latestSnapshot.markets.find((x) => x.symbol === sym) || latestSnapshot.markets[0];
  const sim = simulatePerpPosition({
    market: m,
    side: els.sideSelect.value,
    collateralUsd: Number(els.collateralInput.value),
    leverage: Number(els.leverageRange.value),
    holdDays: Number(els.daysRange.value)
  });
  latestSimulation = sim;

  els.chartDaysLabel.textContent = sim.holdDays;
  els.kpiInitLiq.textContent = fmtUsd(sim.initialLiqPrice, 2);
  els.kpiInitBuf.textContent = `${sim.initialBufferPct}% buffer from entry`;
  els.kpiDriftLiq.textContent = fmtUsd(sim.driftedLiqPrice, 2);
  els.kpiBufLost.textContent = `${sim.driftedBufferPct}% left (-${sim.bufferLostPct}% eroded)`;
  els.kpiBleed.textContent = fmtUsd(sim.totalFeeDragUsd, 2);
  els.kpiSurvival.textContent = `${sim.collateralErosionPct}% collateral · Flat wipeout ${sim.maxSurvivalDays}d`;

  const edge = Math.abs(sim.jupCarrySpreadAprPct).toFixed(2);
  els.kpiVenue.textContent = sim.venueRecommendation === 'JUPITER_LOWER_CARRY' ? 'Jupiter JLP' : sim.orderbookVenue;
  els.kpiVenue.className = `kpi-val ${sim.venueRecommendation === 'JUPITER_LOWER_CARRY' ? 'pos' : 'warn'}`;
  els.kpiCarryDiff.textContent =
    sim.jupCarrySpreadAprPct >= 0
      ? `Saves ${edge}% APR vs OB funding (${sim.orderbookSideCostAprPct}%)`
      : `OB saves ${edge}% APR vs JLP borrow (${sim.borrowAprPct}%)`;

  els.svgChartHost.innerHTML = renderDriftSvg(sim);
  els.stressBody.innerHTML = sim.stressTable
    .map((row) => {
      const cls = row.netPnlUsd >= 0 ? 'pos' : 'neg';
      const tagCls = row.status === 'LIQUIDATED' ? 'tag-crit' : row.status === 'PROFIT' ? 'tag-norm' : 'tag-warn';
      return `<tr>
        <td>${row.movePct >= 0 ? '+' : ''}${row.movePct}%</td>
        <td class="num">${fmtUsd(row.exitPrice, 2)}</td>
        <td class="num ${cls}">${row.netPnlUsd >= 0 ? '+' : ''}${fmtUsd(row.netPnlUsd, 2)}</td>
        <td class="num ${cls}">${row.netRoiPct >= 0 ? '+' : ''}${row.netRoiPct}%</td>
        <td><span class="tag ${tagCls}">${row.status}</span></td>
      </tr>`;
    })
    .join('');
}

function renderMatrix(markets) {
  latestMatrix = rankMarketMatrix(markets);
  els.matrixBody.innerHTML = latestMatrix.rows
    .map((r) => {
      const tagCls = r.squeezeSeverity === 'CRITICAL_SQUEEZE' ? 'tag-crit' : r.squeezeSeverity === 'UTILIZATION_SQUEEZE' ? 'tag-warn' : 'tag-norm';
      const winner = r.carryAdvantageAprPct >= 0 ? `JLP (-${r.carryAdvantageAprPct}% cheaper)` : `Hyperliquid (-${r.netObAdvantageAprPct}% cheaper)`;
      return `<tr>
        <td><strong>${r.pair}</strong></td>
        <td>${r.side.toUpperCase()}</td>
        <td class="num">${fmtUsd(r.priceUsd, 2)}</td>
        <td class="num">${r.utilizationPct}%</td>
        <td><span class="tag ${tagCls}">${r.squeezeSeverity}</span></td>
        <td class="num">${r.jupBorrowAprPct}%</td>
        <td class="num ${r.orderbookCostAprPct < 0 ? 'pos' : ''}">${r.orderbookCostAprPct}%</td>
        <td>${winner}</td>
      </tr>`;
    })
    .join('');
}

async function loadAll(bypassCache = false) {
  els.errorBanner.classList.add('hidden');
  els.refreshBtn.disabled = true;
  els.refreshBtn.textContent = 'Syncing Mainnet…';

  try {
    const snap = await fetchPerpRadarSnapshot({ bypassCache });
    latestSnapshot = snap;
    const a = snap.solanaAnchor;
    els.anchorBadge.textContent = `Epoch ${a.epoch} (${a.epochProgressPct}%) · Slot ${a.slot.toLocaleString()}`;
    els.pdaBadge.textContent = `JLP PDA Verified (${a.jlpPoolDataBytes.toLocaleString()} bytes)`;
    renderMarketCards(snap.markets);
    renderSimulation();
    renderMatrix(snap.markets);
  } catch (err) {
    els.errorBanner.textContent = `Live feed error: ${err.message}`;
    els.errorBanner.classList.remove('hidden');
  } finally {
    els.refreshBtn.disabled = false;
    els.refreshBtn.textContent = 'Refresh Live Feeds';
  }
}

for (const el of [els.marketSelect, els.sideSelect, els.collateralInput]) {
  el.addEventListener('change', renderSimulation);
}
els.leverageRange.addEventListener('input', () => {
  els.leverageLabel.textContent = `${els.leverageRange.value}x`;
  renderSimulation();
});
els.daysRange.addEventListener('input', () => {
  els.daysLabel.textContent = `${els.daysRange.value}d`;
  renderSimulation();
});
els.refreshBtn.addEventListener('click', () => {
  void loadAll(true);
});

els.copyBriefBtn.addEventListener('click', async () => {
  if (!latestSnapshot || !latestSimulation || !latestMatrix) return;
  const md = formatRiskBriefMarkdown({
    snapshot: latestSnapshot,
    simulation: latestSimulation,
    matrix: latestMatrix
  });
  await navigator.clipboard.writeText(md);
  els.copyBriefBtn.textContent = 'Copied Brief!';
  setTimeout(() => {
    els.copyBriefBtn.textContent = 'Copy Markdown Brief';
  }, 1400);
});

els.downloadJsonBtn.addEventListener('click', () => {
  if (!latestSnapshot || !latestSimulation || !latestMatrix) return;
  const blob = new Blob(
    [JSON.stringify({ snapshot: latestSnapshot, simulation: latestSimulation, matrix: latestMatrix }, null, 2)],
    { type: 'application/json' }
  );
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `perpradar-${latestSimulation.pair.toLowerCase()}.json`;
  a.click();
});

void loadAll(false);
