import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const [manifest,bucket,flag]=process.argv.slice(2)
assert(flag==='--confirm-new-bucket'&&/^[a-z0-9-]+$/.test(bucket))
for(const {key,file,type} of JSON.parse(fs.readFileSync(manifest,'utf8'))){
 assert(/^products\/[\w-]+\/[\w-]+$/.test(key)&&/^image\/(jpeg|png|webp)$/.test(type))
 execFileSync('wrangler',['r2','object','put',bucket+'/'+key,'--file',file,'--content-type',type,'--remote'],{stdio:'inherit'})
}
