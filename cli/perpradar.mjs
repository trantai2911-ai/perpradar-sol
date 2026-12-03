#!/usr/bin/env node
/**
 * PerpRadar Sol CLI — Run a live Solana Perps borrow-bleed & cross-venue carry audit.
 */

import { fetchPerpRadarSnapshot } from '../src/markets.mjs';
import { formatRiskBriefMarkdown, rankMarketMatrix, simulatePerpPosition } from '../src/risk-engine.mjs';

function parseArgs(argv) {
  const opts = {
    market: 'SOL',
    side: 'long',
    collateral: 5000,
    leverage: 10,
    days: 14,
    format: 'brief'
  };

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--market' && argv[i + 1]) opts.market = argv[++i].toUpperCase();
    else if (a === '--side' && argv[i + 1]) opts.side = argv[++i].toLowerCase();
    else if (a === '--collateral' && argv[i + 1]) opts.collateral = Number(argv[++i]);
    else if (a === '--leverage' && argv[i + 1]) opts.leverage = Number(argv[++i]);
    else if (a === '--days' && argv[i + 1]) opts.days = Number(argv[++i]);
    else if (a === '--format' && argv[i + 1]) opts.format = argv[++i].toLowerCase();
    else if (a === '--help' || a === '-h') {
      console.log('Usage: perpradar [--market SOL|ETH|BTC] [--side long|short] [--collateral 5000] [--leverage 10] [--days 14] [--format brief|json]');
      process.exit(0);
    }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const snapshot = await fetchPerpRadarSnapshot({ bypassCache: true });
  const targetMarket = snapshot.markets.find((m) => m.symbol === opts.market) || snapshot.markets[0];
  const simulation = simulatePerpPosition({
    market: targetMarket,
    side: opts.side,
    collateralUsd: opts.collateral,
    leverage: opts.leverage,
    holdDays: opts.days
  });
  const matrix = rankMarketMatrix(snapshot.markets);

  if (opts.format === 'json') {
    console.log(JSON.stringify({ snapshot, simulation, matrix }, null, 2));
  } else {
    console.log(formatRiskBriefMarkdown({ snapshot, simulation, matrix }));
  }
}

main().catch((err) => {
  console.error(`PerpRadar CLI error: ${err.message}`);
  process.exit(1);
});
