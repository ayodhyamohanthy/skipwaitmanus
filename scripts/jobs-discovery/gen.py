import os, json, re, sys
FC=os.environ.get("DISCOVERY_DIR",os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..",".discovery")); WT=os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..")
ISO={"USA":"US","United States":"US","United Kingdom":"GB","Canada":"CA","Germany":"DE","France":"FR","Sweden":"SE","Brazil":"BR","Netherlands":"NL","Norway":"NO","United Arab Emirates":"AE","Switzerland":"CH","Denmark":"DK","India":"IN","Spain":"ES","Latvia":"LV","Egypt":"EG","Ukraine":"UA","Israel":"IL","Czech Republic":"CZ","Austria":"AT","Australia":"AU","Japan":"JP","Singapore":"SG","Ireland":"IE","Finland":"FI","Poland":"PL","Italy":"IT","Belgium":"BE","Mexico":"MX","Estonia":"EE","Portugal":"PT","South Korea":"KR","China":"CN","Nigeria":"NG","Kenya":"KE","Argentina":"AR","Colombia":"CO","Chile":"CL","Indonesia":"ID","Lithuania":"LT","Luxembourg":"LU","New Zealand":"NZ","Romania":"RO","Hungary":"HU","Greece":"GR","Turkey":"TR","South Africa":"ZA","Pakistan":"PK","Vietnam":"VN","Philippines":"PH","Malaysia":"MY","Thailand":"TH","Taiwan":"TW","Hong Kong":"HK","Russia":"RU","Slovakia":"SK","Slovenia":"SI","Croatia":"HR","Bulgaria":"BG","Serbia":"RS","Iceland":"IS","Cyprus":"CY","Malta":"MT","Peru":"PE","Uruguay":"UY","Saudi Arabia":"SA","Qatar":"QA","Ghana":"GH","Bangladesh":"BD","Sri Lanka":"LK","Morocco":"MA","Tunisia":"TN","Jordan":"JO","Lebanon":"LB","Belarus":"BY","Armenia":"AM","Georgia":"GE","Kazakhstan":"KZ"}
ATS={"ashbyhq.com","greenhouse.io","lever.co","workable.com","recruitee.com","personio.de","personio.com","teamtailor.com","rippling.com"}
seed=open(f"{WT}/server/jobsIndexSeed.ts").read()+open(f"{WT}/server/jobsIndexSeedBoards.ts").read()
seed_names={n.lower() for n in re.findall(r'name: "([^"]+)"',seed)}
seed_domains=set(re.findall(r'domain: "([^"]+)"',seed))
best={}
for l in open(f"{FC}/{sys.argv[1] if len(sys.argv)>1 else 'verify-out.jsonl'}"):
    d=json.loads(l)
    if d["state"]!="listed" or d["jobs"]<=0: continue
    if d["domain"] not in best or d["jobs"]>best[d["domain"]]["jobs"]: best[d["domain"]]=d
rows=[]; names=set(seed_names); doms=set(seed_domains); dropped=[]
for d in sorted(best.values(),key=lambda d:(-d["jobs"],d["domain"])):
    c=ISO.get(d["country"] or "") or ((d["country"] or "").upper() if re.fullmatch(r"[A-Za-z]{2}",d["country"] or "") else None)
    d["domain"]=re.sub(r"^(?:www|go|group)\.","",d["domain"])
    if d["domain"] in ATS: dropped.append((d["name"],d["domain"],"ats vendor")); continue
    name=re.sub(r"\s+"," ",d["name"]).strip()
    if not c or name.lower() in names or d["domain"] in doms or not re.fullmatch(r"[a-z0-9-]+(\.[a-z0-9-]+)+",d["domain"]):
        dropped.append((name,d["domain"],d["country"])); continue
    names.add(name.lower()); doms.add(d["domain"])
    rows.append((name,d["domain"],c,d["provider"],d["token"],d["jobs"]))
print("rows",len(rows),"jobs",sum(r[5] for r in rows),"dropped",dropped,file=sys.stderr)
print("countries",len({r[2] for r in rows}),"providers",{p:sum(1 for r in rows if r[3]==p) for p in ("greenhouse","ashby","lever")},file=sys.stderr)
body="\n".join(f'  {{ name: {json.dumps(n)}, domain: "{dm}", country: "{c}", board: {{ provider: "{p}", token: "{t}" }} }},' for n,dm,c,p,t,_ in rows)
open(f"{FC}/seed-boards-body.ts","w").write(body+"\n")
json.dump({"rows":len(rows),"jobs":sum(r[5] for r in rows),"countries":len({r[2] for r in rows})},open(f"{FC}/seed-boards-stats.json","w"))
