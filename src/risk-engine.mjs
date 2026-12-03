/**
 * Deterministic Solana Perps borrow-bleed, time-drifted liquidation math,
 * utilization squeeze detector, and cross-venue carry spread analyzer.
 */

const HOURS_PER_DAY = 24;
const DAYS_PER_YEAR = 365;
const STRESS_MOVES_PCT = [-20, -10, -5, 0, 5, 10, 20];

export function computeLiqPrice({ side, entryPrice, notionalUsd, effectiveEquityUsd, maintenanceMarginUsd }) {
  const maxLossUsd = effectiveEquityUsd - maintenanceMarginUsd;
  if (maxLossUsd <= 0) return entryPrice;
  const moveFraction = maxLossUsd / notionalUsd;
  if (side === 'long') {
    return Math.max(0, Number((entryPrice * (1 - moveFraction)).toFixed(4)));
  }
  return Number((entryPrice * (1 + moveFraction)).toFixed(4));
}

export function simulatePerpPosition({
  market,
  side = 'long',
  collateralUsd = 5000,
  leverage = 10,
  holdDays = 14,
  maintenanceMarginPct = 1.0
}) {
  const cleanSide = side === 'short' ? 'short' : 'long';
  const entryPrice = Number(market.priceUsd || 0);
  const cleanCollateral = Math.max(50, Number(collateralUsd || 5000));
  const cleanLev = Math.min(50, Math.max(1.1, Number(leverage || 10)));
  const cleanDays = Math.min(90, Math.max(1, Number(holdDays || 14)));
  const maintPct = Math.max(0.25, Number(maintenanceMarginPct || 1.0));

  const notionalUsd = Number((cleanCollateral * cleanLev).toFixed(2));
  const sizeUnits = entryPrice > 0 ? Number((notionalUsd / entryPrice).toFixed(6)) : 0;
  const openFeePct = Number(market.openFeePercent ?? 0.06);
  const openFeeUsd = Number((notionalUsd * (openFeePct / 100)).toFixed(2));
  const closeFeeUsd = openFeeUsd;
  const maintenanceMarginUsd = Number((notionalUsd * (maintPct / 100)).toFixed(2));

  const hourlyBorrowRatePct =
    cleanSide === 'long' ? Number(market.longBorrowRatePercent || 0) : Number(market.shortBorrowRatePercent || 0);
  const borrowAprPct = Number((hourlyBorrowRatePct * HOURS_PER_DAY * DAYS_PER_YEAR).toFixed(2));
  const hourlyBorrowUsd = Number((notionalUsd * (hourlyBorrowRatePct / 100)).toFixed(4));
  const holdHours = cleanDays * HOURS_PER_DAY;
  const totalBorrowBleedUsd = Number((hourlyBorrowUsd * holdHours).toFixed(2));
  const totalFeeDragUsd = Number((openFeeUsd + closeFeeUsd + totalBorrowBleedUsd).toFixed(2));
  const collateralErosionPct = Number(((totalFeeDragUsd / cleanCollateral) * 100).toFixed(2));

  const initialEquityUsd = cleanCollateral - openFeeUsd;
  const finalEquityUsd = cleanCollateral - openFeeUsd - totalBorrowBleedUsd;

  const initialLiqPrice = computeLiqPrice({
    side: cleanSide,
    entryPrice,
    notionalUsd,
    effectiveEquityUsd: initialEquityUsd,
    maintenanceMarginUsd
  });

  const driftedLiqPrice = computeLiqPrice({
    side: cleanSide,
    entryPrice,
    notionalUsd,
    effectiveEquityUsd: finalEquityUsd,
    maintenanceMarginUsd
  });

  const initialBufferPct =
    entryPrice > 0 ? Number(((Math.abs(entryPrice - initialLiqPrice) / entryPrice) * 100).toFixed(2)) : 0;
  const driftedBufferPct =
    entryPrice > 0 ? Number(((Math.abs(entryPrice - driftedLiqPrice) / entryPrice) * 100).toFixed(2)) : 0;
  const bufferLostPct = Number((initialBufferPct - driftedBufferPct).toFixed(2));

  const equityCushionUsd = Math.max(0, initialEquityUsd - maintenanceMarginUsd);
  const maxSurvivalDays =
    hourlyBorrowUsd > 0 ? Number((equityCushionUsd / hourlyBorrowUsd / HOURS_PER_DAY).toFixed(1)) : 9999;

  // Daily liquidation drift series (Day 0 .. Day N)
  const driftCurve = [];
  const stepDays = cleanDays <= 14 ? 1 : Math.ceil(cleanDays / 14);
  for (let d = 0; d <= cleanDays; d += stepDays) {
    const eq = cleanCollateral - openFeeUsd - hourlyBorrowUsd * d * HOURS_PER_DAY;
    driftCurve.push({
      day: d,
      liqPrice: computeLiqPrice({
        side: cleanSide,
        entryPrice,
        notionalUsd,
        effectiveEquityUsd: eq,
        maintenanceMarginUsd
      }),
      borrowBleedUsd: Number((hourlyBorrowUsd * d * HOURS_PER_DAY).toFixed(2))
    });
  }
  if (driftCurve[driftCurve.length - 1]?.day !== cleanDays) {
    driftCurve.push({
      day: cleanDays,
      liqPrice: driftedLiqPrice,
      borrowBleedUsd: totalBorrowBleedUsd
    });
  }

  // Cross-venue carry comparison: Hyperliquid orderbook funding vs Jupiter JLP borrow
  const obHourlyFundingPct = Number(market.orderbook?.hourlyFundingPct || 0);
  const obRawFundingAprPct = Number(market.orderbook?.fundingAprPct || 0);
  // Positive orderbook funding: Longs pay (+), Shorts receive (-)
  const orderbookSideCostAprPct = Number((cleanSide === 'long' ? obRawFundingAprPct : -obRawFundingAprPct).toFixed(2));
  const jupCarrySpreadAprPct = Number((orderbookSideCostAprPct - borrowAprPct).toFixed(2));
  const orderbookSideCostOverHoldUsd = Number(
    (notionalUsd * ((cleanSide === 'long' ? obHourlyFundingPct : -obHourlyFundingPct) / 100) * holdHours).toFixed(2)
  );
  // Standard orderbook taker fee (~0.045% round-trip = ~0.09% vs Jupiter 0.12%)
  const obEstOpenCloseUsd = Number((notionalUsd * 0.0009).toFixed(2));
  const feeDiffUsd = openFeeUsd + closeFeeUsd - obEstOpenCloseUsd;
  const hourlyCostDiffUsd = hourlyBorrowUsd - notionalUsd * ((cleanSide === 'long' ? obHourlyFundingPct : -obHourlyFundingPct) / 100);
  const breakEvenHoldHours =
    jupCarrySpreadAprPct > 0 && feeDiffUsd > 0 && hourlyCostDiffUsd < 0
      ? Number((feeDiffUsd / Math.abs(hourlyCostDiffUsd)).toFixed(1))
      : null;

  const venueRecommendation = jupCarrySpreadAprPct >= 0 ? 'JUPITER_LOWER_CARRY' : 'ORDERBOOK_LOWER_CARRY';

  const utilizationPct = cleanSide === 'long' ? Number(market.longUtilizationPct || 0) : Number(market.shortUtilizationPct || 0);
  const squeezeSeverity =
    utilizationPct >= 75 ? 'CRITICAL_SQUEEZE' : utilizationPct >= 50 ? 'UTILIZATION_SQUEEZE' : 'NORMAL';

  const stressTable = STRESS_MOVES_PCT.map((movePct) => {
    const exitPrice = Number((entryPrice * (1 + movePct / 100)).toFixed(4));
    const priceDeltaUsd = cleanSide === 'long' ? notionalUsd * (movePct / 100) : -notionalUsd * (movePct / 100);
    const netPnlUsd = Number((priceDeltaUsd - totalFeeDragUsd).toFixed(2));
    const netRoiPct = Number(((netPnlUsd / cleanCollateral) * 100).toFixed(2));
    const liquidated =
      cleanSide === 'long' ? exitPrice <= driftedLiqPrice : exitPrice >= driftedLiqPrice;
    return {
      movePct,
      exitPrice,
      netPnlUsd,
      netRoiPct,
      status: liquidated ? 'LIQUIDATED' : netPnlUsd >= 0 ? 'PROFIT' : 'UNDERWATER'
    };
  });

  return {
    symbol: market.symbol,
    pair: market.pair,
    side: cleanSide,
    entryPrice,
    collateralUsd: cleanCollateral,
    leverage: cleanLev,
    holdDays: cleanDays,
    notionalUsd,
    sizeUnits,
    openFeeUsd,
    closeFeeUsd,
    hourlyBorrowRatePct,
    borrowAprPct,
    hourlyBorrowUsd: Number(hourlyBorrowUsd.toFixed(2)),
    totalBorrowBleedUsd,
    totalFeeDragUsd,
    collateralErosionPct,
    initialLiqPrice,
    driftedLiqPrice,
    initialBufferPct,
    driftedBufferPct,
    bufferLostPct,
    maxSurvivalDays,
    driftCurve,
    utilizationPct,
    squeezeSeverity,
    orderbookVenue: market.orderbook?.venue || 'Hyperliquid',
    orderbookSideCostAprPct,
    orderbookSideCostOverHoldUsd,
    jupCarrySpreadAprPct,
    venueRecommendation,
    breakEvenHoldHours,
    stressTable
  };
}

export function rankMarketMatrix(markets = []) {
  const rows = [];
  for (const m of markets) {
    for (const side of ['long', 'short']) {
      const sim = simulatePerpPosition({ market: m, side, collateralUsd: 5000, leverage: 10, holdDays: 14 });
      rows.push({
        symbol: m.symbol,
        pair: m.pair,
        side,
        priceUsd: m.priceUsd,
        utilizationPct: sim.utilizationPct,
        squeezeSeverity: sim.squeezeSeverity,
        jupBorrowAprPct: sim.borrowAprPct,
        orderbookCostAprPct: sim.orderbookSideCostAprPct,
        carryAdvantageAprPct: sim.jupCarrySpreadAprPct,
        netObAdvantageAprPct: Number((-sim.jupCarrySpreadAprPct).toFixed(2)),
        availableLiquidityUsd: side === 'long' ? m.longAvailableLiquidityUsd : m.shortAvailableLiquidityUsd
      });
    }
  }
  rows.sort((a, b) => b.netObAdvantageAprPct - a.netObAdvantageAprPct);
  const squeezeAlerts = rows.filter((r) => r.squeezeSeverity !== 'NORMAL');
  return {
    rows,
    bestCarryOpportunity: rows[0] || null,
    squeezeAlerts
  };
}

export function formatRiskBriefMarkdown({ snapshot, simulation, matrix }) {
  const a = snapshot.solanaAnchor;
  const lines = [];
  lines.push(`# PerpRadar Sol — Solana Perps Borrow-Bleed & Liquidation Drift Brief`);
  lines.push('');
  lines.push(
    `- **Network Anchor:** Solana Mainnet Epoch \`${a.epoch}\` (${a.epochProgressPct}%) · Slot \`${a.slot.toLocaleString()}\` · JLP Pool PDA \`${a.jlpPoolPda}\` (owner \`${a.jlpPoolOwner}\`, verified \`${a.programVerified}\`)`
  );
  lines.push(
    `- **Position Audited:** \`${simulation.pair} ${simulation.side.toUpperCase()}\` · $${simulation.collateralUsd.toLocaleString()} Collateral × \`${simulation.leverage}x\` = **\`$${simulation.notionalUsd.toLocaleString()}\` Notional** · Hold \`${simulation.holdDays}d\``
  );
  lines.push('');
  lines.push('## 1. Liquidation Drift & Borrow Bleed');
  lines.push(`- **Entry Price:** \`$${simulation.entryPrice.toLocaleString()}\``);
  lines.push(`- **T=0 Initial Liq Price:** \`$${simulation.initialLiqPrice.toLocaleString()}\` (${simulation.initialBufferPct}% price buffer)`);
  lines.push(
    `- **Day-${simulation.holdDays} Drifted Liq Price:** \`$${simulation.driftedLiqPrice.toLocaleString()}\` (**${simulation.driftedBufferPct}% buffer** — eroded **${simulation.bufferLostPct}%** purely by borrow fee decay)`
  );
  lines.push(
    `- **Total Fee + Borrow Drag (${simulation.holdDays}d):** \`$${simulation.totalFeeDragUsd.toLocaleString()}\` (**${simulation.collateralErosionPct}% of collateral**; Jupiter JLP borrow \`${simulation.borrowAprPct}% APR\`; flat-price wipeout in \`${simulation.maxSurvivalDays} days\`)`
  );
  lines.push('');
  lines.push('## 2. Cross-Venue Carry & Utilization Squeeze Matrix');
  lines.push('| Market | Side | Price (USD) | JLP Util % | Squeeze Flag | JLP Borrow APR | Hyperliquid Funding APR | Carry Edge |');
  lines.push('| :--- | :--- | ---: | ---: | :--- | ---: | ---: | ---: |');
  for (const r of matrix.rows) {
    lines.push(
      `| ${r.pair} | ${r.side.toUpperCase()} | $${r.priceUsd.toLocaleString()} | ${r.utilizationPct}% | ${r.squeezeSeverity} | ${r.jupBorrowAprPct}% | ${r.orderbookCostAprPct}% | ${r.venueRecommendation || (r.carryAdvantageAprPct >= 0 ? 'JLP Cheaper' : `OB Better +${r.netObAdvantageAprPct}%`)} |`
    );
  }
  lines.push('');
  lines.push('## 3. Data Provenance');
  for (const s of snapshot.sources) {
    lines.push(`- **${s.label}:** \`${s.url}\``);
  }
  return lines.join('\n');
}
