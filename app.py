"""Money is Water — whole-market capital-flow backend.

Aggregates the WHOLE market into one hierarchical class → group → asset tree that
drives the collapsible force-directed particle map:

  • US equities   — screener (real-time), 11 GICS sectors → leader stocks
                    (+ dark-pool & short share as an institutional-flow overlay)
  • Crypto        — spot taker net-flow (real USD inflow/outflow) → majors
  • Forex         — 7 major pairs vs USD (price momentum)
  • Commodities   — precious metals: gold / silver / platinum
  • Macro         — stablecoin liquidity, fear & greed, BTC dominance

Every node carries bilingual labels (`label` EN / `label_cn` ZH), `flow` (signed →
particle direction), `mag` (0..1 in-group → density) and `disp`.
GET /api/market?window=1h|12h|24h|1w|2w|1M
"""
import asyncio
import os
import time
from collections import defaultdict

from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse

import clawby

HERE = os.path.dirname(os.path.abspath(__file__))

# window → (crypto net-flow suffix, stock change column). Forex/metals are day-only.
WINDOWS = {
    "1h":  ("1h",  "reg_change_pct"),
    "12h": ("12h", "reg_change_pct"),
    "24h": ("24h", "reg_change_pct"),
    "1w":  ("7d",  "1_week_change_pct"),
    "2w":  ("15d", "1_week_change_pct"),     # no half-month stock column; approximate with 1-week
    "1M":  ("30d", "1_month_change_pct"),
}

# english sector → (中文, hue)
SECTORS = {
    "Technology": ("科技", 205), "Financial": ("金融", 150),
    "Healthcare": ("医疗", 330), "Consumer Cyclical": ("可选消费", 22),
    "Consumer Staples": ("必需消费", 60), "Communication Services": ("通讯", 262),
    "Industrials": ("工业", 40), "Energy": ("能源", 12),
    "Materials": ("原材料", 92), "Real Estate": ("地产", 178),
    "Utilities": ("公用事业", 192),
}
# (symbol, 中文, EN)
FOREX = [("EUR:USD", "欧元", "EUR"), ("GBP:USD", "英镑", "GBP"), ("JPY:USD", "日元", "JPY"),
         ("CNY:USD", "人民币", "CNY"), ("AUD:USD", "澳元", "AUD"), ("CAD:USD", "加元", "CAD"), ("CHF:USD", "瑞郎", "CHF")]
METALS = [("XAU:USD", "黄金", "Gold"), ("XAG:USD", "白银", "Silver"), ("XPT:USD", "铂金", "Platinum")]

EQ_HUE, CRYPTO_HUE, FX_HUE, METAL_HUE = 210, 40, 165, 48

_c_fast = clawby.TTL(30)    # quotes / netflow
_c_stock = clawby.TTL(45)   # screener
_c_slow = clawby.TTL(600)   # macro

app = FastAPI(title="Money is Water · Whole Market")


def _f(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def _norm(nodes):
    m = max((abs(n["flow"]) for n in nodes), default=0.0) or 1.0
    for n in nodes:
        n["mag"] = min(1.0, abs(n["flow"]) / m)


def _usd(n):
    a = abs(n)
    s = "-" if n < 0 else "+"
    if a >= 1e12:
        return s + "$%.2fT" % (a / 1e12)
    if a >= 1e9:
        return s + "$%.1fB" % (a / 1e9)
    if a >= 1e6:
        return s + "$%.1fM" % (a / 1e6)
    if a >= 1e3:
        return s + "$%.0fK" % (a / 1e3)
    return s + "$%.0f" % a


def _pct(n):
    return ("+" if n >= 0 else "") + "%.2f%%" % n


def _fg_label(v):
    if v is None:
        return ("—", "—")
    if v < 25:
        return ("Extreme Fear", "极度恐惧")
    if v < 45:
        return ("Fear", "恐惧")
    if v < 55:
        return ("Neutral", "中性")
    if v < 75:
        return ("Greed", "贪婪")
    return ("Extreme Greed", "极度贪婪")


def _latest(rows, key):
    best, bt = None, -1.0
    for r in rows or []:
        if isinstance(r, dict) and _f(r.get(key)) is not None:
            t = _f(r.get("timestamp")) or 0.0
            if t >= bt:
                bt, best = t, r
    return best


# ---------------------------------------------------------------- equities
async def fetch_equities(chgcol):
    # exchange_pct_off_exchange = off-exchange (dark-pool) share; shortvol_off_exchange_pct_tot = short share
    cols = ("display,sector,reg_price,reg_change_pct,market_cap,reg_volume,"
            "exchange_pct_off_exchange,shortvol_off_exchange_pct_tot," + chgcol)

    async def page(p):
        return await clawby.cached(
            _c_stock, "scr%d_%s" % (p, chgcol),
            "Screen thousands of stocks on numerous fields",
            {"view_cols": cols, "sort": "market_cap,desc", "per_page": 100, "page": p})

    p1, p2 = await asyncio.gather(page(1), page(2))
    rows = [r for r in ((p1 or []) + (p2 or [])) if isinstance(r, dict)]

    by = defaultdict(list)
    for r in rows:
        sec = r.get("sector") or ""
        if sec not in SECTORS:
            continue
        price, vol = _f(r.get("reg_price")), _f(r.get("reg_volume"))
        chg, mcap = _f(r.get(chgcol)), _f(r.get("market_cap"))
        if chg is None:
            chg = _f(r.get("reg_change_pct"))
        if price is None or chg is None or mcap is None:
            continue
        dvol = (price * vol) if (price and vol) else 0.0
        flow = dvol * (chg / 100.0)
        by[sec].append({"id": "eq:" + r.get("display", ""), "label": r.get("display", ""),
                        "hue": SECTORS[sec][1], "flow": flow, "chg": chg, "net": flow,
                        "mcap": mcap, "price": price, "disp": _pct(chg), "leaf": True,
                        "dark": _f(r.get("exchange_pct_off_exchange")),
                        "short": _f(r.get("shortvol_off_exchange_pct_tot"))})

    sectors = []
    for sec, stocks in by.items():
        cn, hue = SECTORS[sec]
        tot = sum(s["mcap"] for s in stocks) or 1.0
        wchg = sum(s["chg"] * s["mcap"] for s in stocks) / tot
        agg = sum(abs(s["flow"]) for s in stocks)
        flow = agg if wchg >= 0 else -agg          # sign = cap-weighted move (matches displayed %)
        _norm(stocks)
        top = sorted(stocks, key=lambda s: -s["mcap"])[:6]
        sectors.append({"id": "sec:" + sec, "label": sec, "label_cn": cn, "hue": hue, "flow": flow,
                        "chg": wchg, "mcap": tot, "disp": _pct(wchg), "children": top})

    _norm(sectors)
    eq_mcap = sum(s["mcap"] for s in sectors) or 1.0
    eq_chg = sum(s["chg"] * s["mcap"] for s in sectors) / eq_mcap
    eq_abs = sum(abs(s["flow"]) for s in sectors)
    eq_flow = eq_abs if eq_chg >= 0 else -eq_abs
    return {"id": "cls:equities", "label": "US Stocks", "label_cn": "美股", "hue": EQ_HUE, "flow": eq_flow,
            "chg": eq_chg, "disp": _pct(eq_chg), "children": sorted(sectors, key=lambda s: -s["mcap"])}


# ---------------------------------------------------------------- crypto
async def fetch_crypto(cw):
    sp = await clawby.cached(_c_fast, "spot", "spot_netflow_list")
    rows = [r for r in (sp or []) if isinstance(r, dict) and r.get("symbol")]
    for r in rows:
        r["_net"] = _f(r.get("net_flow_usd_" + cw))
    rows = [r for r in rows if r["_net"] is not None]
    rows.sort(key=lambda r: -abs(r["_net"]))
    kids = []
    for r in rows[:14]:
        net = r["_net"]
        kids.append({"id": "cx:" + r["symbol"], "label": r["symbol"], "hue": CRYPTO_HUE,
                     "flow": net, "net": net, "chg": None, "mcap": _f(r.get("market_cap")),
                     "disp": _usd(net), "leaf": True})
    _norm(kids)
    flow = sum(k["flow"] for k in kids)
    return {"id": "cls:crypto", "label": "Crypto", "label_cn": "加密", "hue": CRYPTO_HUE, "flow": flow,
            "disp": _usd(flow), "children": kids}


# ---------------------------------------------------------------- forex / metals
async def fetch_quotes(pairs, hue, clsid, label_en, label_cn, tag):
    async def one(sym, cn, en):
        q = await clawby.cached(_c_fast, tag + sym, "Quote for a given forex", {"symbol": sym})
        d = q[0] if isinstance(q, list) and q else None
        if not d:
            return None
        chg, price = _f(d.get("change_pct")), _f(d.get("price"))
        if chg is None:
            return None
        return {"id": clsid + ":" + sym, "label": en, "label_cn": cn, "hue": hue, "flow": chg, "chg": chg,
                "price": price, "net": None, "disp": _pct(chg), "leaf": True}

    kids = [k for k in await asyncio.gather(*[one(s, c, e) for s, c, e in pairs]) if k]
    _norm(kids)
    flow = sum(k["flow"] for k in kids)
    avg = (sum(k["chg"] for k in kids) / len(kids)) if kids else 0.0
    return {"id": clsid, "label": label_en, "label_cn": label_cn, "hue": hue, "flow": flow, "chg": avg,
            "disp": _pct(avg), "children": sorted(kids, key=lambda k: -abs(k["flow"]))}


# ---------------------------------------------------------------- macro backdrop
async def fetch_macro():
    stable, fg, dom = await asyncio.gather(
        clawby.cached(_c_slow, "stable", "index_stablecoin_marketcap_history"),
        clawby.cached(_c_slow, "fg", "index_fear_greed_history"),
        clawby.cached(_c_slow, "dom", "index_bitcoin_dominance"),
    )
    sl = (stable or {}).get("data_list") if isinstance(stable, dict) else None
    sl = sl if isinstance(sl, list) else []
    recent = [it for it in sl[-120:] if isinstance(it, dict) and it]
    maxk = max((len(it) for it in recent), default=0)
    snaps = [it for it in recent if len(it) >= maxk] if maxk else []
    stable_series = [t for t in (sum(v for v in (_f(x) for x in it.values()) if v is not None)
                                 for it in snaps) if t][-48:]
    stable_now = stable_series[-1] if stable_series else None

    fgl = (fg or {}).get("data_list") if isinstance(fg, dict) else None
    fgl = [_f(v) for v in (fgl or []) if _f(v) is not None]
    fg_now = fgl[-1] if fgl else None
    fg_en, fg_cn = _fg_label(fg_now)

    drow = _latest(dom if isinstance(dom, list) else [], "bitcoin_dominance")
    dom_now = _f(drow["bitcoin_dominance"]) if drow else None

    return {"stablecoin": stable_now, "stablecoin_series": stable_series,
            "feargreed": fg_now, "feargreed_label": fg_en, "feargreed_label_cn": fg_cn,
            "btc_dominance": dom_now}


# ---------------------------------------------------------------- assemble
async def build_market(window):
    cw, chgcol = WINDOWS.get(window, WINDOWS["1h"])
    eq, cx, fx, me, macro = await asyncio.gather(
        fetch_equities(chgcol),
        fetch_crypto(cw),
        fetch_quotes(FOREX, FX_HUE, "cls:forex", "Forex", "外汇", "fx:"),
        fetch_quotes(METALS, METAL_HUE, "cls:commodity", "Metals", "贵金属", "cm:"),
        fetch_macro(),
    )
    classes = [eq, cx, fx, me]

    leaves = []
    for cls in classes:
        for ch in cls.get("children", []):
            targets = ch["children"] if ch.get("children") else [ch]
            grp_en = ch["label"] if ch.get("children") else cls["label"]
            grp_cn = ch.get("label_cn", grp_en) if ch.get("children") else cls.get("label_cn")
            for g in targets:
                leaves.append({"label": g["label"], "label_cn": g.get("label_cn"), "disp": g["disp"],
                               "flow": g["flow"], "mag": g.get("mag", 0),
                               "cls": cls["label"], "cls_cn": cls.get("label_cn"),
                               "grp": grp_en, "grp_cn": grp_cn})
    infl = sorted([l for l in leaves if l["flow"] > 0], key=lambda l: -l["mag"])[:9]
    outfl = sorted([l for l in leaves if l["flow"] < 0], key=lambda l: -l["mag"])[:9]

    # top-bar overview
    up = sum(1 for l in leaves if l["flow"] > 0)
    down = sum(1 for l in leaves if l["flow"] < 0)
    secs = eq.get("children") or []
    top = max(secs, key=lambda s: s.get("chg", 0)) if secs else None
    bot = min(secs, key=lambda s: s.get("chg", 0)) if secs else None
    overview = {
        "up": up, "down": down, "total_assets": len(leaves),
        "top_sector": {"label": top["label"], "label_cn": top.get("label_cn"), "disp": top["disp"]} if top else None,
        "bot_sector": {"label": bot["label"], "label_cn": bot.get("label_cn"), "disp": bot["disp"]} if bot else None,
        "crypto_net": cx["flow"], "crypto_disp": cx["disp"],
    }

    return {
        "window": window,
        "asof": int(time.time()),
        "classes": classes,
        "macro": macro,
        "overview": overview,
        "leaderboard": {"inflow": infl, "outflow": outfl},
        "api_calls": clawby.call_count(),
        "errors": clawby.errors()[-5:],
    }


@app.get("/")
async def index():
    return FileResponse(os.path.join(HERE, "index.html"))


@app.get("/app.js")
async def appjs():
    return FileResponse(os.path.join(HERE, "app.js"), media_type="application/javascript")


@app.get("/api/market")
async def api_market(window: str = "1h"):
    if window not in WINDOWS:
        window = "1h"
    try:
        return JSONResponse(await build_market(window))
    except Exception as e:  # noqa: BLE001
        return JSONResponse({"error": str(e), "classes": [], "macro": {}, "overview": {},
                             "leaderboard": {"inflow": [], "outflow": []}}, status_code=200)


@app.get("/api/health")
async def health():
    return {"ok": True, "api_calls": clawby.call_count(), "errors": clawby.errors()[-5:]}
