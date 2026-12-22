# Three.js Koi Pond

Live: https://projects.tojek.com/koi-pond/

A koi pond that renders live in the browser, on desktop and phone.
By Jon Tojek. Researched in NotebookLM, built in Google Antigravity with Gemini 4 Neon.

- `index.html`: the write-up, with tools and credits
- `live/`: the running pond (static files, no build needed)
- `source/`: the readable code behind `live/bundle.js`

Rebuild after a code change (needs Node.js):

    cd source
    npm install
    npm run build

Preview: run `python -m http.server` in this folder, then open http://localhost:8000/

Library licenses are in `THIRD_PARTY_LICENSES.txt`. HDRI and textures: Poly Haven, CC0.
