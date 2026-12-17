import test from 'node:test'
import assert from 'node:assert/strict'
import worker from './worker/index.js'
import {DatabaseSync} from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
const origin='https://example.org'
const env={OWNER_EMAIL:'owner@example.org',AUTH_KEY:'test',AUTH_URL:'https://test.supabase.co'}
const api=(url,headers={},method='GET',body)=>worker.fetch(new Request(origin+'/api/'+url,{headers,method,body}),env)
test('ignore spoofed identity',async()=>assert.equal((await api('state',{'oai-authenticated-user-email':env.OWNER_EMAIL})).status,401))
test('reject cross-origin writes',async()=>assert.equal((await api('login',{},'POST')).status,403))
test('mock confirmed login and deny unknown user',async t=>{
 t.mock.method(globalThis,'fetch',async url=>Response.json(url.endsWith('user')?{email:env.OWNER_EMAIL,email_confirmed_at:'now'}:{access_token:'abc'}))
 const login=email=>api('login',{origin},'POST',JSON.stringify({email,password:'test'}))
 assert.equal((await login('unknown@example.org')).status,401)
 assert.match((await login(env.OWNER_EMAIL)).headers.get('set-cookie'),/Secure; HttpOnly/)
})
test('local backup conversion',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'invt-'))
 try{
 fs.writeFileSync(path.join(dir,'inventory.json'),JSON.stringify({format:'altara-inventory-backup',version:1,photos:[],products:[],settings:[],managers:[],reservations:[],movements:[],profiles:[{email:'test@example.org',preferred_name:"O'Brien",updated_at:'now'}]}))
 execFileSync(process.execPath,['prepare.mjs',dir,dir+'/private'])
 const db=new DatabaseSync(':memory:')
 db.exec(fs.readFileSync(dir+'/private/restore.sql','utf8'))
 assert.equal(db.prepare('select preferred_name from profiles').get().preferred_name,"O'Brien")
 }finally{fs.rmSync(dir,{recursive:true})}
})
