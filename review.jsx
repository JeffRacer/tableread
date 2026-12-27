import React,{useState,useMemo} from "react";
import {analyze,clock,words} from "./metrics.mjs";
import * as R from "./review.mjs";

const sections=[
 ["Voice similarity","Long speeches","Filler words","Vocabulary","Dialogue rhythm","Exposition","Parentheticals","Name overuse"],
 ["Presence","Act breakdown","Beat tracker","Tension curve","Scene purpose","Short scenes","Visual balance","Opening ten pages"],
 ["Character names","Locations","Time of day","Introductions","Absences","Props","Setups & payoffs","Story timeline"]
];
const pct=(a,b)=>b?Math.round(a*100/b)+"%":"—";
const duration=s=>(s.missing?"≈ ":"")+clock(s.seconds);
const beats=["Inciting incident","Turning point","Midpoint","Climax","Resolution","Other"];
const purposes=["Setup","Exposition","Conflict","Revelation","Decision","Transition","Character","Resolution","Other"];
function Empty({children}){return <p className="quiet">{children||"No matches at this setting."}</p>}
function Highlight({text,term}){
  return !term?text:text.split(R.pattern(term)).map((part,i)=>i%2?<mark key={i}>{part}</mark>:part);
}
function Hits({items,jump,term,notes=false}){
  const [max,more]=useState(12);
  return <>{items.slice(0,max).map(r=><button key={r.i} className="hit" onClick={()=>jump(r.i)}>
    <small>Scene {r.n} · {r.name}{notes && r.note?" · "+r.note:""}</small>
    <span><Highlight text={r.text} term={term}/></span>
  </button>)}
  {items.length>max && <button onClick={()=>more(max+25)}>Show more ({items.length-max} left)</button>}</>;
}
function Range({title,value,set,min=1,max=10,step=1,unit=""}){
  return <label className="threshold">{title} <input type="range" aria-label={title} min={min} max={max} step={step}
    value={value} onChange={e=>set(+e.target.value)}/> <b>{value}{unit}</b></label>;
}
function SceneSelect({scenes,value,onChange,label="Scene",blank}){
  return <select aria-label={label} value={value||""} onChange={e=>onChange(+e.target.value)}>
    {blank && <option value="">{blank}</option>}
    {scenes.map(s=><option key={s.n} value={s.n}>{s.n}. {s.title}</option>)}</select>;
}
function SceneLink({s,jump,children}){
  return <button className="linkscene" title={s.title} onClick={()=>jump(s.i)}>{children||s.n}</button>;
}
function Speaker({cast,value,set,all}){
  return <label>Character <select aria-label="Character" value={value} onChange={e=>set(e.target.value)}>
    {all && <option value="">All characters</option>}
    {cast.map(p=><option key={p.name}>{p.name}</option>)}</select></label>;
}
function Group({title,hits,jump,term,notes}){
  return <details><summary>{title} <b> · {hits.length} {hits.length===1?"line":"lines"}</b></summary>
    <Hits items={hits} jump={jump} term={term} notes={notes}/></details>;
}

function Language({idx,data,rows,jump}){
  const {cast,lines}=data;
  const [threshold,set]=useState([65,60,3,1,6,1,30,3][idx]);
  const [who,choose]=useState(idx===3?cast[0]?.name:"");
  const [custom,edit]=useState("");
  const [showShort,include]=useState(false);
  const [max,more]=useState(40);
  const selected=who?lines.filter(l=>l.name===who):lines;
  const pairs=useMemo(()=>idx===0?R.voices(lines):[],[idx,lines]);
  if(!cast.length)return <Empty>No speaking roles found.</Empty>;
  const speaker=<Speaker cast={cast} value={who} set={choose} all={idx!==3}/>;
  const range=(title,max=10,min=1,step=1,unit="")=><Range {...{title,max,min,step,unit,set}} value={threshold}/>;
  if(idx===0){
    const results=pairs.filter(p=>p.score>=threshold && (!p.small||showShort) && (!who||p.a.name===who||p.b.name===who));
    return <>
      <p>Compare written voices. Word-frequency overlap contributes 75% and sentence habits 25% (line length, questions, exclamations, ellipses and apostrophes). Shared subject matter can inflate similarity.</p>
      <div className="row">{speaker}{range("Minimum similarity",100,0,5,"%")}</div>
      <label><input type="checkbox" checked={showShort} onChange={e=>include(e.target.checked)}/> Include samples under 50 words</label>
      {!results.length && <Empty>No pairs match. Try including short samples or lowering the threshold.</Empty>}
      {results.slice(0,max).map(p=><details key={JSON.stringify([p.a.name,p.b.name])}>
        <summary>{p.a.name} + {p.b.name} <b> · {p.score}%</b>{p.small?" · Small sample":""}</summary>
        <p>Vocabulary {pct(p.lexical,1)} · Speech patterns {pct(p.style,1)} · Shared terms {p.shared.join(", ")||"—"}</p>
        <div className="twins">{[p.a,p.b].map(x=><div key={x.name}><b>{x.name}</b>
          <p>{x.count} words · {x.features[0].toFixed(1)} words/line · {pct(x.features[1],1)} questions</p>
          <Hits jump={jump} items={x.rows.slice(0,3)}/></div>)}</div>
      </details>)}
      {results.length>max && <button onClick={()=>more(max+40)}>More pairs</button>}
    </>;
  }
  if(idx===1||idx===5){
    const expo=idx===5;
    const results=R.speeches(selected).filter(s=>expo?R.exposition(s).length:s.size>=threshold);
    return <><p>{expo?"Possible explanations of 30+ words with backstory cues or dates, speeches with several cues, and long multi-sentence speeches. Check what the listener already knows.":"Contiguous dialogue from one character counts as a single speech. Longest first."}</p>
      <div className="row">{speaker}{!expo && range("Minimum words",200,5,5)}</div>
      {!results.length && <Empty/>}
      {results.map(s=><button className="hit" key={s.i} onClick={()=>jump(s.i)}>
        <small>{s.name} · Scene {s.n} · {s.size} words {expo?" · "+R.exposition(s).join(" / "):""}</small>{s.text}
      </button>)}</>;
  }
  if(idx===2||idx===3){
    const v=R.vocabulary(selected);
    const terms=idx===2?[...new Set([...R.fillers,...custom.toLowerCase().split(",").map(x=>x.trim()).filter(Boolean)])]
      : [...v.top.slice(0,20),...v.phrases.slice(0,15)].map(([t])=>t);
    const hits=terms.map(term=>{
      let count=0;const matches=selected.filter(l=>{
        const n=(l.text.match(R.pattern(term))||[]).length; count+=n;return n;
      });
      return {term,count,matches};
    }).filter(t=>t.count>=threshold).sort((a,b)=>b.count-a.count);
    return <><div className="row tools">{speaker}{idx===2 && range("Minimum uses",20)}</div>
      {idx===2?<><p>Common fillers may be intentional. Expand a word to see each line and judge it in context.</p>
        <input type="text" value={custom} onChange={e=>edit(e.target.value)} aria-label="More fillers" placeholder="Add comma-separated terms"/></>:
        <p>{v.total} words · {v.counts.size} distinct. Up to 20 frequent content words and 15 repeated two- or three-word phrases.</p>}
      {!hits.length && <Empty/>}
      {hits.map(t=><Group key={t.term} title={t.term+" · "+t.count+" uses · "+pct(t.count,v.total)+" of words by occurrence"} hits={t.matches} jump={jump} term={t.term}/>)}
    </>;
  }
  if(idx===4){
    const runs=R.exchanges(lines,threshold);
    return <><p>Unbroken exchanges alternating between two speakers. Check whether the cadence serves the scene.</p>
      {range("Minimum turns",20,4)}
      {!runs.length && <Empty/>}
      {runs.map(g=><Group key={g[0].i} title={"Scene "+g[0].n+" · "+g[0].name+" ↔ "+g[1].name+" · "+(g.reduce((a,l)=>a+l.tokens.length,0)/g.length).toFixed(1)+" words/turn"} hits={g} jump={jump}/>)}
    </>;
  }
  if(idx===6){
    const groups=cast.map(p=>({...p,hits:lines.filter(l=>l.name===p.name && rows[l.i].note).map(l=>rows[l.i])}))
      .filter(p=>p.hits.length && p.hits.length*100/p.lines>=threshold);
    return <><p>Share of dialogue paragraphs with an attached parenthetical, including beats. Check small samples individually.</p>
      {range("Minimum share",100,0,5,"%")}
      {!groups.length && <Empty/>}
      {groups.map(p=><Group key={p.name} title={p.name+" · "+pct(p.hits.length,p.lines)+" of "+p.lines} hits={p.hits} notes jump={jump}/>)}
    </>;
  }
  const mentions=R.addresses(selected,cast).filter(g=>g.hits.length>=threshold);
  return <><p>Looks for other characters’ names set apart by punctuation, such as “Wait, Leo.” Counts distinct lines per speaker and addressee.</p>
    <div className="row">{speaker}{range("Minimum lines",15)}</div>
    {!mentions.length && <Empty/>}
    {mentions.map(g=><Group key={JSON.stringify([g.speaker,g.name])} title={g.speaker+" → "+g.name} hits={g.hits} term={g.name} jump={jump}/>)}
  </>;
}

function Presence({people,data,jump}){
  const [who,choose]=useState("");
  const [peek,setPeek]=useState("");
  return <>
    <p>Each column is a scene. Mint means dialogue, amber means an exact name mention in action, and dark means neither. Mentions can refer to someone off screen.</p>
    <Speaker cast={data.cast} value={who} set={choose} all/>
    <p aria-live="polite">{peek||"Hover or focus a cell for the scene heading. Select it to read."}</p>
    <div className="scrollgrid">
      {people.filter(p=>!who||who===p.name).map(p=><div className="presence" key={p.name}>
        <b>{p.name}</b>{p.states.map((v,i)=>{
          const s=data.scenes[i],label=p.name+" · "+s.n+". "+s.title+" · "+["No evidence","Action mention","Speaks"][v];
          return <button className={"state"+v} key={s.n} title={label} aria-label={label}
            onMouseEnter={()=>setPeek(label)} onFocus={()=>setPeek(label)}
            onClick={()=>jump(s.i)}>{s.n}</button>;
        })}
      </div>)}
    </div>
    {!people.length && <Empty>No speaking roles found.</Empty>}
  </>;
}
function Opening({script,rows,cues,lengths,jump,book,save,marked}){
  const approx=R.openingEnd(rows);
  const end=book.opening||marked||approx;
  const d=analyze(script.slice(0,end),cues.filter(c=>c.i<end),lengths);
  const longest=R.speeches(d.lines)[0],first=d.lines[0];
  const lead=d.cast[0];
  return <>
    <p>{book.opening?"Manual cutoff":marked?"Cutoff from the FDX page 11 marker":"Estimated cutoff using 55 formatted lines per page"} · {end===script.length?"Entire draft included.":"Ends in scene "+d.scenes.length+"."} Check the last paragraph against your formatted script. The title page is excluded.</p>
    <label>Last paragraph on page 10
      <select value={book.opening||""} aria-label="Opening cutoff" onChange={e=>save({opening:+e.target.value})}>
        <option value="">Automatic · through paragraph {marked||approx}</option>
        {rows.map(r=><option key={r.i} value={r.i+1}>{r.i+1}. S{r.n} · {r.text.slice(0,65)}</option>)}
      </select>
    </label>
    <div className="ministats">
      <span>{d.scenes.length} scenes</span><span>{d.cast.length} speaking roles</span>
      <span>{d.measured<d.total?"≈ ":""}{clock(d.seconds)} read</span>
      <span>{d.spoken} dialogue words</span><span>{d.action} action words</span>
      <span>{pct(d.spoken,d.spoken+d.action)} dialogue</span>
    </div>
    {lead && <p>Most dialogue · {lead.name} ({pct(lead.words,d.spoken)} of dialogue words)</p>}
    {first && <Group title="First dialogue" hits={[first]} jump={jump}/>}
    {longest && <Group title={"Longest speech · "+longest.size+" words"} hits={[longest]} jump={jump}/>}
    <h4>Scenes in the opening</h4>
    {d.scenes.map(s=><button className="hit" key={s.n} onClick={()=>jump(s.i)}>
      <small>{s.n} · {duration(s)} · {[...s.cast].join(", ")||"No dialogue"}</small>{s.title}</button>)}
    <h4>Last included paragraph</h4><Hits items={[rows[end-1]]} jump={jump}/>
  </>;
}

function Planner({idx,data,jump,book,update,selected,setSelected}){
  const {scenes}=data, notes=book.notes||{};
  const s=scenes[selected-1]||scenes[0],current=notes[s.n]||{};
  const field=idx===2?"beat":"purpose";
  const choices=idx===2?beats:purposes;
  if(idx===1){
    const groups=R.acts(scenes,notes);
    return <>
      <p>Act 1 starts at scene 1. Check each scene that starts a new act. Times follow the current reading options.</p>
      {groups.map((g,i)=><div key={g.start.n} className="act">
        <b>Act {i+1} · {g.start.n}–{g.end.n}</b>
        <div className="track"><i style={{width:pct(g.seconds,data.seconds||1)}}/></div>
        <small>{duration(g)} · {pct(g.seconds,data.seconds)} · {g.words} words</small>
      </div>)}
      <h4>Act starts</h4>
      <div className="reviewlist">{scenes.map(sc=><div key={sc.n} className="reviewline">
        <label><input type="checkbox" aria-label={"Start act at scene "+sc.n} checked={sc.n===1||!!notes[sc.n]?.act}
          disabled={sc.n===1} onChange={e=>update(sc.n,{act:e.target.checked})}/> {sc.n}. {sc.title}</label>
        <SceneLink s={sc} jump={jump}>Read</SceneLink>
      </div>)}</div>
    </>;
  }
  const selector=<div className="row tools"><SceneSelect scenes={scenes} value={s.n} onChange={setSelected} label="Edit scene"/>
    <button aria-label="Previous scene" disabled={s.n===1} onClick={()=>setSelected(s.n-1)}>←</button>
    <button aria-label="Next scene" disabled={s.n===scenes.length} onClick={()=>setSelected(s.n+1)}>→</button>
    <SceneLink s={s} jump={jump}>Read</SceneLink></div>;
  if(idx===3){
    const x=n=>scenes.length===1?450:30+(n-1)*840/(scenes.length-1);
    const y=n=>210-(n-1)*20;
    const rated=scenes.filter(sc=>notes[sc.n]?.tension);
    return <>
      <p>Rate each scene from 1 (calm) to 10 (peak). The line connects your ratings. Unrated scenes have no point.</p>
      <div className="curve"><svg viewBox="0 0 900 245" role="img" aria-label="Scene tension ratings">
        {[1,4,7,10].map(n=><g key={n}><line x1="30" x2="875" y1={y(n)} y2={y(n)} stroke="#36454c"/>
          <text x="4" y={y(n)+5}>{n}</text></g>)}
        <line x1={x(s.n)} x2={x(s.n)} y1="20" y2="214" stroke="#efb57d" strokeDasharray="4 4"/>
        <polyline points={rated.map(sc=>x(sc.n)+","+y(notes[sc.n].tension)).join(" ")} fill="none" stroke="#ade3c5" strokeWidth="3"/>
        {rated.map(sc=><circle key={sc.n} cx={x(sc.n)} cy={y(notes[sc.n].tension)} r="6" fill={sc.n===s.n?"#efb57d":"#ade3c5"}
          onClick={()=>setSelected(sc.n)}><title>Scene {sc.n} · {notes[sc.n].tension}/10</title></circle>)}
        <text x="25" y="238">Scene 1</text><text x="875" y="238" textAnchor="end">Scene {scenes.length}</text>
      </svg></div>
      <small>{rated.length} / {scenes.length} rated</small>
      {selector}
      <div className="row">{Array.from({length:10},(_,i)=><button key={i} aria-label={"Tension "+(i+1)}
        className={current.tension===i+1?"active":""} onClick={()=>update(s.n,{tension:i+1})}>{i+1}</button>)}
        <button onClick={()=>update(s.n,{tension:0})}>Clear rating</button></div>
    </>;
  }
  const tagged=scenes.filter(sc=>notes[sc.n]?.[field]?.length);
  return <>
    <p>{idx===2?"Tag the story changes that happen in this scene.":"What does this scene accomplish?"} Choose any combination and add your own note.</p>
    {selector}
    <div className="row">{choices.map(choice=>{
      const values=current[field]||[], on=values.includes(choice);
      return <button key={choice} aria-pressed={on} className={on?"active":""}
        onClick={()=>update(s.n,{[field]:on?values.filter(x=>x!==choice):[...values,choice]})}>{choice}</button>;
    })}</div>
    <textarea aria-label={field+" note"} value={current[field+"Note"]||""} maxLength={1000} placeholder="Optional note"
      onChange={e=>update(s.n,{[field+"Note"]:e.target.value})}/>
    <h4>{tagged.length} / {scenes.length} scenes tagged</h4>
    {scenes.filter(sc=>notes[sc.n]?.[field]?.length||notes[sc.n]?.[field+"Note"]).map(sc=>
      <button className="hit" key={sc.n} onClick={()=>setSelected(sc.n)}><small>{sc.n}. {sc.title}</small>
        {(notes[sc.n][field]||[]).join(" · ")} {notes[sc.n][field+"Note"]}</button>)}
  </>;
}
function Structure(props){
  const {idx,rows,data,jump}=props;
  const [min,set]=useState(idx===5?30:120);
  if(idx===0)return <Presence {...props}/>;
  if(idx<=4)return <Planner {...props}/>;
  if(idx===7)return <Opening {...props}/>;
  if(idx===5){
    const runs=R.shortRuns(data.scenes,min);
    return <>
      <p>Three or more adjacent scenes below the selected table read duration. Scenes with no active cues break the run.</p>
      <Range title="Shorter than" value={min} set={set} min={5} max={120} step={5} unit=" sec"/>
      {!runs.length && <Empty/>}
      {runs.map(g=><div key={g[0].n}><h4>{g.length} short scenes · {g[0].n}–{g.at(-1).n}</h4>
        {g.map(s=><SceneLink key={s.n} s={s} jump={jump}>{s.n} · {duration(s)}</SceneLink>)}</div>)}
    </>;
  }
  const runs=R.stretches(rows).filter(r=>r.size>=min);
  return <>
    <p>Uninterrupted action without dialogue or dialogue without action, measured within each scene. Longer stretches may be intentional.</p>
    <Range title="Minimum words" value={min} set={set} min={10} max={400} step={10}/>
    {!runs.length && <Empty/>}
    {runs.map(r=><button className="hit" key={r.i} onClick={()=>jump(r.i)}>
      <small>Scene {r.n} · {r.type} only · {r.size} words · {r.end.i-r.i+1} paragraphs</small>
      {r.text.slice(0,190)}{r.text.length>190?"…":""}
    </button>)}
  </>;
}

function Trackers({idx,book,save,data,rows,jump}){
  const [entry,type]=useState(""), [start,setStart]=useState(1);
  const props=book.props||[], setups=book.setups||[], label=entry.trim();
  const add=e=>{
    e.preventDefault();
    if(!label)return;
    if(idx===5){
      if(!props.some(p=>p.toLowerCase()===label.toLowerCase()))save({props:[...props,label]});
    }else save({setups:[...setups,{label,start,end:0}]});
    type("");
  };
  if(idx===5)return <>
    <p>Track an object by its exact name in action and dialogue. Add alternate spellings separately. Mentions do not establish ownership or position.</p>
    <form onSubmit={add} className="row tools"><input className="grow" aria-label="Prop name" value={entry} maxLength={100} placeholder="e.g. paper crown" onChange={e=>type(e.target.value)}/>
      <button className="active" disabled={!label}>Track prop</button></form>
    {props.map(p=>{
      const rx=R.pattern(p);
      const hits=rows.filter(r=>r.name!=="Scene" && r.text.search(rx)>=0);
      return <div key={p} className="tracker"><div className="row">
        <b className="grow">{p}</b><small>{hits.length} lines · {new Set(hits.map(r=>r.n)).size} scenes</small>
        <button onClick={()=>save({props:props.filter(x=>x!==p)})}>Remove</button></div>
        {!hits.length && <Empty>No mentions found.</Empty>}
        <Hits items={hits} term={p} jump={jump}/></div>;
    })}
  </>;
  return <>
    <p>Record what the audience learns or expects. Select a payoff scene when the story delivers it.</p>
    <form onSubmit={add} className="row tools">
      <input className="grow" aria-label="Setup description" placeholder="What is set up?" maxLength={250} value={entry} onChange={e=>type(e.target.value)}/>
      <SceneSelect scenes={data.scenes} label="Setup scene" value={start} onChange={setStart}/>
      <button disabled={!label} className="active">Add setup</button>
    </form>
    <h4>{setups.filter(t=>!t.end).length} unresolved · {setups.length} total</h4>
    {setups.map((item,i)=><div key={i} className="tracker">
      <div className="row"><b className="grow">{item.label}</b>
        <button onClick={()=>{if(window.confirm("Remove this setup and its payoff link?"))save({setups:setups.filter((_,j)=>i!==j)})}}>Remove</button></div>
      <div className="row">
        <SceneLink s={data.scenes[item.start-1]} jump={jump}>Setup · {item.start}</SceneLink>
        <label>Payoff <SceneSelect scenes={data.scenes} label={"Payoff "+(i+1)} blank="Unresolved" value={item.end}
          onChange={end=>save({setups:setups.map((v,j)=>i===j?{...v,end}:v)})}/></label>
        {!!item.end && <SceneLink s={data.scenes[item.end-1]} jump={jump}>Read payoff</SceneLink>}
      </div>
      {item.end>0 && item.end<item.start && <small className="over">Payoff precedes setup in script order.</small>}
    </div>)}
  </>;
}
function Continuity(props){
  const {idx,data,people,rows,jump,book,update}=props;
  const [gap,setGap]=useState(5), [filter,setFilter]=useState("");
  const headings=data.scenes.map(s=>({...s,...R.heading(s.title)}));
  if(idx===0||idx===1){
    const location=idx===1;
    const names=location?[...new Set(headings.map(h=>h.location).filter(Boolean))]:people.map(p=>p.name);
    const pairs=R.variants(names,location);
    function examples(name){
      return location?headings.filter(h=>h.location===name).map(s=>rows[s.i]):data.lines.filter(l=>l.name===name);
    }
    return <>
      <p>{location?"Compares heading locations after removing interior/exterior and recognized time suffixes. Checks word order, punctuation, spacing and small spelling changes.":"Checks speaker names for one-letter changes, transpositions and spacing variations. Similar names can still be separate people."}</p>
      <h4>{pairs.length} possible inconsistencies</h4>
      {!pairs.length&&<Empty>No close variants detected.</Empty>}
      {pairs.map(([a,b])=><div key={JSON.stringify([a,b])} className="twins tracker">
        {[a,b].map(n=><Group key={n} title={n} hits={examples(n)} jump={jump}/>)}</div>)}
      <h4>All {location?"locations":"speakers"} · {names.length}</h4>
      {names.sort().map(n=><Group key={n} title={n} hits={examples(n)} jump={jump}/>)}
    </>;
  }
  if(idx===2)return <>
    <p>Heading suffixes in script order. A relative cue such as “Later” is shown as written. Unrecognized times are marked Unspecified.</p>
    <select aria-label="Time of day" value={filter} onChange={e=>setFilter(e.target.value)}>
      <option value="">All times of day</option>
      {[...new Set(headings.map(h=>h.time))].map(t=><option key={t}>{t}</option>)}
    </select>
    <div className="daystrip">{headings.map(h=><button key={h.n} className={/NIGHT|DUSK|EVENING/.test(h.time)?"darktime":/DAY|MORNING|NOON|DAWN/.test(h.time)?"sun":""}
      title={h.title} onClick={()=>jump(h.i)}>{h.n} · {h.time}</button>)}</div>
    {headings.filter(h=>!filter||h.time===filter).map(h=><button className="hit" key={h.n} onClick={()=>jump(h.i)}>
      <small>Scene {h.n} · {h.n>1?headings[h.n-2].time+" → ":""}{h.time}</small>{h.title}</button>)}
  </>;
  if(idx===3){
    const flags=people.filter(p=>!p.introduced);
    return <>
      <p>Speakers without a prior exact name mention in action. Off-screen voices, nicknames and deliberate reveals may be fine.</p>
      <h4>{flags.length} to check · {people.length} speaking roles</h4>
      {flags.map(p=><button key={p.name} className="hit" onClick={()=>jump(p.first)}>
        <small>{p.name} · First dialogue in scene {p.scenes[0].n} · {p.mentions.length?"First action mention in scene "+p.mentions[0].n:"No action mention"}</small>
        {rows[p.first].text}</button>)}
    </>;
  }
  if(idx===4){
    const results=people.flatMap(p=>p.gaps.map(g=>({...g,name:p.name}))).filter(g=>g.count>=gap).sort((a,b)=>b.count-a.count);
    return <>
      <p>Consecutive scenes after a character appears with no dialogue or exact action mention, including gaps through the ending.</p>
      <Range title="Minimum absent scenes" min={1} max={Math.max(5,data.scenes.length)} value={gap} set={setGap}/>
      {!results.length && <Empty/>}
      {results.map(g=><div key={g.name+g.from} className="reviewline">
        <b>{g.name} · {g.count} absent</b><small>Scenes {g.from}–{g.to}</small>
        <SceneLink s={data.scenes[g.from-2]} jump={jump}>Before gap</SceneLink>
        {g.returnAt?<SceneLink s={data.scenes[g.returnAt-1]} jump={jump}>Return · {g.returnAt}</SceneLink>:<small>Through ending</small>}
      </div>)}
    </>;
  }
  if(idx===5||idx===6)return <Trackers {...props}/>;
  const dated=R.timeline(data.scenes,book.notes||{});
  return <>
    <p>Set story dates and local times. Check backwards dates, backwards times on the same date and obvious conflicts with headings. A flashback can be intentional.</p>
    <h4>{dated.filter(d=>d.warnings.length).length} scenes to check</h4>
    {dated.map(({s,warnings})=><div className="reviewline" key={s.n}>
      <button className="grow" onClick={()=>jump(s.i)}>{s.n}. {s.title}</button>
      {["date","time"].map(key=><label key={key}>{key==="date"?"Date":"Time"} <input type={key} value={book.notes?.[s.n]?.[key]||""}
        aria-label={key+" scene "+s.n} onChange={e=>update(s.n,{[key]:e.target.value})}/></label>)}
      {!!warnings.length && <small className="over wide">{warnings.join(" · ")}</small>}
    </div>)}
  </>;
}

const panels=[Language,Structure,Continuity];
export default function Review({group,script,data,book,save,jump,...rest}){
  const idx=book.panels?.[group]||0;
  const rows=useMemo(()=>R.paragraphs(script),[script]);
  const people=useMemo(()=>group===0?[]:R.presence(rows,data.cast,data.scenes.length),[rows,group,data]);
  function update(n,patch){
    const notes=book.notes||{};
    save({notes:{...notes,[n]:{...notes[n],...patch}}});
  }
  const Panel=panels[group];
  return <section className="review">
    <div className="subnav">{sections[group].map((name,i)=>
      <button key={name} className={idx===i?"selected":""} aria-pressed={idx===i}
        onClick={()=>save({panels:{...book.panels,[group]:i}})}>{name}</button>)}</div>
    <h2>{sections[group][idx]}</h2>
    <Panel key={group+"-"+idx} {...{idx,script,data,rows,people,jump,book,save,update,...rest}}
      selected={book.selected||1} setSelected={selected=>save({selected})}/>
  </section>;
}
