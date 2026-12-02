import json, os, sys, time
from datetime import datetime, timedelta, timezone
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bitget_ledger as L
KEY, SECRET, PASS = os.environ["BITGET_KEY"], os.environ["BITGET_SECRET"], os.environ["BITGET_PASSPHRASE"]
CST = timezone(timedelta(hours=8))
now = int(time.time()*1000)
paths = [
  ("/api/v3/account/transfer-records", {}),
  ("/api/v3/account/transfer-list", {}),
  ("/api/v3/account/transfer-record", {}),
]
for path, extra in paths:
  try:
    d = L._get(path, dict(extra, startTime=str(now-7*86400000), endTime=str(now), limit="50"), KEY, SECRET, PASS, timeout=20)
    print("\nOK", path)
    lst = d if isinstance(d, list) else (d.get("list") if isinstance(d, dict) else [])
    print(json.dumps(d, ensure_ascii=False)[:3000])
  except Exception as e:
    print("\nFAIL", path, str(e)[:150])
