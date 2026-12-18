;(()=>{
 const el=id=>document.getElementById(id)
 const panel=el('get-altara'),help=el('install-help'),install=el('install-now')
 const standalone=matchMedia('(display-mode: standalone)')
 const apple=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1)
 const mobile=apple||/Android/.test(navigator.userAgent)
 const key='altara.install.snooze'
 let promptEvent,installed=false,until=0
 try{until=Number(localStorage.getItem(key))||0}catch{}
 function update(){
   const hide=installed||standalone.matches||navigator.standalone||!mobile
   help.hidden=!!hide||until<=Date.now()
   panel.hidden=!!hide||until>Date.now()
   install.hidden=!promptEvent
   el('steps').textContent=apple?'In Safari, tap Share → Add to Home Screen. Turn on Open as Web App if shown, then tap Add. If Share is hidden, tap ••• first.':
    promptEvent?'Install once, then open the heart icon to sign in.':'In Chrome, tap ⋮ → Add to Home screen → Install. Then open Altara from your Home Screen.'
 }
 window.addEventListener('beforeinstallprompt',e=>{
   if(!mobile)return
   e.preventDefault()
   promptEvent=e
   update()
 })
 window.addEventListener('appinstalled',()=>{installed=true;update()})
 standalone.addEventListener?.('change',update)
 install.onclick=async()=>{
   const event=promptEvent
   if(!event)return
   promptEvent=null
   try{await event.prompt();if((await event.userChoice).outcome==='accepted')installed=true}catch{}finally{update()}
 }
 el('later').onclick=()=>{
   until=Date.now()+7*86400000
   try{localStorage.setItem(key,String(until))}catch{}
   update()
 }
 help.onclick=()=>{until=0;update();panel.scrollIntoView({block:'center'})}
 const main=el('main')
 function brand(){
   const form=main.querySelector('form')
   if(!form||!form.querySelector('[name=password]')||form.querySelector('img'))return
   const icon=new Image(76,76)
   icon.src='/altara-180.png'
   icon.alt='Altara'
   icon.style='display:block;border-radius:18px;margin:0 auto 12px'
   form.prepend(icon)
   form.style.margin='24px auto'
 }
 new MutationObserver(brand).observe(main,{childList:true})
 brand()
 update()
})()
