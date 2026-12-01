import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bitget_ledger as L
KEY, SECRET, PASS = os.environ["BITGET_KEY"], os.environ["BITGET_SECRET"], os.environ["BITGET_PASSPHRASE"]
for path, params in [
    ("/api/v3/earn/elite-assets", {}),
    ("/api/v3/earn/elite-product", {}),
    ("/api/v3/earn/elite-records", {"limit": "50"}),
]:
    try:
        d = L._get(path, params, KEY, SECRET, PASS, timeout=20)
        print("\nOK", path, params, json.dumps(d, ensure_ascii=False)[:2500])
    except Exception as e:
        print("\nFAIL", path, params, str(e)[:180])
