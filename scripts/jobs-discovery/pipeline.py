import json, os, re, sys, time, urllib.request, urllib.error, threading, queue
from urllib.parse import urlparse
FC=os.environ.get("DISCOVERY_DIR",os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..",".discovery"))
H={"Authorization":"Bearer proxy-injected","Content-Type":"application/json"}
WORKERS=int(os.environ.get("WORKERS","2")); FLOOR=int(os.environ.get("FLOOR","2"))
CAREER=re.compile(r"(career|careers|jobs?\b|join-?us|work-?with-?us|vacanc|karriere|stellen|carriere|carreira|empleo|trabaja|lavora|werken|vacature|recruit|hiring|opportunit)",re.I)
REFER=re.compile(r"(employee-?referr|referral-?(program|programme|bonus|scheme)|refer-a-friend)",re.I)
BOARDS=[
 ("greenhouse",re.compile(r"(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io/(?:embed/job_board(?:/js)?\?for=)?([A-Za-z0-9_-]+)")),
 ("greenhouse",re.compile(r"boards-api\.greenhouse\.io/v1/boards/([A-Za-z0-9_-]+)")),
 ("lever",re.compile(r"jobs(?:\.eu)?\.lever\.co/([A-Za-z0-9_.-]+)")),
 ("ashby",re.compile(r"jobs\.ashbyhq\.com/([A-Za-z0-9_.%-]+)")),
 ("workable",re.compile(r"apply\.workable\.com/([A-Za-z0-9_-]+)")),
 ("recruitee",re.compile(r"([A-Za-z0-9-]+)\.recruitee\.com")),
 ("personio",re.compile(r"([A-Za-z0-9-]+)\.jobs\.personio\.(?:de|com)")),
 ("teamtailor",re.compile(r"([A-Za-z0-9-]+)\.teamtailor\.com")),
 ("rippling",re.compile(r"ats\.rippling\.com/([A-Za-z0-9_-]+)")),
 ("smartrecruiters",re.compile(r"(?:jobs|careers)\.smartrecruiters\.com/([A-Za-z0-9_-]+)")),
 ("workday",re.compile(r"([A-Za-z0-9-]+\.wd\d+\.myworkdayjobs\.com(?:/[A-Za-z0-9_-]+)?)")),
]
SKIP_SLUG={"embed","js","jobs","v1","api","www","app","career","careers","static","assets","widget","job_board"}
def call(method,path,body=None):
    data=json.dumps(body).encode() if body is not None else None
    req=urllib.request.Request("https://api.firecrawl.dev/v2/"+path,data=data,headers=H,method=method)
    for a in range(6):
        try:
            with urllib.request.urlopen(req,timeout=120) as r: return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code==429: time.sleep(8*(a+1)); continue
            if e.code==402: raise SystemExit("OUT_OF_CREDITS")
            try: return json.load(e)
            except Exception: return {"success":False,"error":f"http {e.code}"}
        except Exception as e:
            time.sleep(4); last=str(e)
    return {"success":False,"error":"retries"}
def credits():
    return call("GET","team/credit-usage")["data"]["remainingCredits"]
PROVIDERS=re.compile(r"(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|recruitee\.com|jobs\.personio\.|teamtailor\.com|ats\.rippling\.com|smartrecruiters\.com|myworkdayjobs\.com|successfactors|taleo\.net|icims\.com|jobvite\.com|avature\.net|phenompeople|eightfold\.ai|oraclecloud\.com|darwinbox|zohorecruit|bamboohr\.com|welcometothejungle|join\.com|softgarden|dvinci|onlyfy|umantis|cornerstoneondemand|brassring|ultipro|paylocity|adp\.com)",re.I)
def providers_in(text):
    return sorted(set(m.group(1).lower() for m in PROVIDERS.finditer(text)))
ASHBY_NAME=re.compile(r'(?:jobs\.ashbyhq\.com/|organizationHostedJobsPageName"?\s*[:=]\s*"?)([A-Za-z0-9_.%-]+)')
def boards_in(text):
    out=set()
    for m in ASHBY_NAME.finditer(text):
        if m.group(1).lower() not in SKIP_SLUG: out.add(("ashby",m.group(1)))
    for prov,rx in BOARDS:
        for m in rx.finditer(text):
            slug=m.group(1).split("/")[0] if prov!="workday" else m.group(1)
            if slug.lower() in SKIP_SLUG or len(slug)<2: continue
            out.add((prov,slug))
    return sorted(out)
def pick_careers(links,domain):
    cands=[]
    for u in links:
        p=urlparse(u); host=(p.hostname or "").lower()
        if not (host==domain or host.endswith("."+domain)): continue
        s=p.path+" "+host.split(".")[0]
        if re.search(r"/(blog|news|press|article|articles|stories|insights|media|events|investor)s?/",p.path,re.I): continue
        if len(p.path.strip("/").split("/"))>3: continue
        if CAREER.search(s): cands.append((len(p.path.strip("/").split("/")) + (0 if host.split(".")[0] in ("careers","jobs","karriere") else 1), len(u), u))
    cands.sort(); return [c[2] for c in cands[:3]]
GATE=threading.Lock(); LAST=[0.0]
def crawl_one(url):
    with GATE:
        wait=LAST[0]+20.5-time.time()
        if wait>0: time.sleep(wait)
        LAST[0]=time.time()
    j=call("POST","crawl",{"url":url,"limit":3,"maxDiscoveryDepth":1,"includePaths":["(?i).*(career|job|position|opening|vacanc|karriere|stellen|join|work-with|recrut|empleo|lavora).*"],"scrapeOptions":{"formats":["rawHtml","links",{"type":"json","prompt":"From this company careers page: whether the company has an employee referral program (only if the page says so), any referral bonus amount stated, a short quote of that sentence, and the URL of the job board where open roles are listed.","schema":{"type":"object","properties":{"referralProgram":{"type":"boolean"},"referralBonus":{"type":"string"},"referralQuote":{"type":"string"},"jobBoardUrl":{"type":"string"}}}}],"onlyMainContent":False,"waitFor":2000}})
    if not j.get("success") or not j.get("id"): return None,j.get("error","crawl start failed")
    cid=j["id"]
    for _ in range(30):
        time.sleep(8)
        s=call("GET",f"crawl/{cid}")
        st=s.get("status")
        if st in ("completed","failed","cancelled"):
            pages=s.get("data") or []
            if not pages:
                e=call("GET",f"crawl/{cid}/errors"); 
                return None,("robots_blocked" if (e.get("robotsBlocked") or []) else f"empty:{st}")
            txt="\n".join((pg.get("rawHtml") or "")+"\n"+"\n".join(pg.get("links") or []) for pg in pages)
            ex=[{"url":(pg.get("metadata") or {}).get("sourceURL"),**pg["json"]} for pg in pages if isinstance(pg.get("json"),dict)]
            if ex: txt+="\n__EXTRACT__"+json.dumps(ex)
            return txt,None
    return None,"timeout"
companies=json.load(open(f"{FC}/companies.json"))
outp=f"{FC}/results.jsonl"; done=set()
if os.path.exists(outp):
    for l in open(outp):
        try: done.add(json.loads(l)["domain"])
        except Exception: pass
q=queue.Queue(); [q.put(c) for c in companies if c["domain"] not in done]
print("todo",q.qsize(),"done",len(done),flush=True)
lock=threading.Lock(); stop=threading.Event(); n=[0]
def work():
    while not stop.is_set():
        try: c=q.get_nowait()
        except queue.Empty: return
        rec={k:c[k] for k in ("qid","name","domain","country","emp","site")}
        try:
            m=call("POST","map",{"url":c["site"],"search":"careers jobs referral","limit":60})
            links=[(x.get("url") if isinstance(x,dict) else x) for x in (m.get("links") or [])]
            rec["mapOk"]=bool(m.get("success")); rec["careersCandidates"]=pick_careers(links,c["domain"])
            rec["referralPages"]=[u for u in links if REFER.search(u)][:3]
            rec["boards"]=boards_in("\n".join(links))
            if rec["careersCandidates"] and not any(b[0] not in ("workday","smartrecruiters") for b in rec["boards"]):
                txt,err=crawl_one(rec["careersCandidates"][0])
                rec["crawled"]=rec["careersCandidates"][0]; rec["crawlErr"]=err
                if txt:
                    rec["boards"]=sorted(set(map(tuple,rec["boards"]))|set(boards_in(txt)))
                    rec["providers"]=providers_in(txt)
                    if "__EXTRACT__" in txt: rec["extract"]=json.loads(txt.rsplit("__EXTRACT__",1)[1])
        except SystemExit:
            stop.set(); return
        except Exception as e:
            rec["err"]=str(e)[:120]
        with lock:
            open(outp,"a").write(json.dumps(rec)+"\n"); n[0]+=1
            if n[0]%50==0:
                try:
                    left=credits(); hits=n[0]
                    print(time.strftime("%H:%M:%S"),"done",n[0],"credits",left,flush=True)
                    if left<=FLOOR: stop.set()
                except Exception: pass
ts=[threading.Thread(target=work) for _ in range(WORKERS)]
[t.start() for t in ts]; [t.join() for t in ts]
try: print("finished",n[0],"credits",credits(),flush=True)
except Exception: print("finished",n[0],flush=True)
