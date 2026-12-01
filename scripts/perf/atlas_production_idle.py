import sqlite3,json
from datetime import datetime
c=sqlite3.connect('file:db/atlas-studio.db?mode=ro',uri=True)
P=lambda s: datetime.fromisoformat(s.replace('Z','+00:00')).timestamp()
names={r[0]:r[1].replace(chr(92),"/").split("/")[-1][:28] for r in c.execute("select id, workspace_folder_path from ai_studio_runs")}
jobs=c.execute("select run_id,status,error_code,created_at,updated_at from ai_studio_async_jobs order by created_at").fetchall()
for run,n in names.items():
  js=[(P(a),P(b),s,e) for r,s,e,a,b in jobs if r==run]
  t0=js[0][0]; t1=max(b for _,b,_,_ in js)
  u=0;cur=None;gaps=[]
  for a,b,s,e in sorted(js):
    if cur is None or a>cur[1]:
      if cur: u+=cur[1]-cur[0]; gaps.append((a-cur[1],e))
      cur=[a,b]
    else: cur[1]=max(cur[1],b)
  u+=cur[1]-cur[0]
  big=sorted(gaps,reverse=True)[:5]
  busy_err={}
  for i,(a,b,s,e) in enumerate(sorted(js)):
    if e=='FLOW_SESSION_BUSY':
      nxt=[x for x in sorted(js) if x[0]>b]
      if nxt: busy_err.setdefault('wait',[]).append(nxt[0][0]-b)
  w=busy_err.get('wait',[])
  print(f"{n:28s} janela {(t1-t0)/60:5.0f}m | com job ativo {u/60:5.0f}m | sem job {(t1-t0-u)/60:5.0f}m | maiores pausas(min) {[round(g/60,1) for g,_ in big]} | apos BUSY: n={len(w)} espera soma {sum(w)/60:.0f}m")