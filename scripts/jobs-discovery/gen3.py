import os, json, re, sys
# Batch 3: context.dev rows (verify-out, with ISO country) plus Exa rows (verify-exa, country unknown), after the
# same exclusions as before plus aggregators, staffing firms, test boards and outsized boards held for review.
FC=os.environ.get("DISCOVERY_DIR",os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..",".discovery")); WT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..")
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),"gen.py")).read().split("seed=open")[0].split("ATS=")[0])  # ISO table
ATS={"ashbyhq.com","greenhouse.io","lever.co","workable.com","recruitee.com","personio.de","personio.com","teamtailor.com","rippling.com"}
BLOCK_DOMAINS={"jobgether.com","welcometothejungle.com","tsmg.io","destinationknot.co","wingassistant.com","levertest.com","notion.site","github.io","webflow.io","wixsite.com","carrd.co","framer.website","medium.com","substack.com","google.com","linktr.ee","wellfound.com","ycombinator.com","linkedin.com","indeed.com","glassdoor.com","naukri.com","jooble.org","builtin.com","otta.com","workatastartup.com"}
BLOCK_NAME=re.compile(r"\b(test|demo|sandbox|staging|staffing|recruit(ing|ment|ers)?|talent solutions|job board|jobs board)\b",re.I)
MAX_JOBS=1500
seed=open(f"{WT}/server/jobsIndexSeed.ts").read()+open(f"{WT}/server/jobsIndexSeedBoards.ts").read()
extra_seed=os.environ.get("EXTRA_SEED")
if extra_seed and os.path.exists(extra_seed): seed+=open(extra_seed).read()
names={n.lower() for n in re.findall(r'name: "([^"]+)"',seed)}
doms=set(re.findall(r'domain: "([^"]+)"',seed))
def reg(d):
    parts=d.split("."); return ".".join(parts[-3:]) if len(parts)>2 and parts[-2] in ("co","com","org","net","ac","gov") and len(parts[-1])==2 else ".".join(parts[-2:])
regs={reg(d) for d in doms}
def clean(n):
    n=re.sub(r"\s*\((production|prod|careers?|jobs?)\)\s*$","",n.strip(),flags=re.I)
    n=re.sub(r"\s+(careers?|jobs)$","",n,flags=re.I)
    return re.sub(r"\s+"," ",n).strip()
cands=[]
for l in open(f"{FC}/verify-out.jsonl"):
    d=json.loads(l)
    if d["state"]!="listed" or d["jobs"]<=0: continue
    c=d.get("country") or ""; iso=ISO.get(c) or (c.upper() if re.fullmatch(r"[A-Za-z]{2}",c) else None)
    cands.append({"name":d["name"],"domain":re.sub(r"^(?:www|go|group)\.","",d["domain"]),"country":iso,"provider":d["provider"],"token":d["token"],"jobs":d["jobs"],"region":None})
prov={"greenhouse.io":"greenhouse","ashbyhq.com":"ashby","lever.co":"lever","eu.lever.co":"lever"}
for l in open(f"{FC}/verify-exa.jsonl"):
    d=json.loads(l)
    if d.get("state")!="listed" or (d.get("jobs") or 0)<=0 or not d.get("domain") or not d.get("name"): continue
    cands.append({"name":d["name"],"domain":d["domain"],"country":None,"provider":prov[d["site"]],"token":d["token"],"jobs":d["jobs"],"region":"eu" if d["site"]=="eu.lever.co" else None})
best={}
for c in cands:
    if c["domain"] not in best or c["jobs"]>best[c["domain"]]["jobs"]: best[c["domain"]]=c
rows=[]; dropped={"seed":0,"blocked":0,"outsized":0,"name":0,"bad":0}; held=[]
for c in sorted(best.values(),key=lambda c:(-c["jobs"],c["domain"])):
    name=clean(c["name"]); dom=c["domain"].lower()
    if not re.fullmatch(r"[a-z0-9-]+(\.[a-z0-9-]+)+",dom) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,62}",c["token"]) or not name or len(name)>160 or re.search(r"[<>\x00-\x1f\"\\\\]",name): dropped["bad"]+=1; continue
    if reg(dom) in ATS or reg(dom) in BLOCK_DOMAINS or BLOCK_NAME.search(name): dropped["blocked"]+=1; continue
    if c["jobs"]>MAX_JOBS: held.append((name,dom,c["jobs"])); dropped["outsized"]+=1; continue
    if dom in doms or reg(dom) in regs: dropped["seed"]+=1; continue
    if name.lower() in names: dropped["name"]+=1; continue
    names.add(name.lower()); doms.add(dom); regs.add(reg(dom))
    rows.append((name,dom,c["country"],c["provider"],c["token"],c["jobs"],c["region"]))
def line(n,dm,cty,p,t,rg):
    cpart=f', country: "{cty}"' if cty else ""
    rpart=', region: "eu"' if rg=="eu" else ""
    return f'  {{ name: {json.dumps(n)}, domain: "{dm}"{cpart}, board: {{ provider: "{p}", token: "{t}"{rpart} }} }},'
open(f"{FC}/seed-boards-body3.ts","w").write("\n".join(line(r[0],r[1],r[2],r[3],r[4],r[6]) for r in rows)+"\n")
print("rows",len(rows),"jobs",sum(r[5] for r in rows),"with country",sum(1 for r in rows if r[2]),"dropped",dropped,"held",held,file=sys.stderr)
print("providers",{p:sum(1 for r in rows if r[3]==p) for p in ("greenhouse","ashby","lever")},file=sys.stderr)
