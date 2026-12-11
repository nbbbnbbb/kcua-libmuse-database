const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {test} = require('node:test');
const {createHash} = require('node:crypto');
const id = '01000000-0000-4000-8000-000000000001';
const publicPlan = {id, name:'公開案テスト', walls:[]};
const base = 'https://example.test/catalog/';
const response = (status, payload={}) => Response.json(payload,{status});
const app = fs.readFileSync('web/exhibition.js','utf8');
const urlCode = app.slice(app.indexOf('let wallPublicLinkAttempt'), app.indexOf('function wallRenderSaved'));
function linked(responseFor, fragment = '#exhibition?plan='+id) {
  const calls=[], statuses=[], opened=[];
  const location = new URL(base + fragment);
  const ctx=vm.createContext({URL,URLSearchParams,location,catalogAPI:'https://example.test/api/catalog',
    catalogRoute:()=>location.hash.slice(1).split('?')[0],
    wallId:v=>v===id,wallValidate:v=>v?.id===id,wallStatus:m=>statuses.push(m),
    wallOwnerKey:()=>null,wallUuid:()=> 'draft-copy',
    wallOpen:(p,publicId)=>{opened.push({p,publicId});return true},
    updateViewURL:url=>location.href=url.href,wallRenderSaved:()=>{},
    fetch:async url=>{calls.push(url.href);return responseFor(url);},
    fetchJSON:async url=>{calls.push(url.href);return (await responseFor(url)).json();}
  });
  vm.runInContext(urlCode,ctx);
  return {calls,statuses,opened,location,run:()=>vm.runInContext('wallOpenLinkedPlan()',ctx)};
}
test('old public plan opens by ID outside latest list; non-owner edits a copy',async()=>{
  const l=linked(()=>response(200,{design:publicPlan}));
  await l.run();
  assert.deepEqual(l.calls,['https://example.test/api/exhibition-designs?id='+id]);
  assert.equal(l.opened[0].p.id,'draft-copy');
  assert.equal(l.opened[0].publicId,id);
});
test('legacy server falls back to its public list',async()=>{
  const l=linked(url=>url.search?response(400):response(200,{designs:[publicPlan]}));
  await l.run();
  assert.equal(l.calls.length,2);
  assert.equal(l.opened[0].publicId,id);
});
test('unpublished plan does not open and 404 does not retry cached lists',async()=>{
  const l=linked(()=>response(404));
  await l.run();
  assert.equal(l.calls.length,1);
  assert.equal(l.opened.length,0);
  assert.match(l.statuses[0],/見つかりません/);
});
test('invalid ID issues no request; ignored response cannot change another active tab',async()=>{
  const bad=linked(()=>response(200),'#exhibition?plan=private');
  await bad.run();
  assert.equal(bad.calls.length,0);
  const l=linked(()=>response(200,{design:publicPlan}));
  const request=l.run();l.location.hash='gallery';await request;
  assert.equal(l.opened.length,0);
});
test('API lists only public rows, supports ID lookup and returns 404 for absence',async()=>{
  const queries=[];
  const neon=()=>async (parts,...params)=>{
    queries.push({parts:parts.join('?'),params});
    return params.length&&params[0]!==id?[]:[{document:publicPlan}];
  };
  const src=fs.readFileSync('server/api/exhibition-designs.js','utf8').replace(/^import .*;\r?\n/gm,'').replace('export default','globalThis.handler=');
  const ctx=vm.createContext({neon,Response,URL,process:{env:{}}});
  vm.runInContext(src,ctx);
  const api='https://example.test/api/exhibition-designs';
  const get=url=>ctx.handler.fetch(new Request(url));
  assert.equal((await get(api+'?id=bad')).status,400);
  assert.equal(queries.length,0);
  assert.deepEqual((await (await get(api+'?id='+id)).json()).design,publicPlan);
  assert.match(queries[0].parts,/FROM public_exhibition_designs WHERE id=/);
  assert.deepEqual(queries[0].params,[id]);
  assert.equal((await get(api+'?id=01000000-0000-4000-8000-000000000002')).status,404);
  assert.deepEqual((await (await get(api)).json()).designs,[publicPlan]);
  assert.match(queries[2].parts,/LIMIT 50/);
});

test('manual material keeps its own identity through plan validation, publication and export',async()=>{
  const catalogue = {id:'01000000-0000-4000-8000-000000000003',work:'137620165000',w:336,h:310,x:100,y:100};
  const manual = {id:'01000000-0000-4000-8000-000000000004',
    manual:{title:'霊芝図',artist:'幸野楳嶺',reference:'13762-16'},w:330,h:310,x:500,y:100};
  const plan = {...publicPlan,walls:[{id:'01000000-0000-4000-8000-000000000002',
    name:'ケース2',width:1760,height:740,items:[catalogue,manual]}]};
  const appContext = vm.createContext({wallFormatSize:({w,h})=>`${w} × ${h} mm`});
  vm.runInContext(app.slice(0,app.indexOf('const wallMeasureMode'))+'\nglobalThis.validate=wallValidate;',appContext);
  assert.equal(appContext.validate(plan),true);

  let stored;
  const neon=()=>async (parts,...params)=>{
    if (parts.join('').includes('INSERT')) { stored=JSON.parse(params[1]); return [{id}]; }
    return [{document:stored}];
  };
  const src=fs.readFileSync('server/api/exhibition-designs.js','utf8')
    .replace(/^import .*;\r?\n/gm,'').replace('export default','globalThis.handler=');
  const server=vm.createContext({neon,createHash,TextEncoder,Response,URL,process:{env:{}}});
  vm.runInContext(src,server);
  const api='https://example.test/api/exhibition-designs';
  const put=body=>server.handler.fetch(new Request(api+'?id='+id,{method:'PUT',body:JSON.stringify(body),
    headers:{Authorization:'Bearer '+'a'.repeat(64),Origin:'https://nbbbnbbb.github.io','Content-Type':'application/json'}}));
  assert.equal((await put(plan)).status,200);
  const published=await (await server.handler.fetch(new Request(api+'?id='+id))).json();
  assert.deepEqual(published.design,plan);
  assert.equal((await (await server.handler.fetch(new Request(api))).json()).manualMaterials,true);

  const invalid=structuredClone(plan);
  invalid.walls[0].items[1].work=catalogue.work;
  assert.equal(appContext.validate(invalid),false);
  assert.equal((await put(invalid)).status,400);
  invalid.walls[0].items[1]={...manual,manual:{title:' '}};
  assert.equal(appContext.validate(invalid),false);
  assert.equal((await put(invalid)).status,400);
  assert.deepEqual(stored,plan);

  const exportSource=fs.readFileSync('web/wall-elevation-export.js','utf8');
  vm.runInContext(exportSource.slice(exportSource.indexOf('function wallManualWork'),exportSource.indexOf('async function wallElevationImage'))+
    '\nglobalThis.exportRows=wallElevationListRows;globalThis.workIds=wallElevationWorkIds;',appContext);
  const elevations=[{name:'ケース2',placements:[{item:catalogue},{item:manual,placementNumber:2}]}];
  const rows=appContext.exportRows(elevations,new Map([[catalogue.work,{id:catalogue.work,title:'椿図'}]]));
  assert.deepEqual([...appContext.workIds(elevations)],[catalogue.work]);
  assert.equal(rows[0].title,'椿図');
  assert.equal(rows[1].title,'霊芝図');
  assert.equal(rows[1].id,'13762-16');
  assert.equal(rows[1].size_label,'330 × 310 mm');
  assert.equal(rows[1].placementNumber,2);
});
