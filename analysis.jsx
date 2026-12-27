import Review from "./review.jsx";
import React, {useState, useMemo, useEffect} from "react";
import {analyze, clock, connections, repeats} from "./metrics.mjs";

const pct = (a,b) => b ? Math.round(100*a/b)+"%" : "—";
const timed = item => (item.missing ? "≈ " : "") + clock(item.seconds);
const count = n => n.toLocaleString("en-US");
const balance = s => s.dialogue / (s.action + s.dialogue || 1);
const heat = s => s.action+s.dialogue === 0 ? "#a2b1bb" :
  ["#eaa469","#c9946d","#a09685","#77afa4","#9de7c4"][Math.round(balance(s)*4)];
const number = n => String(n).padStart(2,"0");

function Scenes({data, jump}) {
  const [limit,setLimit] = useState(3);
  const [sort,setSort] = useState(false);
  const [hover,setHover] = useState(0);
  const scenes = data.scenes, current = scenes[hover] || scenes[0];
  const ranked = [...scenes].sort((a,b) => b.seconds-a.seconds);
  const flagged = scenes.filter(s => s.seconds > limit*60).length;
  return <>
    <section>
      <div className="row">
        <h2 className="grow">Pacing heatmap</h2>
        <small className="legend">Action <i/> Dialogue</small>
      </div>
      <div className="tiles">
        {scenes.map((s,i) => <button key={s.i} style={{background:heat(s)}}
          onMouseEnter={()=>setHover(i)} onFocus={()=>setHover(i)} onClick={()=>jump(s.i)}
          aria-label={"Scene "+s.n+" · "+s.title+" · "+pct(s.dialogue,s.dialogue+s.action)+" dialogue"}>
          {number(s.n)}
        </button>)}
      </div>
      <div className="hint">{number(current.n)} · {current.title} · {current.dialogue} dialogue words · {current.action} action words</div>
      <small>Each tile is one scene in script order. Color shows the dialogue share of written words. Select a tile to open the scene.</small>
    </section>
    <section>
      <div className="row"><h2 className="grow">Scene duration</h2>
        <label>Flag over <select value={limit} onChange={e=>setLimit(+e.target.value)}>
          {[.5,1,2,3,4,5,7,10].map(x=><option key={x} value={x}>{x===.5?"30 sec":x+" min"}</option>)}
        </select></label>
        <button onClick={()=>setSort(!sort)} aria-pressed={sort}>{sort?"Script order":"Longest first"}</button>
      </div>
      <small>{flagged} of {scenes.length} above target · Bars compare runtime to the longest scene.</small>
      <div className="list">{(sort?ranked:scenes).map(s=>
        <button key={s.i} className="duration" onClick={()=>jump(s.i)}>
          <small>{number(s.n)}</small><span>{s.title}</span>
          <span className="track"><i style={{width:pct(s.seconds,ranked[0].seconds||1),background:heat(s)}}/></span>
          <b className={s.seconds>limit*60?"over":""}>{s.seconds>limit*60?"↑ ":""}{timed(s)}</b>
        </button>)}</div>
    </section>
  </>;
}

function Cast({data,jump}) {
  return <section>
    <h2>Dialogue distribution</h2>
    <small>Share of all dialogue words. Speech time excludes added pauses and narration. Select a character to visit their first line.</small>
    <div className="list">{data.cast.map(p=>
      <button className="character" key={p.name} onClick={()=>jump(p.first)}>
        <b>{p.name}</b><span className="track"><i style={{width:pct(p.words,data.spoken||1)}}/></span>
        <b>{pct(p.words,data.spoken)}</b>
        <small>{count(p.words)} words · {p.lines} {p.lines===1?"line":"lines"} · {p.scenes.length} {p.scenes.length===1?"scene":"scenes"}</small>
        <span>{timed(p)}</span>
      </button>)}</div>
  </section>;
}

function MatchedText({text,phrase}) {
  const parts = [...text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)];
  const wanted = phrase.split(" ");
  const first = parts.findIndex((_,i) => wanted.every((w,j) =>
    parts[i+j]?.[0].toLowerCase().replaceAll("’","'") === w));
  if(first < 0) return text;
  const start=parts[first].index, last=parts[first+wanted.length-1];
  const end=last.index+last[0].length;
  return <span>{text.slice(0,start)}<mark>{text.slice(start,end)}</mark>{text.slice(end)}</span>;
}

function Repeated({data,jump}) {
  const [size,setSize]=useState(3), [speaker,setSpeaker]=useState(""), [query,search]=useState("");
  const [max,show]=useState(25);
  const phrases=useMemo(()=>repeats(data.lines,size,speaker),[data.lines,size,speaker]);
  const filtered=phrases.filter(p=>p.phrase.includes(query.toLowerCase().replaceAll("’","'").trim()));
  return <section>
    <h2>Repeated dialogue</h2>
    <small>Matches ignore case and punctuation. Counts reflect distinct lines. Shorter phrases with the same matches are grouped under the longer phrase.</small>
    <div className="row tools">
      <select aria-label="Speaker" value={speaker} onChange={e=>setSpeaker(e.target.value)}>
        <option value="">All speakers</option>{data.cast.map(p=><option key={p.name}>{p.name}</option>)}
      </select>
      <select aria-label="Minimum words" value={size} onChange={e=>setSize(+e.target.value)}>
        {[1,2,3,4,5,6,7,8].map(n=><option key={n} value={n}>{n}+ words</option>)}
      </select>
      <input className="grow" type="search" aria-label="Search phrases" placeholder="Find a phrase" value={query} onChange={e=>search(e.target.value)}/>
    </div>
    <small>{filtered.length ? count(filtered.length)+" repeated phrases" : "No matches. Try fewer words or a different speaker."}</small>
    {filtered.slice(0,max).map(p=><details key={p.phrase}>
      <summary>“{p.phrase}” <b>× {p.hits.length}</b></summary>
      {p.hits.map(h=><button className="hit" key={h.i} onClick={()=>jump(h.i)}>
        <small>Scene {h.n} · {h.name}</small><MatchedText text={h.text} phrase={p.phrase}/></button>)}
    </details>)}
    {filtered.length>max && <button onClick={()=>show(max+25)}>Show more</button>}
  </section>;
}

function MapView({data,jump}) {
  const [center,focus]=useState(data.cast[0].name);
  const person=data.cast.find(p=>p.name===center);
  const links=connections(person), nodes=links.slice(0,8);
  const slots = [[430,200],[425,320],[260,365],[95,320],[90,200],[95,80],[260,35],[425,80]];
  const points=nodes.map((p,i)=>{
    const [x,y]=slots[Math.round(i*8/nodes.length)];
    return {...p,x,y};
  });
  const node=(name,x,y,main=false)=><g key={name} transform={"translate("+x+" "+y+")"}>
    <title>{name}</title>
    <rect x="-74" y="-19" rx="18" width="148" height="38" fill={main?"#ade3c5":"#24383b"} stroke="#68958c"/>
    <text y="5" textAnchor="middle" fill={main?"#13231b":"#edf0ee"} fontSize="15">{name.length>15?name.slice(0,14)+"…":name}</text>
  </g>;
  return <section>
    <div className="row"><h2 className="grow">Character interaction map</h2>
      <select aria-label="Focus character" value={center} onChange={e=>focus(e.target.value)}>
        {data.cast.map(p=><option key={p.name}>{p.name}</option>)}
      </select>
    </div>
    <small>Connections count scenes where both characters speak. Thicker lines mean more shared scenes. The map shows up to eight partners and the list includes everyone.</small>
    {!links.length ? <p>{center} has no shared speaking scenes.</p> :
      <div className="network">
        <svg viewBox="0 0 520 400" role="img" aria-label={center+" shares scenes with "+nodes.map(n=>n.name).join(", ")}>
          {points.map(p=><line key={p.name} x1="260" y1="200" x2={p.x} y2={p.y} stroke="#68958c" strokeWidth={1+7*p.scenes.length/links[0].scenes.length}/>)}
          {points.map(p=>node(p.name,p.x,p.y))}{node(center,260,200,true)}
        </svg>
        <div>{links.map(p=><div className="partner" key={p.name}>
          <div className="row"><button onClick={()=>focus(p.name)}>{p.name}</button>
          <small>{p.scenes.length} shared {p.scenes.length===1?"scene":"scenes"}</small></div>
          {p.scenes.map(s=><button className="jump" title={s.title} aria-label={p.name+" scene "+s.n} key={s.i} onClick={()=>jump(s.i)}>{number(s.n)}</button>)}
        </div>)}</div></div>}
  </section>;
}

const views=[Scenes,Cast,Repeated,MapView];
export default function Analysis({script,cues,api,jump,only,heads,tab,selectTab,book,save,saveError,marked}) {
  const [lengths,setLengths]=useState([]), [error,fail]=useState(false);
  useEffect(()=>{
    let stale=false,timer;
    const rows=cues.map(c=>c.row);
    async function refresh(){
      try {
        const values=await api("durations",{rows});
        if(stale)return;
        fail(false);
        setLengths(old=>old.length===values.length && old.every((v,i)=>v===values[i])?old:values);
        if(!values.includes(null))return;
      } catch { if(stale)return; fail(true); }
      timer=setTimeout(refresh,5000);
    }
    refresh();
    return ()=>{stale=true;clearTimeout(timer)};
  },[cues]);
  const data=useMemo(()=>analyze(script,cues,lengths),[script,cues,lengths]);
  const View=views[tab], partial=data.measured!==data.total;
  return <div className="analysis">
    <div className="metrics">
      <div><small>{partial?"Estimated runtime":"Table read runtime"}</small><b>{clock(data.seconds)}</b></div>
      <div><small>Scenes</small><b>{data.scenes.length}</b></div>
      <div><small>Speaking roles</small><b>{data.cast.length}</b></div>
      <div><small>Dialogue words</small><b>{count(data.spoken)}</b></div>
      <div><small>Dialogue share</small><b>{pct(data.spoken,data.spoken+data.action)}</b></div>
    </div>
    <p className="source">{only?"Dialogue only":heads?"Dialogue, action and headings":"Dialogue and action"} · {data.measured} / {data.total} clips measured · Includes export pauses.
      {partial && " ≈ marks estimates using 150 words/min adjusted for voice speed."}
      {error && " Audio timing unavailable. Retrying…"}
    </p>
    <nav aria-label="Analysis sections">{["Pacing & scenes","Dialogue","Repeated phrases","Interactions","Dialogue review","Story structure","Continuity"].map((name,i)=>
      <button key={name} aria-pressed={i===tab} className={tab===i?"active":""} onClick={()=>selectTab(i)}>{name}</button>)}</nav>
    {tab>=4 ? <>
      <p className="review-status">{saveError ? "Storage unavailable. Changes last only until you close or reload this draft." : "Review notes save in this browser for this draft."} Automated flags are suggestions to check.</p>
      <Review group={tab-4} {...{data,script,cues,lengths,jump,book,save,marked}}/>
    </> : tab && !data.cast.length ? <section>No speaking characters found.</section> : <View data={data} jump={jump}/>}
  </div>;
}
