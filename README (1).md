# Forum Live

A small video meeting platform you run yourself. `server.js` has no dependencies and `index.html` is the meeting page.

## Run on your computer
1. Install Node.js 16 or newer.
2. Run `node server.js`.
3. Open http://localhost:3000 in two tabs and join with different names.

## Put it online (recommended: one host serves everything)
1. Push this folder to a GitHub repository.
2. Create a free web service on Render (render.com) from that repository. The included `render.yaml` sets it up. Railway and Fly.io also work.
3. Open the address Render gives you (https is included) and use **Copy invite link** in the lobby.

## Optional: page on GitHub Pages, server elsewhere
GitHub Pages only serves static files, so `server.js` cannot run there.
1. Deploy `server.js` as above and note its address, for example https://forum-live.onrender.com.
2. In `index.html`, set `SERVER_URL` near the top of the script to that address.
3. In the repository, open Settings, then Pages, and publish the main branch from the root folder.
4. Optionally set `ALLOWED_ORIGIN` on the server to your Pages address, for example https://yourname.github.io.

## Settings (environment variables)
- `PORT`: port to listen on (default 3000)
- `MEETING_PASSWORD`: ask everyone for a password
- `MAX_PEOPLE`: people per room (default 12)
- `SESSION_SECRET`: a long random text; keeps people signed in after the server restarts. Set this.
- `REQUIRE_LOGIN`: set to `1` so only signed-in people can join meetings (default: guests allowed)
- `DATA_DIR`: folder where accounts are saved (default `./data`). Free hosts erase it on restart, so use a persistent disk for real accounts.
- `ALLOWED_ORIGIN`: restrict which website may use the server (default: any)
- `METERED_URL`: easiest relay setup. Sign up free at metered.ca, create an app, and paste its credentials address here: `https://YOURAPP.metered.live/api/v1/turn/credentials?apiKey=YOURKEY`
- `TURN_URL`, `TURN_USER`, `TURN_PASS`: any other relay server (use instead of METERED_URL)

Best for up to about 6 people on camera.
