GILLA WEB PORT - HOW TO RUN

1. Do NOT double-click index.html. Browsers block the game's script when a page is
   opened straight from disk, so it stays stuck at "LOADING 0%".

2. Run the start script instead:
   - Windows: double-click start-server.bat  (needs Python: https://www.python.org/downloads/)
   - Mac: double-click start-server.command  (or run ./start-server.sh in a terminal)
   It opens http://localhost:8000/ in your browser.

3. The map data is NOT included in this zip. config.js loads it from
   https://gillawebxr.pages.dev/assets/ . If that address can't be reached, the page
   keeps retrying and the bar stays at 0% for a while, then shows LOAD FAILED.
   If you have an assets/ folder (with map.json, cells/, dyn/, tex/, lm/), put it next
   to index.html and set GILLA_ASSET_BASE = 'assets/' in config.js. A missing map.json
   then shows "ADD /ASSETS/MAP.JSON" right away.

MULTIPLAYER (PeerJS)
- Every room is a PeerJS id: gilla-<room code> (the room you set in the game, e.g. gilla-PUBLIC).
- The first player to open a room becomes its host: their browser runs the room logic (host.js)
  and everyone else connects to them directly. The host plays too.
- If the host leaves, the next player to reconnect takes over the room. Room state (positions,
  mode votes in progress) starts again, but the rest carries on.
- Needs internet access to reach the PeerJS signalling server (0.peerjs.com) and STUN servers.
- Some networks block the direct connections players need. Those players won't be able to join.
- Account features that used to come from Websim (owner titles, Websim names) aren't available.
- server.js is no longer used.
