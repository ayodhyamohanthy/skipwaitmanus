import bisect, gzip, json, os, re, sys, time, urllib.request
# Common Crawl CC-MAIN-2026-51 without the index server: read cluster.idx once, then fetch only the compressed
# CDX blocks whose SURT range covers the public board hosts (HTTP range requests to data.commoncrawl.org).
FC=os.environ.get("DISCOVERY_DIR",os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..",".discovery"))
CRAWL=os.environ.get("CRAWL","CC-MAIN-2026-51")
BASE=f"https://data.commoncrawl.org/cc-index/collections/{CRAWL}/indexes"
UA={"User-Agent":"skipwait.me job catalog (+https://skipwait.me/contact)"}
PREFIXES={"com,ashbyhq,jobs)/":"jobs.ashbyhq.com","io,greenhouse,job-boards)/":"job-boards.greenhouse.io","io,greenhouse,boards)/":"boards.greenhouse.io",
          "co,lever,jobs)/":"jobs.lever.co","co,lever,eu,jobs)/":"jobs.eu.lever.co","com,workable,apply)/":"apply.workable.com"}
def get(url,rng=None):
    h=dict(UA)
    if rng: h["Range"]=f"bytes={rng[0]}-{rng[0]+rng[1]-1}"
    for a in range(10):
        try:
            with urllib.request.urlopen(urllib.request.Request(url,headers=h),timeout=300) as r: return r.read()
        except Exception as e:
            time.sleep(5*(a+1)); last=e
    raise SystemExit(f"failed {url}: {last}")
idx=f"{FC}/cluster.idx"
if not os.path.exists(idx):
    open(idx,"wb").write(get(f"{BASE}/cluster.idx")); print("cluster.idx downloaded",flush=True)
rows=[]
for line in open(idx,encoding="utf-8",errors="replace"):
    parts=line.rstrip("\n").split("\t")
    if len(parts)<4: continue
    rows.append((parts[0].split(" ")[0],parts[1],int(parts[2]),int(parts[3])))
keys=[r[0] for r in rows]
SKIP={"embed","js","jobs","v1","api","www","job_board","favicon.ico","robots.txt","sitemap.xml","static","assets"}
out=open(f"{FC}/cc-boards.jsonl","w")
for prefix,host in PREFIXES.items():
    i=max(0,bisect.bisect_left(keys,prefix)-1)
    tokens={}; blocks=0
    while i<len(rows) and (rows[i][0]<prefix+"\uffff"):
        _,shard,off,length=rows[i]
        data=gzip.decompress(get(f"{BASE}/{shard}",(off,length))).decode("utf-8","replace")
        blocks+=1
        for line in data.splitlines():
            surt=line.split(" ",1)[0]
            if not surt.startswith(prefix): continue
            m=re.match(r"[^)]+\)/(?:embed/job_board\?for=)?([^/?#]+)",surt)
            if not m: continue
            t=m.group(1).lower()
            if t in SKIP or len(t)<2: continue
            tokens[t]=tokens.get(t,0)+1
        i+=1
        time.sleep(0.5)
    for t,c in tokens.items(): out.write(json.dumps({"host":host,"token":t,"urls":c})+"\n")
    out.flush(); print(time.strftime("%H:%M:%S"),host,"blocks",blocks,"tokens",len(tokens),flush=True)
print("cc raw done",flush=True)
