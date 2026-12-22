# PROJECT: ECLIPSE

Atmospheric stylized 3D survival-horror browser prototype.

## Run locally
Open `index.html` through a local static web server. The game imports Three.js from jsDelivr.

## Controls
- WASD — move
- Mouse — look around
- Shift — sprint
- Ctrl — crouch
- F — flashlight
- Esc — return to menu

## Status
Build 0.2: title screen, settings, forest environment, research station, flashlight and first-person movement.

Multiplayer beta: Supabase-backed rooms (up to 4 players), invite codes, anonymous sessions, and realtime player-position avatars. Shared mission progress and monster state are not synchronized yet.

## Supabase setup
1. In Supabase Authentication → Providers, enable **Anonymous Sign-Ins**.
2. Open SQL Editor and run [`supabase/schema.sql`](supabase/schema.sql).
3. The browser uses the project's publishable key. Never put a `service_role` or secret key in this repository.

## GitHub Pages
The workflow in `.github/workflows/pages.yml` publishes the repository root on pushes to `main`. In repository Settings → Pages, select **GitHub Actions** as the build and deployment source if it is not already selected.
