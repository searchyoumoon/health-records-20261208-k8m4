'use strict';
const $ = id => document.getElementById(id);
const ui = Object.fromEntries(['gate','gallery','unlockForm','password','togglePassword','gateMessage','unlockButton','headerLabel','lockButton','contentTabs','imagesTab','reportsTab','directoryTitle','directoryCount','reportTools','reportZoomButton','stripTitle','viewerNote','groupList','groupTitle','seriesLabel','position','mainImage','imageStage','stageStatus','stageText','retryButton','zoomButton','previousButton','nextButton','imageRange','rangeLabel','thumbnailList','zoomDialog','zoomTitle','zoomImage','zoomViewport','closeZoom','resetZoom','zoomRange','zoomValue'].map(id => [id,$(id)]));
let key = null, catalog = null, groupIndex = 0, imageIndex = 0, session = 0, requestVersion = 0, groupVersion = 0, zoomBase = 400, thumbnailObserver = null;
let currentMode='images';
const imagePromises = new Map(), objectUrls = new Set();
const networkQueue=[];
let activeRequests=0;
const normalize = text => text.trim();
const isReport=()=>currentMode==='reports';
const activeGroup=()=>isReport()?catalog.reports:catalog.groups[groupIndex];

function getBytes(path) {
  const epoch=session;
  return new Promise((resolve,reject)=>{networkQueue.push({path,epoch,resolve,reject});pumpRequests();});
}
function pumpRequests() {
  while(activeRequests<4&&networkQueue.length){
    const job=networkQueue.shift();
    if(job.epoch!==session){job.reject(new DOMException('Locked','AbortError'));continue;}
    activeRequests++;
    (async()=>{
      const response=await fetch(job.path,{cache:'no-cache',credentials:'same-origin'});
      if(!response.ok)throw new Error('network');
      return response.arrayBuffer();
    })().then(job.resolve,job.reject).finally(()=>{activeRequests--;pumpRequests();});
  }
}
async function decrypt(bytes, activeKey) {
  return crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},activeKey,bytes.slice(12));
}
function showGateMessage(text, busy=false) {
  ui.gateMessage.textContent=text;
  ui.gateMessage.classList.toggle('busy',busy);
}

ui.togglePassword.addEventListener('click', () => {
  const show=ui.password.type==='password';
  ui.password.type=show?'text':'password';
  ui.togglePassword.textContent=show?'隐藏':'显示';
  ui.togglePassword.setAttribute('aria-label',show?'隐藏查看密码':'显示查看密码');
});
ui.unlockForm.addEventListener('submit',async event => {
  event.preventDefault();
  const password=normalize(ui.password.value);
  if (!password || ui.unlockButton.disabled) return;
  ui.unlockButton.disabled=true;
  ui.unlockButton.textContent='正在解锁';
  showGateMessage('正在打开影像档案…',true);
  let stage='network';
  try {
    if (!crypto.subtle) throw new Error('unsupported');
    const response=await fetch('config.json',{cache:'no-store'});
    if (!response.ok) throw new Error('network');
    const config=await response.json();
    const encoded=Uint8Array.from(atob(config.salt),x=>x.charCodeAt(0));
    const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveKey']);
    const candidate=await crypto.subtle.deriveKey({name:'PBKDF2',salt:encoded,iterations:config.iterations,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['decrypt']);
    const encrypted=await getBytes(config.catalog);
    stage='password';
    const data=JSON.parse(new TextDecoder().decode(await decrypt(encrypted,candidate)));
    if (!data.groups?.length) throw new Error('catalog');
    key=candidate;catalog=data;session++;
    ui.password.value='';showGateMessage('');
    ui.gate.hidden=true;ui.gallery.hidden=false;
    ui.headerLabel.hidden=true;ui.lockButton.hidden=false;
    ui.contentTabs.hidden=false;selectMode('images');
  } catch (error) {
    showGateMessage(error.message==='unsupported'?'当前浏览器无法打开，请换用系统浏览器重试。':stage==='password'?'密码不正确，请重新输入。':'暂时无法连接，请检查网络后重试。');
    ui.password.setAttribute('aria-invalid','true');
  } finally {
    ui.unlockButton.disabled=false;ui.unlockButton.textContent='解锁查看';
  }
});
ui.password.addEventListener('input',()=>ui.password.removeAttribute('aria-invalid'));

async function getImageUrl(file) {
  if (imagePromises.has(file)) return imagePromises.get(file);
  const epoch=session,activeKey=key;
  const promise=(async()=>{
    const plain=await decrypt(await getBytes(file),activeKey);
    if (epoch!==session || !key) throw new DOMException('Locked','AbortError');
    const url=URL.createObjectURL(new Blob([plain],{type:'image/png'}));
    objectUrls.add(url);return url;
  })();
  imagePromises.set(file,promise);
  try {return await promise;} catch(error) {if(imagePromises.get(file)===promise)imagePromises.delete(file);throw error;}
}
function renderGroups() {
  ui.groupList.replaceChildren();
  const epoch=session;
  if(isReport()){
    catalog.reports.images.forEach((report,index)=>{
      const button=document.createElement('button');button.className='group-button report-nav-button';button.type='button';button.dataset.report=String(index);
      const image=document.createElement('img');image.className='group-thumb report-thumb';image.alt='';image.loading='lazy';
      const text=document.createElement('span');text.className='group-text';
      const title=document.createElement('span');title.className='group-name';title.textContent=report.label;
      const meta=document.createElement('span');meta.className='group-meta';meta.textContent=report.date;
      text.append(title,meta);button.append(image,text);button.addEventListener('click',()=>showImage(index));ui.groupList.append(button);
      getImageUrl(report.file).then(url=>{if(epoch===session)image.src=url;}).catch(()=>{});
    });
    return;
  }
  catalog.groups.forEach((group,index)=>{
    const button=document.createElement('button');button.className='group-button';button.type='button';button.dataset.group=String(index);
    const image=document.createElement('img');image.className='group-thumb';image.alt='';image.loading='lazy';
    const text=document.createElement('span');text.className='group-text';
    const title=document.createElement('span');title.className='group-name';title.textContent=group.label;
    const meta=document.createElement('span');meta.className='group-meta';meta.textContent=`Series ${group.series} · ${group.count} 张`;
    text.append(title,meta);button.append(image,text);button.addEventListener('click',()=>selectGroup(index));ui.groupList.append(button);
    getImageUrl(group.images[0].file).then(url=>{if(epoch===session)image.src=url;}).catch(()=>{});
  });
}
function selectMode(mode){
  if(!catalog)return;
  currentMode=mode;groupIndex=0;imageIndex=0;groupVersion++;
  const report=isReport();
  ui.imagesTab.setAttribute('aria-current',String(!report));ui.reportsTab.setAttribute('aria-current',String(report));
  ui.directoryTitle.textContent=report?'报告目录':'分组目录';
  ui.directoryCount.textContent=report?`${catalog.reports.count} 份`:`${catalog.groups.length} 组`;
  ui.reportTools.hidden=!report;
  ui.imageStage.classList.toggle('report-stage',report);
  ui.thumbnailList.classList.toggle('report-thumbnails',report);
  ui.previousButton.textContent=report?'上一份':'上一张';ui.nextButton.textContent=report?'下一份':'下一张';
  ui.zoomButton.hidden=report;ui.stripTitle.textContent=report?'全部报告':'本组图片';
  ui.viewerNote.textContent=report?'报告保留原图，点击“放大阅读”可查看细节。':'手机可左右轻扫切换图片，也可点击“放大查看”。';
  renderGroups();
  if(report){ui.imageRange.max=String(catalog.reports.count);renderThumbnails(catalog.reports);showImage(0);}
  else selectGroup(0);
}
ui.imagesTab.addEventListener('click',()=>selectMode('images'));
ui.reportsTab.addEventListener('click',()=>selectMode('reports'));
function selectGroup(index) {
  if (!catalog || index<0 || index>=catalog.groups.length) return;
  groupIndex=index;imageIndex=0;groupVersion++;
  const group=catalog.groups[index];
  ui.groupTitle.textContent=group.label;
  ui.seriesLabel.textContent=`SERIES ${group.series} · ${group.count} 张`;
  [...ui.groupList.children].forEach((button,i)=>button.setAttribute('aria-current',String(i===index)));
  ui.imageRange.max=String(group.count);
  renderThumbnails(group);showImage(0);
  if (matchMedia('(max-width:800px)').matches) scrollStrip(ui.groupList,ui.groupList.children[index]);
}
function scrollStrip(container,button) {
  if(!button)return;
  const offset=button.getBoundingClientRect().left-container.getBoundingClientRect().left+container.scrollLeft;
  container.scrollTo({left:offset-(container.clientWidth-button.clientWidth)/2,behavior:'smooth'});
}
function renderThumbnails(group) {
  thumbnailObserver?.disconnect();
  ui.thumbnailList.replaceChildren();
  const version=groupVersion,epoch=session;
  group.images.forEach((image,index)=>{
    const button=document.createElement('button');button.className='thumbnail-button';button.type='button';button.setAttribute('aria-label',isReport()?image.label:`第 ${index+1} 张`);
    const img=document.createElement('img');img.alt='';img.loading='lazy';
    const number=document.createElement('span');number.textContent=String(index+1);
    button.append(img,number);button.addEventListener('click',()=>showImage(index));ui.thumbnailList.append(button);
    button.dataset.file=image.file;
  });
  const observer=new IntersectionObserver(entries=>{
    for(const entry of entries) if(entry.isIntersecting){
      const button=entry.target;observer.unobserve(button);
      getImageUrl(button.dataset.file).then(url=>{if(version===groupVersion&&epoch===session)button.querySelector('img').src=url;}).catch(()=>{});
    }
  },{root:ui.thumbnailList,rootMargin:'120px'});
  thumbnailObserver=observer;
  for (const button of ui.thumbnailList.children) observer.observe(button);
}
function setStage(busy,message='',failed=false) {
  ui.imageStage.setAttribute('aria-busy',String(busy));
  ui.stageStatus.hidden=!busy&&!failed;
  ui.stageStatus.classList.toggle('failed',failed);
  ui.stageText.textContent=message;
  ui.retryButton.hidden=!failed;
  ui.zoomButton.disabled=busy||failed;
  ui.reportZoomButton.disabled=busy||failed;
}
async function showImage(index) {
  if (!catalog) return;
  const group=activeGroup();
  if(index<0||index>=group.count)return;
  imageIndex=index;const version=++requestVersion,epoch=session;
  ui.position.textContent=`${index+1} / ${group.count}`;
  ui.rangeLabel.textContent=ui.position.textContent;
  ui.imageRange.value=String(index+1);
  ui.previousButton.disabled=index===0;
  ui.nextButton.disabled=index===group.count-1;
  if(isReport()){
    const report=group.images[index];ui.groupTitle.textContent=report.label;ui.seriesLabel.textContent=`检查报告 · ${report.date}`;
    [...ui.groupList.children].forEach((button,i)=>button.setAttribute('aria-current',String(i===index)));
    if(matchMedia('(max-width:800px)').matches)scrollStrip(ui.groupList,ui.groupList.children[index]);
  }
  [...ui.thumbnailList.children].forEach((button,i)=>button.setAttribute('aria-current',String(i===index)));
  scrollStrip(ui.thumbnailList,ui.thumbnailList.children[index]);
  setStage(true,'正在加载图片');
  try {
    const url=await getImageUrl(group.images[index].file);
    const preload=new Image();preload.src=url;await preload.decode();
    if(version!==requestVersion||epoch!==session)return;
    ui.mainImage.src=url;ui.mainImage.alt=isReport()?group.images[index].label:`${group.label}，第 ${index+1} 张，共 ${group.count} 张`;
    ui.imageStage.scrollTop=0;
    setStage(false);
    for(const next of [index-1,index+1])if(group.images[next])getImageUrl(group.images[next].file).catch(()=>{});
  } catch(error) {
    if(version===requestVersion&&epoch===session)setStage(false,'图片暂时无法加载',true);
  }
}
ui.previousButton.addEventListener('click',()=>showImage(imageIndex-1));
ui.nextButton.addEventListener('click',()=>showImage(imageIndex+1));
ui.imageRange.addEventListener('input',()=>showImage(Number(ui.imageRange.value)-1));
ui.retryButton.addEventListener('click',()=>showImage(imageIndex));
document.addEventListener('keydown',event=>{
  if(!catalog||ui.zoomDialog.open||['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName))return;
  if(event.key==='ArrowLeft'){event.preventDefault();showImage(imageIndex-1);}
  if(event.key==='ArrowRight'){event.preventDefault();showImage(imageIndex+1);}
});
let touchStart=null;
ui.imageStage.addEventListener('pointerdown',event=>{if(event.isPrimary&&event.pointerType==='touch')touchStart={x:event.clientX,y:event.clientY};});
ui.imageStage.addEventListener('pointerup',event=>{
  if(!touchStart)return;const dx=event.clientX-touchStart.x,dy=event.clientY-touchStart.y;touchStart=null;
  if(Math.abs(dx)>55&&Math.abs(dy)<75)showImage(imageIndex+(dx<0?1:-1));
});
ui.imageStage.addEventListener('pointercancel',()=>{touchStart=null;});

function updateZoom() {
  const value=Number(ui.zoomRange.value);ui.zoomImage.style.width=`${Math.round(zoomBase*value)}px`;ui.zoomValue.textContent=`${Math.round(value*100)}%`;
}
function openZoom(){
  if(!ui.mainImage.src||ui.zoomButton.disabled)return;
  const group=activeGroup();
  ui.zoomImage.src=ui.mainImage.src;ui.zoomTitle.textContent=isReport()?group.images[imageIndex].label:`${group.label} · 第 ${imageIndex+1} 张`;
  ui.zoomDialog.showModal();
  zoomBase=isReport()?Math.min(ui.zoomViewport.clientWidth-24,ui.mainImage.naturalWidth):Math.min(ui.zoomViewport.clientWidth-24,(ui.zoomViewport.clientHeight-24)*418/495);
  ui.zoomRange.value='1';updateZoom();ui.zoomViewport.scrollTo(0,0);
}
ui.zoomButton.addEventListener('click',openZoom);
ui.reportZoomButton.addEventListener('click',openZoom);
ui.zoomRange.addEventListener('input',updateZoom);
ui.resetZoom.addEventListener('click',()=>{ui.zoomRange.value='1';updateZoom();ui.zoomViewport.scrollTo(0,0);});
ui.closeZoom.addEventListener('click',()=>ui.zoomDialog.close());
ui.zoomDialog.addEventListener('click',event=>{if(event.target===ui.zoomDialog)ui.zoomDialog.close();});

function lock() {
  session++;requestVersion++;groupVersion++;
  key=null;catalog=null;
  thumbnailObserver?.disconnect();thumbnailObserver=null;
  if(ui.zoomDialog.open)ui.zoomDialog.close();
  ui.mainImage.removeAttribute('src');ui.zoomImage.removeAttribute('src');
  ui.groupList.replaceChildren();ui.thumbnailList.replaceChildren();
  imagePromises.clear();for(const url of objectUrls)URL.revokeObjectURL(url);objectUrls.clear();
  ui.gallery.hidden=true;ui.gate.hidden=false;ui.headerLabel.hidden=false;ui.lockButton.hidden=true;ui.contentTabs.hidden=true;
  ui.password.type='password';ui.togglePassword.textContent='显示';ui.password.value='';showGateMessage('');
  window.scrollTo(0,0);ui.password.focus();
}
ui.lockButton.addEventListener('click',lock);
