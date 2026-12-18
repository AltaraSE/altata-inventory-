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
 const call=(user,body,path='team')=>worker.fetch(new Request(origin+'/api/'+path,{method:body?'POST':'GET',headers:{origin,cookie:'__Host-altara='+user},body:body?JSON.stringify(body):undefined}),env)
 return {call,db,sent}
}
const add=(name,role='Stylist')=>({action:'add',email:name+'@test.com',role,name})
test('both owners can manage roles, invite co-owner, and keep owner roles protected',async t=>{
 const {call,sent}=setup(t)
 for(const user of ['eric','selena'])assert.equal((await (await call(user,null,'state')).json()).user.owner,true)
 assert.equal((await call('selena',add('lead','Manager'))).status,200)
 assert.equal((await call('eric',{action:'invite',email:'selena@test.com'})).status,200)
 assert.equal(sent[0][1],'selena@test.com')
 assert.equal((await call('lead',{action:'reset',email:'selena@test.com'})).status,403)
 assert.equal((await call('lead',add('helper','Manager'))).status,403)
 assert.equal((await call('eric',{action:'disable',email:'selena@test.com'})).status,403)
 assert.equal((await call('lead',add('helper'))).status,200)
})
test('revocation on existing session, preserved history and denied legacy access',async t=>{
 const {call,db}=setup(t)
 db.exec("insert into managers values('stylist@test.com','now')")
 assert.equal((await call('stylist',null,'state')).status,403)
 await call('eric',add('stylist'))
 assert.equal((await call('stylist')).status,403)
 assert.equal((await call('stylist',null,'backup.zip')).status,403)
 assert.equal((await call('stylist',{},'products')).status,403)
 await call('eric',{action:'disable',email:'stylist@test.com'})
 assert.equal((await call('stylist',null,'state')).status,403)
 await call('eric',{action:'enable',email:'stylist@test.com'})
 assert.equal((await call('stylist',null,'state')).status,200)
})
test('stylist names shared, notes restricted and cancellation blocked',async t=>{
 const {call,db}=setup(t)
 await call('eric',add('stylist'))
 db.exec("INSERT INTO products(id,brand,name,category,unit,sku,par,target,on_hand,created_at,updated_at) VALUES('p','A','Color','Color','tube','1',1,2,5,'now','now')")
 await call('selena',{productId:'p',serviceDate:'2027-10-10',serviceType:'color',qty:1,note:'private'},'reservations')
 const r=(await (await call('stylist',null,'state')).json()).reservations[0]
 assert.equal(r.stylist_name,'selena')
 assert.equal(r.note,'')
 assert.equal((await call('stylist',{},'reservations/'+r.id+'/cancel')).status,403)
 assert.equal((await (await call('eric',null,'state')).json()).reservations[0].note,'private')
})
test('invitation and recovery flow uses the configured origin and approved emails only',async t=>{
 const {call,sent}=setup(t)
 await call('eric',add('lead','Manager'))
 await call('lead',add('staff'))
 for(const action of ['invite','reset'])assert.equal((await call('lead',{action,email:'staff@test.com'})).status,200)
 assert.equal(new URL(sent[0][0]).searchParams.get('redirect_to'),origin+'/password.html')
 assert.match(sent[1][0],/recover/)
 assert.equal((await call('staff',{action:'invite',email:'other@test.com'})).status,403)
 assert.equal((await call('staff',{token:'staff',password:'test password sample'},'password')).status,200)
 await call('lead',{action:'disable',email:'staff@test.com'})
 assert.equal((await call('staff',{token:'staff',password:'test password sample'},'password')).status,403)
})
test('directory shows owner names, honors profile and shows configured mail actions',async t=>{
 const {call,db}=setup(t)
 const list=await (await call('eric')).json()
 assert.deepEqual(list.members.map(x=>x.name),['Eric Hidrogo','Selena'])
 assert.equal(list.mail,true)
 db.exec("insert into profiles values('selena@test.com','Selena O.','now')")
 assert.equal((await (await call('eric')).json()).members[1].name,'Selena O.')
})
