import os, json, glob, re
from urllib.parse import urlparse
FC=os.environ.get("DISCOVERY_DIR",os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..",".discovery"))
by={}
for f in glob.glob(f"{FC}/wd/*.json"):
    cls=f.rsplit("/",1)[-1].split("-")[0]
    for b in json.load(open(f))["results"]["bindings"]:
        name=b.get("cLabel",{}).get("value",""); qid=b["c"]["value"].rsplit("/",1)[-1]
        if not name or re.fullmatch(r"Q\d+",name): continue
        site=b["site"]["value"]; host=(urlparse(site).hostname or "").lower()
        if not host: continue
        dom=host[4:] if host.startswith("www.") else host
        try: emp=float(b["emp"]["value"])
        except Exception: continue
        country=b.get("countryLabel",{}).get("value","")
        cur=by.get(dom)
        if cur is None or emp>cur["emp"]:
            by[dom]={"cls":cls if not cur else (cls if cls in ("soft","tech") else cur.get("cls")),"qid":qid,"name":name,"site":site if site.startswith("http") else "https://"+host,"domain":dom,"country":country,"emp":emp}
seed=set(open(f"{FC}/seed-domains.txt").read().split())
import unicodedata
def nk(n): return re.sub(r"[^a-z0-9]","",unicodedata.normalize("NFKD",n).lower())
byname={}
for c in by.values():
    if c["domain"] in seed: continue
    k=nk(c["name"]); cur=byname.get(k)
    if cur is None or c["emp"]>cur["emp"] or (c["emp"]==cur["emp"] and c["domain"].endswith(".com") and not cur["domain"].endswith(".com")): byname[k]=c
cs=list(byname.values())
def rank(c):
    tech=0 if c["cls"] in ("soft","tech") else 1
    e=c["emp"]; band=0 if 200<=e<10000 else (1 if e<50000 else 2)
    return (tech,band,-e)
cs.sort(key=rank)
json.dump(cs,open(f"{FC}/companies.json","w"))
from collections import Counter
print(len(cs)); print(Counter(c["country"] for c in cs).most_common(15))
