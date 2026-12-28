# PROJECT: ECLIPSE — PlayCanvas migration

This folder is an isolated migration target. The original Three.js game remains the production version at the repository root.

## Preview

Open `/playcanvas/` on GitHub Pages.

## Phase 1 included

- PlayCanvas Engine 2.24.2 loaded as an ES module from jsDelivr.
- WebGPU requested with the Engine's WebGL 2 fallback.
- A minimal AppBase with render, camera and light component systems.
- A procedural forest and a cabin blockout.
- First-person keyboard movement, mouse look, sprint and crouch.
- Basic tree collision.

## Not migrated yet

Supabase rooms/realtime, shared monster authority, Robiz character animation, story documents/endings, full house interior, VR, desktop gamepads, Smart TV controls, sound, mission logic and original UI.

These systems will be ported in separate steps and tested before the PlayCanvas version replaces the original game.