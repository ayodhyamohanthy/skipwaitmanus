import json, os, re, sys, time, threading, queue, urllib.request, urllib.error
# Step 2: for each context.dev employer, search only the public job-board hosts for its board.
FC=os.environ.get("DISCOVERY_DIR",os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..",".discovery")); WT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..")
src=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),"pipeline.py")).read().split("companies=json.load")[0]
g={}; exec(compile(src,"pipeline_helpers","exec"),g); boards_in=g["boards_in"]
H={"Authorization":"Bearer proxy-injected","Content-Type":"application/json"}
WORKERS=int(os.environ.get("WORKERS","6")); FLOOR=int(os.environ.get("FLOOR","0"))
HOSTS=["jobs.ashbyhq.com","job-boards.greenhouse.io","boards.greenhouse.io","jobs.lever.co","jobs.eu.lever.co","apply.workable.com"]
seed=open(f"{WT}/server/jobsIndexSeed.ts").read()+open(f"{WT}/server/jobsIndexSeedBoards.ts").read()
skip=set(re.findall(r'domain: "([^"]+)"',seed))
for f in ("results3.jsonl",):
    for l in open(f"{FC}/{f}"):
        try: skip.add(json.loads(l)["domain"])
        except Exception: pass
outp=f"{FC}/ctx-boards.jsonl"; done=set()
if os.path.exists(outp):
    for l in open(outp):
        try: done.add(json.loads(l)["domain"])
        except Exception: pass
def companies():
    out={}
    for l in open(f"{FC}/ctx-companies.jsonl"):
        try: d=json.loads(l)
        except Exception: continue
        for r in (d["res"].get("results") or []):
            for e in r.get("entities") or []:
                dom=(e.get("domain") or "").lower().removeprefix("www.")
                if e.get("relation")!="self" or not dom or dom in skip or dom in done or dom in out: continue
                out[dom]={"domain":dom,"name":e.get("name") or r.get("title"),"country":(e.get("headquarters") or {}).get("country_code"),
                          "emp":(e.get("employees") or {}).get("count"),"industries":e.get("industries")}
    return sorted((c for c in out.values() if (c["emp"] or 0)>=200),key=lambda c:-(c["emp"] or 0))
def call(body):
    data=json.dumps(body).encode()
    for a in range(30):
        req=urllib.request.Request("https://api.context.dev/v1/search",data=data,headers=H,method="POST")
        try:
            with urllib.request.urlopen(req,timeout=120) as r: return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code==429: time.sleep(1+a%4); continue
            if e.code in (401,402,403): raise SystemExit(f"STOP http {e.code}")
            return {"error":f"http {e.code}"}
        except Exception: time.sleep(3)
    return {"error":"retries"}
lock=threading.Lock(); stop=threading.Event(); n=[0]
def work(q):
    while not stop.is_set():
        try: c=q.get_nowait()
        except queue.Empty: return
        try: res=call({"query":f'"{c["name"]}" jobs',"limit":10,"index":{"id":"web","includeDomains":HOSTS}})
        except SystemExit: stop.set(); return
        urls=[r.get("url","") for r in (res.get("results") or [])]
        rec={**c,"urls":urls,"boards":boards_in("\n".join(urls)),"err":res.get("error")}
        with lock:
            open(outp,"a").write(json.dumps(rec)+"\n"); done.add(c["domain"]); n[0]+=1
            left=(res.get("key_metadata") or {}).get("credits_remaining")
            if n[0]%100==0: print(time.strftime("%H:%M:%S"),"boards",n[0],"remaining",left,flush=True)
            if left is not None and left<=FLOOR: stop.set()
idle=0
while not stop.is_set():
    items=companies()
    if not items:
        idle+=1
        if idle>20: break
        time.sleep(60); continue
    idle=0; q=queue.Queue(); [q.put(x) for x in items]
    print(time.strftime("%H:%M:%S"),"boards batch",len(items),flush=True)
    ts=[threading.Thread(target=work,args=(q,)) for _ in range(WORKERS)]
    [t.start() for t in ts]; [t.join() for t in ts]
print("ctx boards stopped",n[0],flush=True)
