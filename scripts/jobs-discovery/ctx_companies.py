import json, os, sys, time, threading, queue, urllib.request, urllib.error, re
# Step 1: employers from context.dev's company index, aimed at the countries our boards list misses.
FC=os.environ.get("DISCOVERY_DIR",os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..",".discovery"))
H={"Authorization":"Bearer proxy-injected","Content-Type":"application/json"}
WORKERS=int(os.environ.get("WORKERS","4")); LIMIT=int(os.environ.get("LIMIT","50")); MAXQ=int(os.environ.get("MAXQ","100000")); MODE=os.environ.get("MODE","fast"); RESERVE=int(os.environ.get("RESERVE","0"))
COUNTRIES=["India","United Kingdom","Germany","France","Netherlands","Ireland","Spain","Singapore","United Arab Emirates","Canada","Australia","Israel","Sweden","Poland","Brazil","Mexico","Japan","United States","Switzerland","Denmark","Finland","Norway","Portugal","Estonia","Indonesia","Philippines","Vietnam","South Africa","Nigeria","Kenya","Egypt","Saudi Arabia","South Korea","Italy","Belgium","Austria","Czech Republic","Romania","Argentina","Colombia","Chile","New Zealand","Malaysia","Thailand","Turkey","Pakistan","Bangladesh"]
INDUSTRIES=["software","fintech","e-commerce","artificial intelligence","healthtech","edtech","logistics","gaming","cybersecurity","SaaS","marketplace","biotech","climate tech","media and entertainment","travel tech","insurtech","proptech","HR tech","developer tools","robotics"]
SIZES=["more than 10000 employees","1000 to 10000 employees","200 to 1000 employees"]
def call(body):
    data=json.dumps(body).encode()
    for a in range(30):
        req=urllib.request.Request("https://api.context.dev/v1/search",data=data,headers=H,method="POST")
        try:
            with urllib.request.urlopen(req,timeout=120) as r:
                return json.load(r), r.headers.get("X-Credits-Used")
        except urllib.error.HTTPError as e:
            if e.code==429: time.sleep(1+a%4); continue
            if e.code in (401,402,403):
                raise SystemExit(f"STOP http {e.code}: {e.read()[:200]!r}")
            return {"error":f"http {e.code}"},None
        except Exception:
            time.sleep(3)
    return {"error":"retries"},None
outp=f"{FC}/ctx-companies.jsonl"; done=set()
if os.path.exists(outp):
    for l in open(outp):
        try: done.add(json.loads(l)["q"])
        except Exception: pass
q=queue.Queue()
for s in SIZES:
    for c in COUNTRIES:
        for i in INDUSTRIES:
            qq=f"{i} companies headquartered in {c} with {s}"+(" (ultra)" if MODE=="ultra" else "")
            if qq not in done: q.put(qq)
print(time.strftime("%H:%M:%S"),"ctx companies todo",q.qsize(),flush=True)
lock=threading.Lock(); stop=threading.Event(); n=[0]
def work():
    while not stop.is_set() and n[0]<MAXQ:
        try: qq=q.get_nowait()
        except queue.Empty: return
        try: res,used=call({"query":qq.removesuffix(" (ultra)"),"index":{"id":"companies","mode":MODE},"limit":LIMIT})
        except SystemExit as e: print(e,flush=True); stop.set(); return
        with lock:
            open(outp,"a").write(json.dumps({"q":qq,"credits":used,"res":res})+"\n"); n[0]+=1
            meta=(res or {}).get("key_metadata") or {}
            if meta.get("credits_remaining") is not None and meta["credits_remaining"]<=RESERVE: stop.set()
            if n[0]%25==0:
                print(time.strftime("%H:%M:%S"),"ctx",n[0],"remaining",meta.get("credits_remaining"),flush=True)
ts=[threading.Thread(target=work) for _ in range(WORKERS)]
[t.start() for t in ts]; [t.join() for t in ts]
print("ctx companies stopped",n[0],flush=True)
