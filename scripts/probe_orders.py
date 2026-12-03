import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bitget_ledger as L
KEY, SECRET, PASS = os.environ["BITGET_KEY"], os.environ["BITGET_SECRET"], os.environ["BITGET_PASSPHRASE"]
paths = [
 ("/api/v3/trade/orders-pending", {"category":"COIN-FUTURES"}),
 ("/api/v3/trade/orders-pending", {"category":"USDT-FUTURES"}),
 ("/api/v3/trade/unfilled-orders", {"category":"COIN-FUTURES"}),
 ("/api/v3/trade/history-orders", {"category":"COIN-FUTURES"}),
 ("/api/v3/position/current-position", {"category":"COIN-FUTURES"}),
 ("/api/v3/account/assets", {}),
]
for p, q in paths:
    try:
        d = L._get(p, q, KEY, SECRET, PASS, timeout=20)
        print("\nOK", p, q)
        print(json.dumps(d, ensure_ascii=False)[:1800])
    except Exception as e:
        print("\nFAIL", p, q, str(e)[:120])
