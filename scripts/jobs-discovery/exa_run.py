import json, os, re, sys, time, threading, queue, urllib.request, urllib.error
# Exa board discovery: bulk searches restricted to the public job-board hosts, India first. Stops at a dollar cap.
FC=os.environ.get("DISCOVERY_DIR",os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..",".discovery"))
H={"Authorization":"Bearer proxy-injected","Content-Type":"application/json"}
WORKERS=int(os.environ.get("WORKERS","10")); CAP=float(os.environ.get("CAP","215")); NUM=int(os.environ.get("NUM","100"))
HOSTS=["job-boards.greenhouse.io","boards.greenhouse.io","jobs.ashbyhq.com","jobs.lever.co","jobs.eu.lever.co","apply.workable.com"]
ROLES=["software engineering","product management","data science and machine learning","design","sales","marketing","operations","customer success","finance","people and HR"]
PLACES=["Bengaluru","Mumbai","Delhi NCR","Gurugram","Hyderabad","Pune","Chennai","Noida","India remote","London","Berlin","Amsterdam","Paris","Dublin","Singapore","Dubai","Toronto","Sydney","Tel Aviv","Stockholm","Warsaw","Sao Paulo","Mexico City","Tokyo","Jakarta","Manila","Lagos","Nairobi","Cape Town","Riyadh","Madrid","Lisbon","Zurich","Copenhagen","Barcelona","Munich","Vancouver","Melbourne","Seoul","New York","San Francisco","Austin","Seattle","Boston","Chicago","Remote"]
INDUSTRIES=["fintech","e-commerce","SaaS","AI","healthtech","edtech","logistics","gaming","cybersecurity","consumer internet","developer tools","climate tech","travel","media","insurance","banking","telecom","automotive","manufacturing","consulting"]
outp=f"{FC}/exa-results.jsonl"; done=set(); spent=[0.0]
if os.path.exists(outp):
    for l in open(outp):
        try: d=json.loads(l); done.add(d["q"]); spent[0]+=d.get("cost") or 0
        except Exception: pass
q=queue.Queue()
for p in PLACES:
    for r in ROLES:
        for i in INDUSTRIES:
            qq=f"{r} jobs at {i} companies in {p}"
            if qq not in done: q.put(qq)
print(time.strftime("%H:%M:%S"),"exa todo",q.qsize(),"spent so far",round(spent[0],2),flush=True)
def call(body):
    data=json.dumps(body).encode()
    for a in range(30):
        req=urllib.request.Request("https://api.exa.ai/search",data=data,headers=H,method="POST")
        try:
            with urllib.request.urlopen(req,timeout=120) as r: return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code==429: time.sleep(1+a%4); continue
            if e.code in (401,402,403): raise SystemExit(f"STOP http {e.code}: {e.read()[:200]!r}")
            return {"error":f"http {e.code}"}
        except Exception: time.sleep(3)
    return {"error":"retries"}
BOARD=re.compile(r"(greenhouse\.io|ashbyhq\.com|lever\.co|workable\.com)/(?:embed/job_board\?for=)?([A-Za-z0-9_.-]+)")
lock=threading.Lock(); stop=threading.Event(); n=[0]
def work():
    while not stop.is_set():
        try: qq=q.get_nowait()
        except queue.Empty: return
        if spent[0]>=CAP: stop.set(); return
        try: res=call({"query":qq,"type":"lite","numResults":NUM,"includeDomains":HOSTS})
        except SystemExit as e: print(e,flush=True); stop.set(); return
        urls=[r.get("url","") for r in (res.get("results") or [])]
        cost=((res.get("costDollars") or {}).get("total")) or 0
        boards=sorted({(m.group(1),m.group(2).lower()) for u in urls for m in [BOARD.search(u)] if m})
        with lock:
            spent[0]+=cost; n[0]+=1
            open(outp,"a").write(json.dumps({"q":qq,"cost":cost,"boards":boards,"err":res.get("error")})+"\n")
            if n[0]%100==0: print(time.strftime("%H:%M:%S"),"exa",n[0],"spent",round(spent[0],2),flush=True)
            if spent[0]>=CAP: stop.set()
ts=[threading.Thread(target=work) for _ in range(WORKERS)]
[t.start() for t in ts]; [t.join() for t in ts]
print("exa stopped",n[0],"spent",round(spent[0],2),flush=True)
