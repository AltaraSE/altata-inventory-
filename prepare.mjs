import {DatabaseSync} from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
const source=fs.realpathSync(process.argv[2]), target=path.resolve(process.argv[3])
const root=fs.realpathSync(import.meta.dirname)
assert(!target.startsWith(root+'/')&&!source.startsWith(root+'/')&&target!==root&&source!==root,'Keep records outside the repository')
const b=JSON.parse(fs.readFileSync(path.join(source,'inventory.json'),'utf8'))
assert(b.format==='altara-inventory-backup'&&b.version===1)
const db=new DatabaseSync(':memory:')
let sql=fs.readFileSync(path.join(root,'schema.sql'),'utf8')
db.exec(sql)
for(const table of ['settings','managers','profiles','products','reservations','movements']){
 const keys=db.prepare('pragma table_info('+table+')').all().map(c=>c.name)
 assert(Array.isArray(b[table]))
 for(const row of b[table]){
  assert.deepEqual(Object.keys(row).sort(),[...keys].sort())
  const vals=keys.map(k=>{
   const v=row[k]
   assert(v===null||typeof v==='string'||Number.isSafeInteger(v))
   return db.prepare('select quote(?) as q').get(v).q
  })
  const stmt='INSERT INTO '+table+' ('+keys.join(',')+') VALUES ('+vals.join(',')+');'
  db.exec(stmt)
  sql+=stmt+'\n'
 }
 assert.deepEqual(JSON.parse(JSON.stringify(db.prepare('select * from '+table+' order by rowid').all())),b[table])
 console.log(table,b[table].length)
}
const photos=b.products.filter(x=>x.photo_key).map(p=>{
 const photo=b.photos.find(f=>f.product_id===p.id)
 assert(photo&&/^photos\/[\w-]+\.(jpg|png|webp)$/.test(photo.file)&&/^products\/[\w-]+\/[\w-]+$/.test(p.photo_key))
 const file=fs.realpathSync(path.join(source,photo.file))
 assert(file.startsWith(source+'/')&&fs.statSync(file).size>0)
 return {file,key:p.photo_key,type:photo.type}
})
assert.equal(photos.length,b.photos.length)
fs.mkdirSync(target,{mode:0o700})
fs.writeFileSync(path.join(target,'restore.sql'),sql,{mode:0o600})
fs.writeFileSync(path.join(target,'photos.json'),JSON.stringify(photos),{mode:0o600})
console.log('Photos',photos.length,'Local check only. Nothing uploaded.')
