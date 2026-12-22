import * as THREE from 'three';
let scene,camera,renderer,flashlight,started=false,yaw=0,pitch=0,lastTime=0;
let walkSpeed=2,sensitivity=1.5,volume=.25,ambient=null,ambientGain=null;
const keys={},treeColliders=[],interiorWalls=[];let insideInterior=false;const $=id=>document.getElementById(id);
function toast(message){$('toast').textContent=message;$('toast').style.display='block';clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('toast').style.display='none',2600)}
function createWorld(){
 scene=new THREE.Scene();scene.background=new THREE.Color(0x080e11);scene.fog=new THREE.FogExp2(0x080e11,.018);
 camera=new THREE.PerspectiveCamera(75,innerWidth/innerHeight,.1,500);camera.position.set(0,1.7,8);
 renderer=new THREE.WebGLRenderer({antialias:true});renderer.domElement.id='world';renderer.setSize(innerWidth,innerHeight);renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.outputColorSpace=THREE.SRGBColorSpace;document.body.prepend(renderer.domElement);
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
 insideInterior=true;interiorWalls.length=0;scene.clear();scene.background=new THREE.Color(0x08070d);scene.fog=new THREE.FogExp2(0x08070d,.004);
 scene.add(camera);scene.add(new THREE.HemisphereLight(0x8c829a,0x211c24,.5));
 const warm=new THREE.PointLight(0xffc77d,95,55);warm.position.set(0,8,0);scene.add(warm);
 const cool=new THREE.PointLight(0x8496c8,65,48);cool.position.set(-35,7,-30);scene.add(cool);
 const floor=new THREE.Mesh(new THREE.PlaneGeometry(140,140),new THREE.MeshStandardMaterial({color:0x39343a,roughness:.85}));floor.rotation.x=-Math.PI/2;floor.receiveShadow=true;scene.add(floor);
 const ceiling=new THREE.Mesh(new THREE.PlaneGeometry(140,140),new THREE.MeshStandardMaterial({color:0x17151c,roughness:1}));ceiling.rotation.x=Math.PI/2;ceiling.position.y=8;scene.add(ceiling);
 const wallMat=new THREE.MeshStandardMaterial({color:0x302b33,roughness:1});
 // Огромный внутренний объём дома — значительно больше внешнего здания.
 addInteriorWall(0,-70,140,1,8);addInteriorWall(-70,0,1,140,8);addInteriorWall(70,0,1,140,8);addInteriorWall(0,70,140,1,8);
 // Длинный центральный зал и боковые крылья, оставлены широкие проходы.
 addInteriorWall(-27,4,1,62,7);addInteriorWall(27,4,1,62,7);
 addInteriorWall(-48,-24,42,1,7);addInteriorWall(48,-24,42,1,7);
 addInteriorWall(-48,30,42,1,7);addInteriorWall(48,30,42,1,7);
 // Декоративные колонны, с которыми также есть столкновение.
 for(const x of [-18,18])for(const z of [-38,-12,14,40]){
  const p=new THREE.Mesh(new THREE.CylinderGeometry(.7,.9,7,10),wallMat);p.position.set(x,3.5,z);p.castShadow=true;scene.add(p);interiorWalls.push({x,z,w:2.2,d:2.2});
 }
 // Старые картины и тёплые бра по стенам.
 for(const z of [-48,-32,-16,0,16,32,48])for(const x of [-26,26]){
  const lamp=new THREE.PointLight(0xffb76b,4,13);lamp.position.set(x*.96,4,z);scene.add(lamp);
  const frame=new THREE.Mesh(new THREE.BoxGeometry(.12,2.1,1.5),new THREE.MeshStandardMaterial({color:0x59432e}));frame.position.set(x*.96,3.7,z);scene.add(frame);
 }
 // Мебель и предметы для масштаба интерьера.
 for(const [x,z] of [[-42,-8],[42,-8],[-42,12],[42,12],[-43,48],[43,48]]){
  const table=new THREE.Mesh(new THREE.BoxGeometry(7,1,3),new THREE.MeshStandardMaterial({color:0x302016}));table.position.set(x,.9,z);table.castShadow=true;scene.add(table);interiorWalls.push({x,z,w:7.5,d:3.5});
  const legs=new THREE.Mesh(new THREE.BoxGeometry(6.5,1.8,.35),new THREE.MeshStandardMaterial({color:0x21170f}));legs.position.set(x,.4,z);scene.add(legs);
 }
 const chandelier=new THREE.PointLight(0xffd49a,140,42);chandelier.position.set(0,7,-4);scene.add(chandelier);
 camera.position.set(0,1.7,52);yaw=0;pitch=0;camera.rotation.set(0,0,0);
 toast('Что-то не так… Дом внутри намного больше, чем снаружи.');
}
function movePlayer(dx,dz){
 const x=camera.position.x,z=camera.position.z;
 if(!insideInterior&&x+dx>-1.35&&x+dx<1.35&&z>-19.4&&z+dz<=-19.4&&dz<0){enterInterior();return}
 if(!blocked(x+dx,z))camera.position.x+=dx;
 if(!blocked(camera.position.x,z+dz))camera.position.z+=dz;
}
function animate(t=0){requestAnimationFrame(animate);const dt=Math.min((t-lastTime)/1000,.05);lastTime=t;if(started){const moving=keys.KeyW||keys.KeyS||keys.KeyA||keys.KeyD,sprint=keys.ShiftLeft||keys.ShiftRight,crouch=keys.ControlLeft||keys.ControlRight,speed=walkSpeed*(sprint?1.65:1)*(crouch?.48:1);const f=new THREE.Vector3(-Math.sin(yaw),0,-Math.cos(yaw)),r=new THREE.Vector3(Math.cos(yaw),0,-Math.sin(yaw));let dx=0,dz=0;if(keys.KeyW){dx+=f.x*speed*dt;dz+=f.z*speed*dt}if(keys.KeyS){dx-=f.x*speed*dt;dz-=f.z*speed*dt}if(keys.KeyA){dx-=r.x*speed*dt;dz-=r.z*speed*dt}if(keys.KeyD){dx+=r.x*speed*dt;dz+=r.z*speed*dt}movePlayer(dx,dz);camera.position.y+=((crouch?1.05:1.7)-camera.position.y)*Math.min(1,dt*12);camera.rotation.order='YXZ';camera.rotation.y=yaw;camera.rotation.x=pitch;$('status').textContent='ФОНАРИК: '+(flashlight.visible?'ВКЛЮЧЁН':'ВЫКЛЮЧЕН')+(sprint&&moving?' / БЕГ':'')+(crouch?' / ПРИСЕДАНИЕ':'')}if(renderer)renderer.render(scene,camera)}
function startGame(){if(!renderer){createWorld();animate()}started=true;$('menu-screen').classList.add('hidden');$('settings-screen').classList.add('hidden');$('info-screen').classList.add('hidden');$('hud').classList.remove('hidden');if(ambient?.state==='suspended')ambient.resume();renderer.domElement.requestPointerLock();toast('Исследование началось. Не уходи слишком далеко от станции.')}
function returnMenu(){started=false;$('hud').classList.add('hidden');$('menu-screen').classList.remove('hidden');if(document.pointerLockElement)document.exitPointerLock()}
$('new-game').addEventListener('click',startGame);
$('multiplayer').addEventListener('click',()=>showInfo('МУЛЬТИПЛЕЕР','Сетевой режим запланирован. Здесь появятся комнаты, приглашения друзей и синхронизация игроков. Сейчас доступен одиночный прототип.'));
$('about').addEventListener('click',()=>showInfo('О ПРОЕКТЕ','PROJECT: ECLIPSE — атмосферный survival horror в стилизованном 3D-мире. Прототип ранней разработки, версия 0.2.'));
function showInfo(title,copy){$('menu-screen').classList.add('hidden');$('info-screen').classList.remove('hidden');$('info-title').textContent=title;$('info-copy').textContent=copy}
$('open-settings').addEventListener('click',()=>{$('menu-screen').classList.add('hidden');$('settings-screen').classList.remove('hidden')});
document.querySelectorAll('.back').forEach(b=>b.addEventListener('click',()=>{$('settings-screen').classList.add('hidden');$('info-screen').classList.add('hidden');$('menu-screen').classList.remove('hidden')}));
const ranges=[['sensitivity','sens-value',v=>Number(v).toFixed(1)],['volume','volume-value',v=>v+'%'],['walk-speed','speed-value',v=>Number(v).toFixed(1)]];for(const [id,out,fmt] of ranges)$(id).addEventListener('input',e=>$(out).textContent=fmt(e.target.value));
$('save-settings').addEventListener('click',()=>{sensitivity=Number($('sensitivity').value);volume=Number($('volume').value)/100;walkSpeed=Number($('walk-speed').value);if(ambientGain)ambientGain.gain.value=volume*.12;$('settings-screen').classList.add('hidden');$('menu-screen').classList.remove('hidden');toast('Настройки сохранены')});
document.addEventListener('keydown',e=>{keys[e.code]=true;if(e.code==='KeyF'&&started)flashlight.visible=!flashlight.visible;if(e.code==='Escape'&&started)returnMenu()});
document.addEventListener('keyup',e=>keys[e.code]=false);
document.addEventListener('mousemove',e=>{if(started&&document.pointerLockElement===renderer?.domElement){yaw-=e.movementX*.002*sensitivity;pitch-=e.movementY*.002*sensitivity;pitch=Math.max(-1.5,Math.min(1.5,pitch))}});
document.addEventListener('pointerlockchange',()=>{if(!document.pointerLockElement&&started)returnMenu()});
window.addEventListener('blur',()=>{for(const k in keys)keys[k]=false});
window.addEventListener('resize',()=>{if(!camera||!renderer)return;camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight)});
