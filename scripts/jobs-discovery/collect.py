import json, sys, time, urllib.parse, urllib.request, os
OUT=os.path.join(os.environ.get("DISCOVERY_DIR",os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","..",".discovery")),"wd")
H={"Authorization":"Bearer proxy-injected","Content-Type":"application/json"}
def scrape(url):
    body=json.dumps({"url":url,"formats":["rawHtml"],"timeout":120000}).encode()
    req=urllib.request.Request("https://api.firecrawl.dev/v2/scrape",data=body,headers=H)
    with urllib.request.urlopen(req,timeout=170) as r: d=json.load(r)
    if not d.get("success"): raise RuntimeError(d.get("error"))
    return json.loads(d["data"]["rawHtml"])
# classes: public company, business, enterprise; employee bands to keep each query small
CLASSES={"pub":"Q891723","biz":"Q4830453","ent":"Q6881511","co":"Q783794","priv":"Q1589009","corp":"Q167037","soft":"Q1058914","tech":"Q18388277","bank":"Q22687","air":"Q46970"}
BANDS=[(100000,10**9),(30000,100000),(10000,30000),(5000,10000),(2000,5000),(1000,2000),(500,1000),(200,500)]
for cname,cq in CLASSES.items():
  for lo,hi in BANDS:
    off=0
    while True:
      fn=f"{OUT}/{cname}-{lo}-{off}.json"
      if os.path.exists(fn):
        n=len(json.load(open(fn))["results"]["bindings"])
      else:
        q=(f'SELECT ?c ?cLabel ?site ?countryLabel ?emp WHERE {{ ?c wdt:P31 wd:{cq}; wdt:P1128 ?emp; wdt:P856 ?site. '
           f'OPTIONAL {{ ?c wdt:P17 ?country. }} FILTER(?emp >= {lo} && ?emp < {hi}) '
           f'SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }} }} ORDER BY ?c LIMIT 3000 OFFSET {off}')
        url="https://query.wikidata.org/sparql?format=json&query="+urllib.parse.quote(q)
        d=None
        for a in range(4):
          try:
            d=scrape(url); break
          except Exception as e:
            print("retry",cname,lo,off,str(e)[:80],flush=True); time.sleep(20*(a+1))
        if d is None: print("FAIL",cname,lo,off,flush=True); break
        time.sleep(4)
        json.dump(d,open(fn,"w")); n=len(d["results"]["bindings"])
      print(cname,lo,off,n,flush=True)
      if n<3000: break
      off+=3000
