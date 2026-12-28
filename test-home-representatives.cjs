// Offline DOM fixture for the actual storefront script; no external requests.
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = readFileSync(__dirname + '/pickup-hero-review.js','utf8');
const end = "  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, {once: true});\n  else run();";
assert.ok(source.includes(end));
const exposed = source.replace(end, '  globalThis.fixture = {home, run, representatives, keyOf, feed};');
const card = (id,title,sold=false) => ({
  id:String(id), title, sold, dataset:{}, classList:{add(){}},
  querySelector(s) {
    if(s.includes('href')) return {getAttribute: () => '/items/'+this.id};
    if(s === '.product-title') return {textContent:this.title};
    if(s.includes('soldout')) return this.sold ? {} : null;
    return null;
  },
  querySelectorAll(){return []},
  remove(){this.parent.cards=this.parent.cards.filter(c=>c!==this)}
});
function container(cards) {
  const grid = {cards, className:'product-grid', querySelectorAll(){return this.cards},
    replaceChildren(...cs){this.cards=cs;cs.forEach(c=>c.parent=this)},
    append(...cs){this.cards.push(...cs);cs.forEach(c=>c.parent=this)}};
  cards.forEach(c=>c.parent=grid);
  return grid;
}
function setup({initial, pages={}, payload, url='/', max=1}) {
  const grid=container(initial), groups=container([]);
  const pickup={hidden:true,querySelector:()=>groups};
  const catalog={dataset:{},hasAttribute:()=>true,querySelector(s){
    if(s==='[data-load-items-grid]')return grid;
    if(s==='#daily-pickup')return pickup;
    if(s==='[data-load-items-next-page]')return {textContent:'2'};
    if(s==='[data-load-items-max-page]')return {textContent:String(max)};
    return null;
  }};
  let pageRequests=[];
  let staged=[];
  const root={hasAttribute:()=>false,removeAttribute(){}};
  const ctx={console,URL,URLSearchParams,AbortSignal,Date,Map,Set,sessionStorage:{getItem:()=>null,setItem(){}},
    location:new URL(url,'https://shop.example'),
    document:{documentElement:root,querySelector:s=>s==='#catalog'?catalog:{dataset:{urlParams:'/my_theme_1/0',url:'/load_items'}},
      createElement:()=>({set innerHTML(v){staged=pages[v]||[]},content:{querySelectorAll:()=>staged}})},
    fetch:async u=>{
      if(u.includes('daily_pickup.json'))return {ok:true,json:async()=>payload};
      const page=Number(u.match(/load_items\/(\d+)/)[1]);pageRequests.push(page);
      return {ok:!!pages[page],text:async()=>String(page)};
    }
  };
  vm.createContext(ctx);vm.runInContext(exposed,ctx);
  return {grid,groups,pickup,catalog,ctx,pageRequests};
}
const day = new Date(Date.now()+32400000).toISOString().slice(0,10);
const rows = (start,n) => Array.from({length:n},(_,i)=>card(start+i,'Product '+(start+i)));
const entry = c => ({id:c.id,reason:'rotation'});
const ids = cs => cs.map(c=>c.id);
const unique = (f,cs) => new Set(cs.map(f)).size;
(async()=>{
  // Enough representatives in the first page, no additional pagination for a full selection.
  const first=[card(1,'Rockingham pink trio【A】'),card(2,'Rockingham pink trio【X】'),card(3,'Rockingham pink trio【B訳あり】'),
    card(4,'Rockingham green trio'),card(5,'Rockingham pink plate'),card(6,'Sold out',true),...rows(10,9)];
  const picks=rows(100,12);
  let s=setup({initial:[...first,...picks], payload:{as_of:day,new:[],pickup:picks.map(entry),all:[]}});
  await s.ctx.fixture.run();
  assert.equal(s.grid.cards.length,12);assert.equal(s.groups.cards.length,12);
  assert.equal(unique(s.ctx.fixture.keyOf,[...s.grid.cards,...s.groups.cards]),24);
  assert.deepEqual(ids(s.grid.cards).slice(0,3),['1','4','5']);assert.deepEqual(s.pageRequests,[]);
  assert.equal(s.catalog.dataset.fpHomeMode,'daily_pickup');
  // When initial page lacks distinct products, fill from next page; reserve replaces collision and sold out.
  const initial=[card(1,'Pink trio【A】'),card(2,'Pink trio【B】'),...rows(10,8)];
  const regular=rows(100,10);
  const collision=card(110,'Pink trio【C】'), sold=card(111,'Unavailable',true);
  const extra=[card(200,'Reserve one'),card(201,'Reserve two')];
  s=setup({initial,pages:{2:[...rows(30,3),...regular,collision,sold,...extra]},max:2,
    payload:{as_of:day,new:[],pickup:[collision,sold,...regular].map(entry),reserve:extra.map(entry),all:[]}});
  await s.ctx.fixture.run();
  assert.equal(s.grid.cards.length,12);assert.equal(s.groups.cards.length,12);
  assert.equal(unique(s.ctx.fixture.keyOf,[...s.grid.cards,...s.groups.cards]),24);
  assert.deepEqual(s.pageRequests,[2]);assert.deepEqual(ids(s.groups.cards).slice(-2),['200','201']);
  // Category, search and continuation bypass HOME processing.
  for(const url of ['/categories/1','/?q=trio','/?feelport_continue=1','/?page=2']){
    const cards=[card(1,'Same【A】'),card(2,'Same【B】')];
    s=setup({initial:cards,url,payload:null});
    await s.ctx.fixture.run();assert.equal(s.grid.cards.length,2);assert.equal(s.groups.cards.length,0);
  }
  // All Item's ID-based collection is not a group filter (source stays untouched).
  if (process.argv[2]) {
  const old=readFileSync(process.argv[2],'utf8');
  const section=x=>x.slice(x.indexOf('  async function newestItems('),x.indexOf('  async function home('));
  assert.equal(section(source),section(old));
  const all=x=>x.slice(x.indexOf('  const sortModes'),x.indexOf('  async function run()'));
  assert.equal(all(source),all(old));
  }
  console.log('PASS: HOME 12+12, same-item groups, color/type separation, sold-out, pagination, reserve, 4 bypass routes, unchanged All Item functions');
})().catch(e=>{console.error(e);process.exitCode=1});
