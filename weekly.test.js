import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import fs from 'node:fs'
import worker from './worker/index.js'
const origin='https://altara.example'
function setup(t){
 const db=new DatabaseSync(':memory:')
 db.exec(fs.readFileSync('schema.sql','utf8'))
 const env={OWNER_EMAIL:'eric@test.com',CO_OWNER_EMAIL:'selena@test.com',AUTH_KEY:'public',AUTH_ADMIN_KEY:'admin',TEAM_URL:origin,AUTH_URL:'https://test.supabase.co',DB:{prepare(sql){
  const stmt=db.prepare(sql)
  function wrap(args){return {execute:()=>stmt.run(...args),first:async()=>stmt.get(...args),all:async()=>({results:stmt.all(...args)}),run:async()=>({meta:stmt.run(...args)}),bind:(...args)=>wrap(args)}}
  return wrap([])
 }}}
 env.DB.batch=async list=>{db.exec("BEGIN");try{const out=list.map(s=>({meta:s.execute()}));db.exec("COMMIT");return out}catch(e){db.exec("ROLLBACK");throw e}};const sent=[]
 t.mock.method(globalThis,'fetch',async (url,init)=>{
  if(url.includes('/invite?')||url.includes('/recover?')){sent.push([url,JSON.parse(init.body).email]);return Response.json({})}
  return Response.json({email:init.headers.Authorization.slice(7)+'@test.com',email_confirmed_at:'today'})
 })
 const call=(user,body,path='team')=>worker.fetch(new Request(origin+'/api/'+path,{method:body?'POST':'GET',headers:{origin,"content-type":"application/json",cookie:'__Host-altara='+user},body:body?JSON.stringify(body):undefined}),env)
 return {call,db,sent}
}
test('bulk receipt, replay, stale stock and monthly ledger',async t=>{
 const {call,db}=setup(t)
 for(const id of ['a','b'])db.prepare("INSERT INTO products(id,name,brand,category,unit,created_at,updated_at) VALUES(?,'color','a','color','tube','','')").run(id)
 const body={store:'SalonCentric',date:'2026-12-18',ref:'123',cents:2300,items:['a','b'].map(id=>({id,stock:0,qty:2}))}
 const send=()=>call('eric',body,'receipts')
 assert.equal((await send()).status,200)
 assert.equal((await send()).status,409)
 body.ref='124';body.items[0].stock=2
 assert.equal((await send()).status,409)
 assert.equal(db.prepare('select sum(on_hand) n from products').get().n,4)
 assert.equal(db.prepare('select count(*) n from movements').get().n,2)
 assert.equal((await (await call('selena',null,'receipts?month=2026-12')).json())[0].cents,2300)
 await call('eric',{action:'add',email:'ryan@test.com',name:'Ryan',role:'Stylist'})
 assert.equal((await call('ryan',body,'receipts')).status,403)
})
test('shopping cutoff, urgent quantity and filter',()=>{
 const src=fs.readFileSync('public/app.js','utf8')
 const nodes={}
 const element=k=>nodes[k]??={value:'',innerHTML:''}
 const doc={querySelector:element,addEventListener(){}}
 const start=src.slice(0,src.indexOf('async function api('))
 const shop=src.slice(src.indexOf('function localDay()'))
 const run=new Function('document',start+shop+';return {state,setupShopping}')
 const {state,setupShopping}=run(doc)
 state.data={user:{email:'owner'},products:[{status:'active',id:'x',brand:'Color',name:'Rose',on_hand:2,par:0,target:2}],reservations:[{product_id:'x',qty:3,service_date:'2027-01-01'}]}
 element('#through').value='2026-12-31'
 element('#scope').value='urgent'
 setupShopping()
 assert.match(element('#shopping-lines').innerHTML,/No products/)
 element('#through').value='2027-01-01'
 element('#through').onchange()
 assert.match(element('#shopping-lines').innerHTML,/3 suggested/)
})
test('stepper, projection and uncheck',()=>{
 const s=fs.readFileSync('public/app.js','utf8'),nodes={}
 const el=k=>nodes[k]??={value:''}
 const {setupShopping,state}=new Function('document','localStorage',s.slice(0,s.indexOf('async function api('))+s.slice(s.indexOf('function localDay()'))+';return {setupShopping,state}')({querySelector:el,addEventListener(){}},{getItem:()=>null,setItem:()=>{}})
 state.data={user:{email:'test'},products:[{id:'a',status:'active',brand:'A',on_hand:1,par:1,target:2}],reservations:[]}
 setupShopping()
 const lines=el('#shopping-lines'),box=el('[data-pick]'),qty=el('input[type=number]')
 Object.assign(box,{checked:true,dataset:{pick:'a'}})
 Object.assign(qty,{value:1,checkValidity:()=>true})
 const target={closest:()=>({querySelector:el,addEventListener(){}})}
 lines.onchange({target})
 const click=step=>lines.onclick({target:{closest:()=>({dataset:{step},...target})}})
 click(1);assert.equal(el('output').textContent,3);assert.match(el('#basket-count').textContent,/1 product checked · 2 units/)
 click(-1);assert.equal(el('output').textContent,2)
 box.checked=false;lines.onchange({target});assert.equal(el('#review').disabled,true);assert.equal(state.data.products[0].on_hand,1)
})
test('delegated shopping, protected spending, collisions, checkout, revocation and history',async t=>{
 const {call,db}=setup(t)
 for(const id of ['a','b'])db.prepare("INSERT INTO products(id,name,brand,category,unit,created_at,updated_at) VALUES(?,'color','a','color','tube','','')").run(id)
 const staff={email:'ryan@test.com',role:'Stylist',name:'Ryan'}
 await call('eric',{...staff,action:'add'})
 const basket=(user,body)=>call(user,body,'shop')
 assert.equal((await basket('ryan')).status,403)
 await call('eric',{...staff,shopping:true,action:'save'})
 assert.equal((await (await call('ryan',null,'state')).json()).user.shopping,true)
 const first=await (await basket('eric',{rev:'empty',id:'a',supplier:'SalonCentric'})).json()
 assert.equal((await basket('ryan',{rev:first.rev,id:'b',supplier:'SalonCentric'})).status,403)
 const second=await (await basket('ryan',{rev:first.rev,changes:[['a',2],['b',1]]})).json()
 assert.equal((await basket('selena',{rev:first.rev,changes:[['b',4]]})).status,409)
 assert.deepEqual((await (await basket('selena')).json()).items,[['a',2],['b',1]])
 const receipt={store:'SalonCentric',date:'2026-12-18',ref:'ABC',cents:999,items:[{id:'a',stock:0,qty:2}]}
 assert.equal((await call('ryan',{...receipt,rev:first.rev},'receipts')).status,409)
 assert.equal((await call('ryan',{...receipt,rev:second.rev},'receipts')).status,200)
 assert.equal((await call('ryan',null,'receipts?month=2026-12')).status,403)
 assert.equal((await call('ryan',null,'history')).status,403)
 assert.equal((await (await call('eric',null,'history?id=a')).json()).rows[0].actor,staff.email)
 const third=await(await basket('ryan')).json()
 assert.deepEqual(third.items,[['b',1]])
 assert.equal((await call('ryan',{...receipt,items:[{id:'b',stock:0,qty:1}],rev:third.rev},'receipts')).status,409)
 assert.deepEqual((await(await basket('ryan')).json()).items,third.items)
 await call('eric',{...staff,action:'save',shopping:false})
 assert.equal((await basket('ryan')).status,403)
 assert.equal((await call('ryan',receipt,'receipts')).status,403)
})

test('apprentice, owner log, restricted managers and stale changes',async t=>{
 const {call,db}=setup(t)
 db.exec("INSERT INTO products(id,name,brand,category,unit,created_at,updated_at) VALUES('p','Color','A','color','tube','','')")
 const staff={name:'Sam',email:'sam@test.com',role:'Apprentice'}
 assert.equal((await call('selena',{...staff,action:'add'})).status,200)
 const use=(path,b)=>call('sam',b,path)
 assert.equal((await use('products/p/count',{qty:2})).status,200)
 for(const path of ['receipts?month=2026-12','history','audit','team','backup.zip'])assert.equal((await use(path)).status,403)
 const {rev}=await(await use('shop',{changes:[['p',1]],rev:'empty'})).json()
 assert.equal((await use('receipts',{rev,store:'SalonCentric',ref:'R7',date:'2026-12-18',cents:300,items:[{id:'p',stock:2,qty:1}]})).status,200)
 const log=await(await call('eric',null,'audit')).json()
 assert.equal(log.rows.length,3)
 assert.ok(log.rows.some(r=>r.actor===staff.email&&r.detail.includes('#R7')))
 assert.ok(log.rows.some(r=>r.actor==='selena@test.com'&&r.detail.includes('Apprentice')))
 const change={...staff,action:'save',role:'Manager',grants:['basket','staff'],revision:(await(await call('eric')).json()).members.at(-1).revision}
 assert.equal((await call('eric',change)).status,200)
 assert.equal((await call('selena',change)).status,409)
 for(const path of ['receipts','products/p/count','reservations','products','products/p/receive'])assert.equal((await use(path,{})).status,403)
 assert.equal((await use('team',{action:'add',name:'A',email:'a@test.com',role:'Stylist',grants:['staff']})).status,403)
 assert.equal((await call('eric',{...change,revision:undefined,grants:['owner']})).status,400)
 assert.equal((await use('audit')).status,403)
})
