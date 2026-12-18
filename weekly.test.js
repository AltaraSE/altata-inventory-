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
 env.DB.batch=async list=>{db.exec("BEGIN");try{list.forEach(s=>s.execute());db.exec("COMMIT")}catch(e){db.exec("ROLLBACK");throw e}};const sent=[]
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
 const doc={querySelector:element}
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
