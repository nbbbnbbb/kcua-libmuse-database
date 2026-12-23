const {test} = require("node:test");
const assert = require("node:assert/strict");
const {randomUUID} = require("node:crypto");
const {readFileSync} = require("node:fs");
const vm = require("node:vm");
const read = name => readFileSync(require("node:path").join(__dirname, "..", name), "utf8");

const origin = "https://nbbbnbbb.github.io";
const endpoint = "https://example.test/api/list-likes";
const list = randomUUID(), browser = randomUUID();
const row = {list, work: "001", name: "青", color: "1"};

test("likes validate the public origin and names, and do not return browser IDs", async () => {
  const source = read("server/api/list-likes.js").replace(/^import .*;$/gm, "").replace("export function", "function")
    .replace("export default listLikesAPI();", "listLikesAPI");
  const create = vm.runInNewContext(source, {Response, URL, console});
  const seen = [];
  const sql = (parts, ...values) => {seen.push(parts.join("?"));return values;};
  let rows = [row];
  sql.transaction = async queries => {
    assert.equal(queries[2].includes("青"), true);
    return [[{}], [], [], rows];
  };
  const api = create(() => sql, {});
  const send = (changes, src = origin) => api.fetch(new Request(endpoint, {method: "PUT",
    headers: {"content-type": "application/json", origin: src},
    body: JSON.stringify({...row, browser, name: "　青 ", liked: true, ...changes})}));
  assert.equal((await send({}, "https://example.test")).status, 403);
  for (const changes of [{name:" "},{name:"\u200b"},{name:"犬".repeat(25)},{work:"001/"},{liked:1},{browser:"x"},{list:"x"}]) {
    assert.equal((await send(changes)).status, 400);
  }
  assert.equal(seen.length, 0);
  assert.deepEqual(await (await send({browser:randomUUID()})).json(), {likes:[row]});
  assert.match(seen[2], /ON CONFLICT DO NOTHING/);
  assert.doesNotMatch(seen[3], /browser_id/);
  rows = [];
  assert.equal((await send({})).status, 409);
  assert.deepEqual(await (await send({liked:false})).json(), {likes:[]});
  assert.match(seen.at(-2), /DELETE FROM shared_list_likes/);
});

test("vote display sorts and filters before pagination without mutating saved order", async () => {
  const panel = {handlers:{},addEventListener(name, fn){this.handlers[name]=fn;}};
  const src = read("web/list-likes.js") + "\nlistLikes";
  const likes = [row, {...row, name:'<b>"',color:"2"}, {...row, work:"002"}];
  const api = vm.runInNewContext(src, {
    URL, AbortSignal, catalogAPI: "https://example.test/api/catalog", reviewKey:"test",
    fetch:async()=>Response.json({likes}), escape:s=>s.replaceAll("<","&lt;").replaceAll('"',"&quot;"),
    $:s=>s==="#listsPanel"?panel:nullNode, all:()=>[], window:{addEventListener(){}},
    listView:{}, listPageSize:32, renderLists(){}, options:()=>"", number:new Intl.NumberFormat("ja"),
  });
  const nullNode = {focus(){}};
  api.bind();
  await api.refresh();
  const original = Object.freeze(["003","004","002","001"]);
  const first = {id:list, works:original}, second = {id:randomUUID(),works:["001"]};
  assert.deepEqual([...api.orderedWorks(first)], original);
  const sort = lists => panel.handlers.change({target:{value:"liked",matches:q=>q===(lists?"[data-sort-lists]":"[data-sort-works]")}});
  sort(true);sort(false);
  assert.equal(api.orderedLists([second,first])[0].id, list);
  assert.deepEqual([...api.orderedWorks(first)], ["001","002","003","004"]);
  assert.doesNotMatch(api.row(list, "001", "絵"), /<b>"/);
  panel.handlers.click({target:{closest:()=>({dataset:{voter:"青"}})}});
  assert.deepEqual([...api.orderedWorks(first)], ["001","002"]);
  assert.deepEqual([...api.orderedWorks(second)], ["001"]);
});

test("exhibition shows selected list counts, falling back to labeled totals for other works", async () => {
  const planner = read("web/exhibition.js");
  const source = read("web/list-likes.js") + "\n" +
    planner.slice(planner.indexOf("function wallVoteBadge"), planner.indexOf("function wallRefreshVotes")) +
    "\n({listLikes, wallUpdateVotes, wallVoteBadge})";
  const wallPlanner = {source:list};
  const likes = [row, {...row, list:"other"}, {...row, list:"other", work:"002"}];
  const {listLikes, wallUpdateVotes, wallVoteBadge} = vm.runInNewContext(source, {
    URL, AbortSignal, catalogAPI:endpoint, wallPlanner, number:new Intl.NumberFormat("ja"),
    fetch:async()=>Response.json({likes}), state:{lists:[{id:list,name:"風景",works:["001","003"]}]}
  });
  const badges = ["001","002","003"].map(w => ({dataset:{wallVotes:w}, classList:{toggle(){}}, setAttribute(){}}));
  const show = () => {
    wallUpdateVotes({querySelectorAll:()=>badges});
    return badges.map(b => b.textContent);
  };
  assert.equal(wallVoteBadge(undefined), "");
  assert.deepEqual(show(), ["","",""]);
  await listLikes.refresh();
  assert.deepEqual(show(), ["♥ 1","♥ 計1","♡ 0"]);
  wallPlanner.source = "candidates";
  assert.deepEqual(show(), ["♥ 計2","♥ 計1","♡ 計0"]);
  likes.pop();
  await listLikes.refresh();
  assert.deepEqual(show(), ["♥ 計2","♡ 計0","♡ 計0"]);
});

test("exhibition orders candidates by likes on load and restores source order without changing lists", async () => {
  assert.match(read("web/index.html"), /id="exhibitionOrder"[^>]*>\s*<option value="liked" selected>/);
  const planner = read("web/exhibition.js");
  const source = read("web/list-likes.js") + "\n" +
    planner.slice(planner.indexOf("function wallRefreshVotes"), planner.indexOf("let wallPublicLinkAttempt"));
  const wallPlanner = {source:list};
  const likes = [row, {...row, work:"002"}, {...row, work:"002", list:"other"}];
  const ids = Object.freeze(["003","001","002"]);
  const works = Object.freeze(ids.map(id => ({id})));
  const order = {value:"liked"}, host = {};
  let task;
  const ctx = vm.createContext({
    URL, AbortSignal, catalogAPI:endpoint, wallPlanner, fetch:async()=>Response.json({likes}),
    state:{route:"exhibition", lists:[{id:list,name:"風景",works:ids}],works},
    listView:{loaded:true}, writeTask:fn=>{task=fn();}, noteOf:()=>({shortlisted:true}),
    $:s=>s==="#exhibitionOrder"?order:s==="#exhibitionWorks"?host:{},
    wallEnsureLinkedWorks(){}, wallWork:id=>works.find(w=>w.id===id), wallPreviewAnchor:null,
    wallUpdateVotes(){}, wallVoteBadge(){}, wallSize(){}, wallPhoto(){}, options(){},
    detailButton(){}, escape:String, titleOf:w=>w.id
  });
  vm.runInContext(source, ctx);
  const shown = () => [...host.innerHTML.matchAll(/data-design-work="(\d+)"/g)].map(m=>m[1]);
  ctx.wallRenderSources();
  assert.deepEqual(shown(),ids);
  ctx.wallRefreshVotes();
  await task;
  assert.deepEqual(shown(),["001","002","003"]);
  wallPlanner.source="candidates";
  ctx.wallRenderSources();
  assert.deepEqual(shown(),["002","001","003"]);
  order.value="original";
  ctx.wallRenderSources();
  assert.deepEqual(shown(),ids);
});
