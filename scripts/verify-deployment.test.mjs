import test from "node:test";
import assert from "node:assert/strict";
import { verifyDeployment } from "./verify-deployment.mjs";
const commit = "a".repeat(40);
const opts = {repository:"owner/ewmonitor",commit,attempts:2,sleep:async()=>{}};
const status = state => Response.json({statuses:[{context:"Vercel",state}]});
test("requires successful Vercel status and matching deployed SHA plus HTML", async ()=>{
  const responses=[status("pending"),status("success"),Response.json({ok:true,commit}),new Response("<html>app</html>",{headers:{"content-type":"text/html"}})];
  const urls=[];
  const r=await verifyDeployment({...opts,fetchImpl:async (url)=>{urls.push(url);return responses.shift()}});
  assert.equal(r.verified,true);
  assert.deepEqual(urls.slice(-2),["https://ewmonitor-nu.vercel.app/health","https://ewmonitor-nu.vercel.app"]);
});
test("fails promptly when Vercel reports failure; does not count health HTTP 200 as deployment", async ()=>{
  await assert.rejects(verifyDeployment({...opts,fetchImpl:async()=>status("failure")}), /Vercel reports/);
  await assert.rejects(verifyDeployment({...opts,fetchImpl:async url=>url.includes("api.github.com")?status("success"):Response.json({ok:true,commit:"older"})}), /not verified/);
});
test("refuses arbitrary production origins", async ()=>{
  await assert.rejects(verifyDeployment({...opts,publicUrl:"http://localhost:3000",fetchImpl:async()=>{throw Error("unexpected")}}), /authorized production/);
});
