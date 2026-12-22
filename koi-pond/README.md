# Three.js Koi Pond

Live: https://projects.tojek.com/koi-pond/

[![Koi swimming in a clear pond beside a wagon wheel and a red maple](media/loop.webp)](https://projects.tojek.com/koi-pond/live/)

A koi pond that renders live in the browser, on desktop and phone.
By Jon Tojek. Researched in Gemini Notebook, built in Google Antigravity with Gemini 4 Neon.

**[Open the live pond](https://projects.tojek.com/koi-pond/live/)**. Drag to look around, pinch or scroll to zoom.

| The target: an AI still from Nano Banana 3 | The result: live Three.js |
|---|---|
| ![AI-generated still of a koi pond in autumn](live/reference_pond.jpg) | ![The live pond, rendered in Three.js](media/hero.webp) |

On a phone, turned sideways:

![The live pond at phone size with its touch controls](media/phone.webp)

## Files

- `index.html`: the write-up, with tools and credits
- `live/`: the running pond (static files, no build needed)
- `source/`: the readable code behind `live/bundle.js`

Rebuild after a code change (needs Node.js):

    cd source
    npm install
    npm run build

Preview: run `python -m http.server` in this folder, then open http://localhost:8000/

Library licenses are in `THIRD_PARTY_LICENSES.txt`. HDRI and textures: Poly Haven, CC0.
