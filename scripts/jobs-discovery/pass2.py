import json, os, sys, time, threading, queue, re
from urllib.parse import urlparse, urljoin
sys.argv=["pass2"]
FC=os.environ.get("DISCOVERY_DIR",os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..",".discovery"))
# Reuse the first pass's helpers without running its main loop.
src=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),"pipeline.py")).read().split("companies=json.load")[0]
g={}; exec(compile(src,"pipeline_helpers","exec"),g)
call,boards_in,providers_in,pick_careers,REFER=g["call"],g["boards_in"],g["providers_in"],g["pick_careers"],g["REFER"]
WORKERS=int(os.environ.get("WORKERS","2"))
READABLE=lambda bs: any(b[0] not in ("workday","smartrecruiters") for b in bs)
outp=f"{FC}/results2.jsonl"; done=set()
if os.path.exists(outp):
    for l in open(outp):
        try: done.add(json.loads(l)["domain"])
        except Exception: pass
def scrape(url):
    j=call("POST","scrape",{"url":url,"formats":["rawHtml","links",{"type":"json","prompt":"From this company careers page: whether the company has an employee referral program (only if the page says so), any referral bonus amount stated, a short quote of that sentence, and the URL of the job board where open roles are listed.","schema":{"type":"object","properties":{"referralProgram":{"type":"boolean"},"referralBonus":{"type":"string"},"referralQuote":{"type":"string"},"jobBoardUrl":{"type":"string"}}}}],"onlyMainContent":False,"waitFor":2000,"timeout":45000})
    if not j.get("success"): return None,(j.get("error") or "fail")[:80]
    d=j.get("data") or {}
    if d.get("json"): EXTRACT.setdefault(url,d["json"])
    return (d.get("rawHtml") or "")+"\n"+"\n".join(d.get("links") or []),None
def todo():
    out=[]
    for l in open(f"{FC}/results.jsonl"):
        try: d=json.loads(l)
        except Exception: continue
        if d["domain"] in done or READABLE(d.get("boards") or []) or d.get("err"): continue
        out.append(d)
    return out
EXTRACT={}
lock=threading.Lock(); stop=threading.Event(); n=[0]
def handle(d):
    rec={"domain":d["domain"],"scraped":[],"boards":[],"providers":[],"referralPages":[]}
    cands=[u for u in (d.get("careersCandidates") or []) if u!=d.get("crawled")]
    if not cands:
        # No careers page from the map: read the homepage for careers links and boards.
        txt,err=scrape(d["site"]); rec["scraped"].append([d["site"],err])
        if txt:
            rec["boards"]=boards_in(txt); rec["providers"]=providers_in(txt)
            links=re.findall(r'href="([^"#]+)"',txt)+txt.split("\n")
            links=[urljoin(d["site"],u) for u in links if u.startswith(("http","/"))]
            rec["referralPages"]=sorted({u for u in links if REFER.search(u)})[:3]
            cands=pick_careers(links,d["domain"])[:1]
    for u in (cands[:2]+[u for u in (d.get("referralPages") or []) if u not in cands][:1]):
        if READABLE(rec["boards"]): break
        txt,err=scrape(u); rec["scraped"].append([u,err])
        if txt:
            rec["boards"]=sorted(set(map(tuple,rec["boards"]))|set(boards_in(txt)))
            rec["providers"]=sorted(set(rec["providers"])|set(providers_in(txt)))
    rec["extract"]={u:EXTRACT.pop(u) for u in [x[0] for x in rec["scraped"]] if u in EXTRACT}
    return rec
def work(q):
    while not stop.is_set():
        try: d=q.get_nowait()
        except queue.Empty: return
        try: rec=handle(d)
        except SystemExit: stop.set(); return
        except Exception as e: rec={"domain":d["domain"],"err":str(e)[:120]}
        with lock:
            open(outp,"a").write(json.dumps(rec)+"\n"); done.add(d["domain"]); n[0]+=1
            if n[0]%50==0:
                try: print(time.strftime("%H:%M:%S"),"pass2",n[0],"credits",call("GET","team/credit-usage")["data"]["remainingCredits"],flush=True)
                except Exception: pass
while not stop.is_set():
    items=todo()
    if not items: time.sleep(120); continue
    q=queue.Queue(); [q.put(x) for x in items]
    print(time.strftime("%H:%M:%S"),"pass2 batch",len(items),flush=True)
    ts=[threading.Thread(target=work,args=(q,)) for _ in range(WORKERS)]
    [t.start() for t in ts]; [t.join() for t in ts]
print("pass2 stopped",n[0],flush=True)
