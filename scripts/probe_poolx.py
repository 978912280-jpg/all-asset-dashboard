import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bitget_ledger as L
KEY, SECRET, PASS = os.environ["BITGET_KEY"], os.environ["BITGET_SECRET"], os.environ["BITGET_PASSPHRASE"]

cands = [
    ("/api/v3/earn/onchain/assets", {}),
    ("/api/v3/earn/on-chain/assets", {}),
    ("/api/v3/earn/onchain/product", {}),
    ("/api/v3/earn/poolx/assets", {}),
    ("/api/v3/earn/poolx/orders", {}),
    ("/api/v3/earn/launchpool/assets", {}),
    ("/api/v3/earn/defi/assets", {}),
    ("/api/v3/earn/asset/list", {}),
    ("/api/v3/earn/product/list", {"category": "ONCHAIN"}),
    ("/api/v3/earn/product/list", {"category": "POOLX"}),
    ("/api/v3/earn/savings/assets", {}),
    ("/api/v3/account/assets", {}),
]
for path, params in cands:
    try:
        d = L._get(path, params, KEY, SECRET, PASS, timeout=20)
        print("\nOK", path, params)
        print(json.dumps(d, ensure_ascii=False)[:2500])
    except Exception as e:
        print("\nFAIL", path, params, str(e)[:160])

print("\n=== 全部币种（只打印非零） ===")
try:
    d = L._get("/api/v3/account/assets", {}, KEY, SECRET, PASS, timeout=20)
    for a in (d.get("assets") or []):
        if float(a.get("equity") or 0) != 0 or float(a.get("balance") or 0) != 0:
            print(" ", a.get("coin"), "equity", a.get("equity"), "balance", a.get("balance"),
                  "locked", a.get("locked"), "usd", a.get("usdValue"))
except Exception as e:
    print("FAIL assets", str(e)[:150])
