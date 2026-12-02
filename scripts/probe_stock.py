import json, os, sys, time
from datetime import datetime, timedelta, timezone
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bitget_ledger as L
KEY, SECRET, PASS = os.environ["BITGET_KEY"], os.environ["BITGET_SECRET"], os.environ["BITGET_PASSPHRASE"]
CST = timezone(timedelta(hours=8))
now = int(time.time()*1000); start = now - 5*86400000
rows = []
for cat in ("SPOT", "OTHER"):
    cur = start
    while cur < now:
        nxt = min(cur+86400000, now)
        try:
            d = L._get("/api/v3/account/financial-records", {"category": cat, "startTime": str(cur), "endTime": str(nxt), "limit":"100"}, KEY, SECRET, PASS, timeout=20)
            rows += (d.get("list") if isinstance(d, dict) else None) or []
        except Exception as e:
            print(cat, "FAIL", str(e)[:100])
        cur = nxt
print("records", len(rows))
for r in rows:
    amt = float(r.get("amount") or 0)
    if abs(amt) > 900 or str(r.get("coin","")).upper()=="USDC":
        print(datetime.fromtimestamp(int(r.get("ts") or 0)/1000, CST).strftime("%m-%d %H:%M"), json.dumps(r, ensure_ascii=False))
print("--- types ---")
from collections import Counter
print(Counter(str(r.get("type")) for r in rows))
