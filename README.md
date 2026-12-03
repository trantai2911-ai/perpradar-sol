# PerpRadar Sol

**Solana Perps Borrow-Bleed, Time-Drifted Liquidation & Cross-Venue Carry Terminal** powered live by **Jupiter Perps API**, **Solana Mainnet JSON-RPC (`JLP Pool PDA`)**, and **Hyperliquid Orderbook Funding Benchmark**.

Built fresh in December 2026 for the **Solana Foundation: Perps and Prediction Markets Hackathon**.

- **Live Web Terminal:** https://trantai2911-ai.github.io/perpradar-sol/
- **License:** MIT (`zero external runtime dependencies`, Node `>=18`)

## Why Solana Perps Traders Need PerpRadar Sol

Most perp dashboards show spot price and static T=0 liquidation numbers, hiding two real Solana JLP mechanics:
1. **Continuous Two-Sided Borrow Bleed (`Liquidation Drift`):** Unlike classic orderbooks where one side often gets paid funding, pool-based Solana Perps (JLP) charge both Longs and Shorts an hourly borrow rate tied to pool utilization (`longBorrowRatePercent` / `shortBorrowRatePercent`). Over a 7–30 day swing trade, borrow decay silently pushes your liquidation price closer to entry — even if price moves sideways.
2. **Utilization Squeezes & Cross-Venue Carry Mispricing:** When JLP Short or Long utilization climbs past `50%`–`75%`, borrow costs spike while orderbook funding on venues like Hyperliquid can simultaneously **pay** the same directional side. PerpRadar Sol surfaces the exact APR carry spread across all 6 market-sides (`SOL`, `ETH`, `BTC` × `LONG`/`SHORT`).

## Live Mainnet Data Provenance
- **Jupiter Perps Mainnet API:** `https://perps-api.jup.ag/v1/market-stats` & `/v1/pool-info` (`SOL`, `ETH`, `BTC`)
- **Solana Mainnet JSON-RPC:** `getEpochInfo` + `getAccountInfo` on JLP Pool PDA (`5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq`, verifying program owner `PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu`)
- **Hyperliquid Orderbook Benchmark:** `https://api.hyperliquid.xyz/info` (`metaAndAssetCtxs`)

## CLI & Automated Verification

```bash
# Run 6/6 unit + live Solana Mainnet/Jupiter/Hyperliquid integration tests
npm test

# Print live grounded risk & carry brief for SOL-PERP 10x Long over 14d
node cli/perpradar.mjs --market SOL --side long --collateral 5000 --leverage 10 --days 14 --format brief

# Export full JSON simulation + cross-venue matrix
node cli/perpradar.mjs --market BTC --side short --leverage 5 --days 30 --format json
```
