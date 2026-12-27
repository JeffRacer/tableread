import test from "node:test";
import assert from "node:assert/strict";
import {analyze, clock, repeats, connections} from "../metrics.mjs";

const script = [
 ["Scene","INT. SHOP"], ["Narrator","A bell rings."], ["Jo","Take a seat."],
 ["Mo","Thanks."], ["Jo","Hello again."], ["Scene","EXT. STREET"],
 ["Mo","Please, take a SEAT!"], ["Jo","Yes."], ["Lee","Yes."],
 ["Scene","INT. HOME"], ["Lee","Yes."],
];
const cues = [1,2,3,4,6,7,8,10].map(i=>({i,row:[script[i][1],"voice",1,200]}));
const data = analyze(script,cues,cues.map(()=>2));

test("runtime and scene durations count reused audio per appearance with pauses",()=>{
  assert.equal(clock(data.seconds),"0:18");
  assert.ok(Math.abs(data.seconds-17.6)<.00001);
  assert.equal(data.measured,8);
  assert.equal(clock(data.scenes[0].seconds),"0:09");
  assert.equal(clock(3661.4),"1:01:01");
  assert.equal(clock(59.6),"1:00");
});

test("uncached lines use voice speed and respect export gap cap",()=>{
  const d=analyze(script,[{i:2,row:["three words here","voice",1.2,7200]}],[null]);
  assert.equal(d.seconds,7);
  assert.equal(d.scenes[0].missing,1);
  assert.equal(d.measured,0);
  assert.equal(d.action,3);
  assert.equal(d.scenes[0].dialogue,6);
});

test("dialogue distribution excludes narration, gaps, headings and notes",()=>{
  assert.equal(data.spoken,13);
  assert.equal(data.cast.length,3);
  assert.equal(data.cast[0].name,"Jo");
  assert.equal(data.cast[0].words,6);
  assert.equal(data.cast[0].seconds,6);
  assert.equal(data.cast[0].lines,3);
  assert.equal(data.scenes[2].action,0);
});

test("repeats count separate lines and keep jump targets",()=>{
  const all=repeats(data.lines);
  assert.deepEqual(all.map(x=>x.phrase),["take a seat"]);
  assert.deepEqual(all[0].hits.map(h=>h.i),[2,6]);
  assert.equal(repeats(data.lines,3,"Mo").length,0);
  assert.equal(repeats(data.lines,1)[0].hits.length,3);
  assert.deepEqual(repeats(analyze([["Jo","I know I know I know"]],[]).lines),[]);
});

test("shared scenes count once per partner and never include self",()=>{
  const partners=connections(data.cast[0]);
  assert.deepEqual(partners.map(p=>[p.name,p.scenes.map(s=>s.n)]),[["Mo",[1,2]],["Lee",[2]]]);
  assert.equal(connections(analyze([["Jo","Solo"]],[]).cast[0]).length,0);
});

test("silent scenes work without cues",()=>{
  const d=analyze([["Scene","INT. SHOP"],["Narrator","Quiet."]],[]);
  assert.equal(d.cast.length,0);
  assert.equal(d.seconds,0);
  assert.equal(d.scenes[0].action,1);
});
