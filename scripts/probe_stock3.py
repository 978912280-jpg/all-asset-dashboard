import json, os, sys, time
from datetime import datetime, timedelta, timezone
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bitget_ledger as L
KEY, SECRET, PASS = os.environ["BITGET_KEY"], os.environ["BITGET_SECRET"], os.environ["BITGET_PASSPHRASE"]
CST = timezone(timedelta(hours=8))
now = int(time.time()*1000); start = now - 8*86400000
rows=[]
for cat in ("SPOT","OTHER"):
    cur=start
    while cur<now:
        nxt=min(cur+86400000,now)
        try:
            d=L._get("/api/v3/account/financial-records",{"category":cat,"startTime":str(cur),"endTime":str(nxt),"limit":"100"},KEY,SECRET,PASS,timeout=20)
            rows += (d.get("list") if isinstance(d,dict) else None) or []
        except Exception as e: print("fail",cat,str(e)[:80])
        cur=nxt
rows.sort(key=lambda r: int(r.get("ts") or 0))
for r in rows:
    t=str(r.get("type") or "")
    if "TRANSFER" in t:
        print(datetime.fromtimestamp(int(r.get("ts"))/1000, CST).strftime("%m-%d %H:%M:%S"),
              r.get("category"), t, r.get("coin"), r.get("amount"), "bal", r.get("balance"), "id", r.get("id"))
