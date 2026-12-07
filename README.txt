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
