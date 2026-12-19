import json, os, sys, time, threading, queue
FC=os.environ.get("DISCOVERY_DIR",os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..",".discovery"))
src=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),"pipeline.py")).read().split("companies=json.load")[0]
g={}; exec(compile(src,"pipeline_helpers","exec"),g)
boards_in=g["boards_in"]
import urllib.request, urllib.error
def call(method,path,body=None):
    data=json.dumps(body).encode() if body is not None else None
    for a in range(40):
        req=urllib.request.Request("https://api.firecrawl.dev/v2/"+path,data=data,headers=g["H"],method=method)
        try:
            with urllib.request.urlopen(req,timeout=120) as r: return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code==429: time.sleep(2+a%3); continue
            if e.code==402: raise SystemExit("OUT_OF_CREDITS")
            try: return json.load(e)
            except Exception: return {"success":False,"error":f"http {e.code}"}
        except Exception: time.sleep(3)
    return {"success":False,"error":"retries"}
WORKERS=int(os.environ.get("WORKERS","8"))
READABLE=lambda bs: any(b[0] not in ("workday","smartrecruiters") for b in bs)
has=set()
for f in ("results.jsonl","results2.jsonl"):
    if os.path.exists(f"{FC}/{f}"):
        for l in open(f"{FC}/{f}"):
            try:
                d=json.loads(l)
                if READABLE(d.get("boards") or []): has.add(d["domain"])
            except Exception: pass
outp=f"{FC}/results3.jsonl"; done=set()
if os.path.exists(outp):
    for l in open(outp):
        try: done.add(json.loads(l)["domain"])
        except Exception: pass
q=queue.Queue()
for c in json.load(open(f"{FC}/companies.json")):
    if c["domain"] not in has and c["domain"] not in done: q.put(c)
print(time.strftime("%H:%M:%S"),"pass3 todo",q.qsize(),flush=True)
SITES="(site:jobs.ashbyhq.com OR site:job-boards.greenhouse.io OR site:boards.greenhouse.io OR site:jobs.lever.co OR site:jobs.eu.lever.co)"
lock=threading.Lock(); stop=threading.Event(); n=[0]
def work():
    while not stop.is_set():
        try: c=q.get_nowait()
        except queue.Empty: return
        rec={"domain":c["domain"]}
        try:
            j=call("POST","search",{"query":f'"{c["name"]}" jobs {SITES}',"limit":30})
            urls=[r.get("url","") for r in ((j.get("data") or {}).get("web") or [])]
            rec["urls"]=urls; rec["boards"]=boards_in("\n".join(urls)); rec["ok"]=bool(j.get("success"))
        except SystemExit: stop.set(); return
        except Exception as e: rec["err"]=str(e)[:120]
        with lock:
            open(outp,"a").write(json.dumps(rec)+"\n"); n[0]+=1
            if n[0]%100==0:
                try: print(time.strftime("%H:%M:%S"),"pass3",n[0],"credits",call("GET","team/credit-usage")["data"]["remainingCredits"],flush=True)
                except Exception: pass
ts=[threading.Thread(target=work) for _ in range(WORKERS)]
[t.start() for t in ts]; [t.join() for t in ts]
print("pass3 stopped",n[0],flush=True)
