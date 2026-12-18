// Staff records travel with the existing private D1 settings backup.
// Legacy managers are never grants. Every non-owner needs an explicit staff record.
const prefix='team.v1:'
const normalize=v=>String(v||'').trim().toLowerCase()
const owners=env=>[env.OWNER_EMAIL,env.CO_OWNER_EMAIL].map(normalize).filter(Boolean)
const result=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}})
const bad=(error,status=400)=>result({error},status)
const get=async(db,email)=>JSON.parse((await db.prepare('SELECT value FROM settings WHERE key=?').bind(prefix+email).first())?.value||'null')
export async function access(env,email){
  if(owners(env).includes(email))return {role:'Owner',email,active:true}
  const entry=await get(env.DB,email)
  return entry?.active && Object.hasOwn(presets,entry.role) && entry.email===email ? entry : null
}
export async function team(req,env,actor){
  const db=env.DB, owner=actor.role==='Owner'
  if(!owner&&!grants(actor).includes('staff'))return bad('Manager access required.',403)
  const protectedEmails=owners(env)
  if(req.method==='GET'){
    const {results}=await db.prepare('SELECT value FROM settings WHERE key LIKE ? ORDER BY key').bind(prefix+'%').all()
    const list=results.map(r=>JSON.parse(r.value)).filter(e=>!protectedEmails.includes(e.email))
    const names=await Promise.all(protectedEmails.map(async(email,i)=>{
      const profile=await db.prepare('SELECT preferred_name FROM profiles WHERE email=?').bind(email).first()
      return {email,name:profile?.preferred_name?.trim()||(i===0?'Eric Hidrogo':'Selena'),role:'Owner',active:true}
    }))
    const mail=!!env.AUTH_ADMIN_KEY && env.TEAM_URL===new URL(req.url).origin
    return result({members:[...names,...list.map(m=>({...m,grants:grants(m),standard:standard(m)}))],mail,labels,presets})
  }
  if(req.method!=='POST')return bad('Method unavailable.',405)
  const b=await req.json().catch(()=>null)
  const email=normalize(b?.email)
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)||email.length>240)return bad('Enter a valid work email.')
  const ownerMail=owner && protectedEmails.includes(email) && ['invite','reset'].includes(b.action)
  if((protectedEmails.includes(email)&&!ownerMail)||actor.email===email)return bad('Owner accounts are protected.',403)
  const old=ownerMail?{active:true}:await get(db,email)
  if(!owner && (old&&!standard(old)||b.grants!==undefined||b.shopping!==undefined||b.role&&b.role!=='Stylist'))return bad('Only owners can manage roles and special access.',403)
  if(b.action==='activity'){
    if(!grants(actor).includes('history'))return bad('History access required.',403)
    if(!old)return bad('Unknown employee.')
    const {results}=await db.prepare('SELECT m.created_at,m.qty,m.kind,p.name,p.variant FROM movements m LEFT JOIN products p ON m.product_id=p.id WHERE m.actor_email=? ORDER BY m.created_at DESC LIMIT 20').bind(email).all()
    return result({results})
  }
  if(['invite','reset'].includes(b.action)){
    if(!old?.active)return bad('Enable the employee first.')
    const invite=b.action==='invite'
    if(!env.AUTH_ADMIN_KEY)return bad('Email setup is incomplete. Use Supabase Users or configure the email service.')
    const redirect=env.TEAM_URL
    if(!redirect||new URL(req.url).origin!==redirect)return bad('Open the primary Altara URL and check TEAM_URL.')
    const send=await fetch(env.AUTH_URL+'/auth/v1/'+(invite?'invite':'recover')+'?redirect_to='+encodeURIComponent(redirect+'/password.html'),{
      method:'POST',headers:{apikey:invite?env.AUTH_ADMIN_KEY:env.AUTH_KEY,'Content-Type':'application/json'},body:JSON.stringify({email})
    })
    if(!send.ok){
      const info=await send.json().catch(()=>({}))
      if(send.status===429)return bad('Too many email requests. Wait a few minutes before retrying.',429)
      if(send.status===401||send.status===403)return bad('Check the Supabase project and email API keys in Cloudflare.',502)
      if(['email_exists','user_already_exists'].includes(info?.code))return bad('Account already exists. Choose Reset password instead.',409)
      return bad('Email request failed. Check Supabase Auth logs and the Gmail SMTP settings.',502)
    }
    return result({ok:true})
  }
  if(!['add','save','disable','enable'].includes(b.action))return bad('Invalid action.')
  if((b.action==='add')===!!old)return bad('Directory changed. Refresh and try again.',409)
  if(old && b.revision!==undefined && (old.revision||'')!==b.revision)return bad('Staff record changed. Refresh and try again.',409)
  const entry={...old,email,revision:crypto.randomUUID(),updatedBy:actor.email,updatedAt:new Date().toISOString()}
  if(['add','save'].includes(b.action)){
    entry.name=String(b.name||'').trim()
    if(!entry.name||entry.name.length>60||typeof b.role!=='string'||!Object.hasOwn(presets,b.role))return bad('Check the name and role.')
    entry.role=b.role
    if(b.grants!==undefined){
      if(!Array.isArray(b.grants)||b.grants.some(k=>typeof k!=='string'||!Object.hasOwn(labels,k)))return bad('Unknown permission.')
      entry.grants=Object.keys(labels).filter(k=>b.grants.includes(k))
      if(entry.grants.includes('receipt')&&!entry.grants.includes('basket'))return bad('Receiving receipts requires basket access.')
      delete entry.shopping
    }else if(owner){
      if(old?.grants)return bad('Refresh the employee form before saving.',409)
      entry.shopping=b.role==='Stylist'&&b.shopping===true
    }
    entry.active=old?.active??true
  }else entry.active=b.action==='enable'
  const value=JSON.stringify(entry),key=prefix+email
  const before=old?grants(old):[],after=grants(entry)
  const changes=Object.keys(labels).filter(k=>before.includes(k)!==after.includes(k)).map(k=>(after.includes(k)?'+ ':'− ')+labels[k])
  const verb={add:'Added',save:'Updated',disable:'Disabled',enable:'Enabled'}[b.action]
  const detail=[verb+' '+entry.name+' ('+email+')',old&&old.role!==entry.role?old.role+' → '+entry.role:entry.role,...changes].join(' · ')
  const event=JSON.stringify({at:entry.updatedAt,actor:actor.email,detail})
  const [change]=await db.batch([
    old?db.prepare('UPDATE settings SET value=? WHERE key=? AND value=?').bind(value,key,JSON.stringify(old)):
      db.prepare('INSERT OR IGNORE INTO settings (key,value) VALUES (?,?)').bind(key,value),
    db.prepare('INSERT INTO settings(key,value) SELECT ?,? WHERE EXISTS(SELECT 1 FROM settings WHERE key=? AND value=?)').bind('audit.v1:'+entry.revision,event,key,value)
  ])
  if(change.meta.changes!==1)return bad('Directory changed. Refresh and try again.',409)
  return result({ok:true})
}

export const labels={
 reserve:'Create, use and cancel own reservations',
 oversee:'Manage all reservations and read private notes',
 basket:'Edit the shared shopping basket',
 receipt:'Confirm receipts and add stock',
 count:'Correct shelf counts',
 receive:'Receive stock without a receipt',
 products:'Add and edit products, photos and opening stock and targets',
 suppliers:'Assign suppliers and view the basket',
 history:'View inventory history',
 spending:'View monthly spending and receipt totals',
 staff:'Manage standard stylists and send invitations',
 samples:'Clear sample inventory'
}
const apprentice=['reserve','basket','receipt','count']
export const presets={
 Stylist:['reserve'],Apprentice:apprentice,
 'Inventory coordinator':[...apprentice,'receive','products','suppliers','history'],
 Manager:Object.keys(labels)
}
export function grants(m){
 if(m.role==='Owner')return Object.keys(labels)
 return m.grants??(m.role==='Stylist'&&m.shopping?['reserve','basket','receipt']:presets[m.role]||[])
}
function standard(m){return m.role==='Stylist'&&grants(m).length===1&&grants(m)[0]==='reserve'}
export async function audit(db,url){
 const offset=Number(url.searchParams.get('offset')||0)
 if(!Number.isSafeInteger(offset)||offset<0)return bad('Invalid page.')
 const {results}=await db.prepare(`SELECT * FROM (
 SELECT key AS id,json_extract(value,'$.at') AS at,json_extract(value,'$.actor') AS actor,json_extract(value,'$.detail') AS detail FROM settings WHERE key GLOB 'audit.v1:*'
 UNION ALL SELECT key,json_extract(value,'$.now'),json_extract(value,'$.email'),'Confirmed receipt · '||json_extract(value,'$.store')||' #'||json_extract(value,'$.ref') FROM settings WHERE key GLOB 'receipt:*'
 UNION ALL SELECT m.id,m.created_at,m.actor_email,'Shelf count · '||coalesce(p.name,'Removed product')||' '||coalesce(p.variant,'')||' · change '||printf('%+d',m.qty) FROM movements m LEFT JOIN products p ON p.id=m.product_id WHERE m.kind='count'
 ) ORDER BY at DESC,id DESC LIMIT 41 OFFSET ?`).bind(offset).all()
 return result({rows:results.slice(0,40),more:results.length>40})
}
