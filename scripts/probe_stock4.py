import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bitget_ledger as L
KEY, SECRET, PASS = os.environ["BITGET_KEY"], os.environ["BITGET_SECRET"], os.environ["BITGET_PASSPHRASE"]
for p in ["/api/v3/stock/assets", "/api/v3/stock/account", "/api/v3/stock/position", "/api/v3/stock/transfer-records", "/api/v3/stock/holdings"]:
    try:
        d = L._get(p, {}, KEY, SECRET, PASS, timeout=20)
        print("OK", p, json.dumps(d, ensure_ascii=False)[:800])
    except Exception as e:
        print("FAIL", p, str(e)[:100])
