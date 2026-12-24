# Spider Swarm Museum

Live: https://projects.tojek.com/spider-swarm-museum/

[![A woman walks up a museum staircase with spiders all around her](media/loop.webp)](https://projects.tojek.com/spider-swarm-museum/live/)

A dark three-story museum with a flock of 1,050 spiders (480 on a phone). It renders live in the browser, on desktop and phone.
By Jon Tojek. Built in Google Antigravity with Three.js, GLSL and lighting baked in Blender Cycles.

**[Play the game](https://projects.tojek.com/spider-swarm-museum/live/)**

| Blender Cycles render | Live in Three.js |
|---|---|
| ![The empty museum rendered in Cycles](media/cycles_preview.webp) | ![The live museum with the visitor and the swarm](media/hero.webp) |

On a phone, turned sideways:

![The live museum at phone size with its touch controls](media/phone.webp)

## Controls

| Action | Desktop | Phone |
|---|---|---|
| Walk, run | `WASD` or arrows, `Shift` to run | Left thumbstick |
| Look, zoom | Drag, scroll | Drag, pinch |
| Jump | `Space` | JUMP |
| Stomp | `E` | STOMP |
| Flashlight | `F` | LIGHT |
| Call the swarm | Click the floor (`X` cancels) | Tap the floor |
| Camera | `V`, or `1` to `4` for set views | 1st / 3rd |
| Color grade | `L`, and `B` for before and after | LOOK |

## Files

- `index.html`: the write-up, with tools and credits
- `live/`: the running museum (static files, no build needed)
- `source/src/`: the readable code behind `live/bundle.js`
- `source/build_and_bake_grand_museum.py`: the Blender script that builds and bakes the museum. For reference only: it needs an original FBX that is not included.

Rebuild after a code change (needs Node.js):

    cd source
    npm install
    npm run build

Preview: run `python -m http.server` in this folder, then open http://localhost:8000/

## Credits

Software licenses and asset terms are in `THIRD_PARTY_LICENSES.txt`.

- Textures and HDRI: Poly Haven, CC0
- Motion: CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu), created with funding from NSF EIA-0196217
- Character: made with Avaturn, from the TalkingHead project, for non-commercial use only
