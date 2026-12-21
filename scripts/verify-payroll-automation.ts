import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { runAutoClose, type AutoClosePorts } from "../lib/monthly/auto-close-runner";
import { findRegistrySpreadsheet } from "../lib/sheets/payroll-registry";
import { buildPeriodLabel } from "../lib/monthly/period";

async function main() {
  const source = fs.readFileSync("gas/payroll-automation/Code.gs", "utf8");
  const context = vm.createContext({console, Date, JSON, Object, Number, String, encodeURIComponent});
  vm.runInContext(source, context);
  const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
  assert.equal(context.payrollNextPeriod_("2026-12-20").filename, "2026/12-2027/1 給与計算");
  assert.equal(context.payrollNextPeriod_("2027-01-20").filename, "2027/1-2 給与計算");
  assert.equal(context.payrollNextPeriod_("2028-01-20").end, "2028-02-20");
  assert.equal(context.payrollNextPeriod_("2028-02-20").start, "2028-02-21");
  assert.equal(buildPeriodLabel(new Date("2026-12-21"),new Date("2027-01-20")),context.payrollNextPeriod_("2026-12-20").label);

  const calls: string[] = [];
  const same = (actual: unknown, expected: unknown) => assert.deepEqual(actual, expected);
  const ports = (): AutoClosePorts => ({
    latestUnsynced: async () => null,
    retry: async id => { calls.push("retry:"+id); return {ok:true,message:"retry success"}; },
    current: async () => ({id:"open",label:"test",ended:true,open:true}),
    blockers: async () => [],
    prepare: async id => {calls.push("prepare:"+id);},
    close: async () => {calls.push("close");return {ok:true,synced:true,message:"success"};},
    record: async status => {calls.push("record:"+status);},
  });
  let p = ports();
  p.current=async()=>({id:"future",label:"future",ended:false,open:true});
  assert.equal((await runAutoClose(p)).status,"idle");same(calls,[]);
  p=ports();p.blockers=async()=>["退勤未入力が1件"];
  assert.equal((await runAutoClose(p)).status,"blocked");same(calls,["record:blocked"]);calls.length=0;
  p=ports();p.prepare=async()=>{throw new Error("file pending");};
  assert.equal((await runAutoClose(p)).status,"blocked");same(calls,["record:blocked"]);calls.length=0;
  assert.equal((await runAutoClose(ports())).status,"closed");same(calls,["prepare:open","close","record:closed"]);calls.length=0;
  p=ports();p.close=async()=>({ok:true,synced:false,message:"Google unavailable"});
  assert.equal((await runAutoClose(p)).status,"failed");same(calls,["prepare:open","record:failed"]);calls.length=0;
  p=ports();p.latestUnsynced=async()=>({id:"closed-failed",label:"last month"});
  p.current=async()=>{throw new Error("must retry before considering next month");};
  assert.equal((await runAutoClose(p)).status,"closed");same(calls,["prepare:closed-failed","retry:closed-failed","record:closed"]);calls.length=0;
  p=ports();p.latestUnsynced=async()=>({id:"closed-failed",label:"last month"});p.retry=async()=>({ok:false,message:"retry still failed"});
  assert.equal((await runAutoClose(p)).status,"failed");calls.length=0;

  const header=["開始日","終了日","期間","ファイルID","URL","状態"];
  const good=["2026-12-21","2027-01-20","2026年12月-2027年1月","abcdefghijklmnopqrstuv","url","READY"];
  assert.equal(findRegistrySpreadsheet([header,good],"2026-12-21","2027-01-20"),good[3]);
  assert.equal(findRegistrySpreadsheet([header,[...good.slice(0,5),"ERROR"]],"2026-12-21","2027-01-20"),null);
  assert.throws(()=>findRegistrySpreadsheet([header,good,good],"2026-12-21","2027-01-20"));
  assert.throws(()=>findRegistrySpreadsheet([header,[...good.slice(0,3),"bad","url","READY"]],"2026-12-21","2027-01-20"));

  // Exercise real provisioning orchestration with a fake Drive, including failure
  // after copy, recovery from its persisted ID, and adoption without clearing.
  const period=context.payrollNextPeriod_("2026-12-20");
  const seed={id:"source",start:"2026-11-21",end:"2026-12-20",label:"2026年11-12月"};
  let files: Array<Record<string,unknown>>=[];
  let copied=0,reset=0,shared=0,failShare=true;
  let lastRow: Record<string,unknown> | undefined;
  const lastStatus = () => lastRow?.status;
  context.SpreadsheetApp={openById:()=>({}),flush:()=>{}};
  context.payrollWriteRow_=(_tab:unknown,row:number,per:Record<string,string>,id:string,status:string,sourceId:string)=>{lastRow={row,start:per.start,end:per.end,label:per.label,id,status,sourceId};};
  context.payrollResetCopy_=()=>{reset++;};
  context.payrollSummary_=()=>{calls.push("adopt-without-reset");};
  context.payrollShare_=()=>{shared++;if(failShare)throw new Error("temporary permission failure");};
  context.payrollDrive_=(path:string,method?:string,body?:Record<string,unknown>)=>{
    if(path.startsWith("files?"))return {files};
    if(path.includes("/copy")){copied++;const f={id:"new-copy",name:body?.name,appProperties:body?.appProperties};files.push(f);return f;}
    if(method==="patch"){Object.assign(files[0],body);return {id:files[0].id};}
    return files[0];
  };
  const registry={getLastRow:()=>2};
  assert.throws(()=>context.payrollPrepare_(registry,period,seed,[]),/temporary/);
  assert.equal(copied,1);assert.equal(lastStatus(),"ERROR");
  failShare=false;
  context.payrollPrepare_(registry,period,seed,[lastRow]);
  assert.equal(copied,1,"A retry must resume the created copy, not create another");
  assert.equal(lastStatus(),"READY");assert.equal(reset,2);assert.equal(shared,2);
  context.payrollPrepare_(registry,period,seed,[lastRow]);assert.equal(copied,1);assert.equal(reset,2);
  files=[{id:"manual-file",name:period.filename}];lastRow=undefined;reset=0;
  context.payrollPrepare_(registry,period,seed,[]);
  assert.equal(reset,0);assert.equal(lastStatus(),"READY");assert.ok(calls.includes("adopt-without-reset"));
  files=[{id:"one",name:period.filename},{id:"two",name:period.filename}];
  assert.throws(()=>context.payrollPrepare_(registry,period,seed,[]),/複数/);

  // Numeric payroll/variable inputs reset, formulas and text remain; no ready
  // existing workbook is passed to the reset function by the orchestration above.
  vm.runInContext(source.slice(source.indexOf("function payrollResetCopy_("),source.indexOf("function payrollShare_(")),context);
  const resetWrites: Record<string,unknown[][]>={};
  const fakeSummary={
    getLastRow:()=>4,getLastColumn:()=>19,
    getRange:(a:string|number,b?:number,c?:number,d?:number)=>{
      const key=typeof a==="string"?a:[a,b,c,d].join(",");
      const data=key==="4,1,1,19"?[["test","アルバイト",150,0,100000,0,27000,100,127100,4900,635,100,100,100,500,300,300,126000,21]]:
        key==="1,1,2,19"?[Array(19).fill(""),Array(19).fill("")]:[[]];
      return {getValues:()=>data,getFormulas:()=>data.map(row=>row.map((_,i)=>key==="4,1,1,19"&&i===8?"=E4+F4+G4+H4-O4":"")),setValues:(v:unknown[][])=>{resetWrites[key]=plain(v);}};
    },
  };
  context.payrollSummary_=()=>fakeSummary;
  const fakeBook={getSheets:()=>[],getSpreadsheetTimeZone:()=>"Asia/Tokyo"};
  context.payrollResetCopy_(fakeBook,period,seed);
  const result=resetWrites["4,3,1,17"][0];
  assert.equal(result[0],0);assert.equal(result[4],0);assert.equal(result[7],0);assert.equal(result[12],0);
  assert.equal(result[6],"=E4+F4+G4+H4-O4","Payroll formulas must remain intact");
  console.log("PASS: cross-year names, no early close, blockers, file wait, failure retry, duplicate prevention, copy recovery, adoption, zeroed monthly inputs and preserved formulas");
}
main().catch((error: unknown)=>{console.error(error);process.exitCode=1;});
