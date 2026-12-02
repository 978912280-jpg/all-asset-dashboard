import json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bitget_ledger as L
KEY, SECRET, PASS = os.environ["BITGET_KEY"], os.environ["BITGET_SECRET"], os.environ["BITGET_PASSPHRASE"]
d = L._get("/api/v3/account/assets", {}, KEY, SECRET, PASS, timeout=20)
print("ASSETS:", json.dumps(d.get("assets"), ensure_ascii=False))
for cat in ("SPOT", "OTHER"):
    now = int(time.time()*1000)
    try:
        r = L._get("/api/v3/account/financial-records", {"category": cat, "startTime": str(now-7*86400000), "endTime": str(now), "limit": "100"}, KEY, SECRET, PASS, timeout=20)
        rows = (r.get("list") if isinstance(r, dict) else None) or []
        for x in rows:
            if str(x.get("coin","")).upper() in ("RAY","BGSOL"):
                print(cat, json.dumps(x, ensure_ascii=False))
    except Exception as e:
        print(cat, "FAIL", str(e)[:120])
