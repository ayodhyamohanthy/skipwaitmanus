import os, json, re, time, urllib.request, urllib.error
# Common Crawl CC-MAIN-2026-51 URL index: every captured URL on the public board hosts -> board tokens. Free; one
# request at a time with pauses and retries, as the index asks of its users.
FC=os.environ.get("DISCOVERY_DIR",os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..",".discovery")); IDX="https://index.commoncrawl.org/CC-MAIN-2026-51-index"
HOSTS=["jobs.ashbyhq.com","job-boards.greenhouse.io","boards.greenhouse.io","jobs.lever.co","jobs.eu.lever.co","apply.workable.com"]
UA={"User-Agent":"skipwait.me job catalog (+https://skipwait.me/contact)"}
def get(url):
    for a in range(12):
        try:
            with urllib.request.urlopen(urllib.request.Request(url,headers=UA),timeout=180) as r: return r.read().decode("utf-8","replace")
        except urllib.error.HTTPError as e:
            if e.code==404: return ""
            time.sleep(10*(a+1))
        except Exception: time.sleep(10*(a+1))
    return None
SKIP={"embed","js","jobs","v1","api","www","job_board","favicon.ico","robots.txt","sitemap.xml","static","assets"}
out=open(f"{FC}/cc-boards.jsonl","a")
for h in HOSTS:
    meta=get(f"{IDX}?url={h}/*&output=json&showNumPages=true")
    try: pages=json.loads(meta)["pages"]
    except Exception: print(h,"no page count",str(meta)[:80],flush=True); continue
    tokens={}
    for p in range(pages):
        body=get(f"{IDX}?url={h}/*&output=json&fl=url&page={p}")
        if body is None: print(h,"page",p,"failed",flush=True); continue
        for line in body.splitlines():
            try: u=json.loads(line)["url"]
            except Exception: continue
            m=re.match(r"https?://[^/]+/(?:embed/job_board\?for=)?([^/?#]+)",u)
            if not m: continue
            t=m.group(1).lower()
            if t in SKIP or len(t)<2: continue
            tokens[t]=tokens.get(t,0)+1
        time.sleep(3)
    for t,c in tokens.items(): out.write(json.dumps({"host":h,"token":t,"urls":c})+"\n")
    out.flush(); print(time.strftime("%H:%M:%S"),h,"pages",pages,"tokens",len(tokens),flush=True)
print("cc done",flush=True)
