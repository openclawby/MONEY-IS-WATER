# 💧 Money is Water — Whole-Market Capital-Flow Map

A real-time, zoomable map of **where capital is flowing across the whole market** —
US equities (11 sectors → leader stocks), crypto, forex, precious metals, and a macro
backdrop — rendered as a **collapsible force-directed graph** where money moves like water:
green particles flow *into* rising assets, red particles drain *out* of falling ones.

Built on [Clawby](https://www.openclawby.com/) market data. FastAPI backend + a single
vanilla-JS canvas frontend (no build step, no framework).

![screenshot](docs/screenshot.png)

---

## ✨ Features

- **Whole market, one view** — US stocks by GICS sector, crypto net-flow, FX majors, gold/silver/platinum, plus stablecoin liquidity, fear & greed and BTC dominance as a macro backdrop.
- **Collapsible force-directed graph** — starts as a single *Liquidity* core; click any node to bloom its children, click again to collapse. Nodes repel + hard-collide so they **never overlap**, and gently float. Drag a node to fling it around.
- **Drill down** — Liquidity → asset class → sector/asset → leader stock. Labels stay readable at any zoom.
- **6 time windows** — 1H · 12H · 24H · 1W · 2W · 1M.
- **Bilingual** — English (default) / 中文, one-click toggle. Every label, board and tooltip is localized.
- **Institutional dark flow** — each US stock carries its dark-pool (off-exchange) share and short share; stocks with ≥45% dark-pool volume get a purple dashed ring.
- **Direction is honest** — a node's particle color/flow sign always matches the % it displays (no green/red mismatch).

---

## 🚀 Quick start

**Prerequisites:** Python 3.9+, and a free Clawby API key from <https://www.openclawby.com/>.

```bash
# 1. enter the project
cd MONEYISWATER

# 2. set your API key
cp .env.example .env
#   then edit .env and set CLAWBY_API_KEY=pk_...

# 3. run (creates a venv, installs deps, starts the server)
bash run.sh

# 4. open
open http://127.0.0.1:8800
```

`run.sh` creates a `.venv`, installs `fastapi uvicorn[standard] httpx`, loads `.env`,
strips proxy env vars (so `httpx` reaches Clawby directly), and launches uvicorn on
`127.0.0.1:${PORT:-8800}`.

> If you `curl` the local server from a shell that has an `http_proxy` set, add
> `--noproxy '*'` or the proxy will intercept localhost.

---

## 🏗 Architecture

```
 Browser  ──  index.html + app.js  (canvas force-graph + glass HUD)
    │
    │  GET /api/market?window=<1h|12h|24h|1w|2w|1M>     every 20 s
    ▼
 FastAPI  ──  app.py  build_market()
    │        asyncio.gather over ~17 Clawby interfaces
    │        → hierarchical  classes → sectors/assets → leaves  tree
    ▼
 clawby.py  relay()  ──[ TTL cache ]──►  POST https://api.openclawby.com/api/relay
              rate-limit 5/s · retry ×3 · truncation-salvage · serve-stale-on-failure
```

Three files do the work:

| File | Role |
|---|---|
| `clawby.py` | Async Clawby client: `/api/relay` wrapper, response-envelope unwrapping, a gentle 5 req/s rate limiter, retry/backoff, tiny TTL caches, and a truncated-JSON salvage (Clawby caps payloads at 200 000 chars). |
| `app.py` | FastAPI backend. `build_market(window)` aggregates every source into one `classes → children` tree; each node carries `flow` (signed → particle direction), `mag` (0–1, in-group normalized → particle density), `disp` (display string) and bilingual `label`/`label_cn`. Serves `/`, `/app.js`, `/api/market`, `/api/health`. |
| `app.js` | Frontend engine (single IIFE, no deps). Builds the collapsible node tree, runs a small force simulation (Coulomb repulsion + hard collision + parent/child springs + float), auto-fits the camera into the free area between the side panels, renders the additive-glow particle field, and drives the HUD + i18n. |

---

## 🔌 Data sources (Clawby)

| Layer | Interface | Used for |
|---|---|---|
| US equities | `Screen thousands of stocks on numerous fields` (screener, real-time) | 11 GICS sectors → top stocks, market cap, % change, dark-pool & short share |
| Crypto | `spot_netflow_list` | real USD taker net-flow per coin, multiple windows |
| Forex | `Quote for a given forex` | 7 majors vs USD (EUR/GBP/JPY/CNY/AUD/CAD/CHF) |
| Metals | `Quote for a given forex` (`XAU/XAG/XPT:USD`) | gold / silver / platinum |
| Macro | `index_stablecoin_marketcap_history`, `index_fear_greed_history`, `index_bitcoin_dominance` | stablecoin liquidity, fear & greed, BTC dominance |

**How "flow" is defined**

- **Crypto** uses the real signed USD net-flow.
- **Stocks** use `dollar_volume × %change` as a signed money-flow proxy; a sector's/market's
  *direction* is its cap-weighted move and its *strength* is total dollar activity (kept consistent
  so the color never contradicts the displayed %).
- **Forex / metals** have no volume, so `flow` is the % change (direction + magnitude).
  Each asset class is normalized within itself for particle density.

---

## ⏱ Update logic (three decoupled layers)

The freshness of the data is **not** a single interval — it's layered:

1. **Frontend poll — every 20 s.** `app.js` re-requests `/api/market` (also on tab focus and on window/language change).
2. **Backend TTL cache — the real Clawby hit rate** (`app.py`):
   | Cache | TTL | Covers |
   |---|---|---|
   | `_c_fast` | **30 s** | crypto net-flow, forex, metals quotes |
   | `_c_stock` | **45 s** | US equities screener |
   | `_c_slow` | **600 s (10 min)** | stablecoin, fear & greed, BTC dominance |
3. **Client rate-limit + resilience** (`clawby.py`): max **5 req/s**, **3 retries** with backoff, and **serve-stale** (a failed source returns its last cached value instead of blanking).

> **Time window ≠ update frequency.** The window (1H…1M) is *how long a span of flow you're looking at*; the tables above are *how often the number refreshes*. Selecting `1M` still refreshes every 30 s–10 min per source.

Tune the three `TTL(...)` values at the top of `app.py` to trade freshness against API quota.

---

## ⚙️ Configuration

`.env` (copy from `.env.example`):

```ini
CLAWBY_API_KEY=pk_your_key_here   # required — https://www.openclawby.com/
PORT=8800                         # optional, default 8800
```

---

## 🕹 Interaction

| Action | Effect |
|---|---|
| Click a node | expand its children / click again to collapse |
| Click a left-side class card | expand that asset class |
| Drag a node | grab & fling it (physics + collision) |
| Drag empty space / scroll | pan / zoom |
| Hover a stock | tooltip with % change + dark-pool & short share |
| Top-right `EN \| 中` | switch language |
| Top-right window pills | 1H / 12H / 24H / 1W / 2W / 1M |

**Deep-links** (shareable views): `#lang=zh` opens in Chinese; `#open=cls:equities,sec:Technology` pre-expands those nodes.

---

## 📁 File structure

```
MONEYISWATER/
├── app.py           # FastAPI backend + market aggregation
├── clawby.py        # async Clawby client (cache, rate-limit, salvage)
├── index.html       # single-page UI (HUD + canvas)
├── app.js           # force-graph engine + particles + i18n
├── run.sh           # venv bootstrap + launch
├── .env.example     # copy to .env and add your key
├── .gitignore
├── LICENSE
└── README.md
```

---

## 📝 Notes & caveats

- **Quotes vs screener** — Clawby quotes are delayed ~30 min; the equities **screener is real-time**, which is what this app uses for stocks.
- **Half-month (2W)** — Clawby has no half-month stock column, so the 2W stock change is approximated with the 1-week column; crypto net-flow, forex and metals are exact per window.
- **Metals only** — Clawby exposes precious metals (gold/silver/platinum); crude oil / copper / gas are not available.
- **M2** — US M2 is fetchable but its latest point is unreliable, so it's intentionally not shown.
- **Stablecoin history** — that endpoint returns a >200 KB payload that Clawby truncates mid-stream; `clawby._repair_json` salvages the truncated JSON.
- This is a data-visualization demo. **Not investment advice.**

---

## 🔐 Security

No secrets are committed. The API key is read only from the `CLAWBY_API_KEY` environment
variable (via `.env`, which is git-ignored). `run.sh` writes a placeholder `.env` on first
run if none exists.

## 📄 License

See [LICENSE](LICENSE).

Data by [Clawby](https://www.openclawby.com/).
