// Robiz procedural player model for Three.js
// Requires THREE from three.js. Exports createRobizPlayer(THREE).
// Animations: idle, walk, run, jump. Materials are defined below.
export function createRobizPlayer(THREE) {
  const root = new THREE.Group();
  root.name = "RobizPlayer";

  const mats = {
    body: new THREE.MeshStandardMaterial({ color: 0x3978d8, roughness: 0.78 }),
    trim: new THREE.MeshStandardMaterial({ color: 0xf2b544, roughness: 0.72 }),
    skin: new THREE.MeshStandardMaterial({ color: 0xd9a078, roughness: 0.9 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x263348, roughness: 0.85 }),
    shoe: new THREE.MeshStandardMaterial({ color: 0x20242d, roughness: 0.9 })
  };
  const make = (geo, mat, name, parent, pos) => {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.position.set(...pos);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  const torso = new THREE.Group(); torso.name = "Torso"; root.add(torso);
  make(new THREE.CapsuleGeometry(0.34, 0.48, 4, 8), mats.body, "Body", torso, [0, 1.28, 0]);
  make(new THREE.BoxGeometry(0.48, 0.12, 0.37), mats.trim, "Belt", torso, [0, 0.98, 0]);
  make(new THREE.SphereGeometry(0.255, 16, 12), mats.skin, "Head", torso, [0, 1.94, 0]);
  // Place the visor on the front of the head (the model faces -Z in-game).
  make(new THREE.BoxGeometry(0.42, 0.09, 0.08), mats.dark, "Visor", torso, [0, 2.0, -0.22]);

  const limbs = {};
  for (const side of [-1, 1]) {
    const tag = side < 0 ? "Left" : "Right";
    const arm = new THREE.Group(); arm.name = tag + "Arm"; arm.position.set(side * 0.43, 1.55, 0); torso.add(arm);
    make(new THREE.CapsuleGeometry(0.105, 0.43, 3, 6), mats.body, tag + "ArmMesh", arm, [0, -0.29, 0]);
    make(new THREE.SphereGeometry(0.11, 10, 8), mats.skin, tag + "Hand", arm, [0, -0.58, 0]);
    const leg = new THREE.Group(); leg.name = tag + "Leg"; leg.position.set(side * 0.18, 0.91, 0); root.add(leg);
    make(new THREE.CapsuleGeometry(0.13, 0.48, 3, 6), mats.dark, tag + "LegMesh", leg, [0, -0.34, 0]);
    make(new THREE.BoxGeometry(0.25, 0.13, 0.38), mats.shoe, tag + "Shoe", leg, [0, -0.66, 0.08]);
    limbs[tag.toLowerCase() + "Arm"] = arm;
    limbs[tag.toLowerCase() + "Leg"] = leg;
  }
  root.position.y = 0;
  root.userData.materials = mats;
  root.userData.parts = { torso, ...limbs };

  const tracks = (name, duration, keys) => {
    const times = keys.map(k => k[0]);
    const values = keys.map(k => k[1]);
    return new THREE.NumberKeyframeTrack(name, times, values);
  };
  const clip = (name, duration, channels) => new THREE.AnimationClip(name, duration, channels);
  const pi = Math.PI;
  const animations = {
    idle: clip("idle", 2, [
      tracks(".position[y]", 2, [[0,0],[1,0.035],[2,0]]),
      tracks(".rotation[z]", 2, [[0,0],[1,0.015],[2,0]])
    ]),
    walk: clip("walk", 0.8, [
      tracks("LeftLeg.rotation[x]", 0.8, [[0,0.48],[0.4,-0.48],[0.8,0.48]]),
      tracks("RightLeg.rotation[x]", 0.8, [[0,-0.48],[0.4,0.48],[0.8,-0.48]]),
      tracks("LeftArm.rotation[x]", 0.8, [[0,-0.38],[0.4,0.38],[0.8,-0.38]]),
      tracks("RightArm.rotation[x]", 0.8, [[0,0.38],[0.4,-0.38],[0.8,0.38]])
    ]),
    run: clip("run", 0.48, [
      tracks("LeftLeg.rotation[x]", 0.48, [[0,0.85],[0.24,-0.85],[0.48,0.85]]),
      tracks("RightLeg.rotation[x]", 0.48, [[0,-0.85],[0.24,0.85],[0.48,-0.85]]),
      tracks("LeftArm.rotation[x]", 0.48, [[0,-0.72],[0.24,0.72],[0.48,-0.72]]),
      tracks("RightArm.rotation[x]", 0.48, [[0,0.72],[0.24,-0.72],[0.48,0.72]])
    ]),
    jump: clip("jump", 0.7, [
      tracks(".position[y]", 0.7, [[0,0],[0.18,0.72],[0.42,0.72],[0.7,0]]),
      tracks("LeftLeg.rotation[x]", 0.7, [[0,0],[0.18,-0.35],[0.42,-0.35],[0.7,0]]),
      tracks("RightLeg.rotation[x]", 0.7, [[0,0],[0.18,-0.35],[0.42,-0.35],[0.7,0]])
    ])
  };
  root.userData.animations = animations;
  root.userData.createMixer = () => new THREE.AnimationMixer(root);
  return root;
}
