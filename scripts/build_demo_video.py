#!/usr/bin/env python3
"""
Generate a crisp < 95s 1920x1080 narrated demo video (`demo/perpradar-demo-16x9.mp4`)
for PerpRadar Sol (Solana Foundation: Perps and Prediction Markets Hackathon).
Uses headless Chrome HTML->PNG + edge-tts (15s timeout + SAPI5 fallback) + ffmpeg-static.
"""

import asyncio
import html
import re
import shutil
import subprocess
from pathlib import Path

import edge_tts

ROOT = Path(__file__).resolve().parent.parent
DEMO_DIR = ROOT / "demo"
FRAMES_DIR = DEMO_DIR / "frames"
BUNDLED_FFMPEG = Path(r"D:\Projects\taihuteu-tiktok-studio\node_modules\ffmpeg-static\ffmpeg.exe")
CHROME_BIN = r"C:\Program Files\Google\Chrome\Application\chrome.exe"

SLIDES = [
    {
        "title": "PerpRadar Sol",
        "subtitle": "Solana Perps Borrow-Bleed, Liquidation Drift & Cross-Venue Carry Terminal",
        "bullets": [
            "Built fresh Dec 3, 2026 for Solana Perps & Prediction Markets Hackathon (MIT)",
            "Tracks live Jupiter Perps JLP pool utilization, borrow APRs & price impact (SOL/ETH/BTC)",
            "Verifies Solana Mainnet Epoch/Slot & JLP Pool PDA (5BUwF...tVKsq) on-chain via JSON-RPC",
            "Computes T=0 vs Day-N Drifted Liquidation Curves & 7-point Stress PnL Matrices",
            "Benchmarks JLP Borrow APR against live Hyperliquid Orderbook Funding APR",
        ],
        "badge": "LIVE TERMINAL · trantai2911-ai.github.io/perpradar-sol",
        "accent": "#14f195",
    },
    {
        "title": "The Hidden Risk on Pool-Based Solana Perps (JLP)",
        "subtitle": "Static T=0 liquidation numbers lie once hourly borrow bleed compounds",
        "bullets": [
            "On JLP Perps, BOTH Longs and Shorts pay continuous hourly borrow fees (never earn funding)",
            "Over a 14-day or 30-day swing hold, borrow bleed erodes collateral and pulls liquidation closer",
            "When Short or Long pool utilization crosses 50%–75%, utilization squeezes spike carry costs",
            "Meanwhile orderbook venues can simultaneously PAY the same directional trade via funding",
            "PerpRadar Sol exposes both traps live before you deploy a single dollar of margin.",
        ],
        "badge": "WHY SOLANA TRADERS NEED THIS",
        "accent": "#38bdf8",
    },
    {
        "title": "Live Mainnet Snapshot (Epoch 1104 · Slot 477,035,566)",
        "subtitle": "SOL $68.60 · ETH $1,613.12 · BTC $54,162.97 | JLP PDA Verified On-Chain",
        "bullets": [
            "10x SOL-PERP Long ($5k -> $50k): 13.14% JLP Borrow APR = $312 fee + borrow drag in 14d",
            "Liquidation Drift: $62.47 (8.94% buffer) shifts UP to $62.81 (8.44% buffer, 0.50% eroded)",
            "Utilization Squeeze Alert: JLP Short Utilization sits at 55.44% across SOL/ETH/BTC",
            "Cross-Venue Carry Edge: JLP Shorts pay 5.26% APR vs Hyperliquid Shorts EARNING 10.95% APR",
            "Net 16.21% APR carry mispricing uncovered automatically across live APIs.",
        ],
        "badge": "100% REAL JUPITER + SOLANA + HYPERLIQUID TELEMETRY",
        "accent": "#f59e0b",
    },
    {
        "title": "Interactive Drift Chart, Stress Table & CLI Briefs",
        "subtitle": "Zero backend · Zero wallet connect · Built with pure ES Modules & Node >=18",
        "bullets": [
            "Interactive Leverage (2x–50x) & Hold Horizon (1d–45d) sliders update inline SVG curves",
            "Outputs Max Flat-Price Survival Days (248.3d on 10x SOL-PERP Long before borrow wipeout)",
            "7-point Stress Matrix (-20% to +20%) surfaces LIQUIDATED / UNDERWATER / PROFIT states",
            "Reproducible CLI (`node cli/perpradar.mjs`) exports grounded Markdown & JSON snapshots",
            "Sub-second live integration backed by 60s caching & dual Solana RPC failover.",
        ],
        "badge": "SUB-SECOND LIVE ANALYTICS ENGINE",
        "accent": "#9945ff",
    },
    {
        "title": "6/6 Tests Passing — Open Source MIT & Live Now",
        "subtitle": "Try the live web terminal or run the CLI locally against Mainnet today",
        "bullets": [
            "node test/test-perpradar.mjs -> ALL 6/6 PASS (~390ms including live RPC + JLP PDA check)",
            "Verified JLP Pool PDA owner PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu on Mainnet",
            "CLI: node cli/perpradar.mjs --market SOL --side long --leverage 10 --days 14",
            "Live Terminal: https://trantai2911-ai.github.io/perpradar-sol/",
            "GitHub Repo (MIT): https://github.com/trantai2911-ai/perpradar-sol",
        ],
        "badge": "6/6 TESTS PASS · READY TO USE TODAY",
        "accent": "#14f195",
    },
]

NARRATION = (
    "Meet PerpRadar Sol, a real-time borrow-bleed, liquidation drift, and cross-venue carry terminal built for the Solana Perps and Prediction Markets Hackathon. "
    "On pool-based Solana perpetuals like Jupiter JLP, static day-zero liquidation prices hide a costly reality: both longs and shorts continuously pay hourly borrow fees, silently pulling liquidation prices closer over multi-day holds while orderbook venues may simultaneously pay funding in the opposite direction. "
    "PerpRadar Sol streams live Jupiter Perps pool utilization and borrow rates, anchors every snapshot to Solana Mainnet Epoch 1104 and the verified JLP Pool PDA on-chain, and benchmarks funding against Hyperliquid. "
    "In our live audit with SOL at 68.60 dollars, a 10x SOL long loses 312 dollars in borrow and fee drag over 14 days, eroding half a percent of liquidation buffer. Meanwhile, JLP short utilization sits at 55.44 percent, creating a 16.21 percent annualized carry spread against orderbook shorts. "
    "All six unit and live Mainnet tests pass in under half a second. Try the live terminal on GitHub Pages today."
)


def render_slide_html(slide: dict, idx: int, total: int) -> str:
    items = "\n".join(f"<li>{html.escape(b)}</li>" for b in slide["bullets"])
    accent = slide["accent"]
    return f"""<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
* {{ box-sizing: border-box; margin: 0; padding: 0; }}
body {{
  width: 1920px; height: 1080px; overflow: hidden;
  background: radial-gradient(circle at 85% 15%, rgba(20,241,149,0.16), transparent 45%), #070b12;
  color: #edf4ff; font-family: "Segoe UI", Inter, Roboto, sans-serif;
  padding: 58px; display: flex; align-items: stretch;
}}
.frame {{
  flex: 1; background: #0f1624; border: 2px solid #23334c; border-radius: 26px;
  border-top: 10px solid {accent}; padding: 52px 66px;
  display: flex; flex-direction: column; justify-content: space-between;
}}
.badge {{
  display: inline-block; padding: 9px 20px; border-radius: 999px; font-size: 21px; font-weight: 700;
  background: #152033; border: 2px solid {accent}; color: {accent}; letter-spacing: 0.04em;
}}
h1 {{ font-size: 54px; line-height: 1.15; margin-top: 22px; letter-spacing: -0.02em; }}
.sub {{ font-size: 28px; color: #90a4c2; margin-top: 10px; padding-bottom: 22px; border-bottom: 2px solid #23334c; }}
ul {{ list-style: none; margin-top: 26px; display: grid; gap: 18px; }}
li {{
  font-size: 27px; line-height: 1.32; background: #152033; border-left: 6px solid {accent};
  padding: 16px 22px; border-radius: 12px; color: #e2e8f0;
}}
.foot {{ display: flex; justify-content: space-between; align-items: center; font-size: 22px; color: #90a4c2; margin-top: 20px; }}
.page {{ color: {accent}; font-weight: 800; }}
</style></head><body>
<div class="frame">
  <div>
    <span class="badge">{html.escape(slide["badge"])}</span>
    <h1>{html.escape(slide["title"])}</h1>
    <div class="sub">{html.escape(slide["subtitle"])}</div>
    <ul>{items}</ul>
  </div>
  <div class="foot">
    <span>https://trantai2911-ai.github.io/perpradar-sol/ &nbsp;|&nbsp; Jupiter Perps + Solana RPC + Hyperliquid</span>
    <span class="page">{idx} / {total}</span>
  </div>
</div>
</body></html>"""


def probe_duration(ffmpeg_bin: str, media_path: Path) -> float:
    res = subprocess.run([ffmpeg_bin, "-i", str(media_path)], capture_output=True, text=True)
    m = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", res.stderr or "")
    if not m:
        return 0.0
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))


async def _try_edge_tts_once(mp3_path: Path, voice: str) -> int:
    comm = edge_tts.Communicate(NARRATION, voice=voice, rate="+4%")
    got_bytes = 0
    with open(mp3_path, "wb") as f:
        async for chunk in comm.stream():
            if chunk.get("type") == "audio":
                data = chunk["data"]
                got_bytes += len(data)
                f.write(data)
    return got_bytes


async def synth_audio(mp3_path: Path, ffmpeg_bin: str) -> None:
    voices = ["en-US-GuyNeural", "en-US-AndrewMultilingualNeural", "en-US-AriaNeural"]
    for i in range(2):
        voice = voices[i % len(voices)]
        try:
            got_bytes = await asyncio.wait_for(_try_edge_tts_once(mp3_path, voice), timeout=15.0)
            if got_bytes > 10_000:
                print(f"[TTS OK] edge-tts ({voice}) -> {got_bytes} bytes")
                return
        except Exception as exc:
            print(f"[TTS WARN] edge-tts {voice} attempt {i+1} failed: {exc}")
            await asyncio.sleep(1.0)

    wav_path = mp3_path.with_suffix(".wav")
    ps_script = (
        "Add-Type -AssemblyName System.Speech; "
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
        "$s.SelectVoiceByHints('NotSet', 'NotSet', 0, [System.Globalization.CultureInfo]::GetCultureInfo('en-US')); "
        "$s.Rate = 1; "
        f"$s.SetOutputToWaveFile('{str(wav_path).replace(chr(39), chr(39)*2)}'); "
        f"$s.Speak('{NARRATION.replace(chr(39), chr(39)*2)}'); "
        "$s.Dispose();"
    )
    subprocess.run(["powershell", "-NoProfile", "-Command", ps_script], check=True)
    subprocess.run(
        [ffmpeg_bin, "-y", "-i", str(wav_path), "-c:a", "libmp3lame", "-b:a", "192k", str(mp3_path)],
        check=True,
        capture_output=True,
    )
    wav_path.unlink(missing_ok=True)
    print(f"[TTS OK] Windows SAPI5 fallback -> {mp3_path.stat().st_size} bytes")


def main() -> None:
    DEMO_DIR.mkdir(parents=True, exist_ok=True)
    FRAMES_DIR.mkdir(parents=True, exist_ok=True)
    ffmpeg_bin = shutil.which("ffmpeg") or str(BUNDLED_FFMPEG)
    mp3_path = DEMO_DIR / "perpradar-narration.mp3"
    out_mp4 = DEMO_DIR / "perpradar-demo-16x9.mp4"

    asyncio.run(synth_audio(mp3_path, ffmpeg_bin))
    dur = probe_duration(ffmpeg_bin, mp3_path)
    per_slide = max(4.0, (dur + 1.0) / len(SLIDES))

    concat_txt = FRAMES_DIR / "slides.txt"
    lines = []
    for idx, slide in enumerate(SLIDES, 1):
        html_file = FRAMES_DIR / f"slide_{idx}.html"
        png = FRAMES_DIR / f"slide_{idx}.png"
        html_file.write_text(render_slide_html(slide, idx, len(SLIDES)), encoding="utf-8")
        subprocess.run(
            [
                CHROME_BIN,
                "--headless=new",
                "--disable-gpu",
                "--hide-scrollbars",
                "--window-size=1920,1080",
                f"--screenshot={png}",
                html_file.as_uri(),
            ],
            check=True,
            capture_output=True,
        )
        lines.append(f"file '{png.as_posix()}'")
        lines.append(f"duration {per_slide:.2f}")
    lines.append(f"file '{(FRAMES_DIR / f'slide_{len(SLIDES)}.png').as_posix()}'")
    concat_txt.write_text("\n".join(lines) + "\n", encoding="utf-8")

    subprocess.run(
        [
            ffmpeg_bin, "-y",
            "-f", "concat", "-safe", "0", "-i", str(concat_txt),
            "-i", str(mp3_path),
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", "30",
            "-c:a", "aac", "-b:a", "192k",
            "-shortest",
            str(out_mp4),
        ],
        check=True,
        capture_output=True,
        text=True,
    )

    mp3_path.unlink(missing_ok=True)
    final_dur = probe_duration(ffmpeg_bin, out_mp4)
    print(f"[DEMO VIDEO OK] {out_mp4} ({out_mp4.stat().st_size} bytes, {final_dur:.1f}s)")


if __name__ == "__main__":
    main()
