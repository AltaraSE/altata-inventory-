const send=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}})
const fail=(error,status=400)=>send({error},status)
const key='shared-basket.v2'
const stores=['SalonCentric','Armstrong McCall','Unassigned']
export async function readShop(db){
 const raw=(await db.prepare('SELECT value FROM settings WHERE key=?').bind(key).first())?.value
 const data=raw?JSON.parse(raw):{rev:'empty',items:[],suppliers:[]}
 return {raw,data}
}
function next(data){return JSON.stringify({...data,rev:crypto.randomUUID()})}
export async function shop(req,db,manager,basket){
 const {data,raw}=await readShop(db)
 if(req.method==='GET')return send(data)
 if(req.method!=='POST')return fail('Invalid request.',405)
 const b=await req.json().catch(()=>null)
 if(!b||b.rev!==data.rev)return fail('Basket changed. Review the latest quantities and try again.',409)
 const items=new Map(data.items),suppliers=new Map(data.suppliers)
 if(b.supplier!==undefined){
   if(!manager)return fail('Manager required.',403)
   if(!stores.includes(b.supplier))return fail('Unknown supplier.')
   if(!await db.prepare("SELECT id FROM products WHERE status='active' AND id=?").bind(b.id).first())return fail('Unknown product.')
   if(b.supplier===stores[2])suppliers.delete(b.id)
   else suppliers.set(b.id,b.supplier)
 }else{
   if(!basket)return fail('Basket access required.',403)
   if(!Array.isArray(b.changes)||!b.changes.length||b.changes.length>500)return fail('Check basket changes.')
   const ids=new Set((await db.prepare("SELECT id FROM products WHERE status='active'").all()).results.map(p=>p.id))
   for(const row of b.changes){
    if(!Array.isArray(row)||!ids.has(row[0])||!Number.isInteger(row[1])||row[1]<0||row[1]>100000)return fail('Check product and quantity.')
    if(row[1])items.set(row[0],row[1]);else items.delete(row[0])
   }
 }
 const value=next({items:[...items],suppliers:[...suppliers]})
 const change=raw?await db.prepare('UPDATE settings SET value=? WHERE key=? AND value=?').bind(value,key,raw).run():
   await db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)').bind(key,value).run()
 return change.meta.changes===1?send(JSON.parse(value)):fail('Another shopper just updated the list. Please retry.',409)
}
export function checkout(db,snapshot,items){
 const ids=new Set(items.map(i=>i.id))
 const remaining=snapshot.data.items.filter(([id])=>!ids.has(id))
 return db.prepare('UPDATE settings SET value=CASE WHEN value=? THEN ? ELSE NULL END WHERE key=?').bind(snapshot.raw,next({...snapshot.data,items:remaining}),key)
}
export async function history(db,url){
 const id=url.searchParams.get('id')||'',page=Number(url.searchParams.get('page')||0)
 if(!Number.isSafeInteger(page)||page<0||page>100000)return fail('Invalid page.')
 const sql=`SELECT a.*,p.brand,p.name,p.variant FROM (
 SELECT product_id,created_at AS stamp,actor_email AS actor,kind,qty,id FROM movements
 UNION ALL SELECT product_id,created_at,stylist_email,'reserved',qty,id FROM reservations
 UNION ALL SELECT product_id,updated_at,(SELECT value FROM settings WHERE key='cancel:'||reservations.id),'cancelled',qty,id FROM reservations WHERE status='cancelled'
 ) a LEFT JOIN products p ON p.id=a.product_id WHERE (?='' OR a.product_id=?) ORDER BY stamp DESC,a.id DESC,kind LIMIT 51 OFFSET ?`
 const rows=(await db.prepare(sql).bind(id,id,page*50).all()).results
 return send({rows:rows.slice(0,50),more:rows.length>50})
}
