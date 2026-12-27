import test from "node:test";
import assert from "node:assert/strict";
import {analyze} from "../metrics.mjs";
import * as R from "../review.mjs";

const script=[
 ["Scene","INT. HOUSE - DAY"],["Narrator","JO takes the brass key."],
 ["Jo","Well, Leo, what now?", "(quietly)"],["Leo","What now?"],
 ["Jo","Actually, Leo, open it."],["Leo","You first."],
 ["Jo","Really?"],["Leo","Well, really."],
 ["Scene","EXT. PARK - MORNING"],["Narrator","A bird flies."],
 ["Scene","INT. SHOP - NIGHT"],["Narrator","The brass key falls."],
 ["Scene","EXT. PARK - EVENING"],["Narrator","Leo returns."],
 ["Scene","INT. HOSUE - MORNING"],["Jo","Really?"],["Jo","Hello."],
];
const rows=R.paragraphs(script);
const data=analyze(script,script.flatMap(([k,t],i)=>k==="Scene"?[]:[{i,row:[t,"v",1,0]}]),Array(12).fill(2));
const people=R.presence(rows,data.cast,data.scenes.length);
const jo=people.find(p=>p.name==="Jo"), leo=people.find(p=>p.name==="Leo");
test("identical writing, sample warning and vocabulary",()=>{
 const lines=data.lines.slice(0,1);
 const pair=R.voices([...lines,{...lines[0],name:"Lee"}])[0];
 assert.equal(pair.score,100);assert.equal(pair.small,true);
 assert.equal(R.vocabulary(data.lines).counts.get("really"),3);
 assert.ok(R.vocabulary(data.lines).phrases.some(([term,n])=>term==="what now"&&n===2));
 assert.equal(R.voices([]).length,0);
});
test("direct address and punctuation-aware phrase searches",()=>{
 const hits=R.addresses(data.lines,data.cast);
 assert.equal(hits[0].name,"Leo");assert.equal(hits[0].hits.length,2);
 assert.equal("Well, well! Wellington.".match(R.pattern("well")).length,2);
 assert.equal("a.b".match(R.pattern("a.b")).length,1);
 assert.equal("axb".match(R.pattern("a.b")),null);
 assert.equal(rows.filter(r=>r.text.search(R.pattern("brass key"))>=0).length,2);
 assert.equal(rows[2].note,"(quietly)");
});
test("speeches merge contiguous dialogue, exchanges break on action",()=>{
 assert.equal(R.speeches(data.lines).find(r=>r.i===15).size,2);
 assert.equal(R.exchanges(data.lines,6)[0].length,6);
 assert.equal(R.exchanges(data.lines,7).length,0);
 assert.equal(R.exchanges(data.lines.filter(l=>l.i!==4),6).length,0);
 assert.ok(R.exposition({text:"As you know, years ago we left.",size:8}).length);
 assert.equal(R.exposition({text:"Nice day.",size:2}).length,0);
});
test("presence separates mentions, absences and introductions",()=>{
 assert.deepEqual(jo.states,[2,0,0,0,2]);
 assert.ok(jo.introduced);assert.equal(leo.introduced,false);
 assert.deepEqual(jo.gaps,[{from:2,to:4,count:3,returnAt:5}]);
 assert.deepEqual(leo.states,[2,0,0,1,0]);
 assert.equal(leo.gaps.at(-1).count,1);
});
test("act breakdown, active runs and visual stretches",()=>{
 const acts=R.acts(data.scenes,{3:{act:true}});
 assert.equal(acts.length,2);
 assert.equal(acts[0].end.n,2);assert.equal(acts[1].start.n,3);
 assert.equal(acts[0].seconds+acts[1].seconds,data.seconds);
 assert.equal(R.shortRuns(data.scenes,5)[0].length,4);
 assert.equal(R.shortRuns([{seconds:0},{seconds:1},{seconds:1}],5).length,0);
 assert.equal(R.stretches(rows)[0].type,"Dialogue");
 assert.equal(R.stretches(rows)[0].end.i,7);
});
test("opening cutoff excludes later material in a long draft",()=>{
 assert.equal(R.openingEnd(rows),rows.length);
 assert.equal(R.openingEnd(R.paragraphs(Array(320).fill(["Narrator","One line."]))),275);
});
test("heading variants include reordered words and transpositions",()=>{
 assert.equal(R.variants(["Jordan","Jordon","Marta"]).length,1);
 assert.equal(R.variants(["HOUSE","HOSUE","PARK"],true).length,1);
 assert.equal(R.variants(["THE HOUSE - ROOM","ROOM HOUSE"],true).length,1);
 assert.deepEqual(R.heading("INT. HALL - WEST – NIGHT"),{location:"HALL - WEST",time:"NIGHT"});
 assert.equal(R.heading("EXT. BEACHSIDE - LATER").time,"LATER");
 assert.equal(R.heading("INT. HALL").time,"Unspecified");
});
test("check backwards dates, clock times and mismatched headings",()=>{
 const result=R.timeline(data.scenes,{1:{date:"2026-02-05",time:"11:00"},
  2:{date:"2026-02-05",time:"09:00"},3:{date:"2026-02-04",time:"14:00"}});
 assert.equal(result[0].warnings.length,0);
 assert.equal(result[1].warnings.length,1);
 assert.equal(result[2].warnings.length,2);
 assert.equal(result[3].warnings.length,0);
});
