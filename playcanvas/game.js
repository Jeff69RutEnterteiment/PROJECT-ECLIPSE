import {
  AppBase, AppOptions, CameraComponentSystem, Color, createGraphicsDevice,
  DEVICETYPE_WEBGPU, Entity, FILLMODE_FILL_WINDOW, LightComponentSystem,
  RenderComponentSystem, RESOLUTION_AUTO, StandardMaterial
} from 'playcanvas';

const canvas = document.getElementById('application');
const loading = document.getElementById('loading');
const loadingText = document.getElementById('loading-text');
const hud = document.getElementById('hud');
const errorPanel = document.getElementById('error');
const errorText = document.getElementById('error-text');
const notice = document.getElementById('notice');

const keys = Object.create(null);
const obstacles = [];
let app, player, camera, yaw = 0, pitch = 0, noticeUntil = 0;
let crouching = false;

function material(color, roughness = 1) {
  const mat = new StandardMaterial();
  mat.diffuse = new Color(color[0], color[1], color[2]);
  mat.useMetalness = false;
  mat.gloss = 0;
  mat.shininess = 0;
  mat.update();
  return mat;
}

function addPrimitive(name, type, position, scale, mat, parent = app.root) {
  const entity = new Entity(name);
  entity.addComponent('render', { type, material: mat, castShadows: true, receiveShadows: true });
  entity.setPosition(position[0], position[1], position[2]);
  entity.setLocalScale(scale[0], scale[1], scale[2]);
  parent.addChild(entity);
  return entity;
}

function buildForest() {
  const groundMat = material([0.075, 0.105, 0.075]);
  const barkMat = material([0.105, 0.082, 0.061]);
  const leafMat = material([0.055, 0.105, 0.075]);
  const cabinMat = material([0.19, 0.18, 0.145]);
  const roofMat = material([0.075, 0.085, 0.08]);
  const windowMat = material([0.32, 0.37, 0.31]);

  addPrimitive('Forest floor', 'box', [0, -0.3, 0], [180, 0.5, 180], groundMat);

  // Deterministic tree placement keeps the prototype layout consistent on every client.
  let seed = 1987;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 145; i++) {
    const x = (random() - 0.5) * 145;
    const z = (random() - 0.5) * 145;
    if (Math.hypot(x, z + 18) < 14) continue;
    const height = 4.5 + random() * 4.5;
    addPrimitive('Tree trunk', 'cylinder', [x, height / 2, z], [0.34, height / 2, 0.34], barkMat);
    addPrimitive('Tree crown', 'cone', [x, height + 1.4, z], [1.7, 2.6, 1.7], leafMat);
    obstacles.push({ x, z, radius: 0.8 });
  }

  // First environment landmark: a small, deliberately simple cabin blockout.
  addPrimitive('Cabin body', 'box', [0, 1.7, -19], [10, 3.4, 8], cabinMat);
  addPrimitive('Cabin roof', 'box', [0, 3.75, -19], [11, 0.55, 9], roofMat);
  addPrimitive('Cabin door', 'box', [0, 1.05, -14.94], [1.35, 2.1, 0.12], barkMat);
  addPrimitive('Cabin window left', 'box', [-3.1, 2.05, -14.91], [1.05, 0.85, 0.1], windowMat);
  addPrimitive('Cabin window right', 'box', [3.1, 2.05, -14.91], [1.05, 0.85, 0.1], windowMat);
}

function showNotice(message, duration = 2200) {
  notice.textContent = message;
  noticeUntil = performance.now() + duration;
}

function buildScene() {
  app.scene.ambientLight = new Color(0.19, 0.23, 0.21);
  app.scene.fog = 1;
  app.scene.fogColor = new Color(0.025, 0.045, 0.043);
  app.scene.fogStart = 18;
  app.scene.fogEnd = 92;

  const cameraEntity = new Entity('Player camera');
  cameraEntity.addComponent('camera', {
    clearColor: new Color(0.025, 0.045, 0.043),
    fov: 76,
    farClip: 180
  });

  player = new Entity('Player');
  player.setPosition(0, 0, 5);
  app.root.addChild(player);
  camera = cameraEntity;
  player.addChild(camera);
  camera.setLocalPosition(0, 1.68, 0);

  const moon = new Entity('Moonlight');
  moon.addComponent('light', {
    type: 'directional',
    color: new Color(0.48, 0.59, 0.67),
    intensity: 0.75,
    castShadows: true,
    shadowDistance: 65
  });
  moon.setEulerAngles(48, 28, 0);
  app.root.addChild(moon);

  const fill = new Entity('Ambient fill');
  fill.addComponent('light', {
    type: 'omni',
    color: new Color(0.23, 0.31, 0.27),
    intensity: 0.32,
    range: 48
  });
  fill.setPosition(0, 7, 0);
  app.root.addChild(fill);

  buildForest();
}

function updatePlayer(dt) {
  const forward = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
  const strafe = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
  const length = Math.hypot(forward, strafe) || 1;
  const speed = keys.ShiftLeft || keys.ShiftRight ? 6.1 : 3.4;
  const angle = yaw * Math.PI / 180;
  const dx = (Math.sin(angle) * forward + Math.cos(angle) * strafe) / length * speed * dt;
  const dz = (-Math.cos(angle) * forward + Math.sin(angle) * strafe) / length * speed * dt;
  const pos = player.getPosition();
  let nextX = pos.x + dx;
  let nextZ = pos.z + dz;

  // Lightweight tree collision for the first movement slice.
  for (const tree of obstacles) {
    const ox = nextX - tree.x;
    const oz = nextZ - tree.z;
    const minDistance = tree.radius + 0.28;
    if (ox * ox + oz * oz < minDistance * minDistance) {
      nextX = pos.x;
      nextZ = pos.z;
      break;
    }
  }
  player.setPosition(nextX, 0, nextZ);
  const targetHeight = keys.ControlLeft || keys.ControlRight ? 1.08 : 1.68;
  const current = camera.getLocalPosition();
  current.y += (targetHeight - current.y) * Math.min(1, dt * 12);
  camera.setLocalPosition(0, current.y, 0);
  camera.setLocalEulerAngles(pitch, 0, 0);
  player.setEulerAngles(0, yaw, 0);

  if (Math.hypot(nextX, nextZ + 19) < 7.5) {
    document.getElementById('objective').textContent = 'ЦЕЛЬ: ДОБЕРИСЬ ДО ВХОДА В ДОМ';
  } else {
    document.getElementById('objective').textContent = 'ЦЕЛЬ: НАЙДИ ДОМ В ЛЕСУ';
  }
}

function onMouseMove(event) {
  if (document.pointerLockElement !== canvas) return;
  yaw -= event.movementX * 0.12;
  pitch = Math.max(-78, Math.min(78, pitch - event.movementY * 0.12));
}

async function start() {
  try {
    loadingText.textContent = 'Создание графического устройства…';
    const device = await createGraphicsDevice(canvas, { deviceTypes: [DEVICETYPE_WEBGPU] });
    device.maxPixelRatio = Math.min(window.devicePixelRatio || 1, 1.6);

    const options = new AppOptions();
    options.graphicsDevice = device;
    options.componentSystems = [RenderComponentSystem, CameraComponentSystem, LightComponentSystem];

    app = new AppBase(canvas);
    app.init(options);
    app.setCanvasFillMode(FILLMODE_FILL_WINDOW);
    app.setCanvasResolution(RESOLUTION_AUTO);
    window.addEventListener('resize', () => app.resizeCanvas());

    loadingText.textContent = 'Построение леса и исследовательского дома…';
    buildScene();

    canvas.addEventListener('click', () => {
      if (!document.pointerLockElement) canvas.requestPointerLock?.();
    });
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement) showNotice('Нажми на экран, чтобы снова захватить мышь.');
    });
    window.addEventListener('keydown', event => {
      keys[event.code] = true;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.code)) event.preventDefault();
      if (event.code === 'KeyE') showNotice('Это ранняя сборка PlayCanvas. Интерактивность дома будет перенесена следующим этапом.');
      if (event.code === 'Escape' && document.pointerLockElement) document.exitPointerLock();
    });
    window.addEventListener('keyup', event => { keys[event.code] = false; });
    window.addEventListener('blur', () => { for (const key of Object.keys(keys)) keys[key] = false; });

    app.on('update', dt => {
      updatePlayer(Math.min(dt, 0.05));
      if (notice.textContent && performance.now() > noticeUntil) notice.textContent = '';
    });

    app.start();
    loading.classList.add('hidden');
    hud.classList.remove('hidden');
    showNotice('Нажми на экран для управления мышью. Это отдельная тестовая сборка.');
  } catch (error) {
    console.error(error);
    loading.classList.add('hidden');
    errorPanel.classList.remove('hidden');
    errorText.textContent = error?.message || 'Проверь поддержку WebGL 2 и подключение к CDN.';
  }
}

start();