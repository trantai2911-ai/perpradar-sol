/**
 * Live Solana Perps data client:
 * 1) Jupiter Perps Mainnet API (market stats + JLP pool borrow rates & utilization)
 * 2) Solana Mainnet JSON-RPC (epoch/slot anchor + JLP Pool PDA account verification)
 * 3) Hyperliquid Orderbook Perps API (cross-venue funding rate & OI benchmark)
 */

export const JLP_POOL_PDA = '5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq';
export const JUPITER_PERPS_PROGRAM = 'PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu';

export const SOLANA_RPC_ENDPOINTS = [
  'https://api.mainnet-beta.solana.com',
  'https://solana-rpc.publicnode.com'
];

export const PERP_MARKETS = [
  {
    symbol: 'SOL',
    pair: 'SOL-PERP',
    mint: 'So11111111111111111111111111111111111111112'
  },
  {
    symbol: 'ETH',
    pair: 'ETH-PERP',
    mint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs'
  },
  {
    symbol: 'BTC',
    pair: 'BTC-PERP',
    mint: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh'
  }
];

const CACHE_TTL_MS = 60_000;
const memoryCache = new Map();

function readCache(key) {
  const mem = memoryCache.get(key);
  if (mem && Date.now() - mem.ts <= CACHE_TTL_MS) return mem.data;
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(`perpradar:${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Date.now() - parsed.ts > CACHE_TTL_MS) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function writeCache(key, data) {
  memoryCache.set(key, { ts: Date.now(), data });
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(`perpradar:${key}`, JSON.stringify({ ts: Date.now(), data }));
  } catch {
    // Ignore restricted browser storage errors.
  }
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
    return await res.json();
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

async function callSolanaRpc(method, params = []) {
  let lastErr;
  for (const endpoint of SOLANA_RPC_ENDPOINTS) {
    try {
      const payload = await fetchJson(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
      });
      if (payload.error) {
        lastErr = new Error(`RPC ${endpoint}: ${payload.error.message}`);
        continue;
      }
      return { endpoint, result: payload.result };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error(`All Solana RPC endpoints failed for ${method}`);
}

export async function fetchSolanaPerpAnchor() {
  const [epochRes, poolRes] = await Promise.all([
    callSolanaRpc('getEpochInfo', []),
    callSolanaRpc('getAccountInfo', [JLP_POOL_PDA, { encoding: 'base64' }])
  ]);

  const e = epochRes.result || {};
  const acc = poolRes.result?.value || {};
  const base64Data = Array.isArray(acc.data) ? acc.data[0] : '';
  const dataBytes = base64Data ? Math.floor((base64Data.length * 3) / 4) : 0;

  return {
    rpcEndpoint: epochRes.endpoint,
    slot: Number(e.absoluteSlot || 0),
    epoch: Number(e.epoch || 0),
    epochProgressPct: Number((((e.slotIndex || 0) / (e.slotsInEpoch || 432000)) * 100).toFixed(2)),
    jlpPoolPda: JLP_POOL_PDA,
    jlpPoolOwner: acc.owner || '',
    jlpPoolLamports: Number(acc.lamports || 0),
    jlpPoolDataBytes: dataBytes,
    programVerified: acc.owner === JUPITER_PERPS_PROGRAM
  };
}

export async function fetchOrderbookBenchmark() {
  const payload = await fetchJson('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'metaAndAssetCtxs' })
  });

  const universe = payload?.[0]?.universe || [];
  const ctxs = payload?.[1] || [];
  const out = {};

  for (let i = 0; i < universe.length; i += 1) {
    const sym = universe[i]?.name;
    if (sym === 'SOL' || sym === 'ETH' || sym === 'BTC') {
      const ctx = ctxs[i] || {};
      const hourlyFundingDec = Number(ctx.funding || 0);
      const hourlyFundingPct = hourlyFundingDec * 100;
      const fundingAprPct = hourlyFundingPct * 24 * 365;
      const openInterestUnits = Number(ctx.openInterest || 0);
      const markPx = Number(ctx.markPx || 0);

      out[sym] = {
        venue: 'Hyperliquid',
        hourlyFundingPct: Number(hourlyFundingPct.toFixed(6)),
        fundingAprPct: Number(fundingAprPct.toFixed(2)),
        markPriceUsd: markPx,
        oraclePriceUsd: Number(ctx.oraclePx || markPx),
        openInterestUsd: Number((openInterestUnits * markPx).toFixed(2)),
        volume24hUsd: Number(ctx.dayNtlVlm || 0)
      };
    }
  }
  return out;
}

export async function fetchPerpRadarSnapshot(options = {}) {
  const cached = !options.bypassCache ? readCache('snapshot') : null;
  if (cached) return cached;

  const [solanaAnchor, orderbookMap, jupResults] = await Promise.all([
    fetchSolanaPerpAnchor(),
    fetchOrderbookBenchmark(),
    Promise.all(
      PERP_MARKETS.map(async (m) => {
        const [stats, pool] = await Promise.all([
          fetchJson(`https://perps-api.jup.ag/v1/market-stats?mint=${m.mint}`),
          fetchJson(`https://perps-api.jup.ag/v1/pool-info?mint=${m.mint}`)
        ]);
        return { market: m, stats, pool };
      })
    )
  ]);

  const markets = jupResults.map(({ market, stats, pool }) => {
    const ob = orderbookMap[market.symbol] || {
      venue: 'Hyperliquid',
      hourlyFundingPct: 0,
      fundingAprPct: 0,
      markPriceUsd: Number(stats.price || 0),
      oraclePriceUsd: Number(stats.price || 0),
      openInterestUsd: 0,
      volume24hUsd: 0
    };

    const longHourly = Number(pool.longBorrowRatePercent || 0);
    const shortHourly = Number(pool.shortBorrowRatePercent || 0);

    return {
      symbol: market.symbol,
      pair: market.pair,
      mint: market.mint,
      priceUsd: Number(stats.price || 0),
      priceChange24hPct: Number(stats.priceChange24H || 0),
      priceHigh24hUsd: Number(stats.priceHigh24H || 0),
      priceLow24hUsd: Number(stats.priceLow24H || 0),
      volume24hUsd: Number(stats.volume || 0),
      longAvailableLiquidityUsd: Number(pool.longAvailableLiquidity || 0),
      shortAvailableLiquidityUsd: Number(pool.shortAvailableLiquidity || 0),
      longBorrowRatePercent: longHourly,
      shortBorrowRatePercent: shortHourly,
      longBorrowAprPct: Number((longHourly * 24 * 365).toFixed(2)),
      shortBorrowAprPct: Number((shortHourly * 24 * 365).toFixed(2)),
      longUtilizationPct: Number(pool.longUtilizationPercent || 0),
      shortUtilizationPct: Number(pool.shortUtilizationPercent || 0),
      openFeePercent: Number(pool.openFeePercent || 0.06),
      maxPriceImpactFeePercent: Number(pool.maxPriceImpactFeePercent || 0),
      orderbook: ob
    };
  });

  const snapshot = {
    fetchedAt: new Date().toISOString(),
    solanaAnchor,
    markets,
    sources: [
      { id: 'JUP', label: 'Jupiter Perps API', url: 'https://perps-api.jup.ag/v1/pool-info & /market-stats' },
      { id: 'RPC', label: 'Solana Mainnet JLP Pool PDA', url: `${solanaAnchor.rpcEndpoint} (${JLP_POOL_PDA})` },
      { id: 'OB', label: 'Hyperliquid Orderbook Benchmark', url: 'https://api.hyperliquid.xyz/info (metaAndAssetCtxs)' }
    ]
  };

  writeCache('snapshot', snapshot);
  return snapshot;
}
