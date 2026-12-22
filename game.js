import * as THREE from 'three';
let scene,camera,renderer,flashlight,started=false,yaw=0,pitch=0,lastTime=0;
let walkSpeed=2,sensitivity=1.5,volume=.25,ambient=null,ambientGain=null;
const keys={},treeColliders=[];const $=id=>document.getElementById(id);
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
 for(let i=0;i<190;i++){const x=(Math.random()-.5)*190,z=(Math.random()-.5)*190;if(Math.abs(x)<11&&Math.abs(z)<14)continue;const h=5+Math.random()*5;const trunk=new THREE.Mesh(new THREE.CylinderGeometry(.22,.42,h,6),trunkMat);trunk.position.set(x,h/2,z);trunk.castShadow=true;scene.add(trunk);const crown=new THREE.Mesh(new THREE.ConeGeometry(2.2,5,7),crownMat);crown.position.set(x,h+1.5,z);crown.castShadow=true;scene.add(crown);treeColliders.push({x,z,r:1.05})}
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
 // Дом: задняя и боковые стены, а передняя стена разделена на части, чтобы дверь оставалась проходной.
 const insideHouse=(x>-6.45&&x<6.45&&z>-27.7&&z<-18.25);
 const doorway=x>-1.25&&x<1.25&&z>-19.05&&z<-18.1;
 if(insideHouse&&!doorway)return true;
 for(const t of treeColliders){const dx=x-t.x,dz=z-t.z,min=t.r+r;if(dx*dx+dz*dz<min*min)return true}
 return false;
}
function movePlayer(dx,dz){
 const x=camera.position.x,z=camera.position.z;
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
