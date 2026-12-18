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
  return entry?.active && entry.email===email ? entry : null
}
export async function team(req,env,actor){
  const db=env.DB, owner=actor.role==='Owner'
  if(!owner&&actor.role!=='Manager')return bad('Manager access required.',403)
  const protectedEmails=owners(env)
  if(req.method==='GET'){
    const {results}=await db.prepare('SELECT value FROM settings WHERE key LIKE ? ORDER BY key').bind(prefix+'%').all()
    const list=results.map(r=>JSON.parse(r.value)).filter(e=>!protectedEmails.includes(e.email))
    const names=await Promise.all(protectedEmails.map(async(email,i)=>{
      const profile=await db.prepare('SELECT preferred_name FROM profiles WHERE email=?').bind(email).first()
      return {email,name:profile?.preferred_name?.trim()||(i===0?'Eric Hidrogo':'Selena'),role:'Owner',active:true}
    }))
    const mail=!!env.AUTH_ADMIN_KEY && env.TEAM_URL===new URL(req.url).origin
    return result({members:[...names,...list],mail})
  }
  if(req.method!=='POST')return bad('Method unavailable.',405)
  const b=await req.json().catch(()=>null)
  const email=normalize(b?.email)
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)||email.length>240)return bad('Enter a valid work email.')
  const ownerMail=owner && protectedEmails.includes(email) && ['invite','reset'].includes(b.action)
  if((protectedEmails.includes(email)&&!ownerMail)||actor.email===email)return bad('Owner accounts are protected.',403)
  const old=ownerMail?{active:true}:await get(db,email)
  if(!owner && (old&&old.role!=='Stylist'||b.role&&b.role!=='Stylist'))return bad('Only owners manage managers.',403)
  if(b.action==='activity'){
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
  const entry={...old,email,updatedBy:actor.email,updatedAt:new Date().toISOString()}
  if(['add','save'].includes(b.action)){
    entry.name=String(b.name||'').trim()
    if(!entry.name||entry.name.length>60||!['Stylist','Manager'].includes(b.role))return bad('Check the name and role.')
    entry.role=b.role
    if(owner)entry.shopping=b.role==='Stylist' && b.shopping===true
    if(!owner && b.shopping!==undefined)return bad('Owners assign shopping access.',403)
    entry.active=old?.active??true
  }else entry.active=b.action==='enable'
  const value=JSON.stringify(entry),key=prefix+email
  const change=old?await db.prepare('UPDATE settings SET value=? WHERE key=? AND value=?').bind(value,key,JSON.stringify(old)).run():
    await db.prepare('INSERT OR IGNORE INTO settings (key,value) VALUES (?,?)').bind(key,value).run()
  if(change.meta.changes!==1)return bad('Directory changed. Refresh and try again.',409)
  return result({ok:true})
}
