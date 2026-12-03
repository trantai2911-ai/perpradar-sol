/**
 * Automated test suite for PerpRadar Sol (`6/6` tests covering unit risk math,
 * liquidation drift invariants, cross-venue carry spread, utilization squeeze detection,
 * live Jupiter Perps + Hyperliquid APIs, and live Solana Mainnet JLP Pool PDA anchor).
 */

import assert from 'node:assert/strict';
import { JLP_POOL_PDA, JUPITER_PERPS_PROGRAM, fetchPerpRadarSnapshot, fetchSolanaPerpAnchor } from '../src/markets.mjs';
import { rankMarketMatrix, simulatePerpPosition } from '../src/risk-engine.mjs';

const MOCK_MARKET = {
  symbol: 'SOL',
  pair: 'SOL-PERP',
  mint: 'So11111111111111111111111111111111111111112',
  priceUsd: 70,
  longAvailableLiquidityUsd: 10_000_000,
  shortAvailableLiquidityUsd: 10_000_000,
  longBorrowRatePercent: 0.002,
  shortBorrowRatePercent: 0.001,
  longUtilizationPct: 20,
  shortUtilizationPct: 62,
  openFeePercent: 0.06,
  orderbook: {
    venue: 'Hyperliquid',
    hourlyFundingPct: 0.00125,
    fundingAprPct: 10.95
  }
};

const passed = [];

async function runTest(name, fn) {
  const start = performance.now();
  await fn();
  const ms = (performance.now() - start).toFixed(1);
  passed.push({ name, ms });
  console.log(`PASS [${ms}ms] ${name}`);
}

await runTest('1. Long & Short time-drifted liquidation moves closer to entry over hold horizon', async () => {
  const longSim = simulatePerpPosition({ market: MOCK_MARKET, side: 'long', collateralUsd: 5000, leverage: 10, holdDays: 14 });
  assert.ok(longSim.initialLiqPrice < longSim.entryPrice);
  assert.ok(longSim.driftedLiqPrice > longSim.initialLiqPrice, 'Long liq price must drift UP as borrow bleeds equity');
  assert.ok(longSim.bufferLostPct > 0);

  const shortSim = simulatePerpPosition({ market: MOCK_MARKET, side: 'short', collateralUsd: 5000, leverage: 10, holdDays: 14 });
  assert.ok(shortSim.initialLiqPrice > shortSim.entryPrice);
  assert.ok(shortSim.driftedLiqPrice < shortSim.initialLiqPrice, 'Short liq price must drift DOWN as borrow bleeds equity');
});

await runTest('2. Fee drag, collateral erosion %, and maxSurvivalDays sanity bounds', async () => {
  const sim = simulatePerpPosition({ market: MOCK_MARKET, side: 'long', collateralUsd: 5000, leverage: 20, holdDays: 30 });
  // Notional $100k * 0.002%/hr = $2/hr = $48/day -> $1,440 borrow in 30d + $120 open/close = $1,560 drag (~31.2%)
  assert.equal(sim.notionalUsd, 100000);
  assert.equal(sim.totalBorrowBleedUsd, 1440);
  assert.equal(sim.totalFeeDragUsd, 1560);
  assert.equal(sim.collateralErosionPct, 31.2);
  assert.ok(sim.maxSurvivalDays > 60 && sim.maxSurvivalDays < 120);
});

await runTest('3. Cross-venue carry spread polarity (Shorts earn positive OB funding vs paying JLP borrow)', async () => {
  const shortSim = simulatePerpPosition({ market: MOCK_MARKET, side: 'short', collateralUsd: 5000, leverage: 10, holdDays: 14 });
  assert.equal(shortSim.orderbookSideCostAprPct, -10.95);
  assert.equal(shortSim.venueRecommendation, 'ORDERBOOK_LOWER_CARRY');
  assert.ok(shortSim.jupCarrySpreadAprPct < -15);
});

await runTest('4. Utilization squeeze detector flags >=50% and >=75% pools accurately', async () => {
  const critMarket = { ...MOCK_MARKET, shortUtilizationPct: 78.4 };
  const matrix = rankMarketMatrix([MOCK_MARKET, critMarket]);
  const squeezeAlerts = matrix.squeezeAlerts;
  assert.ok(squeezeAlerts.some((a) => a.squeezeSeverity === 'UTILIZATION_SQUEEZE'));
  assert.ok(squeezeAlerts.some((a) => a.squeezeSeverity === 'CRITICAL_SQUEEZE'));
});

await runTest('5. Live Jupiter Perps (SOL/ETH/BTC) + Hyperliquid cross-venue integration', async () => {
  const snap = await fetchPerpRadarSnapshot({ bypassCache: true });
  assert.equal(snap.markets.length, 3);
  for (const m of snap.markets) {
    assert.ok(m.priceUsd > 0, `${m.pair} price must be > 0`);
    assert.ok(m.volume24hUsd > 0, `${m.pair} 24h volume must be > 0`);
    assert.ok(Number.isFinite(m.longUtilizationPct));
    assert.ok(Number.isFinite(m.orderbook.fundingAprPct));
  }
});

await runTest('6. Live Solana Mainnet RPC Epoch/Slot + Jupiter Perps JLP Pool PDA verification', async () => {
  const anchor = await fetchSolanaPerpAnchor();
  assert.ok(anchor.slot > 400_000_000, `Unexpected Solana slot ${anchor.slot}`);
  assert.equal(anchor.jlpPoolPda, JLP_POOL_PDA);
  assert.equal(anchor.jlpPoolOwner, JUPITER_PERPS_PROGRAM);
  assert.equal(anchor.programVerified, true);
  assert.ok(anchor.jlpPoolDataBytes > 1000);
});

console.log(`\nALL ${passed.length}/${passed.length} PERPRADAR TESTS PASSED!`);
