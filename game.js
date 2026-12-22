import * as THREE from 'three';
import { createRobizPlayer } from './assets/player.js';
import { VRButton } from 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/webxr/VRButton.js';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
let scene,camera,renderer,flashlight,started=false,yaw=0,pitch=0,lastTime=0;
let walkSpeed=2,sensitivity=1.5,volume=.25,ambient=null,ambientGain=null;
const keys={},treeColliders=[],interiorWalls=[];let insideInterior=false;const $=id=>document.getElementById(id);
const supabase=createClient('https://reifohqvpurpbjqtoqjz.supabase.co','sb_publishable__XjONjZ8Z110vAxMsFRaJg_JZhZ9sEC');
let multiplayerUser=null,multiplayerChannel=null,multiplayerRoom=null,multiplayerName='Исследователь',multiplayerTimer=null;
let monsterAuthorityId=null,latestMonsterState=null,monsterAuthorityElectionAt=0;
const remotePlayers=new Map();
function setNetworkStatus(message){const el=$('mp-status');if(el)el.textContent=message}
function updateOnlineCount(){
 const count=multiplayerChannel?Object.values(multiplayerChannel.presenceState()).reduce((n,list)=>n+list.length,0):0;
 const badge=$('mp-online');if(badge)badge.textContent='ONLINE · '+count;
 const start=$('mp-start');if(start)start.classList.toggle('hidden',count<2);
 const status=$('mp-status');if(status&&multiplayerChannel)status.textContent='Комната активна · игроков: '+count+'/4'+(count>=2?' · можно начинать':' · ожидаем второго игрока');
}
function startRoomGame(){if(!multiplayerChannel)return;multiplayerChannel.send({type:'broadcast',event:'start_game',payload:{by:multiplayerUser.id}});startGame();}
function openMultiplayer(){ $('menu-screen').classList.add('hidden');$('multiplayer-screen').classList.remove('hidden');setNetworkStatus('Подключись к комнате или создай новую.'); }
async function ensureMultiplayerUser(){
 if(multiplayerUser)return multiplayerUser;
 const {data,error}=await supabase.auth.getSession();if(error)throw error;
 let user=data.session?.user;
 if(!user){const result=await supabase.auth.signInAnonymously();if(result.error)throw result.error;user=result.data.user}
 multiplayerUser=user;return user;
}
async function createMultiplayerRoom(){
 try{
  multiplayerName=($('mp-name').value.trim()||'Исследователь').slice(0,20);
  await ensureMultiplayerUser();
  const {data,error}=await supabase.rpc('create_eclipse_room',{player_name:multiplayerName});
  if(error)throw error;
  await connectMultiplayerRoom(data.room_id,data.room_code);
 }catch(e){setNetworkStatus('Ошибка: '+(e.message||'не удалось создать комнату')+'. Проверь SQL и Anonymous Sign-Ins в Supabase.')}
}
async function joinMultiplayerRoom(){
 try{
  multiplayerName=($('mp-name').value.trim()||'Исследователь').slice(0,20);
  const code=$('mp-code').value.trim().toUpperCase();
  if(!/^[A-Z0-9]{6}$/.test(code)){setNetworkStatus('Введи шестизначный код комнаты.');return}
  await ensureMultiplayerUser();
  const {data,error}=await supabase.rpc('join_eclipse_room',{room_code:code,player_name:multiplayerName});
  if(error)throw error;
  await connectMultiplayerRoom(data.room_id,data.room_code);
 }catch(e){setNetworkStatus('Ошибка: '+(e.message||'не удалось войти')+'. Проверь код и настройки Supabase.')}
}
async function connectMultiplayerRoom(roomId,code){
 if(multiplayerChannel)await supabase.removeChannel(multiplayerChannel);
 multiplayerRoom=roomId;
 $('mp-room-code').textContent='КОД КОМНАТЫ: '+code;
 $('mp-room-info').classList.remove('hidden');
 const channel=supabase.channel('eclipse:'+roomId,{config:{private:true,presence:{key:multiplayerUser.id}}});
 multiplayerChannel=channel;
 channel.on('broadcast',{event:'player_state'},({payload})=>{
  if(!payload||payload.id===multiplayerUser.id)return;
  updateRemotePlayer(payload);
  if(payload.monsterAuthorityId&&!monsterAuthorityId)monsterAuthorityId=payload.monsterAuthorityId;
 }).on('broadcast',{event:'monster_entered'},({payload})=>{
  if(payload?.id&&!monsterAuthorityId)monsterAuthorityId=payload.id;
 }).on('broadcast',{event:'monster_request'},()=>{
  if(monsterAuthorityId===multiplayerUser.id)broadcastMonsterState();
 }).on('broadcast',{event:'monster_state'},({payload})=>{
  if(!payload||!payload.authorityId)return;
  if(!monsterAuthorityId)monsterAuthorityId=payload.authorityId;
  if(payload.authorityId!==monsterAuthorityId)return;
  latestMonsterState=payload;applyMonsterState(payload);
 }).on('broadcast',{event:'start_game'},({payload})=>{if(payload?.by!==multiplayerUser.id&&!started)startGame()})
 .on('presence',{event:'sync'},()=>updateOnlineCount())
 .subscribe(async status=>{
  if(status==='SUBSCRIBED'){
   await channel.track({id:multiplayerUser.id,name:multiplayerName});
   updateOnlineCount();
   startMultiplayerSync();
   $('multiplayer-screen').classList.add('hidden');
   $('menu-screen').classList.remove('hidden');
   toast('Комната '+code+' создана/подключена. Пригласи друзей по коду.');
  }else if(status==='CHANNEL_ERROR'||status==='TIMED_OUT')setNetworkStatus('Не удалось подключиться к Realtime. Проверь RLS-политики.');
 });
}
function makeRemoteAvatar(){
 const group=createRobizPlayer(THREE);
 // The Robiz shoe geometry ends slightly above the root origin; lower it to ground contact.
 group.position.y=-.18;
 const mixer=group.userData.createMixer();
 const actions={
  idle:mixer.clipAction(group.userData.animations.idle),
  walk:mixer.clipAction(group.userData.animations.walk)
 };
 actions.idle.play();
 group.userData.mixer=mixer;
 group.userData.actions=actions;
 group.userData.animState='idle';
 group.userData.target=new THREE.Vector3();
 group.userData.velocity=new THREE.Vector3();
 group.userData.snapshotTime=0;
 return group;
}
function updateRemotePlayer(data){
 if(!scene||!data.id||!Number.isFinite(data.x)||!Number.isFinite(data.z))return;
 let item=remotePlayers.get(data.id);
 if(!item){const object=makeRemoteAvatar();scene.add(object);item={object,name:data.name||'Игрок',lastSeen:Date.now()};remotePlayers.set(data.id,item)}
 item.name=data.name||item.name;
 const now=performance.now();
 item.lastSeen=Date.now();
 // Estimate movement from consecutive network snapshots so rendering can compensate for packet delay.
 const motion=item.object.userData;
 if(motion.snapshotTime&&now>motion.snapshotTime){
  const elapsed=Math.max(.016,Math.min(.25,(now-motion.snapshotTime)/1000));
  motion.velocity.set((data.x-motion.target.x)/elapsed,0,(data.z-motion.target.z)/elapsed);
  const speed=Math.hypot(motion.velocity.x,motion.velocity.z);
  if(speed>8)motion.velocity.multiplyScalar(8/speed);
 }
 motion.snapshotTime=now;
 // Remote avatar is positioned at ground level; data.y is the camera height, not the player's feet.
 const moved=Math.hypot(data.x-motion.target.x,data.z-motion.target.z)>.035;
 const nextState=moved?'walk':'idle';
 if(motion.animState!==nextState){
  const actions=motion.actions;
  actions[motion.animState]?.fadeOut(.08);
  actions[nextState].reset().fadeIn(.08).play();
  motion.animState=nextState;
 }
 motion.target.set(data.x,0,data.z);
 item.object.rotation.y=Number(data.yaw)||0;
}
function applyMonsterState(data){
 if(!monster||!data||!Number.isFinite(data.x)||!Number.isFinite(data.z))return;
 monster.position.set(data.x,0,data.z);
 monster.rotation.y=Number(data.yaw)||0;
 if(Number.isFinite(data.alert))monsterAlert=data.alert;
}
function broadcastMonsterState(){
 if(!multiplayerChannel||!monster||!multiplayerUser||monsterAuthorityId!==multiplayerUser.id)return;
 multiplayerChannel.send({type:'broadcast',event:'monster_state',payload:{authorityId:multiplayerUser.id,x:monster.position.x,z:monster.position.z,yaw:monster.rotation.y,alert:monsterAlert}});
}
function startMultiplayerSync(){
 if(multiplayerTimer)clearInterval(multiplayerTimer);
 multiplayerTimer=setInterval(()=>{
  if(!multiplayerChannel||!multiplayerRoom||!camera||!started)return;
  multiplayerChannel.send({type:'broadcast',event:'player_state',payload:{id:multiplayerUser.id,name:multiplayerName,x:camera.position.x,y:camera.position.y,z:camera.position.z,yaw,inside:insideInterior,monsterAuthorityId}});
   if(insideInterior&&monster&&monsterAuthorityId===multiplayerUser.id)broadcastMonsterState();
  for(const [id,item] of remotePlayers){if(Date.now()-item.lastSeen>6000){scene?.remove(item.object);remotePlayers.delete(id)}}
 },50);
}
async function leaveMultiplayer(){
 if(multiplayerTimer){clearInterval(multiplayerTimer);multiplayerTimer=null}
 if(multiplayerChannel){await supabase.removeChannel(multiplayerChannel);multiplayerChannel=null}
 if(multiplayerRoom){try{await supabase.rpc('leave_eclipse_room')}catch(e){console.warn(e)}}
 multiplayerRoom=null;monsterAuthorityId=null;latestMonsterState=null;updateOnlineCount();
 for(const item of remotePlayers.values())scene?.remove(item.object);
 remotePlayers.clear();$('mp-room-info').classList.add('hidden');setNetworkStatus('Ты вышел из комнаты.');
}
function updateRemoteAvatars(dt){
 for(const item of remotePlayers.values()){
  // Scene transitions rebuild the world with scene.clear(). Reattach remote avatars
  // here as a persistent invariant, not only once during enterInterior().
  if(item.object.parent!==scene)scene.add(item.object);
  const motion=item.object.userData;
  const root=item.object.position;
  // Render slightly ahead of the latest snapshot using measured velocity; cap prediction to avoid overshoot.
  const age=motion.snapshotTime?Math.max(0,Math.min(.12,(performance.now()-motion.snapshotTime)/1000)):0;
  const px=motion.target.x+motion.velocity.x*age;
  const pz=motion.target.z+motion.velocity.z*age;
  const dx=px-root.x,dz=pz-root.z;
  const distance=Math.hypot(dx,dz);
  if(distance>5){root.x=px;root.z=pz;}
  else{const blend=1-Math.exp(-38*dt);root.x+=dx*blend;root.z+=dz*blend;}
  motion.mixer.update(dt);
 }
}
function toast(message){$('toast').textContent=message;$('toast').style.display='block';clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('toast').style.display='none',2600)}
function createWorld(){
 scene=new THREE.Scene();scene.background=new THREE.Color(0x080e11);scene.fog=new THREE.FogExp2(0x080e11,.018);
 camera=new THREE.PerspectiveCamera(75,innerWidth/innerHeight,.1,500);camera.position.set(0,1.7,8);
 renderer=new THREE.WebGLRenderer({antialias:true});renderer.xr.enabled=true;renderer.xr.setReferenceSpaceType('local-floor');renderer.domElement.id='world';renderer.setSize(innerWidth,innerHeight);renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.outputColorSpace=THREE.SRGBColorSpace;document.body.prepend(renderer.domElement);const vrButton=VRButton.createButton(renderer);vrButton.id='vr-button';vrButton.textContent='ENTER VR';document.body.appendChild(vrButton);renderer.xr.addEventListener('sessionstart',()=>{camera.position.y=0;for(const k in keys)keys[k]=false;});renderer.xr.addEventListener('sessionend',()=>{camera.position.y=1.7;for(const k in keys)keys[k]=false;});
 scene.add(new THREE.HemisphereLight(0x617080,0x10130f,.48));
 const moon=new THREE.DirectionalLight(0x879aab,.55);moon.position.set(-30,50,-20);moon.castShadow=true;scene.add(moon);
 const ground=new THREE.Mesh(new THREE.PlaneGeometry(500,500),new THREE.MeshStandardMaterial({color:0x202820,roughness:1}));ground.rotation.x=-Math.PI/2;ground.receiveShadow=true;scene.add(ground);
 flashlight=new THREE.SpotLight(0xffedc4,38,38,Math.PI/5,.45,1.5);flashlight.castShadow=true;camera.add(flashlight);flashlight.position.set(0,0,0);flashlight.target.position.set(0,0,-1);camera.add(flashlight.target);scene.add(camera);
 const trunkMat=new THREE.MeshStandardMaterial({color:0x30271f}),crownMat=new THREE.MeshStandardMaterial({color:0x19271e});
 for(let i=0;i<190;i++){const x=(Math.random()-.5)*190,z=(Math.random()-.5)*190;if(Math.hypot(x,z+23)<25)continue;const h=5+Math.random()*5;const trunk=new THREE.Mesh(new THREE.CylinderGeometry(.22,.42,h,6),trunkMat);trunk.position.set(x,h/2,z);trunk.castShadow=true;scene.add(trunk);const crown=new THREE.Mesh(new THREE.ConeGeometry(2.2,5,7),crownMat);crown.position.set(x,h+1.5,z);crown.castShadow=true;scene.add(crown);treeColliders.push({x,z,r:1.05})}
 const building=new THREE.Mesh(new THREE.BoxGeometry(12,6,9),new THREE.MeshStandardMaterial({color:0x41443d,roughness:1}));building.position.set(0,3,-23);building.castShadow=true;scene.add(building);
 const roof=new THREE.Mesh(new THREE.BoxGeometry(13,.5,10),new THREE.MeshStandardMaterial({color:0x171b18}));roof.position.set(0,6.2,-23);scene.add(roof);
 const door=new THREE.Mesh(new THREE.BoxGeometry(2,3.2,.15),new THREE.MeshStandardMaterial({color:0x17120e}));door.position.set(0,1.6,-18.4);scene.add(door);
 for(const x of [-4,4]){const w=new THREE.Mesh(new THREE.PlaneGeometry(1.2,1.1),new THREE.MeshBasicMaterial({color:0x9d8a60}));w.position.set(x,3.6,-18.43);scene.add(w)}
 for(const z of [-8,-16,-31,-42]){const pole=new THREE.Mesh(new THREE.CylinderGeometry(.07,.1,4,6),new THREE.MeshStandardMaterial({color:0x252b29}));pole.position.set(5,2,z);scene.add(pole);const lamp=new THREE.PointLight(0x9aab9e,1.1,9);lamp.position.set(5,3.8,z);scene.add(lamp)}
 startAmbient();
}
function startAmbient(){try{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;ambient=new AC();ambientGain=ambient.createGain();ambientGain.gain.value=volume*.12;ambientGain.connect(ambient.destination);const b=ambient.createBuffer(1,ambient.sampleRate*2,ambient.sampleRate),d=b.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=(Math.random()*2-1)*.18;const s=ambient.createBufferSource();s.buffer=b;s.loop=true;const f=ambient.createBiquadFilter();f.type='lowpass';f.frequency.value=240;s.connect(f);f.connect(ambientGain);s.start()}catch(e){console.warn('Ambient audio unavailable',e)}}
function blocked(x,z){
 const r=.42;
 if(insideInterior){
  if(x<-69+r||x>69-r||z<-69+r||z>69-r)return true;
  for(const w of interiorWalls){if(x>w.x-w.w/2-r&&x<w.x+w.w/2+r&&z>w.z-w.d/2-r&&z<w.z+w.d/2+r)return true}
  return false;
 }
 // Наружная оболочка дома: вход открыт только в центре фасада.
 const insideHouse=(x>-6.45&&x<6.45&&z>-27.7&&z<-18.25);
 const doorway=x>-1.25&&x<1.25&&z>-21&&z<-17.8;
 if(insideHouse&&!doorway)return true;
 for(const t of treeColliders){const dx=x-t.x,dz=z-t.z,min=t.r+r;if(dx*dx+dz*dz<min*min)return true}
 return false;
}
function addInteriorWall(x,z,w,d,h=7,color=0x34333a){
 const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),new THREE.MeshStandardMaterial({color,roughness:.92}));
 mesh.position.set(x,h/2,z);mesh.castShadow=true;mesh.receiveShadow=true;scene.add(mesh);
 interiorWalls.push({x,z,w,d});
}
function enterInterior(){
 insideInterior=true;interiorWalls.length=0;scene.clear();scene.background=new THREE.Color(0x08070d);scene.fog=new THREE.FogExp2(0x08070d,.0035);scene.add(camera);
 // Reattach multiplayer avatars after rebuilding the interior scene; scene.clear() detached them.
 for(const item of remotePlayers.values()){scene.add(item.object);}
 // Keep the existing monster instance visible after the scene transition.
 if(monster)scene.add(monster);
 scene.add(new THREE.HemisphereLight(0x93869c,0x211a22,.62));
 const mat=(color,roughness=.88,metalness=0)=>new THREE.MeshStandardMaterial({color,roughness,metalness});
 const plaster=mat(0x514950),darkWall=mat(0x29262e),wood=mat(0x39271d),floorMat=mat(0x39343a),rug=mat(0x4b2830),brass=mat(0x80613b,.42,.55);
 const addBox=(x,y,z,w,h,d,m,collide=false)=>{const o=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);o.position.set(x,y,z);o.castShadow=true;o.receiveShadow=true;scene.add(o);if(collide)interiorWalls.push({x,z,w:w+.35,d:d+.35});return o};
 const light=(x,y,z,color=0xffc98b,power=18,range=18)=>{const l=new THREE.PointLight(color,power,range);l.position.set(x,y,z);scene.add(l);return l};
 const floor=(x,z,w,d,color=floorMat)=>{const o=new THREE.Mesh(new THREE.PlaneGeometry(w,d),color);o.rotation.x=-Math.PI/2;o.position.set(x,.015,z);o.receiveShadow=true;scene.add(o)};
 // Просторный внутренний корпус: несколько крыльев и длинный центральный холл.
 floor(0,0,140,140);const ceiling=new THREE.Mesh(new THREE.PlaneGeometry(140,140),mat(0x17141b));ceiling.rotation.x=Math.PI/2;ceiling.position.y=9;scene.add(ceiling);
 const wall=(x,z,w,d,h=8,m=plaster)=>addInteriorWall(x,z,w,d,h,m.color.getHex());
 // Внешние стены и декоративные панели.
 wall(0,-70,140,1,9,darkWall);wall(0,70,140,1,9,darkWall);wall(-70,0,1,140,9,darkWall);wall(70,0,1,140,9,darkWall);
 for(let z=-60;z<=60;z+=12){addBox(-69.35,4.2,z,.22,8,.35,brass);addBox(69.35,4.2,z,.22,8,.35,brass)}
 // Главный холл и проходы в жилые крылья.
 for(const z of [-60,-33,-3,27,57]){wall(-23,z,1,13);wall(23,z,1,13)}
 // Открытые проёмы в боковые стены холла оставлены между сегментами.
 // Левая часть: библиотека, кабинет, спальня, ванная и кладовая.
 for(const z of [-33,-3,27,57]){wall(-46,z,12,1);wall(-46,z,12,1);wall(-55,z,10,1);wall(-37,z,10,1)}
 // Правая часть: столовая, кухня, гостевая, мастерская и зимний сад.
 for(const z of [-33,-3,27,57]){wall(46,z,12,1);wall(55,z,10,1);wall(37,z,10,1)}
 // Поперечные перегородки с дверными проёмами в каждом помещении.
 // Дверные проёмы между комнатами остаются свободными.
 // Центральная лестничная площадка и дальний зал.
 wall(-15,-53,16,1);wall(15,-53,16,1);wall(-15,53,16,1);wall(15,53,16,1);
 // Обрамления дверей и двери, часть приоткрыта для навигации.
 for(const x of [-46,-34,34,46])for(const z of [-48,-18,12,42]){
  addBox(x,3.8,z,.18,7,.18,brass);
 }
 // Ковры и центральная дорожка.
 floor(0,0,10,112,mat(0x33262b));for(const z of [-48,-24,0,24,48])floor(0,z,18,8,rug);
 // Декоративные колонны, основания и капители.
 for(const x of [-18,18])for(const z of [-54,-36,-18,0,18,36,54]){
  const c=new THREE.Mesh(new THREE.CylinderGeometry(.65,.85,8,12),darkWall);c.position.set(x,4,z);c.castShadow=true;scene.add(c);interiorWalls.push({x,z,w:2,d:2});
  addBox(x,7.8,z,1.8,.35,1.8,brass);addBox(x,.25,z,1.8,.5,1.8,brass);
 }
 // Люстры и настенные светильники с разными оттенками.
 for(const z of [-48,-24,0,24,48]){const l=light(0,7.5,z,0xffd39b,48,30);addBox(0,8.35,z,2.4,.18,2.4,brass);for(let a=0;a<4;a++){const dx=Math.cos(a*Math.PI/2)*1.25,dz=Math.sin(a*Math.PI/2)*1.25;addBox(dx,7.6,z+dz,.12,1.3,.12,brass)}}
 for(const x of [-66,-26,26,66])for(const z of [-58,-30,0,30,58]){light(x,4.8,z,0xffb875,5,12);addBox(x,4.2,z,.3,1.2,.3,brass)}
 // Мебель: диваны, столы, шкафы, кровати, книжные полки и кухонные стойки.
 const bed=(x,z)=>{addBox(x,.55,z,6,1,9,wood,true);addBox(x,1.15,z-3.1,5.7,.35,2.1,mat(0xd0c3b4));addBox(x,1.18,z+1,5.6,.25,4.8,mat(0x66505b));addBox(x,1.5,z-3.2,5.8,.5,.5,mat(0xe0d5c7))};
 const bookshelf=(x,z)=>{addBox(x,3,z,1,6,10,wood,true);for(let y=1;y<6;y+=1.35)addBox(x-.58,y,z,.18,.12,9.5,brass);for(let i=0;i<18;i++)addBox(x-.4,1.5+(i%4)*1.35,z-4.1+Math.floor(i/4)*1.8,.22,1,.65,mat([0x665044,0x394b50,0x655d42,0x513a49][i%4]))};
 const table=(x,z,w=8,d=4)=>{addBox(x,1,z,w,.45,d,wood,true);for(const dx of [-w/2+.5,w/2-.5])for(const dz of [-d/2+.5,d/2-.5])addBox(x+dx,.48,z+dz,.35,.95,.35,darkWall)};
 // Библиотека слева, кабинет и личные комнаты.
 bookshelf(-65,-48);bookshelf(-65,-20);bookshelf(-27,-48);table(-48,-34,9,4);
 addBox(-48,.8,-5,9,1.5,4,wood,true);addBox(-48,1.65,-5,9,.2,4,mat(0x49352b));
 for(const x of [-59,-42])bed(x,22);
 addBox(-62,2,47,5,4,2,wood,true);addBox(-29,2,47,5,4,2,wood,true);
 // Столовая и кухня справа.
 table(48,-46,12,6);for(const x of [43,48,53]){addBox(x,.7,-40,1.4,1.4,1.4,wood,true);addBox(x,1.5,-40,1.5,.18,1.5,mat(0x5c4436))}
 addBox(64,1.1,-8,8,2.2,3,wood,true);addBox(64,2.35,-8,8,.25,3,mat(0x77716a));for(let x=61;x<=67;x+=3)addBox(x,2.7,-8,1.5,.5,1.5,mat(0x222326));
 addBox(31,1.3,-4,4,2.6,12,mat(0x55575a),true);addBox(31,2.7,-4,4,.2,12,mat(0x8a8275));
 // Гостиная: диваны, кресла, журнальный столик и камин.
 addBox(48,.9,22,12,1.8,3,mat(0x51404a),true);addBox(48,1.7,23.5,12,1.2,.5,mat(0x51404a));addBox(40,.9,12,3,1.8,8,mat(0x51404a),true);table(51,12,5,3);
 addBox(65,2,30,1,4,9,darkWall,true);addBox(64.3,1.4,30,.25,2.4,5,mat(0x5a3426));light(64,3,30,0xff7a36,9,8);
 // Зимний сад и мастерская в дальнем крыле.
 for(const z of [38,48,58]){const pane=new THREE.Mesh(new THREE.BoxGeometry(.12,5,7),new THREE.MeshStandardMaterial({color:0x53636a,metalness:.5,roughness:.25,transparent:true,opacity:.42}));pane.position.set(67,3,z);scene.add(pane)}
 table(47,48,10,5);addBox(31,1.5,48,4,3,8,wood,true);
 // Картины, панели, плинтусы и балки делают комнаты визуально насыщеннее.
 for(const z of [-58,-38,-8,22,52])for(const x of [-68,-24,24,68]){
  addBox(x,3.7,z,.16,2.8,3.8,brass);addBox(x,3.7,z,.2,2.4,3.3,mat(0x3c3438));
 }
 for(let z=-60;z<=60;z+=10){addBox(0,8.55,z,138,.18,.22,darkWall)}
 // Лестница в дальнем конце — декоративный подъём на закрытую галерею.
 for(let i=0;i<9;i++)addBox(-8+i*.85,.18+i*.22,-61-i*.35,1.1,.35,7,wood,true);
 light(0,8,-8,0xffd49a,105,46);light(-48,6,-34,0x9ca8d1,24,25);light(48,6,34,0x8eabc0,22,24);

 // Полная отделка: панели, плинтусы, потолочные балки и паркетные секции.
 const panelMat=mat(0x44343a),tileMat=mat(0x55545a),glassMat=new THREE.MeshStandardMaterial({color:0x78909a,metalness:.35,roughness:.2,transparent:true,opacity:.38});
 for(const x of [-68.8,68.8])for(let z=-62;z<=62;z+=4){addBox(x,1.1,z,.16,2.1,3.7,panelMat);addBox(x,2.25,z,.2,.12,3.7,brass);addBox(x,.12,z,.22,.24,3.7,brass)}
 for(const z of [-68.8,68.8])for(let x=-62;x<=62;x+=4){addBox(x,1.1,z,3.7,2.1,.16,panelMat);addBox(x,2.25,z,3.7,.12,.2,brass)}
 for(let z=-64;z<=64;z+=8){addBox(-46,8.35,z,44,.22,.3,darkWall);addBox(46,8.35,z,44,.22,.3,darkWall)}
 // Дверные коробки и створки в боковые комнаты, оставляя проходы проходимыми.
 for(const x of [-23,23])for(const z of [-48,-18,12,42]){
  addBox(x,3.3,z-3,.18,6.6,.18,brass);addBox(x,3.3,z+3,.18,6.6,.18,brass);addBox(x,6.6,z, .2,.18,6.2,brass);
  const door=addBox(x+(x<0?1.1:-1.1),2.9,z,2.1,5.8,.18,wood);door.rotation.y=x<0?-.18:.18;
  addBox(x+(x<0?1.1:-1.1),3,z,.06,4.7,.06,brass);
 }
 // Окна с глубокими рамами вдоль наружных стен.
 for(const z of [-52,-28,2,32,58])for(const x of [-68.9,68.9]){
  addBox(x,4,z,.28,4.4,5.5,darkWall);addBox(x+(x<0?.18:-.18),4,z,.12,3.7,4.8,glassMat);
  addBox(x,4,z,.32, .14,5.7,brass);addBox(x,4,z,.32,3.9,.14,brass);
  addBox(x,4,z,.32,3.9,.14,brass);
 }
 // Комнатный декор и индивидуальная мебель.
 // Библиотека: письменный стол, кресло, глобус и лампа.
 table(-49,-39,8,3);addBox(-49,1.2,-37,1.4,2.2,1.4,mat(0x514b48),true);
 const globe=new THREE.Mesh(new THREE.SphereGeometry(.65,18,14),mat(0x64716a));globe.position.set(-49,2.7,-39);scene.add(globe);
 light(-49,3.2,-39,0xffd18b,3,7);
 // Кабинет: столешница, монитор/бумаги, шкафы и кресло.
 table(-49,-8,8,3);addBox(-49,1.65,-8,2.5,.08,1.7,mat(0x9b9180));addBox(-49,2.1,-8,.9,.8,.12,mat(0x1d2528));
 addBox(-49,.8,-13,2,1.6,2,mat(0x493a35),true);
 // Спальни: прикроватные тумбы, лампы, коврики и комоды.
 for(const x of [-59,-42]){addBox(x-3,.65,18,1.6,1.3,1.6,wood,true);addBox(x+3,.65,18,1.6,1.3,1.6,wood,true);light(x-3,1.8,18,0xffc47d,2,6);addBox(x,1,29,6,2,2,wood,true)}
 // Ванная комната: плитка, ванна, раковины и зеркало.
 for(let x=-62;x<=-31;x+=3)for(let z=32;z<=51;z+=3)addBox(x,.025,z,2.9,.035,2.9,tileMat);
 addBox(-57,.8,48,7,1.2,3,mat(0xaaa9a5),true);addBox(-57,1.45,48,6.5,.12,2.5,mat(0xd0d0cc));
 addBox(-39,1,48,3,2,2,mat(0xaaa9a5),true);addBox(-39,2.3,48,3,.12,2,mat(0xd4d0c9));
 addBox(-48,3.2,56,8,3,.12,glassMat);
 // Столовая: сервировка, вазоны, свечи и посуда.
 for(const x of [44,48,52]){addBox(x,1.32,-46,.8,.12,.8,mat(0xd2c7b5));light(x,1.8,-46,0xffd18b,.7,3)}
 addBox(48,1.55,-46,.7,.5,.7,mat(0x8c4c39)); 
 // Кухня: полки, шкафчики, холодильник, раковина и подвесные светильники.
 for(const z of [-13,-9,-5,-1]){addBox(64,3.7,z,3.8,1.1,2.8,wood,true);addBox(64,4.3,z,3.9,.12,2.9,brass)}
 addBox(68,2.2,-8,2.2,4.4,2.2,mat(0x777b7b),true);addBox(59,1.3,-8,2.8,.25,1.8,mat(0x9b9b95));
 for(const z of [-12,-4])light(58,5,z,0xffd5a0,4,9);
 // Гостиная: торшеры, книжный столик, часы и декоративные растения.
 for(const [x,z] of [[39,17],[57,17],[39,28],[57,28]]){addBox(x,.8,z,1.3,1.6,1.3,mat(0x51404a),true);light(x,2.2,z,0xffc77d,2,7)}
 addBox(65,5,18,.2,2.2,2.2,brass);const clock=new THREE.Mesh(new THREE.CircleGeometry(.82,32),mat(0xaaa18e));clock.position.set(64.85,5,18);clock.rotation.y=Math.PI/2;scene.add(clock);
 // Мастерская: стеллажи, ящики, верстак и инструменты как декоративные силуэты.
 for(const z of [40,46,52]){addBox(31,2,z,3,4,2,wood,true);for(let y=1;y<4;y++)addBox(29.35,y,z, .12,.1,1.8,brass)}
 table(42,57,9,3);for(let i=0;i<5;i++)addBox(39+i*1.5,2.2,57,.16,1.2,.16,brass);
 // Зимний сад: кадки, высокие растения и дорожка.
 for(const [x,z] of [[38,42],[55,42],[38,58],[55,58],[46,35],[46,64]]){
  const pot=new THREE.Mesh(new THREE.CylinderGeometry(.65,.48,.9,12),mat(0x554039));pot.position.set(x,.45,z);scene.add(pot);
  const stem=new THREE.Mesh(new THREE.CylinderGeometry(.07,.1,2.5,8),mat(0x354a35));stem.position.set(x,2,z);scene.add(stem);
  for(let a=0;a<5;a++){const leaf=new THREE.Mesh(new THREE.SphereGeometry(.55,10,8),mat(0x344c39));leaf.scale.set(1.4,.28,.45);leaf.position.set(x+Math.cos(a*1.25)*.65,2.5+Math.sin(a)*.35,z+Math.sin(a*1.25)*.65);scene.add(leaf)}
 }
 // Декоративные картины с цветными полотнами и рамами.
 for(const [x,z,col] of [[-68,-44,0x59616a],[-68,-4,0x73534a],[-68,36,0x58634f],[68,-44,0x62546b],[68,-4,0x6a5a43],[68,36,0x4d6268]]){
  addBox(x+(x<0?.18:-.18),4,z, .12,2.4,3.4,brass);
  addBox(x+(x<0?.26:-.26),4,z,.08,2.05,3.05,mat(col));
 }
 // Небольшие коврики в проходах и напольные световые акценты.
 for(const [x,z] of [[-48,-20],[-48,12],[-48,42],[48,-20],[48,12],[48,42]])floor(x,z,10,6,mat(0x49353b));
 for(const x of [-20,20])for(const z of [-56,-28,0,28,56]){const glow=light(x,.35,z,0x8b9bc2,1.5,5);glow.castShadow=false}
 camera.position.set(0,1.7,58);yaw=0;pitch=0;camera.rotation.set(0,0,0);setupMission();
  if(multiplayerChannel&&multiplayerUser){
   // Give existing room members time to deliver their current inside/authority state.
   // Without this grace period a late entrant can incorrectly elect itself as a second authority.
   if(!monsterAuthorityId)monsterAuthorityElectionAt=Date.now()+1400;
   if(latestMonsterState)applyMonsterState(latestMonsterState);
   multiplayerChannel.send({type:'broadcast',event:'monster_request',payload:{id:multiplayerUser.id}});
  }
  createStoryClues();
 toast('Что-то не так… За дверью оказался целый особняк.');
}

let photographed=0,anomalyTargets=[],exitTarget=null,missionWon=false,monster=null;
const raycaster=new THREE.Raycaster();
const storyClues=[];
let storyReading=false,storyFound=0;
const storyEntries=[
 {id:'clue-01',title:'ДЕЛО № 17',chapter:'ГЛАВА I — ПРИБЫТИЕ',x:0,z:49,text:'14 октября 1987 года. Нас вызвали к дому на окраине леса. Местные говорят, что по ночам в окнах появляется свет, хотя электричество отключено уже много лет.\n\nНачальство велело не задавать вопросов и не приближаться к северному крылу. В конверте лежала фотография дома. На обороте чужим почерком: «Он замечает тех, кто смотрит на него».'},
 {id:'clue-02',title:'ДНЕВНИК СМОТРИТЕЛЯ',chapter:'ГЛАВА I — ПРИБЫТИЕ',x:-48,z:-34,text:'Я работал здесь смотрителем. Сначала пропали часы. Потом фотографии начали меняться: на новых снимках появлялся силуэт, которого не было во время съёмки.\n\nХозяин приказал закрыть зеркала тканью. Он сказал, что отражение иногда запаздывает. А однажды оно вообще не повторило его движения.'},
 {id:'clue-03',title:'ПЛАН ЭВАКУАЦИИ',chapter:'ГЛАВА II — ЗАПЕРТЫЕ КОМНАТЫ',x:-48,z:22,text:'План дома не совпадает с тем, что находится за дверями. Коридор на плане заканчивается стеной, но за ней слышны шаги.\n\nЕсли вы нашли этот лист, не доверяйте указателям выхода. Дом переставляет комнаты, когда остаётся без наблюдателей.'},
 {id:'clue-04',title:'ЗАПИСЬ НА ПЛЁНКЕ',chapter:'ГЛАВА II — ЗАПЕРТЫЕ КОМНАТЫ',x:48,z:-46,text:'Аудиозапись, расшифровка: «Мы думали, что это животное. Но оно появляется только на фотографиях, сделанных после полуночи. На плёнке оно стоит ближе, чем в комнате. Каждый новый кадр — ещё ближе».\n\nКонец записи испорчен помехами. Перед отключением слышно три коротких удара.'},
 {id:'clue-05',title:'ПИСЬМО ЭЛЕНЫ',chapter:'ГЛАВА III — ИМЯ В ТЕМНОТЕ',x:48,z:48,text:'Если кто-нибудь найдёт это письмо, передайте его моей сестре. Я не исчезла. Я просто осталась по ту сторону двери, которую никто не видит.\n\nДом питается воспоминаниями. Он показывает знакомые места, чтобы человек сам пошёл туда. Не отвечайте голосам, даже если они называют вас по имени.'},
 {id:'clue-06',title:'ЛАБОРАТОРНЫЙ ОТЧЁТ',chapter:'ГЛАВА III — ИМЯ В ТЕМНОТЕ',x:0,z:-40,text:'Объект реагирует на внимание и свет. Фотографии фиксируют его положение лучше человеческого зрения. Предположение: аномалия не перемещается обычным способом — она меняет то, что наблюдатель считает реальным.\n\nРекомендация: собрать пять независимых снимков и сопоставить их с планом здания.'},
 {id:'clue-07',title:'ПОСЛЕДНЕЕ СООБЩЕНИЕ',chapter:'ГЛАВА IV — ВЫХОД',x:-27,z:0,text:'Группа разделилась. Я слышу остальных по рации, но каждый утверждает, что находится в другом месте. Возможно, мы уже не в одном доме.\n\nЕсли вы дошли до этого места, значит, выход скоро появится. Не пытайтесь унести всё. Возьмите доказательства и уходите.'},
 {id:'clue-08',title:'ПРИКАЗ № 0',chapter:'ГЛАВА IV — ВЫХОД',x:27,z:0,text:'Проект «Затмение» не был расследованием. Дом построили вокруг найденной в лесу аномалии. Наблюдатели должны были измерять её и удерживать границы.\n\nПоследняя запись руководителя: «Мы не заперли его внутри. Мы построили дом, чтобы не дать ему заметить, что снаружи существует мир».'}
];
function createStoryClues(){
 storyClues.length=0;storyFound=0;
 for(const entry of storyEntries){
  const group=new THREE.Group();group.position.set(entry.x,.95,entry.z);
  const paper=new THREE.Mesh(new THREE.BoxGeometry(.42,.56,.045),new THREE.MeshStandardMaterial({color:0xd6cfad,roughness:.95,emissive:0x28251a}));
  paper.rotation.y=Math.PI;group.add(paper);
  const mark=new THREE.Mesh(new THREE.BoxGeometry(.25,.035,.012),new THREE.MeshBasicMaterial({color:0x4d3025}));
  mark.position.set(0,.1,.03);group.add(mark);
  const glow=new THREE.PointLight(0xb4d9c4,.65,3);glow.position.y=.35;group.add(glow);
  const ring=new THREE.Mesh(new THREE.TorusGeometry(.38,.018,6,20),new THREE.MeshBasicMaterial({color:0x9bc7b2,transparent:true,opacity:.65}));
  ring.rotation.x=Math.PI/2;ring.position.y=-.35;group.add(ring);
  group.userData.storyId=entry.id;scene.add(group);storyClues.push({entry,object:group,found:false});
 }
}
function interactStoryClue(){
 if(storyReading)return true;
 let nearest=null,best=3.5;
 for(const clue of storyClues){if(clue.found)continue;const d=Math.hypot(camera.position.x-clue.object.position.x,camera.position.z-clue.object.position.z);if(d<best){best=d;nearest=clue}}
 if(!nearest)return false;
 nearest.found=true;storyFound++;
 nearest.object.visible=false;
 $('story-chapter').textContent=nearest.entry.chapter;
 $('story-title').textContent=nearest.entry.title;
 $('story-text').textContent=nearest.entry.text;
 $('story-progress').textContent='НАЙДЕНО ДОКУМЕНТОВ: '+storyFound+' / '+storyEntries.length;
 $('story-panel').classList.remove('hidden');storyReading=true;
 if(document.pointerLockElement)document.exitPointerLock();
 toast('Найден документ: '+nearest.entry.title);
 return true;
}
function closeStory(){
 $('story-panel').classList.add('hidden');storyReading=false;
 if(started&&renderer)renderer.domElement.requestPointerLock();
}
function updateMission(){
 const count=$('mission-count'),step=$('mission-step'),panel=$('mission');
 if(count)count.textContent='Аномалии сфотографированы: '+photographed+' / 5';
 if(photographed>=5){panel?.classList.add('complete');if(step)step.textContent='Доказательства собраны. Найди переместившийся выход и подойди к нему.'}
}
function addAnomaly(name,x,y,z,kind=0){
 const group=new THREE.Group();group.position.set(x,y,z);scene.add(group);
 const glow=new THREE.PointLight(0x9bd5c2,3,9);glow.position.set(0,1,0);group.add(glow);
 const core=new THREE.Mesh(new THREE.IcosahedronGeometry(.55,1),new THREE.MeshStandardMaterial({color:kind%2?0x8e627e:0x9cb6a6,emissive:0x243b35,roughness:.3,metalness:.2}));
 core.position.y=1.25;group.add(core);
 const ring=new THREE.Mesh(new THREE.TorusGeometry(.9,.035,8,32),new THREE.MeshBasicMaterial({color:0xb8d6c7}));ring.position.y=1.25;group.add(ring);
 const plinth=new THREE.Mesh(new THREE.CylinderGeometry(.65,.8,.55,12),new THREE.MeshStandardMaterial({color:0x29242a,roughness:.7}));plinth.position.y=.25;group.add(plinth);
 group.userData={anomaly:true,name,photographed:false};anomalyTargets.push(group);
}
function createMonster(){
 monster=new THREE.Group();monster.position.set(0,0,-35);scene.add(monster);
 const hide=new THREE.MeshStandardMaterial({color:0x171b18,roughness:.96}),ridge=new THREE.MeshStandardMaterial({color:0x30332b,roughness:1}),bone=new THREE.MeshStandardMaterial({color:0x887d66,roughness:.8}),hoof=new THREE.MeshStandardMaterial({color:0x090b0a,roughness:.65}),eyeMat=new THREE.MeshStandardMaterial({color:0xc9d9a0,emissive:0x82934b,emissiveIntensity:1.8});
 const part=(geo,mat,x,y,z,rx=0,ry=0,rz=0)=>{const m=new THREE.Mesh(geo,mat);m.position.set(x,y,z);m.rotation.set(rx,ry,rz);m.castShadow=true;m.receiveShadow=true;monster.add(m);return m};
 part(new THREE.CapsuleGeometry(.48,1.45,6,12),hide,0,1.65,0);
 part(new THREE.SphereGeometry(.57,16,12),ridge,0,2.25,-.02).scale.set(1.15,.72,.72);
 part(new THREE.CylinderGeometry(.2,.34,1.05,12),hide,0,2.85,-.12,-.22);
 part(new THREE.SphereGeometry(.42,16,12),hide,0,3.38,-.3).scale.set(.8,.82,1.08);
 part(new THREE.ConeGeometry(.25,.78,12),ridge,0,3.18,-.78,Math.PI/2).scale.set(1,.75,1);
 part(new THREE.SphereGeometry(.19,12,10),hoof,0,3.22,-1.05).scale.set(1,.7,1.2);
 for(const x of [-.24,.24]){part(new THREE.SphereGeometry(.095,12,10),eyeMat,x,3.48,-.64);part(new THREE.ConeGeometry(.13,.5,8),hide,x*1.65,3.72,-.16,-.35,0,x<0?-.28:.28)}
 for(const side of [-1,1]){
  let x=side*.25,y=3.68,z=-.18;const segments=[[.12,.42,-.02],[.32,.38,-.03],[.22,.34,-.08],[.35,.24,-.1],[.18,.34,.02]];
  for(let i=0;i<segments.length;i++){const [dx,dy,dz]=segments[i],nx=x+side*dx,ny=y+dy,nz=z+dz,a=new THREE.Vector3(x,y,z),b=new THREE.Vector3(nx,ny,nz),v=b.clone().sub(a);const m=part(new THREE.CylinderGeometry(Math.max(.025,.085-i*.012),.105-i*.012,v.length(),7),bone,(x+nx)/2,(y+ny)/2,(z+nz)/2);m.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),v.normalize());x=nx;y=ny;z=nz}
  for(let i=0;i<3;i++){const bx=side*(.43+i*.2),by=4.05+i*.22,a=new THREE.Vector3(bx,by,-.22),b=new THREE.Vector3(bx+side*.18,by+.48,-.25),v=b.clone().sub(a);const m=part(new THREE.CylinderGeometry(.018,.055,v.length(),7),bone,a.x+v.x/2,a.y+v.y/2,a.z+v.z/2);m.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),v.normalize())}
 }
 for(const side of [-1,1]){part(new THREE.CapsuleGeometry(.13,.95,4,8),hide,side*.57,1.9,-.08,0,0,side*-.22);part(new THREE.SphereGeometry(.17,10,8),ridge,side*.72,1.28,-.22);for(let f=0;f<3;f++)part(new THREE.ConeGeometry(.045,.3,6),hoof,side*(.63+f*.1),1.08,-.32)}
 for(const side of [-1,1]){part(new THREE.CapsuleGeometry(.19,.85,5,8),hide,side*.27,.62,.03,0,0,side*.08);part(new THREE.SphereGeometry(.23,10,8),ridge,side*.27,.18,-.08);part(new THREE.BoxGeometry(.24,.22,.38),hoof,side*.27,.1,-.2);part(new THREE.BoxGeometry(.1,.18,.28),hoof,side*.4,.09,-.21)}
 for(let i=0;i<6;i++)part(new THREE.ConeGeometry(.12,.42,7),bone,0,2.25-i*.27,.43,.65);
 monster.userData={anomaly:true,name:'Оленья фигура',photographed:false};anomalyTargets.push(monster);
}

// Свободное блуждание по доступным клеткам всего особняка.
let monsterWanderGoal=null,monsterWanderPickTimer=0,monsterPauseTimer=0;
let monsterAlert=0,monsterLastSeen=new THREE.Vector3();
let scareCooldown=8,scareActive=false,scareTimer=null;
function triggerScare(message='НЕ ОБОРАЧИВАЙСЯ'){
 if(scareActive||!started||!insideInterior)return;scareActive=true;const overlay=$('scare-overlay'),label=$('scare-message');if(label)label.textContent=message;overlay?.classList.add('active');
 try{if(ambient?.state==='running'){const now=ambient.currentTime;const master=ambient.createGain();master.gain.setValueAtTime(.0001,now);master.gain.exponentialRampToValueAtTime(.2,now+.025);master.gain.exponentialRampToValueAtTime(.0001,now+1.12);master.connect(ambient.destination);for(const [type,begin,finish,level] of [['sawtooth',118,31,.13],['square',420,72,.055]]){const osc=ambient.createOscillator(),gain=ambient.createGain();osc.type=type;osc.frequency.setValueAtTime(begin*(.85+Math.random()*.3),now);osc.frequency.exponentialRampToValueAtTime(finish,now+.72);gain.gain.value=level;osc.connect(gain);gain.connect(master);osc.start(now);osc.stop(now+1.15)}}}catch(e){}
 clearTimeout(scareTimer);scareTimer=setTimeout(()=>{overlay?.classList.remove('active');scareActive=false},1250);
}
function setupMission(){
 photographed=0;missionWon=false;anomalyTargets=[];exitTarget=null;
 // Аномалии разбросаны по разным крыльям особняка, а не собраны у холла.
 addAnomaly('Парящий предмет',-48,0,-34,0);
 addAnomaly('Искажённая картина',-50,0,22,1);
 addAnomaly('Невозможная тень',48,0,-46,2);
 addAnomaly('Светящийся след',48,0,48,3);
 createMonster();monsterWanderGoal=null;monsterWanderPickTimer=0;monsterPauseTimer=0;monsterAlert=0;monsterLastSeen.copy(camera.position);updateMission();
}
function monsterSeesFlashlight(){
 if(!flashlight?.visible||!monster)return false;
 const origin=camera.position.clone();
 const direction=new THREE.Vector3();
 camera.getWorldDirection(direction);
 const toMonster=monster.position.clone().add(new THREE.Vector3(0,1.35,0)).sub(origin);
 const distance=toMonster.length();
 // Узкий луч: монстр реагирует только если игрок действительно направил фонарик на него.
 if(distance>34||direction.dot(toMonster.normalize())<Math.cos(THREE.MathUtils.degToRad(11)))return false;
 const beamRay=new THREE.Raycaster(origin,direction,0,34);
 const hits=beamRay.intersectObjects(scene.children,true);
 for(const hit of hits){
  let object=hit.object;
  while(object&&object!==monster)object=object.parent;
  if(object===monster)return true;
  // Первый попавшийся предмет закрывает луч — сквозь стены и мебель монстр не видит.
  if(hit.object.isMesh)return false;
 }
 return false;
}
let monsterRoute=[],monsterRouteTimer=0;
function findMonsterRoute(goal){
 const cell=2,limit=34;
 const toCell=(v)=>Math.max(0,Math.min(limit,Math.round((v+68)/cell)));
 const sx=toCell(monster.position.x),sz=toCell(monster.position.z);
 const tx=toCell(goal.x),tz=toCell(goal.z);
 const id=(x,z)=>z*(limit+1)+x;
 const open=(x,z)=>!blocked(x*cell-68,z*cell-68);
 const targetId=id(tx,tz),queue=[id(sx,sz)],prev=new Int32Array((limit+1)*(limit+1));prev.fill(-2);prev[queue[0]]=-1;
 let found=-1,head=0;
 while(head<queue.length){
  const cur=queue[head++];if(cur===targetId){found=cur;break}
  const x=cur%(limit+1),z=Math.floor(cur/(limit+1));
  for(const [nx,nz] of [[x+1,z],[x-1,z],[x,z+1],[x,z-1]]){
   if(nx<0||nz<0||nx>limit||nz>limit||!open(nx,nz))continue;
   const next=id(nx,nz);if(prev[next]!==-2)continue;prev[next]=cur;queue.push(next);
  }
 }
 if(found<0)return [];
 const path=[];for(let cur=found;cur!==-1;cur=prev[cur])path.push(new THREE.Vector3((cur%(limit+1))*cell-68,0,Math.floor(cur/(limit+1))*cell-68));
 path.reverse();return path;
}
function updateMonster(dt){
 if(!monster||!insideInterior||missionWon)return;
 if(multiplayerChannel){
  if(!monsterAuthorityId){
   // Do not elect during the entry race: remote player_state packets arrive every 50 ms.
   if(Date.now()<monsterAuthorityElectionAt){applyMonsterState(latestMonsterState);return;}
   const insidePeers=[...remotePlayers.entries()].filter(([,item])=>item.inside).map(([id])=>id);
   const candidates=[multiplayerUser?.id,...insidePeers].filter(Boolean).sort();
   monsterAuthorityId=candidates[0]||null;
   if(monsterAuthorityId===multiplayerUser?.id)multiplayerChannel.send({type:'broadcast',event:'monster_entered',payload:{id:monsterAuthorityId}});
  }
  if(monsterAuthorityId&&monsterAuthorityId!==multiplayerUser?.id){applyMonsterState(latestMonsterState);return;}
 }
 const distance=Math.hypot(camera.position.x-monster.position.x,camera.position.z-monster.position.z);
 const illuminated=monsterSeesFlashlight();
 if(illuminated){monsterAlert=1;monsterLastSeen.copy(camera.position)}
 else if(distance<23){monsterAlert=Math.min(1,monsterAlert+dt*1.4);monsterLastSeen.copy(camera.position)}
 else monsterAlert=Math.max(0,monsterAlert-dt*.18);
 let goal;
 if(monsterAlert>.12){
  goal=monsterLastSeen;
  monsterPauseTimer=0;
 }else{
  monsterWanderPickTimer-=dt;
  const reached=monsterWanderGoal&&Math.hypot(monsterWanderGoal.x-monster.position.x,monsterWanderGoal.z-monster.position.z)<2.2;
  if(!monsterWanderGoal||reached||monsterWanderPickTimer<=0){
   let candidate=null,candidateRoute=[];
   for(let attempt=0;attempt<28;attempt++){
    const x=-62+Math.random()*124,z=-62+Math.random()*124;
    if(blocked(x,z))continue;
    const test=new THREE.Vector3(x,0,z),route=findMonsterRoute(test);
    if(route.length>5){candidate=test;candidateRoute=route;break}
   }
   if(candidate){
    monsterWanderGoal=candidate;monsterRoute=candidateRoute;monsterRouteTimer=.55;
    monsterWanderPickTimer=5+Math.random()*10;
    monsterPauseTimer=Math.random()<.32?.7+Math.random()*2.2:0;
   }else monsterWanderPickTimer=2;
  }
  goal=monsterWanderGoal||monster.position;
 }
 if(monsterPauseTimer>0){monsterPauseTimer=Math.max(0,monsterPauseTimer-dt);return;}
 monsterRouteTimer-=dt;
 if(monsterRouteTimer<=0||!monsterRoute.length){
  monsterRoute=findMonsterRoute(goal);monsterRouteTimer=.35;
 }
 let waypoint=monsterRoute.length>1?monsterRoute[1]:goal;
 if(monsterRoute.length&&Math.hypot(waypoint.x-monster.position.x,waypoint.z-monster.position.z)<.65){
  monsterRoute.shift();waypoint=monsterRoute.length>1?monsterRoute[1]:goal;
 }
 const vx=waypoint.x-monster.position.x,vz=waypoint.z-monster.position.z,len=Math.hypot(vx,vz);
 if(len>.08){
  const speed=monsterAlert>.12?4.65:1.75,step=Math.min(len,speed*dt);
  const oldX=monster.position.x,oldZ=monster.position.z;
  monster.position.x+=vx/len*step;monster.position.z+=vz/len*step;
  const movedX=monster.position.x-oldX,movedZ=monster.position.z-oldZ;
  // Морда модели направлена вдоль локальной оси -Z; поворот вычисляется по фактическому движению.
  if(Math.hypot(movedX,movedZ)>.001)monster.rotation.y=Math.atan2(-movedX,-movedZ);
 }
 if(monsterAlert>.12&&Math.random()<dt*.028)triggerScare('ОН УЖЕ РЯДОМ');
 if(distance<1.8)loseMission();
}
function playCaptureSting(){
 try{
  const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
  if(!ambient)ambient=new AC();if(ambient.state==='suspended')ambient.resume();
  const now=ambient.currentTime;
  const master=ambient.createGain();master.gain.setValueAtTime(.0001,now);master.gain.exponentialRampToValueAtTime(.42,now+.035);master.gain.exponentialRampToValueAtTime(.0001,now+1.65);master.connect(ambient.destination);
  const low=ambient.createOscillator();low.type='sawtooth';low.frequency.setValueAtTime(74,now);low.frequency.exponentialRampToValueAtTime(29,now+1.2);low.connect(master);low.start(now);low.stop(now+1.7);
  const hit=ambient.createOscillator();hit.type='square';hit.frequency.setValueAtTime(210,now);hit.frequency.exponentialRampToValueAtTime(48,now+.32);const hg=ambient.createGain();hg.gain.setValueAtTime(.0001,now);hg.gain.exponentialRampToValueAtTime(.2,now+.018);hg.gain.exponentialRampToValueAtTime(.0001,now+.42);hit.connect(hg);hg.connect(master);hit.start(now);hit.stop(now+.45);
 }catch(e){console.warn('Capture sound unavailable',e)}
}
function loseMission(){
 if(missionWon)return;
 missionWon=true;started=false;
 if(document.pointerLockElement)document.exitPointerLock();
 const step=$('mission-step');if(step)step.textContent='Миссия провалена: монстр тебя поймал. Вернись в меню и попробуй снова.';
 const panel=$('mission');if(panel)panel.classList.remove('complete');
 const scare=$('capture-scare');scare?.classList.add('active');playCaptureSting();
 setTimeout(()=>scare?.classList.remove('active'),1900);
 toast('ТЫ ПОЙМАН. МИССИЯ ПРОВАЛЕНА.');
}
function takePhoto(){
 if(storyReading)return;
 if(insideInterior&&interactStoryClue())return;
 if(!insideInterior){toast('Сначала войди в дом.');return}
 if(missionWon)return;
 raycaster.setFromCamera(new THREE.Vector2(0,0),camera);
 const hits=raycaster.intersectObjects(anomalyTargets,true);
 let target=null,targetDistance=Infinity;
 for(const hit of hits){let o=hit.object;while(o&& !o.userData.anomaly)o=o.parent;if(o?.userData.anomaly&&!o.userData.photographed){target=o;targetDistance=hit.distance;break}}
 if(target&&targetDistance<16){
  target.userData.photographed=true;photographed++;toast('ФОТО СОХРАНЕНО: '+target.userData.name);updateMission();
  if(photographed===5)relocateExit();
  return;
 }
 if(exitTarget&&photographed>=5&&camera.position.distanceTo(exitTarget.position)<5){finishMission();return}
 toast('Наведи прицел на аномалию или подойди к выходу.');
}
function relocateExit(){
 const choices=[new THREE.Vector3(-58,0,58),new THREE.Vector3(58,0,-58),new THREE.Vector3(0,0,-62)];
 const p=choices[Math.floor(Math.random()*choices.length)];
 exitTarget=new THREE.Group();exitTarget.position.copy(p);scene.add(exitTarget);
 const ring=new THREE.Mesh(new THREE.TorusGeometry(2.2,.16,10,40),new THREE.MeshBasicMaterial({color:0x8fd8c2}));ring.position.y=2.2;exitTarget.add(ring);
 const beam=new THREE.PointLight(0x83d8c0,18,24);beam.position.y=2.5;exitTarget.add(beam);
 const base=new THREE.Mesh(new THREE.CylinderGeometry(1.7,2,.25,20),new THREE.MeshStandardMaterial({color:0x35443d,emissive:0x15251d}));base.position.y=.15;exitTarget.add(base);
 toast('Выход переместился! Ищи зелёное свечение и доберись до него.');
 $('mission-step').textContent='Выход переместился. Ищи зелёное кольцо и нажми E рядом с ним.';
}
function finishMission(){
 missionWon=true;started=false;if(document.pointerLockElement)document.exitPointerLock();
 const ending=storyFound>=6?'КОНЦОВКА: ПРАВДА РАСКРЫТА — ты собрал архив проекта и выбрался с доказательствами.':storyFound>=3?'КОНЦОВКА: НЕПОЛНАЯ ПРАВДА — ты спасся, но тайна проекта осталась частично скрыта.':'КОНЦОВКА: ТИХИЙ ПОБЕГ — ты выбрался, почти ничего не узнав о доме.';
 $('mission-step').textContent=ending;
 toast(ending);
 const panel=$('mission');if(panel)panel.classList.add('complete');
}
function movePlayer(dx,dz){
 if(insideInterior&&exitTarget&&photographed>=5&&camera.position.distanceTo(exitTarget.position)<3.2){finishMission();return}
 const x=camera.position.x,z=camera.position.z;
 if(!insideInterior&&x+dx>-1.35&&x+dx<1.35&&z>-19.4&&z+dz<=-19.4&&dz<0){enterInterior();return}
 if(!blocked(x+dx,z))camera.position.x+=dx;
 if(!blocked(camera.position.x,z+dz))camera.position.z+=dz;
}
const gamepadButtonState=new Map();
function readDesktopGamepadInput(dt){
 if(renderer?.xr.isPresenting)return {x:0,z:0,turn:0,look:0,sprint:false,crouch:false};
 let x=0,z=0,turn=0,look=0,sprint=false,crouch=false;
 const pads= navigator.getGamepads?navigator.getGamepads():[];
 for(const pad of pads){
  if(!pad||!pad.connected)continue;
  const axes=pad.axes||[];
  const dead=v=>Math.abs(v)<.16?0:Math.sign(v)*(Math.abs(v)-.16)/.84;
  const lx=dead(axes[0]||0),ly=dead(axes[1]||0);
  const rx=dead(axes[2]||0),ry=dead(axes[3]||0);
  x+=lx;z+=ly;turn+=rx;look+=ry;
  const button=(i)=>!!pad.buttons?.[i]?.pressed;
  const edge=(i)=>{const key=pad.index+':'+i,down=button(i),was=gamepadButtonState.get(key)||false;gamepadButtonState.set(key,down);return down&&!was};
  if(edge(0))takePhoto();                 // A / Cross
  if(edge(2)&&flashlight)flashlight.visible=!flashlight.visible; // X / Square
  sprint=sprint||button(4)||button(10);  // LB / L3
  crouch=crouch||button(1);              // B / Circle
  if(edge(9)&&started)returnMenu();      // Start / Options
 }
 return {x:Math.max(-1,Math.min(1,x)),z:Math.max(-1,Math.min(1,z)),turn:Math.max(-1,Math.min(1,turn)),look:Math.max(-1,Math.min(1,look)),sprint,crouch};
}
const vrButtonsDown=new Set();
function readVRInput(dt){
 if(!renderer?.xr.isPresenting)return {x:0,z:0};
 let moveX=0,moveY=0;
 const session=renderer.xr.getSession();
 for(const source of session?.inputSources||[]){
  const gp=source.gamepad;if(!gp)continue;
  const axes=gp.axes||[];
  const ax=axes.length>=4?axes[2]:axes[0],ay=axes.length>=4?axes[3]:axes[1];
  if(Math.hypot(ax||0,ay||0)>.16){moveX+=ax||0;moveY+=ay||0;}
  const pressed=!!gp.buttons?.[0]?.pressed;
  const key=source.handedness||'controller';
  if(pressed&&!vrButtonsDown.has(key)){takePhoto();vrButtonsDown.add(key)}
  if(!pressed)vrButtonsDown.delete(key);
  if(gp.buttons?.[1]?.pressed&&!source.userDataFlashHandled){flashlight.visible=!flashlight.visible;source.userDataFlashHandled=true}
  if(!gp.buttons?.[1]?.pressed)source.userDataFlashHandled=false;
 }
 return {x:moveX,z:moveY};
}
function animate(t=0){requestAnimationFrame(animate);const dt=Math.min((t-lastTime)/1000,.05);lastTime=t;if(started&&!storyReading){if(insideInterior){scareCooldown-=dt;if(scareCooldown<=0){if(Math.random()<.78)triggerScare(['НЕ ОБОРАЧИВАЙСЯ','ТЫ ЗДЕСЬ НЕ ОДИН','ЗА СПИНОЙ','ОН СЛЫШИТ ТЕБЯ','НЕ ДЫШИ','ОН СОВСЕМ БЛИЗКО'][Math.floor(Math.random()*6)]);scareCooldown=9+Math.random()*13}}updateMonster(dt);const vr=readVRInput(dt),pad=readDesktopGamepadInput(dt);if(!renderer.xr.isPresenting){yaw-=pad.turn*dt*2.4;pitch-=pad.look*dt*1.8;pitch=Math.max(-1.5,Math.min(1.5,pitch));}const moving=keys.KeyW||keys.KeyS||keys.KeyA||keys.KeyD||Math.hypot(vr.x,vr.z)>.16||Math.hypot(pad.x,pad.z)>.16,sprint=keys.ShiftLeft||keys.ShiftRight||pad.sprint,crouch=keys.ControlLeft||keys.ControlRight||pad.crouch,speed=walkSpeed*(sprint?1.65:1)*(crouch?.48:1);const f=new THREE.Vector3(-Math.sin(yaw),0,-Math.cos(yaw)),r=new THREE.Vector3(Math.cos(yaw),0,-Math.sin(yaw));if(renderer.xr.isPresenting){renderer.xr.getCamera(camera).getWorldDirection(f);f.y=0;f.normalize();r.set(f.z,0,-f.x);}let forward=(keys.KeyW?1:0)-(keys.KeyS?1:0)-vr.z-pad.z,side=(keys.KeyD?1:0)-(keys.KeyA?1:0)+vr.x+pad.x;let dx=(f.x*forward+r.x*side)*speed*dt,dz=(f.z*forward+r.z*side)*speed*dt;movePlayer(dx,dz);if(!renderer.xr.isPresenting){camera.position.y+=((crouch?1.05:1.7)-camera.position.y)*Math.min(1,dt*12);camera.rotation.order='YXZ';camera.rotation.y=yaw;camera.rotation.x=pitch;}$('status').textContent='ФОНАРИК: '+(flashlight.visible?'ВКЛЮЧЁН':'ВЫКЛЮЧЕН')+(sprint&&moving?' / БЕГ':'')+(crouch?' / ПРИСЕДАНИЕ':'')+(renderer.xr.isPresenting?' / VR':'')}updateRemoteAvatars(dt);if(renderer)renderer.render(scene,camera)}
function startGame(){scareCooldown=7;scareActive=false;$('scare-overlay')?.classList.remove('active');if(!renderer){createWorld();animate()}started=true;$('menu-screen').classList.add('hidden');$('settings-screen').classList.add('hidden');$('info-screen').classList.add('hidden');$('hud').classList.remove('hidden');if(ambient?.state==='suspended')ambient.resume();if(!renderer.xr.isPresenting&&!tvRemoteMode)renderer.domElement.requestPointerLock();toast('Исследование началось. Не уходи слишком далеко от станции.')}
function returnMenu(){started=false;$('hud').classList.add('hidden');$('menu-screen').classList.remove('hidden');if(document.pointerLockElement)document.exitPointerLock()}
$('new-game').addEventListener('click',startGame);
$('story-close').addEventListener('click',closeStory);
$('multiplayer').addEventListener('click',openMultiplayer);
$('mp-create').addEventListener('click',createMultiplayerRoom);
$('mp-join').addEventListener('click',joinMultiplayerRoom);
$('mp-leave').addEventListener('click',leaveMultiplayer);
$('mp-start').addEventListener('click',startRoomGame);
$('mp-back').addEventListener('click',()=>{$('multiplayer-screen').classList.add('hidden');$('menu-screen').classList.remove('hidden')});
$('about').addEventListener('click',()=>showInfo('О ПРОЕКТЕ','PROJECT: ECLIPSE — атмосферный survival horror в стилизованном 3D-мире. Прототип ранней разработки, версия 0.2.'));
function showInfo(title,copy){$('menu-screen').classList.add('hidden');$('info-screen').classList.remove('hidden');$('info-title').textContent=title;$('info-copy').textContent=copy}
$('open-settings').addEventListener('click',()=>{$('menu-screen').classList.add('hidden');$('settings-screen').classList.remove('hidden')});
document.querySelectorAll('.back').forEach(b=>b.addEventListener('click',()=>{$('settings-screen').classList.add('hidden');$('info-screen').classList.add('hidden');$('menu-screen').classList.remove('hidden')}));
const ranges=[['sensitivity','sens-value',v=>Number(v).toFixed(1)],['volume','volume-value',v=>v+'%'],['walk-speed','speed-value',v=>Number(v).toFixed(1)]];for(const [id,out,fmt] of ranges)$(id).addEventListener('input',e=>$(out).textContent=fmt(e.target.value));
$('save-settings').addEventListener('click',()=>{sensitivity=Number($('sensitivity').value);volume=Number($('volume').value)/100;walkSpeed=Number($('walk-speed').value);if(ambientGain)ambientGain.gain.value=volume*.12;$('settings-screen').classList.add('hidden');$('menu-screen').classList.remove('hidden');toast('Настройки сохранены')});
const tvRemoteMode=/Tizen|Web0S|webOS|SMART-TV|HbbTV|Android TV|GoogleTV|BRAVIA|AFT[A-Z]|NetCast|Viera|Roku|AppleTV/i.test(navigator.userAgent);\nif(tvRemoteMode){document.documentElement.classList.add('tv-mode');}\nwindow.addEventListener('gamepadconnected',e=>toast('Геймпад подключён: '+(e.gamepad.id||'Bluetooth / USB')));\nwindow.addEventListener('gamepaddisconnected',()=>toast('Геймпад отключён'));
function setTVFocus(direction){
 const visible=[...document.querySelectorAll('button:not(:disabled),input:not(:disabled)')].filter(el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden');
 if(!visible.length)return;
 const active=document.activeElement,idx=visible.indexOf(active);
 if(idx<0){visible[0].focus();return}
 const current=visible[idx].getBoundingClientRect(),cx=current.left+current.width/2,cy=current.top+current.height/2;
 const candidates=visible.map((el,i)=>{if(i===idx)return null;const r=el.getBoundingClientRect(),x=r.left+r.width/2-cx,y=r.top+r.height/2-cy;const primary=direction==='left'?-x:direction==='right'?x:direction==='up'?-y:y;const cross=direction==='left'||direction==='right'?Math.abs(y):Math.abs(x);return primary>0?{el,score:primary+cross*2}:null}).filter(Boolean).sort((a,b)=>a.score-b.score);
 (candidates[0]?.el||visible[(idx+1)%visible.length]).focus();
}
document.addEventListener('keydown',e=>{
 const arrows={ArrowUp:'KeyW',ArrowDown:'KeyS',ArrowLeft:'KeyA',ArrowRight:'KeyD'};
 if(!started&&tvRemoteMode&&arrows[e.code]){
  e.preventDefault();setTVFocus(e.code.slice(5).toLowerCase());return;
 }
 if(started&&arrows[e.code]){e.preventDefault();keys[arrows[e.code]]=true;return;}
 if(started&&['Enter','NumpadEnter','Space'].includes(e.code)){e.preventDefault();takePhoto();return;}\n if(started&&['Escape','Backspace','BrowserBack','GoBack','XF86Back'].includes(e.code)){e.preventDefault();returnMenu();return;}\n if(started&&['MediaPlayPause','KeyF','ColorBlue'].includes(e.code)){e.preventDefault();if(flashlight)flashlight.visible=!flashlight.visible;return;}
 if(storyReading&&['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Escape','Backspace'].includes(e.code)){closeStory();if(e.code==='Escape'||e.code==='Backspace')return;}
 if(['Backspace','BrowserBack','GoBack','XF86Back'].includes(e.code)){if(started){e.preventDefault();returnMenu();return;}if(tvRemoteMode){e.preventDefault();$('menu-screen').classList.remove('hidden');$('multiplayer-screen').classList.add('hidden');$('settings-screen').classList.add('hidden');$('info-screen').classList.add('hidden');$('story-panel').classList.add('hidden');return;}}
 keys[e.code]=true;
 if((e.code==='KeyF'||e.code==='MediaPlayPause')&&started)flashlight.visible=!flashlight.visible;
 if(e.code==='KeyE'&&started)takePhoto();
 if((e.code==='Escape'||e.code==='Backspace')&&started)returnMenu();
});
document.addEventListener('keyup',e=>{const arrows={ArrowUp:'KeyW',ArrowDown:'KeyS',ArrowLeft:'KeyA',ArrowRight:'KeyD'};keys[arrows[e.code]||e.code]=false});
document.addEventListener('keyup',e=>keys[e.code]=false);
document.addEventListener('mousemove',e=>{if(started&&document.pointerLockElement===renderer?.domElement){yaw-=e.movementX*.002*sensitivity;pitch-=e.movementY*.002*sensitivity;pitch=Math.max(-1.5,Math.min(1.5,pitch))}});
document.addEventListener('pointerlockchange',()=>{if(!document.pointerLockElement){for(const k in keys)keys[k]=false}});
document.addEventListener('click',()=>{if(started&&!tvRemoteMode&&renderer&&!renderer.xr.isPresenting&&document.pointerLockElement!==renderer.domElement){try{renderer.domElement.requestPointerLock()}catch(e){console.warn('Pointer lock unavailable',e)}}});
window.addEventListener('blur',()=>{for(const k in keys)keys[k]=false});
window.addEventListener('resize',()=>{if(!camera||!renderer)return;camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight)});
