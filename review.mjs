import {words} from "./metrics.mjs";

export const dialogue = k => !["Scene","Narrator"].includes(k);
const tally = list => {
  const counts = new Map();
  for (const w of list) counts.set(w,(counts.get(w)||0)+1);
  return counts;
};
const ranked = counts => [...counts].sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0]));
const common = new Set(words("i me my you your he him his she her they their we our us it its this that these those the a an in on and or but for to of with at as is are was were be been do did does have has had so if by from not all what how"));
export const fillers = ["just","really","actually","well","like","basically","literally","um","uh","you know","i mean","sort of","kind of"];
const escape = t => t.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
export const pattern = phrase => new RegExp("(?<![\\p{L}\\p{N}])("+escape(phrase.trim()).replace(/\s+/g,"\\s+")+")(?![\\p{L}\\p{N}])","giu");
export function vocabulary(lines) {
  const all=lines.flatMap(l=>l.tokens);
  const phrases=lines.flatMap(({tokens:t})=>[2,3].flatMap(n=>
    t.slice(n-1).map((_,i)=>t.slice(i,i+n).join(" "))));
  return {counts:tally(all),top:ranked(tally(all.filter(t=>!common.has(t)))),
    phrases:ranked(tally(phrases)).filter(([,n])=>n>=2),total:all.length};
}

function cosine(a,b) {
  let dot=0,aa=0,bb=0;
  for(const [k,v] of a){dot+=v*(b.get(k)||0);aa+=v*v;}
  for(const v of b.values()) bb+=v*v;
  return aa&&bb ? dot/Math.sqrt(aa*bb) : 0;
}
export function voices(lines) {
  const grouped=new Map();
  for(const line of lines){
    if(!grouped.has(line.name))grouped.set(line.name,[]);
    grouped.get(line.name).push(line);
  }
  const profiles=[...grouped].map(([name,rows])=>{
    const tokens=rows.flatMap(r=>r.tokens), n=rows.length;
    const features=[tokens.length/n,...[/\?/,/!/,/…|\.\.\./,/['’]/].map(rx=>rows.filter(r=>rx.test(r.text)).length/n)];
    return {name,rows,count:tokens.length,lex:tally(tokens),features};
  });
  const pairs=[];
  for(const [i,a] of profiles.entries())for(const b of profiles.slice(i+1)){
    const lexical=cosine(a.lex,b.lex);
    const style=1-a.features.reduce((sum,v,j)=>sum+Math.abs(v-b.features[j])/
      (j?1:Math.max(1,v,b.features[j])),0)/a.features.length;
    const score=Math.round((.75*lexical+.25*style)*100);
    const shared=ranked(a.lex).map(x=>x[0]).filter(t=>!common.has(t)&&b.lex.has(t)).slice(0,7);
    pairs.push({a,b,score,shared,lexical,style,small:Math.min(a.count,b.count)<50});
  }
  return pairs.sort((x,y)=>y.score-x.score);
}

export function speeches(lines){
  const list=[];
  for(const l of lines){
    const last=list.at(-1);
    if(last && last.end+1===l.i && last.name===l.name && last.n===l.n) {
      last.text+=" "+l.text; last.size+=l.tokens.length; last.end=l.i;
    } else list.push({...l,end:l.i,size:l.tokens.length});
  }
  return list.sort((a,b)=>b.size-a.size);
}
export function exposition(speech){
  const signals=speech.text.match(/\b(?:as you know|you remember|remember when|years? ago|back when|ever since|the reason|it all started|let me explain|in other words|what happened was|you see|in fact|in (?:19|20)\d\d)\b/gi)||[];
  const facts=speech.text.match(/\b\d{2,}\b/g)||[];
  const reasons=[];
  if(signals.length) reasons.push([...new Set(signals)].join(", "));
  if(facts.length>=2) reasons.push("multiple numbers or dates");
  if(speech.size>=80 && (speech.text.match(/[.!?]/g)||[]).length>=4)reasons.push("extended explanation");
  return (speech.size>=30 || signals.length>=2) ? reasons : [];
}
export function exchanges(lines,minimum){
  const found=[];
  let run=[];
  function flush(){ if(run.length>=minimum)found.push(run); }
  for(const l of lines){
    const prev=run.at(-1);
    const adjacent=prev && l.i===prev.i+1 && prev.n===l.n && prev.name!==l.name;
    if(!adjacent || (run.length>=2 && run.at(-2).name!==l.name)){
      flush();run=adjacent?[prev]:[];
    }
    run.push(l);
  }
  flush();return found;
}
export function addresses(lines, cast){
  const result=[];
  for(const target of cast){
    const name=target.name.replace(/ \(role\)$/,"");
    const rx=new RegExp("(?:^|[,!?;:.—]\\s*)"+escape(name)+"(?=\\s*[,!?;:.—]|$)","i");
    const groups=new Map();
    for(const l of lines)if(l.name!==target.name && rx.test(l.text)){
      if(!groups.has(l.name))groups.set(l.name,[]);
      groups.get(l.name).push(l);
    }
    for(const [speaker,hits] of groups)result.push({name,speaker,hits});
  }
  return result.sort((a,b)=>b.hits.length-a.hits.length);
}

export function paragraphs(script){
  let scene=0;
  return script.map(([name,text,note],i)=>{
    if(name==="Scene")scene++;
    return {i,name,text,note,n:scene||1};
  });
}
export function presence(rows,cast,sceneCount) {
  return cast.map(p=>{
    const rx=pattern(p.name.replace(/ \(role\)$/,""));
    const mentions=rows.filter(r=>r.name==="Narrator" && r.text.search(rx)>=0);
    const states=Array(sceneCount).fill(0);
    for(const r of mentions)states[r.n-1]=1;
    for(const s of p.scenes)states[s.n-1]=2;
    const gaps=[];
    let previous=0;
    states.forEach((value,i)=>{
      if(!value)return;
      if(previous && i>previous) gaps.push({from:previous+1,to:i,count:i-previous,returnAt:i+1});
      previous=i+1;
    });
    if(previous && previous<sceneCount)gaps.push({from:previous+1,to:sceneCount,count:sceneCount-previous});
    return {...p,states,mentions,gaps,introduced:mentions.some(m=>m.i<p.first)};
  });
}
export function acts(scenes,notes){
  const out=[];
  for(const s of scenes){
    if(!out.length || notes[s.n]?.act)out.push({start:s,seconds:0,words:0,missing:0});
    const a=out.at(-1);
    a.end=s;a.seconds+=s.seconds;a.words+=s.dialogue+s.action;a.missing+=s.missing;
  }
  return out;
}
export function shortRuns(scenes,limit){
  const runs=[];let group=[];
  for(const s of scenes){
    if(s.seconds>0 && s.seconds<limit){
      if(!group.length)runs.push(group);
      group.push(s);
    }else group=[];
  }
  return runs.filter(g=>g.length>=3);
}
export function stretches(rows){
  const runs=[];
  for(const r of rows){
    if(r.name==="Scene") continue;
    const type=dialogue(r.name)?"Dialogue":"Action";
    let last=runs.at(-1);
    if(!last || last.type!==type || last.n!==r.n){
      last={...r,type,size:0,end:r};runs.push(last);
    }
    last.size+=words(r.text).length;last.end=r;
  }
  return runs.sort((a,b)=>b.size-a.size);
}

// Approximate screenplay layout for files without a reliable printed page map.
export function openingEnd(rows) {
  let used=0, previous="";
  for(const r of rows){
    const speaking=dialogue(r.name);
    const width=speaking?35:60;
    let lines=1,col=0;
    for(const word of r.text.split(/\s+/)){
      if(col && col+word.length>width){lines++;col=0;}
      col+=word.length+1;
    }
    lines+=speaking?(r.name===previous?0:2)+(r.note?Math.ceil(r.note.length/25):0):1;
    if(used+lines>550)return Math.max(1,r.i);
    used+=lines;previous=r.name;
  }
  return rows.length;
}

export function heading(text){
  const clean=text.trim().toUpperCase().replace(/\s+/g," ");
  const tail=clean.match(/\s*[-–—]\s*((?:EARLY |LATE |NEXT |SAME )?(?:DAY|NIGHT|MORNING|AFTERNOON|EVENING|DAWN|DUSK|NOON|MIDNIGHT|SUNRISE|SUNSET|TWILIGHT|CONTINUOUS|LATER|MOMENTS LATER|SAME TIME|PRE-DAWN))\s*(?:\([^)]*\))?$/);
  const location=(tail?clean.slice(0,tail.index):clean).replace(/^(?:INT\.?\/EXT|EXT\.?\/INT|INT|EXT|I\/E)\b\.?\s*/,"").trim();
  return {time:tail?.[1]||"Unspecified",location};
}

function near(a,b){
  if(a===b)return true;
  if(Math.abs(a.length-b.length)>1||Math.min(a.length,b.length)<3)return false;
  let i=0;while(a[i]===b[i])i++;
  if(a.length===b.length)
    return a.slice(i+1)===b.slice(i+1) ||
      (a[i]===b[i+1] && a[i+1]===b[i] && a.slice(i+2)===b.slice(i+2));
  return a.length>b.length?a.slice(i+1)===b.slice(i):a.slice(i)===b.slice(i+1);
}
export function variants(items,locations=false){
  const normalized=items.map(v=>{
    let terms=words(v);
    if(locations) terms=terms.filter(t=>t!=="the").sort();
    return terms.join("");
  });
  const result=[];
  for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++)
    if(near(normalized[i],normalized[j]))result.push([items[i],items[j]]);
  return result;
}

export function timeline(scenes,notes){
  let lastDate, lastTimed;
  return scenes.map(s=>{
    const {date,time}=notes[s.n]||{};
    const warnings=[];
    if(date && lastDate && date<lastDate.date)warnings.push("Earlier date than scene "+lastDate.n);
    if(date) lastDate={date,n:s.n};
    if(time){
      const hour=Number(time.slice(0,2)), tod=heading(s.title).time;
      if(date && lastTimed?.date===date && time<lastTimed.time)warnings.push("Earlier time than scene "+lastTimed.n);
      if(date)lastTimed={date,time,n:s.n};
      if((/NIGHT$/.test(tod) && hour>=9 && hour<17) ||
        (/DAY$/.test(tod) && (hour<5||hour>=22)) ||
        (/MORNING$/.test(tod)&&hour>=13) || (/AFTERNOON$/.test(tod)&&hour<12))
        warnings.push("Check heading against entered time");
    }
    return {s,warnings};
  });
}
