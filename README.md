# Oath Forge

An editor for a TrinityCore 3.3.5 server: the world database's tables, the client's DBC files, and a 3D map editor for placing creatures, game objects and waypoints.

Electron + TypeScript, built with electron-vite. Dark and light themes, with an orange accent colour you can change.

## Commands

| Command                          | What it does                                                                                                                                                          |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Build.bat`                      | Type checks, builds and packages the exe into `build\Oath Forge-<version>_<date>_<time>\` (a new folder per build); `Build.bat "D:\Some\Folder"` builds there instead |
| `npm run dev`                    | Runs the app from source with hot reload (no exe)                                                                                                                     |
| `npm run build`                  | Compiles the app into `out/` (`Build.bat` does this for you)                                                                                                          |
| `npm run typecheck`              | Checks every TypeScript file for type errors                                                                                                                          |
| `npm run format`                 | Formats all files with Prettier                                                                                                                                       |
| `npm run format:check`           | Reports files Prettier would change, without changing them                                                                                                            |
| `node scripts/check-terrain.mjs` | Checks the ADT writer and edit mode's brushes (sculpting, holes, areas, textures, shading, shadows, water, impass, stamp, objects), new maps and the minimap writer on synthetic tiles (Node 24; touches no files) |
| `node scripts/check-storage.mjs` | Regression checks of Change ID, map spawn saving and Set Maker against an in-memory database (Node 24, from the project folder; touches no MySQL server)              |

`npm run dev` runs the app from source with hot reload; `Build.bat` makes the packaged exe. The API explorer website is its own repository next to this one (`D:\OathForge\Docs`); `node build-docs.mjs` there regenerates it from this source (it looks for the project in `..\Source`, or takes its folder as an argument).

## Pages

The sidebar starts with **Tools** (the Editor, which the app opens on, and the Viewer: pages that build or find things across tables and files rather than editing one table), then **Client** (DBC: the client's files, and the editors built on them: Spells, Skills, Titles, Noteworthy) and **Database** (Creatures, Game Objects, Smart AI, Loot, Quests, Items, Noteworthy: the world database's editors). Plugins in the Plugins folder (Loot Boxes, Chests and AI Integration, kept in their own repository: see Plugins) show up under **Plugins** while they are on. **Launch WoW**, Plugins and Settings are pinned at the bottom; Launch WoW starts Wow.exe from the client folder set in Settings (and says why when it can't).

Creatures, Items and Game Objects work the same way (`src/renderer/src/components/record/`):

- Every row of the list is loaded when the app opens (one read-only query per list, under a second) and kept in memory; ↻ reloads it. Only the visible rows are drawn, so scrolling stays fast.
- Filter by name or entry (Ctrl+F); an exact entry match comes first. ↑/↓ in the filter box move through the list.
- Sort buttons; click the active sort again to reverse it. The choice is saved in settings.json.
- Tabs show a dot when they have changes (amber) or problems (red). Every field shows its column name. Ids that point elsewhere show what they point to and have a search button.
- Problems are listed above the tabs; click one to jump to the field. Errors block saving, warnings don't.
- New, Duplicate, Delete, Revert, Save (Ctrl+S), Change ID. The database is only written when one of these is pressed.
- **Change ID** (Creatures, Items, Game Objects, Quests, NPC text) renumbers the saved record at once, in one transaction, together with the world database rows that point at it through a known column: spawns, addons, translations, equipment, loot, quest givers and rewards, vendors, gossip, SmartAI and the like. Spawn GUIDs and loot ids of their own stay as they are. It refuses an ID that is taken and asks for unsaved edits to be saved or reverted first. Scripts, custom tables, character data and client files aren't changed; reload other open editors before saving them.

### Editor (the map)

The page the app opens on (internal id `map`). A whole map from the client's archives, in 3D: terrain, water (ADT and WMO), M2 models and WMOs with their doodad sets, lit by the map's Light.dbc, with the creatures and game objects of the world database, which can be spawned, moved, turned, deleted and given waypoint paths. Reads the client's files, and the database once per map for the spawns and when something is selected; writes only when **Save** is pressed.

- Pick the map from the dropdown (every Map.dbc record with a WDT). The last map opened opens again next time (map 1, Kalimdor, when there is none); the camera comes back where it was left on each map (settings: `mapView`). New maps start over the middle of their tiles, 50 yards above the ground; maps without terrain (most dungeons) start inside their WMO.
- **Zone and Area** (header) jump to a zone of the map or an area inside it: the camera goes over it, looking down from the south. The lists are made the first time one is opened (every ADT's chunk area ids are read in the workers, about 4 s for Kalimdor, then kept), and follow the camera after that. Each area's spot is the terrain chunk nearest its middle; zones are AreaTable.dbc areas with no parent. Maps without terrain have none.
- The camera works like Noggit's (Noggit Red's Camera.cpp / MapView.cpp): **W/S** fly along the view, **A/D** strafe, **Q/E** up/down, **right mouse** held to look (also **L** held), arrows turn, **O/P** halve/double the speed, **Shift+1–4** speed 15/50/200/800, **Shift+R** turn around, **I** invert mouse, **Home** jump 50 yards above the point under the cursor. Default speed 200.6 yd/s, 54° field of view. The keyboard button in the header lists them.
- Tiles stream in around the camera, nearest first, up to the view distance (header; default 2000 yd, as Noggit), and are dropped 300 yards beyond it. Reading and parsing (ADT, M2, WMO, BLP) runs in worker threads (`src/main/world/worker.ts`), so the app stays responsive.
- Terrain: one draw per tile; 4 texture layers per chunk blended like the client (alpha maps 4-bit, 8-bit and compressed), MCSH shadows, MCCV vertex colours, holes. Tileset textures live in one texture array at 256 × 256.
- Drawing is limited by the CPU (how many draws are asked for), so the map asks for as few as it can:
  - Model and WMO textures are layers of texture arrays (64 to 512, square, `texture-arrays.ts`), and each vertex says which layer it uses, so a model's batches that blend alike are one draw whatever their textures (a character NPC 1–2 draws, a WMO a handful).
  - Models whose bones don't move are split into still parts and drawn with every other still model of their layer: one multi-draw per material (`batches.ts`, three's BatchedMesh). Batches with animated textures, colour or transparency, and animated models, are drawn instanced (one draw per model and material). Tracks that hold one value throughout count as still.
  - Only what's in a cone twice as wide as the view is drawn; turning far enough starts a new pass. Small models are drawn less far than big ones; small WMOs stop at 800 yards plus 20 per yard of size; creatures a human's size at about 106 yards (the server shows them within 100).
- Animation: each model's stand animation is posed once and every instance shares that pose (`animate.ts`), 30 times a second when big on screen, 15 or 7.5 when small. Skinning is done on the GPU from a texture of bone matrices (models with billboard bones on the CPU). Billboard bones (portals, flames) face the camera per instance in the shader. Batches scroll, tint and fade their texture coordinates, colour and transparency.
- Particle emitters (torches, fires, portals) run on the 500 doodads per layer that look biggest within 3000 yards (none smaller than about a pixel), simulated on the GPU (`particles.ts`): the CPU only spawns, and every emitter with the same texture and blend is one draw. Out of view they stop spawning; small ones spawn every 2nd or 4th frame.
- WMO paint (MOCV): indoor groups are lit by their paint alone (as the client does). Outdoors the sun lights them as usual; the paint there darkens too much when multiplied in, so it's left out for now.
- Water: river, ocean, lava and slime use the animated frames from LiquidType.dbc (about 15 frames a second, the texture repeating every 6 yards: both approximations). Lava and slime keep their own colours; river and ocean take the light's water colours with the texture's alpha as highlights. WMO water uses the same.
- Sky: the map's sky model (LightSkybox.dbc) is drawn as a dome at the far plane, from the light that dominates the camera's spot (or the global light's). Maps without one keep the gradient sky.
- Light: the map's Light.dbc lights at a **time of day** you set (clock button in the layer bar: slider, Dawn / Noon / Dusk / Night, and Play, a day in a minute; 12:05 to start, remembered). The colours (diffuse, ambient, the five sky colours, fog, water) are the LightIntBand keys of each light's LightParams record, interpolated at that time and wrapping past midnight. Lights are blended the way the client does: the ones that reach the camera, smallest first, each with weight 1 inside its inner radius falling to 0 at its outer one and never more than what is left of 1; the rest goes to the global light. The sky model is the heaviest light's. The sun's direction follows the time (Noggit's noon vector at 12:00, east at 06:00, west at 18:00; moon at night), an approximation: the client's own sun path isn't in the DBC files. Terrain lighting is Noggit's formula; fog over the last 40% of the view distance (Fog toggle).
- **Lighting layer** (bulb): off draws surfaces as their textures, without the sun and ambient light. **Shadows layer** (half circle): off leaves out the terrain's baked shadow maps (MCSH) and the shading painted into buildings (WMO vertex paint); the two work separately. Not used yet: LightFloatBand (fog distances, glow, clouds), the weather variants of each light (Light.dbc has eight LightParams per light; clear weather is shown), and the fading in of star skies.
- Creatures, game objects and waypoint paths come from the world database, read once when the map opens (one query per list, about a second for the biggest maps; the view fills in as it goes). Each one is placed with the tile it stands on, so they stream in and out with the terrain; objects on no tile (dungeons) are placed at once.
  - **Creatures** are drawn as their display's model, with its skins (creature textures and the baked NPC body). Character NPCs get their hair, facial hair, cape and armor geosets, chosen as in the Viewer, but not their helm and shoulder models (no attachments on the map yet); each spawn's own model overrides its template's. Scale comes from the display.
  - **Objects** are game objects drawn as their display's M2 (or WMO, which is drawn with the WMOs, in a box 60 yards around the spawn until it loads). Facing comes from the spawn's rotation quaternion.
  - **Paths** are the waypoints of creatures that have one (`creature_addon.path_id`, or the template's). A path shows only while its creature is selected: lines and dots over everything, orange when the creature walks it (MovementType 2), blue when it's only stored.
  - **Walking** (MovementType 2 on a path), as WaypointMovementGenerator does: each leg is walked or run as its destination point's `move_type` says, at the creature's own speed (2.5 × `speed_walk`, 7 × `speed_run`, Unit.cpp's base speeds); it waits each point's delay, turning to the point's orientation when it has one, and goes round again after the last point, starting from its `currentwaypoint`. Walkers' places come from the clock, so they agree whenever shown, but not with a running server (its clock starts when the server does).
  - **Wandering** (MovementType 1 with a wander distance), as RandomMovementGenerator does: 2–10 walks in a row to random points within the distance of the spawn, then a 4–10 second rest. With the server's mmaps each walk follows the navigation mesh (see **Server data**), and a point with no route is skipped, as the server does; without them it is a straight line. On the ground when the spawn is on it (the server's heights when found: terrain or building floors), else at the spawn's height.
  - Moving creatures play their **Walk**, **Run** or **Stand** animation (the model's own, if it has it). The 60 nearest within 120 yards move (and the selected one wherever it is); the rest stand where they are.
  - **Facing**: placements turn a model's +X axis to the server orientation (render direction (−sin o, 0, −cos o)), the same mapping for idle and moving creatures; checked on walking guards from in front and behind. Game objects use their full rotation quaternion (`rotation0–3`), so tilted ones tilt.
  - **Reach**: creatures and objects are drawn about as far as the server shows them (Visibility.Distance.Continents is 100 yards): a human to about 155 yards, bigger ones farther.
  - **Names** float over the 40 nearest creatures within 60 yards (Layers → Names), leaving out ones that would cover a nearer name. Game objects are named only under the cursor: many are invisible helpers.
  - **Hover and select**: the cursor shows what's under it (a ring and a tooltip). A click selects it, a double click also flies to it. **Ctrl+F** finds a creature or object on the map by name, entry or GUID, nearest first; Enter flies to it.
  - **The panel** (right of the view) shows the spawn (GUID, position, facing in radians, respawn, phase and spawn masks, state), the template (entry, level, rank, faction, NPC flags, display, model, scale or type and size) and movement (type, wander distance, walk and run speed), each read from the database when selected. Click a value to copy it. **Fly To** (F), **Follow** (the camera moves along with it), **Template** (opens it in the Creatures or Game Objects editor), **.go** (copies a `.go xyz` to the spawn). Sections fold, and stay folded.
  - **Waypoints**: the selected creature's path is drawn with its point numbers. The panel says what it's doing (walking to point 5, waiting 3.2 s…) and marks that point in the table; hovering a row marks the point in the view, clicking it flies there. Escape or × clears the selection.
  - **Layers** (header) toggles creatures, game objects, waypoint paths, names, game events, models, WMOs, water, lighting, shadows and fog, and sets the view distance. Nothing is written to the database.
  - **Phase** (header): only creatures and objects whose `phaseMask` has the chosen bit are drawn, and new spawns go in that phase. The list holds phase 1, every phase a spawn of the map is in, and All; the page opens on phase 1.
  - **Game events** (calendar layer button): only the spawns of the game events running now are drawn, as in game, worked out as GameEventMgr does (holiday dates from Holidays.dbc, or `holiday_dates`). Events a GM started or stopped by hand aren't known. The button's tooltip lists the running events; off shows the world as with no event running.
  - Cost: each creature display (model plus its skins) is its own instanced draw. In Stormwind, about 1450 draw calls and 55 fps with everything on (was 2600 and 38 before batches were merged and the reach set).
- **Editing**: the toolbar on the left of the view picks the mode. **Select** (1) is looking only, everything moves. **Creatures** (2) and **Game objects** (3) pick and edit only that kind; creatures keep walking and wandering, except the one being dragged or turned, which stands at its spawn point until it is let go.
  - **Spawn** (+ in the toolbar, or N): pick a template, then each click on the ground puts one down facing the camera; Esc stops. New spawns get the column defaults (respawn 120 s for creatures, 300 s for objects, phase and spawn mask 1); objects start as `.gobject add` makes them (ready, animprogress 255).
  - **Gizmo**: the selected spawn (or the marked waypoint) gets three.js axis arrows: drag an arrow to move along that axis only (green is height), a square to move on its plane. **R** switches to a turning ring for the spawn or marked waypoint. You can also drag the selected model sideways to turn the spawn in place. **T** returns to the arrows; the toolbar has both. Moving keeps the model where it is in the scene (no reload, no blink).
  - **Scale** (the third gizmo tool): drag the cube to resize a creature. It sets `creature_template.scale`, so every spawn of that entry grows or shrinks with it; game objects can't be scaled per spawn.
  - **Entity tray** (left of the view; it folds away and can be made wider): every creature and game object template as a model preview, with search and sort by entry. Drag one into the view to spawn it where it is dropped.
  - **Undo and redo** (Ctrl+Z; Ctrl+Y or Ctrl+Shift+Z) step through every unsaved change. **Action History** (header) lists the steps; click one to go back or forward to it. Saving or discarding starts a new history.
  - **Move**: or drag the selected spawn over the ground. **Turn**: Ctrl+drag, it faces the cursor. A turned game object gets a rotation about Z only (as `.gobject turn` does), so a tilt is dropped. The panel edits position, facing, respawn, phase and spawn masks, movement type and wander distance (creatures) or state (objects). **Del** or Delete in the panel deletes it, with its creature_addon / gameobject_addon, game event and pool rows (and formation membership).
  - **Waypoints** (creatures): Add path gives a creature a new path (the next free `waypoint_data` id, set in its `creature_addon`) and Waypoint movement; then clicks on the ground add points after the marked one. Drag a point to move it, click it to mark it, Del deletes the marked point; the table edits each point's position, wait, move type and facing. Any change to a path (adding, moving, deleting or editing a point) also sets the creature's Movement to Waypoint (2), as the server needs to walk it, and the creature walks the new path in the view at once. Remove path takes it off the creature and deletes its points. A path that comes from `creature_template_addon` is shared by the entry's spawns: it can be edited (the panel says so) but not removed here.
  - Points and spawns go on the terrain, or on a building's roof or floor when the server's vmaps are found (the click or drag lands where the view ray first meets a building before the terrain). Without vmaps, type the height in the panel for those.
  - **Save** (header, Ctrl+S) writes every change in one transaction; **Discard** drops them and reads the spawns again. Leaving the page or switching maps with changes asks first. The world server reads spawns when it starts, so restart it (or use its reload commands) to see them in game.
- **Server data** (`src/main/server-data/`): the server's own `maps`, `vmaps` and `mmaps` folders, by default the ones next to the DBC folder (in its parent, e.g. `D:\TrinityCore\Bin\Data` next to `Data\dbc`). Settings → Core Plugins → Editor → **Server Data Folders** (**Use custom Maps, VMaps and MMaps folders**) shows a folder setting for each of the three, for setups that keep them apart; an empty one still uses the default place. Everything falls back to what the client's files give when a map has none of them. The layer bar shows which of the three the open map has.
  - **maps** (`grid-map.ts`, TrinityCore's GridMap): exact terrain heights, holes and liquid levels, the numbers the server uses. Creatures that follow the ground (wanderers, formation followers) use them.
  - **vmaps** (`vmap.ts`, MapTree / WorldModel): building collision. Heights are taken from the server's own rule (Map::GetHeight: the terrain or a floor, whichever is nearer the height asked from) with every floor and roof listed, so creatures on a bridge or a floor stay on it, and clicks and drags pick roofs and floors.
  - **mmaps** (`mmap.ts`, Detour): the navigation mesh. Wanderers ask it for a route (nearest polygon, A* over polygons across tiles, funnel smoothing, points every 3 yards on the surface) as the server's PathGenerator does; the **Navmesh** layer button draws the polygons (green ground, orange steep, blue water, red lava and slime) with their outlines for the 3 × 3 tiles around the camera.
  - Everything is read-only, read tile by tile as needed, and asked of the main process through `window.api.serverData` (`status`, `heights`, `path`, `raycast`, `navmesh`, `lineOfSight`); the renderer's `server-ground.ts` caches heights on a one-yard grid.
- Status bar: server coordinates (X Y Z O, like `.gps`), tile, area, speed, what's loading, fps. **.go** copies a `.go xyz` command for the camera's spot.
- **Edit mode** (toolbar button, the mountain icon): puts the creatures, game objects, spawn tray and info panel away and shows the terrain tools instead (`components/map-editor/terrain-editor.ts`, `terrain-panel.ts`; maths in `components/world/terrain-sculpt.ts`; plugin API `core.ui.createTerrainEditor`). **The map can only be edited in edit mode, and spawns are never moved while it is on** (selecting and picking are off). Ideas and behaviour follow Noggit Red's terrain tools; the code is the app's own.
  - **Layout:** a tool strip down the left edge (shaping, selection, painting, chunks, water, objects and lights in groups), the picked tool's settings beside it, and a right panel with what the tool works from: the texture browser (this map's textures, all of the client's, or Recent), the model and WMO browser (All, Models, WMOs, Recent), each row with its picture like the record lists' (`components/map-editor/asset-list.ts`; models are drawn by the shared thumbnail viewer from `client.fileScene`), a light's colours, and the tool's whole-tile actions. Undo, Redo, Discard, Save, Add tiles and Minimap sit next to the Edit mode button. Every slider has a box to type the value in (the wheel over a slider steps it); over the map the wheel, or **[** and **]**, sizes the brush (Shift+wheel: strength); a fainter inner ring shows its hardness. **1–9 and 0** pick a tool (Raise, Smooth, Flatten, Texture, Shading, Holes, Area, Water, Objects, Lights; the key is shown on its button). While edit mode is on, the status bar shows what is under the cursor: position, height, tile and chunk, area and slope. Models and WMOs can be dragged from the browser into the view, where they are placed on the ground.
  - Brushes: **Raise / Lower** (left button raises, Shift lowers), **Smooth**, **Flatten** (moves both ways, only up or only down; target = the height where the stroke began, or a height picked with Ctrl+click; a *slope* and *direction* make it a ramp through that point). Size 1–150 yd, strength, falloff (smooth, linear, plateau, sharp) and *hardness* (how much of the radius works at full strength). The ring on the ground is the brush.
  - **Select**: drag over the ground to select vertices (Shift+drag takes them away; dots show them), then **Raise by**, **Level to** (a height, or their average), **Smooth** or **Clear**, each one undo step. **Copy**: Ctrl+click copies the ground under the brush, each click pastes it (turned by *Turn*, on the ground where pasted or at the copied heights), blended in at the edge by the falloff.
  - **Tile heights** (Raise, Smooth, Flatten, Select, Stamp and Copy): **Export** saves the tile under the camera as a 257 × 257 16-bit grey PNG (lowest point black, highest white; both heights are stored in the file), **Import…** sets the tile from a grey PNG of any size (black and white heights asked, the stored ones filled in). PNGs are read and written by `main/client/png.ts`.
  - **Holes** (left button cuts, Shift fills): a hole is one of the 4 × 4 parts of a chunk (2 × 2 cells), the MCNK hole mask the 3.3.5 client reads. **Area**: gives the chunks under the brush an AreaTable id (pick one in the right panel's list of the map's areas, each in the colour it is drawn in, or type an id; Ctrl+click picks the id under the cursor); while the tool is chosen every area is drawn in its own colour over the terrain. Both are part of the same undo history and Save; the writer sets only the MCNK hole mask and area id fields.
  - **Texture** (left button paints the picked texture, Shift takes it away, Ctrl+click picks the texture under the cursor): the picker shows the textures the map already uses and searches every `Tileset\*.blp` of the client (thumbnails; a texture the tile doesn't have yet is added to its MTEX list). *Spray* paints small dabs at random spots under the brush. *Paint only where* limits the brush to ground between two steepnesses (*Only on slopes*: rock on cliffs) and/or two heights (*Only at heights*: snow above a line), fading out over 3° or 2 yards past each limit (`PaintBrush.mask`). **Textures of the tile** (the tile under the camera): **Swap** one of its textures for the picked one everywhere, **Cover tile** with the picked texture only, set a texture's **ground effect** (GroundEffectTexture id: the grass and pebbles the client scatters) and **flow** (MCLY animation: speed and direction), and **Export** / **Import…** where a texture shows as a 1024 × 1024 grey PNG (an alpha map). Painting works on per-pixel weights of the chunk's layers (`components/world/terrain-paint.ts`), so strokes blend smoothly and layers that end up fully covered are dropped. A chunk holds four layers: when it is full, its faintest one is given up (checkbox *Full chunks give up their faintest texture*; off, the chunk refuses the new texture). Part of the same undo history and Save. The writer (`main/world/adt-textures.ts`) rebuilds MTEX and the painted chunks' MCLY/MCAL (and their low-quality texture map), moves everything after them and fixes MHDR and MCIN; chunks that weren't painted stay byte for byte. The tile's alpha format is kept (compressed; 8-bit if the WDT says big alpha; else 4-bit with the "don't fix alpha" flag set). Tested on synthetic tiles and a real ADT round trip, not yet in the game client.
  - **Shading** (vertex colours, MCCV; `components/world/terrain-shade.ts`): the brush moves the colour of the vertices under it toward the picked colour at the flow's speed (grey #808080 changes nothing, lighter brightens, darker darkens; Shift takes the shading away, Ctrl+click picks the colour under the cursor). A chunk without MCCV gets one (MCNK flag 0x40). The 3.3.5 client only draws vertex colours on maps whose WDT has MPHD flag 0x2, so Save also writes a copy of the map's WDT with that flag into the Maps export folder when it doesn't have it (only that byte differs); the map's WDT is read from there first.
  - **Shadows** (baked MCSH, 64 × 64 bits a chunk): *Paint by hand* (left button shadow, Shift light) or *Bake from the sun*: a spot is in shadow when the terrain between it and the sun, at the time of day the view shows, is higher than the ray (terrain only; models and WMOs don't cast). They show while Shadows is on in the view options. A chunk without MCSH gets one (MCNK flag 0x1, sizeShadow 512).
  - **Water** (MH2O; `components/world/terrain-water.ts`, `shared/liquid.ts`): fills the 4-yard liquid cells under the brush with the picked LiquidType at the level (empty: the water where the stroke starts, else the ground there; Ctrl+click picks the level and liquid under the cursor), Shift dries them. A chunk can hold several liquids (lake beside sea): the brush edits the layer of its own liquid, adds one when the chunk has none, and the other liquids give up the cells it fills. Each liquid is stored in its type's vertex format (LiquidMaterial.dbc's LVF, except ocean, which the client's tiles store as depths only); depths follow the ground (about 9 a yard, as the client's own files have them); fishable cells are written, deep ones kept. The default liquid is "Slow Water", what the client's lakes and rivers use. The reader keeps every layer as stored, so water nobody edited is written back the same (`main/world/adt-water.ts`); a tile without MH2O gets one. Liquids don't follow later sculpting. A *slope* and *direction* tilt the surface (rivers running downhill). **Fill tile** fills every cell of the tile where some ground is below the level; **Dry tile** takes every liquid off it.
  - **Stamp** (`components/world/terrain-stamp.ts`): presses a shape into the ground with a click (Shift digs it in): dome, cone, mesa, crater rim, ridge, ripples, rolling hills, or a greyscale picture (bright is high; dark and transparent leave the ground alone). Size, height and rotation; with *Hold* it keeps rising while the button is held. Goes through the sculptor, so seams stay closed and it undoes like any stroke.
  - **Impass**: marks the chunks under the brush impassable (MCNK flag 0x2, drawn in red), Shift clears it. Part of the same undo history and Save. Holes, Area and Impass also work on the whole tile under the camera at once (**Fill all holes**, **Area for tile**, **Tile impassable** / **passable**).
  - **Objects** (`components/map-editor/object-editor.ts`, `object-panel.ts`; writer `main/world/adt-objects.ts`): the M2 models (MDDF) and WMOs (MODF) placed in the ADTs, not spawns. Click one to select it, Ctrl+click to add or take away one, Ctrl+drag over empty ground to select every one in a box; drag them over the ground (*Follow the ground when dragging*: each keeps its height above it) or use the gizmo (T moves, R turns one about all three axes and a group about the up axis, G sizes models); type the position, rotation, size (models), doodad and name set (WMOs); **Swap model** gives the selection the picked model; **Delete** removes, **H** hides (in the view only; **Shift+H** / **Show all** brings them back), **Ctrl+C / Ctrl+V** copies them to the cursor, **Clear tile** deletes every object on the tile under the camera, and **Shift+click** on the ground places the model or WMO picked from the client's files (searched by name, previewed), with a random turn, lean (*Lean ±°*) and size (*Size ±%*) if asked. New placements get a uniqueId above every one the map uses. A placement belongs to the tile its position is on, and is listed in the MCRF of every chunk its bounds cover. Save rewrites the tiles' MMDX/MMID/MWMO/MWID/MDDF/MODF and the chunks' references; model names are written in the order they are used, so their order can change. New objects only collide on the server after the vmaps are extracted again.
  - **Lights** (`components/map-editor/light-editor.ts`, `light-panel.ts`): the map's Light.dbc records, drawn as their inner and outer radius on the ground, listed nearest first (double-click: fly there). Click inside a light's circle to select it; **Add** and **Move**, then a click on the map, put one there (Shift+click moves at once). **Radius** and **Fade** size it; *Exact values* has the position, radii in yards and LightParams id. On the right, each colour (sun, ambient, sky, horizon, fog, water; all 18 on request) is a strip of its colour over the day: pick a colour to set it at the time shown (a LightIntBand key there, or a new one), click a strip to go to that time, × takes the key away. A new light gets its own colour set (a copy); **Own colours** does the same for one sharing its colours, so a change doesn't show on other lights. Undo and redo (Ctrl+Z) work on light changes while the tool is picked. The view shows every change at once. **Save lights** writes Light.dbc and LightIntBand.dbc to the DBC export folder, plus LightParams.dbc and LightFloatBand.dbc when new colour sets were made (copies of the record they came from; the export copies are read first from then on).
  - View helpers: the layer bar's map-making layers, after Noggit's: **Grid** (chunk edges green, tile edges a brighter green), **Wireframe** (the terrain's triangles drawn over it in yellow; textures and models stay), **Terrain** (off: only models, buildings and water, to work under or inside them), **Contours** (a blue height line every 5 yards, a wider one every 25), **Slopes** (ground too steep to walk, about 50°, in red), **Areas** (each chunk in its zone's colour) and **Impassable** (one of the last two at a time; the Area and Impass tools show theirs while picked), next to **WMO doodads** (the furniture inside buildings), and **camera bookmarks** (the bookmark button in the header): named camera spots per map, kept in settings.
  - **New map** (+ next to the map dropdown; `components/map-editor/new-map-dialog.ts`, `main/world/new-map.ts`): name, folder, Map.dbc id (the next free one), type (world, dungeon, raid, battleground, arena), ground height and texture, and the tiles, picked on a 64 × 64 grid (click or drag; Shift+drag picks a rectangle). *Map is: One WMO, no terrain* makes a WMO-only map instead (a dungeon or city): the WDT alone, with MPHD flag 0x1 and the picked root WMO in MWMO and MODF. Writes flat ADTs (one texture layer, the layout the client and TrinityCore's extractor read), the WDT and a WDL to the Maps export folder, and Map.dbc with the new row (a copy of Eastern Kingdoms, or of a map of the same type, with the id, folder, type and name set and the zone, descriptions and corpse spot cleared) to the DBC export folder. The map opens at once. For the game, Map.dbc goes into the client patch (`DBFilesClient`) and the server's dbc folder, and the maps (and vmaps, mmaps) are extracted again. **Add tiles…** (terrain panel) adds flat tiles to the open map the same way, and never replaces a tile that is there.
  - **Minimap…** (terrain panel; `components/map-editor/minimap-tool.ts`): draws tiles from straight above (the edited tiles, the 3 × 3 around the camera, or every tile of the map), with or without models and water, in even daylight like the client's own minimaps or in the view's light. Each tile is a 256 × 256 DXT1 BLP named by its MD5 in `Maps\Textures\Minimap\`, with `md5translate.trs` (the client's, with these tiles' lines changed or added) next to them; pictures it wrote before that nothing uses any more are deleted. The camera moves over each tile while it is drawn and comes back after.
  - Textures, vertex colours, shadows and water change the size of what they're in, so `main/world/adt-rebuild.ts` puts the file together again for them: chunks nobody touched are copied byte for byte and MHDR, MCIN and the MCNK offsets are made again.
  - Heights live on one lattice across the map, so a vertex on a chunk or tile border is changed in every chunk and tile that has it and the seams stay closed; normals are made again for what moved.
  - Every stroke is one undo step (**Ctrl+Z**, **Ctrl+Y** / **Ctrl+Shift+Z**). Changed tiles stay loaded until saved. **Save terrain** (**Ctrl+S**) writes only the changed tiles to the **Maps** folder of the export folders (`Maps\World\Maps\<map>\<map>_x_y.adt`), never into the client: the ADT is patched in place (`src/main/world/adt-write.ts` replaces the MCVT heights and MCNR normals that changed, plus holes, area ids, texture layers, vertex colours, shadows and liquids; every other byte stays), written to a temp file and renamed. When a tile's ground moved, the map's WDL (the low-detail terrain the client draws beyond the loaded tiles) gets that tile's heights again (chunk corners, and each chunk's average in the middle); its other tiles and far-terrain holes stay as they were. The loader reads a file from that folder before the client's, so saved work shows when the map is opened again and later saves build on it. To use it, pack that folder into a patch MPQ for the client and run the map extractor on it for the server. **Discard** reads the tiles from their files again. Leaving edit mode or the page asks about unsaved terrain.
  - Checks: `node scripts/check-terrain.mjs` (writer, shared borders, undo, smooth, flatten and ramps, hardness, selection, copy and paste, holes, areas, textures and the tile texture actions, shading, shadows, water (sloped, whole tile), impass, stamp, placed objects, new maps' ADT/WDT/WDL and WMO-only WDTs, PNG pictures, minimap BLP and trs; Node 24).
- Not done yet: the client's own liquid scale and speed (approximated above), particle detail is unchecked against the client, outdoor WMO paint (see above), per-instance animation phases (all instances of a model move together, walkers too), walkers' own paths (they follow their waypoints in straight lines, as the server does), a walk-mode camera that collides, and flying creatures' fly animation.

### Creatures

Edits `creature_template`, `creature_template_addon`, `creature_equip_template`, `creature_template_spell`, `creature_template_resistance`, `creature_template_movement`, `creature_onkill_reputation` and the quests it starts and ends together (one transaction). Tabs: General, Stats, Flags, Immunities, Loot & AI, Addon, Equipment, Spells, Movement & rep, Quests.

- **Spells**: the 8 bar slots (Index 0–7) and the 6 resistance schools as fields; an empty one has no row. Save inserts, updates or deletes only those rows, so their VerifiedBuild is kept.
- **Movement & rep**: optional `creature_template_movement` and `creature_onkill_reputation` rows. An empty movement value is NULL, which keeps the server default (ground Run, swims, no flight, not rooted, chase Run, wander Walk; the pause comes from worldserver.conf).
- Duplicate copies all of these except spawns and quests. Delete removes every row, and can also delete the creature’s spawns. Changes apply after restarting worldserver, or `.reload creature_template <entry>` for template changes.

### Items

The **Set** tab creates eight armor items with consecutive entries. Enter a set name, edit each suffix, and supply display IDs manually or through **Search Set Viewer**. The picker matches by slot, skips capes and leaves missing pieces available for manual entry. A Set Viewer ID identifies an appearance only. Creating gear leaves `itemset` at zero and does not add a client set bonus.

Select a search result to preview it before applying its displays. The model on the right follows manual display edits too. Hover or focus a slot icon to see its item tooltip. **Edit weights** saves per-slot multipliers in the `setMakerWeights` section of `settings.json` for future sets.

Click any section heading to collapse or reopen it without losing values. **Binding** and **Allowable classes** apply to all eight pieces and default to no binding and all classes.

By default, Set Maker applies 90% to helm, shoulders and hands, 100% to chest and legs, 70% to belt and boots, and 60% to wrists. Stats, armor and each resistance round to the nearest integer with halves away from zero. All pieces share the three socket colors, socket bonus, quality and levels. `StatsCount` is always 10. **Create 8 items** checks every entry before inserting the set in a single transaction.

The **Item** tab edits `item_template` (all 138 columns). Tabs: General, Requirements, Stats, Weapon, Spells, Sockets, Flags, Other. Names are coloured by quality; the subclass list follows the class; class and race masks have an "All" (-1) checkbox. Delete lists where the item is still used (loot tables, vendors, creature equipment). Changes apply after restarting worldserver; players may need to clear their WDB cache.

### Quests tab (Creatures and Game Objects)

The quests the creature or game object starts and ends (`creature_/gameobject_queststarter`, `_questender`), saved with it; Open goes to the quest. A creature with quests but no Quest giver NPC flag, or a game object with quests that isn't of type Quest giver, gets a warning. Duplicate doesn't copy them (two givers for the same quest is rarely wanted). Delete removes them, and says how many there are first. Deleting a chest removes its rows too.

### Game Objects

Edits `gameobject_template` and `gameobject_template_addon` together (one transaction). The list is read the first time the page is opened, not at startup. Tabs: General, Data, Addon.

- **Data**: Data0–Data23 mean something different for each of the 36 types, so the tab labels and edits them for the type picked on General (from trinitycore.info): locks, loot, spells, quests, gossip menus, page texts, linked traps… get a search button and their name; 0/1 values are checkboxes. Fields the server ignores and only sends to the client are grouped separately. Data columns the type doesn't use are shown only when they hold a value.
- Every Data column is a signed int, as in TrinityCore's SQL (the wiki lists most as unsigned).
- Checks follow ObjectMgr::LoadGameObjectTemplate and LoadGameObjectTemplateAddons: 0/1 fields, chair height 0–2, spell casters need a spell, only chests and fishing holes drop money, min money above max.
- The preview shows the display's model (M2 or WMO) and a small tooltip. Delete can also delete the object's spawns (`gameobject` and `gameobject_addon`).
- Changes apply after restarting worldserver; players may need to clear their WDB cache.

### Quests

Edits a quest and every table around it in one transaction: `quest_template`, `quest_template_addon`, `quest_details`, `quest_request_items`, `quest_offer_reward`, `quest_mail_sender`, and who starts and ends it (`creature_queststarter`, `creature_questender`, `gameobject_queststarter`, `gameobject_questender`). The list is read the first time the page is opened, not at startup. Tabs: General, Text, Objectives, Rewards, Addon, Quest giver (offer, request-items and reward windows, the mail sender), Start & end.

- Column meanings and value lists come from trinitycore.info; the two flags the wiki page cuts off come from QuestDef.h.
- Signed ids have two search buttons: Creature/object objectives (a game object is stored as a negative entry, the button with the minus), Zone or sort (a zone, or a negative QuestSort id), Previous quest (negative: must be in the quest log).
- The one-row tables (addon, details, request items, offer reward, mail sender) are optional: add or remove the row on their tab. Start & end lists creatures and game objects; add as many as needed, and Open goes to one. A warning shows next to a creature without the Quest giver NPC flag (0x2) or a game object that isn’t of type Quest giver (2): neither offers nor takes quests.
- Checks follow ObjectMgr::LoadQuests: ids without counts (and counts without ids), reputation values without a faction, a start item without Provided item count, choice items on a Tracking quest, min/max levels and reputation that make the quest impossible, and a quest nobody starts or ends.
- New makes a normal, sharable level 1 quest. Duplicate copies every table, starters and enders included. Delete also removes the quest's `quest_poi`/`quest_poi_points` rows and its `_locale` translations, and lists other quests that point at it first.
- Changes apply after `.reload all quest` or restarting worldserver; players may need to clear their WDB cache.

### Loot

Edits the 12 `*_loot_template` tables: Creature, Game object, Item, Reference, Disenchant, Pickpocket, Skinning, Fishing, Prospecting, Milling, Mail, Spell. Pick the table with the tabs under the header; each has its own list, loaded the first time the tab is opened.

- An entry is all rows with one Entry. The list names each entry after what uses it (creature, chest, item, quest, area, spell…; reference entries after their top items) and marks unused ones.
- The rows are edited in a grid. **Drops** shows each row's real chance, including chance-0 items sharing what's left of their group; a summary per group follows the grid.
- Checks follow what the server does when loading loot (LootMgr.cpp): rows it would skip are errors (Min 0, chance 0 outside a group, Max below Min, group 128+, a reference with chance 0, a reference to itself), group totals above 100% and more than 16 possible items are warnings.
- New only asks for the entry; nothing is written until rows are added and saved. Save replaces the entry's rows in one transaction. Delete lists what still uses the entry.
- Apply with `.reload <table name>` or a worldserver restart.

### Loot Boxes (plugin)

A plugin (kept outside this repository); turn it off on the Plugins page and the page is gone. Makes items players right-click to open, and what they give, in one place. A loot box is an `item_template` row with the "Has loot" flag plus its `item_loot_template` rows; Save writes both in one transaction. The list (items with the flag, and items with loot rows but no flag, marked "not openable") is read the first time the page is opened.

- **New** creates the item right away with loot box values: Miscellaneous/Junk, "Has loot" flag, binds when picked up, stack size 1, a crate icon. The next free entry is above every item and every item loot entry, so a new box never picks up old loot rows.
- **Box** tab: name, icon, quality, levels, binding, stacking, prices, lock and flags. Every other item column is on the Items page.
- **Contents** tab: the money inside (min–max copper) and the items, in the same grid and with the same checks as the Loot page (groups, chances, references). A box may hold only money.
- Checks from the server source: without the flag the item doesn't open (`HandleOpenItemOpcode`); a box with a lock only opens once unlocked; when an opened box is emptied the server destroys the whole stack (`DoLootRelease`), so a stack size above 1 is a warning.
- Opening a box looks it up in the DBC database's `item` table (when it has one): a custom box that isn't there shows a red "?" in the client. Add it on DBC → Items, export Item.dbc and put it in a client patch.
- **Duplicate** copies the item and its loot rows. **Delete** removes both and lists loot tables and vendors that still give out the box.
- Apply with a worldserver restart (`.reload item_loot_template` is enough for contents only); players may need to clear their WDB cache.

### Chests (plugin)

A plugin (kept outside this repository); turn it off on the Plugins page and the page is gone. Makes chests players click to loot in the world, and what they give, in one place. A chest is a `gameobject_template` row of type 3 (Chest) with a display and a lock, its `gameobject_template_addon` row (the money inside) and the `gameobject_loot_template` rows of its loot entry (Data1); Save writes all three in one transaction. The list (every type 3 game object: chests, but also herbs, ore and quest objects) is read the first time the page is opened.

- **New** creates the game object right away with the values of Blizzard's Battered Chest (2843): the treasure chest model (display 259), lock 57, consumable, group loot rules. Its loot entry is its own entry; the next free entry is above every game object and every game object loot entry, so a new chest never picks up old loot rows.
- **Chest** tab: name, cast bar text, cursor, model (the Display search, or a list of the client's chest models), size, lock, level, consumable, restock time, group loot rules, looted event, linked trap, faction and flags. Every other column is on the Game Objects page.
- **Lock**: chests have no case in `GameObject::Use`; the client opens one by casting its lock's spell. The list offers the Lock.dbc locks that need no skill: 57 (Open or Treasure, what treasure chests use), 43 (Open kneeling), 1691 (Open). Without a lock the chest can't be opened (warning). Other locks (lockpicking, keys) can be set on the Game Objects page and are shown as they are.
- **Contents** tab: the money inside (min–max copper, in the addon row) and the items, in the same grid and with the same checks as the Loot page. A chest may hold only money. The addon row is written only when something in it is set.
- When the loot entry is shared with other game objects (Blizzard reuses some), the tab lists them: saving changes their loot too. **Duplicate** copies the chest, its addon and its loot rows into a loot entry of its own.
- **Delete** removes the game object and its addon, its loot rows unless another game object uses them, and optionally its spawns.
- The header shows how many spawns the chest has. To put one in the world: Editor → Game Objects mode → Spawn (+), pick the chest, click the ground, Save.
- Apply with a worldserver restart (`.reload gameobject_loot_template` is enough for contents only); players may need to clear their WDB cache.

### AI Integration (plugin)

A plugin (kept outside this repository, `Plugins\ai-integration`; its README has the details) that lets a local AI assistant work with Oath Forge through MCP (the Model Context Protocol): search and read records, displays, sets, loot, vendors and spawns, render model previews and pictures of the world, and propose changes. It starts in **Read only** every time; in **Assisted** each proposed change waits for **Approve and save** on the plugin's page, and only **Auto** saves without asking. Scene building drafts creatures and objects off the database, shows them in a picture with `view_world` (drawn off-screen with `core.ui.createWorldView`, so the Editor's camera doesn't move), checks them (floating, buried, overlapping, hidden, unreachable) and saves the whole scene in one transaction, with undo. It uses `core.services` and the plugin's node script only: no SQL of its own, no network port.

### Noteworthy

Tables that don't need a page of their own, one tab each under the header (like Loot): NPC Text and Vendors. Each tab has its own list, loaded the first time it is opened; the last tab open is remembered. To add one, add it to `TABS` in `src/renderer/src/pages/other/index.ts`.

#### NPC text

Edits `npc_text`: the text at the top of a gossip window (`gossip_menu.TextID`).

- The list shows each row's first text (or its broadcast text) and how many gossip menus show it; unused rows are marked.
- A row has 8 options; the client picks one by probability. The tab shows the options in use, **Add option** shows the next empty one, **Clear** empties one. Each option has a male and a female text, a broadcast text, language, probability and 3 emotes with delays.
- With a broadcast text set, the client is shown the broadcast text, and the server logs an error at startup when the option's texts differ from it (ObjectMgr::LoadGossipText). That is a warning here, with the broadcast text shown under the option; **Use broadcast text** copies its texts and language into the option.
- New and Duplicate only ask for the ID. Delete also removes the row's translations (`npc_text_locale`) and lists the gossip menus that show it; Save leaves translations alone.
- Apply with a worldserver restart; players may need to clear their WDB cache.

#### Vendors

Edits `npc_vendor`: the items each creature sells.

- The list has every creature with `npc_vendor` rows, filtered by name, subname or entry, sorted by entry, name or number of items.
- **Items** tab: one line per item, in the order the vendor window shows them (the `slot`), with its stock (`maxcount`), restock time (`incrtime`) and extended cost (honor, arena points or items, from ItemExtendedCost.dbc). A negative item includes another vendor's whole list.
- **Vendor** tab: the creature, its NPC flags (with a button that adds the Vendor flag the server needs), and the vendors that include this list.
- Checks follow ObjectMgr::LoadVendors: the Vendor flag, limited stock needing both a stock and a restock time, one row per item and extended cost, a list that includes itself, entries that aren't creatures, and the 150 items the vendor window shows.
- **New** picks a creature with no items yet; **Duplicate** copies the items to another creature; **Delete** removes the rows only, never the creature, and says which vendors include the list first.
- Apply with `.reload npc_vendor` or a worldserver restart.

### Client Noteworthy

Client files that don't need a page of their own, one tab each (like the Database Noteworthy page; page id `client-noteworthy`, open a tab and record with `navigate('client-noteworthy', { tab, entry })`). Both edit the file's table in the DBC database: import the file on the DBC page first, and after saving, export it to the client (in a patch) and the server's dbc folder and restart the worldserver. Source: `src/renderer/src/pages/client-noteworthy/`, `src/main/dbc/item-sets.ts`, `src/main/dbc/extended-costs.ts`.

- **Item Sets** (`ItemSet.dbc`): the pieces (up to 17) as item rows with icon, slot and item level, added with the pick-many dialog; the bonuses (up to 8) as "(n) Set:" lines with the spell's icon and description; the skill requirement and translated names; on the right, the set as an item tooltip shows it. The server counts an equipped item toward a set by `item_template.itemset` (ItemSet.dbc only lists the pieces for the tooltip), so Save sets `itemset` on every piece and clears it on removed ones, in the same transaction as the DBC row (both tables must be InnoDB). Each piece says whether it is in the set, will join it on Save, or belongs to another set; items that have the set in `item_template` but aren't pieces (heroic versions…) are listed with **Add as Piece**.
- **Extended Costs** (`ItemExtendedCost.dbc`, `npc_vendor.ExtendedCost`): honor, arena points, up to 5 items with quantities, and the personal arena rating and bracket; on the right, the price as the vendor window shows it; under the editor, the vendors that sell for this cost, each with **Open**. The list names the items. Vendors' **Extended cost** column has an edit button that opens the row's cost here.

### Smart AI

Edits `smart_scripts` (core plugin `smart-ai`, written with the plugin API in `src/renderer/src/core-plugins/smart-ai/`): creatures, game objects, area triggers and timed action lists. What each event, action and target takes, and which events a script type may use, is generated from the TrinityCore source into `smart-data.js` (`dev/generate.cjs`); the checks follow the server's own load checks and run as you type (`dev/test.cjs` tests them). Save replaces the whole script in one transaction; apply with `.reload smart_scripts`. The Creatures and Game Objects editors have a **Smart AI** button, and the Editor's selection panel has **Open Smart AI Script** (the spawn's own script first, then its template's) or **Create Smart AI Script**. Its SQL is the `smart-ai.*` statements of the query catalog, run through `core.database.queries` (a core plugin's named statements come from the catalog, through the query set picked for it).

### Viewer

The Display ID Finder: every record of CreatureDisplayInfo.dbc (**Creature Displays** tab), ItemDisplayInfo.dbc (**Item Displays**) and GameObjectDisplayInfo.dbc (**Game Object Displays** for M2 models, **WMO Displays** for WMOs), and SpellVisual.dbc (**Spell Visuals**), with its 3D model. Reads only.

- The lists come from the DBC files (from the client's archives when the DBC folder doesn't have them), read the first time a tab is opened. Filter by id, model, texture or icon; sort by id or model.
- **Set Viewer** lists armor appearances separately, including recolors. Click **Set** to copy the numeric Oath Forge ID or **Game set** for the original shared game ID. The viewer groups pieces by item level and matches same-level variants using texture colors where available, then item order. Shared pieces appear in each look. The ID derives from the source set and the ordered slots and display IDs, so renaming or sorting keeps it stable. Changing an appearance can change its ID. No game records are created.
- Plugins can call `const set = await core.services.displays.getSet(id)` without opening the viewer. An unknown ID returns `null`. Each element of `set.pieces` includes `entry` (item ID), `displayId`, `slot` and `inventoryType`. Robes use the chest slot. For bulk access, `await core.services.displays.sets()` returns the entire catalog and any data availability warning.
- **Random** shows a random display from the list as filtered (displays with nothing to show are skipped). **Copy ID** copies the display id.
- The panel on the right shows the display's DBC fields and which creatures (`modelid1`–`4`), items (`displayid`) or game objects (`gameobject_template.displayId`) in the world database use it: one read-only query when a display is opened.
- ItemDisplayInfo doesn't say what kind of item a display is, so the finder guesses from the model name (Helm_, LShoulder_, Shield_…), then the icon (INV_Boots…, INV_Belt…), then the armor texture names. Armor is shown worn, with the race and sex picked in the panel; weapons are shown alone. "Icon only" displays have no model or armor textures.
- **Spell Visuals**: the id a spell sets in Spell.dbc SpellVisual. A visual has parts (precast, cast, missile, impact, state, channel, area…); pick one in the panel to see its effect models (SpellVisualKit → SpellVisualEffectName, plus SpellVisualKitModelAttach) on their own. The list is named after the first spell using the visual; the right panel lists every part's models and the spells in Spell.dbc that use it. Effects play their animation in a loop, so a cast or impact flares once a second.
- Game objects with a WMO model (buildings, ships, whole cities) are on the **WMO Displays** tab instead. A WMO is drawn with its groups merged and the doodads (furniture, lamps…) of its default set, up to 500; liquids, portals, vertex lighting and the other doodad sets aren't drawn. Textures the game picks at run time aren't shown.

### DBC

Two tabs under the header, like the Loot page (Titles has its own page). The last one open is remembered.

#### Import/Export

Imports the client's DBC files into MySQL (one table per file, in the database set in Settings → MySQL → DBC DB, default `dbc`) and exports them back. Works like DBCTool, with the same table layout.

- Opening the page reads the status: which files have a table, file records vs table rows, which are in the export folder. If the database doesn't exist yet, it is created and every DBC file imported right away (about 30 s).
- **Import missing** imports files that have no table yet; **Re-import all** drops and imports every table again (asks first). Each row also has import, export and compare buttons.
- **Export to DBC files** writes the files into `Exports\DBC` (see "Exports" below), or the DBC export folder if **Separate DBC Exports** is on in Settings → Other Settings, never the DBC folder unless you pick it as the export folder. **Only changed tables** skips tables whose data hasn't changed since their last export (`dbc_checksum`, as DBCTool does). Files are written to a temporary name first, so a failed export never leaves half a file.
- **Compare with DBC files** builds every file from the database in memory and compares it with the DBC folder. Writes nothing. With nothing edited, all 245 files come back byte for byte identical.
- **Delete database** drops the DBC database (asks first). It refuses if the database holds tables that aren't DBC tables, or is one of the auth/world/characters databases.
- Jobs keep running if you switch pages; the page shows their progress when you come back.
- Definitions for all 245 DBC files are in `src/main/dbc/meta/` (from DBCTool and WoWDBDefs; see the README there).

#### Items

Fixes the red "?" icon the client shows for items that aren't in its Item.dbc (custom items).

- Compares `item_template` with Item.dbc's table (`item`) on the 7 columns Item.dbc has: class, subclass, sound override subclass, material, display id, inventory type, sheath. Lists items that are missing from Item.dbc and items whose values differ.
- **Add to Item.dbc** writes the missing items into the `item` table, and with **Also update…** checked, overwrites the differing ones with item_template's values. Items that are only in Item.dbc are left alone.
- **Export Item.dbc** writes just Item.dbc to the export folder. Put it in a client patch MPQ as `DBFilesClient\Item.dbc`.

### Titles

Edits CharTitles.dbc through its table in the DBC database (`chartitles`, imported on the DBC page), as a list and editor like the other table pages: the male and female title, their translations, and the bit index. New and Duplicate take the first free bit index, since two titles can't share one. **Export CharTitles.dbc** writes just that file to the export folder; put it in a client patch (`DBFilesClientCharTitles.dbc`) and in the server's dbc folder, and restart worldserver.

### Skills

Edits skills (professions, weapons, languages, racials…) and their abilities through three tables in the DBC database (imported on the DBC page): `skillline` (SkillLine.dbc, the skill), `skilllineability` (SkillLineAbility.dbc, the spells that belong to it) and `skillraceclassinfo` (SkillRaceClassInfo.dbc, who can have it). A record is one skill with all three, saved in one transaction; nothing is written until Save. The list has every skill (professions first, then secondary skills, then weapon, class and the rest).

- **Skill**: name, description, verb, category (Professions, Secondary skills…), icon, can-link, and the translations on their own tab.
- **Abilities** (the recipes, for a crafting skill): one line per ability: the spell, what it makes and needs (read from the `spell` table: "Makes 1× Copper Bracers · Needs 2× Copper Bar"), the Orange / Yellow / Grey skill values with Green worked out (halfway between Yellow and Grey, as `Player::UpdateCraftSkill` does), and how it is learned (Taught, At skill value, With the skill: `AbilityLearnType`). **…** opens races, classes and the replacing spell. A filter box finds an ability by name or spell id; Blacksmithing has 525.
  - **Add spell** puts an existing spell in the skill. **New ability** makes a new spell as a copy of an existing ability spell (so it keeps the tools, anvil or forge focus, cast time and icon), with your name, result item and count and up to eight reagents. The pencil changes the name, result and reagents of an existing ability spell; the only Spell.dbc columns written from this page are the name, `effect_item_type_1` and its base points, `reagent_1–8` and counts, and the tools, focus object, cast time and icon (`totem_1–2`, `totem_category_1–2`, `spell_focus_object`, `cast_time_index`, `spell_icon_id`), which the same dialog edits with the Spells page's fields and icon picker. Each ability shows its spell icon (from the client files), the spell's description on hover, and a button that opens the whole spell on the Spells page. New and changed spells wait in the draft with a badge and are written by Save, next to the ability rows. The rest of a spell is edited on the Spells page.
- **Who can learn it**: the race/class rows, each with the races, classes, flags and the SkillTiers.dbc tier that gives the ranks (listed as "75 · 150 · 225 · 300 · 375 · 450"). The server takes the first row that fits the character (`GetSkillRaceClassInfo`); without a tier the skill grows with level like a weapon skill (`GetSkillRangeType`).
- Checks: a spell that isn't in the spell table, a tier that isn't in SkillTiers.dbc, and incomplete new spells (no name, item or reagent count). Stock skills repeat spells per race/class and have odd skill values, so those are not flagged.
- New makes a skill with one all-races row copied from an existing one; Duplicate copies the skill and its rows without its abilities (a spell belongs to one skill line). Delete removes the three tables' rows and keeps the spells.
- **Export DBC files** writes SkillLine.dbc, SkillLineAbility.dbc and SkillRaceClassInfo.dbc (and Spell.dbc when a spell changed) to the export folder. Put them in a client patch (`DBFilesClient\`) and the server's dbc folder, and restart worldserver.
- **Rank spells** (Skill tab): the spells with the Skill effect for this skill (Apprentice, Journeyman…), each with a button to open it on the Spells page. **New rank spell** makes one as a copy of an existing rank spell, with your name, rank text and rank; it is written to the DBC database when you press Create (it is a spell, not part of the skill's draft).
- Not done: trainers and recipe items, and the world tables `skill_discovery_template`, `skill_extra_item_template`, `skill_perfect_item_template`. A new skill can be tried with `.setskill`.

### Spells

Edits `spell` (Spell.dbc) in the DBC database (imported on the DBC page; the page says so when it isn't). The list has every spell with its first effect, filtered by name, rank or ID. Layout follows stoneharry's WoW Spell Editor: a list on the left and tabs on the right.

- **Spell**: name, rank, description and aura tooltip, with a preview as the spellbook shows it (icon, cost, range, cast time, cooldown, the description with $s1, $m1, $o1, $d, $a1… filled in for a level 1 caster). Click the preview icon to pick another: every SpellIcon.dbc row as a picture, read from the client files.
- **Details**: schools, family, cast time, range, duration, cooldowns, levels, costs, family flags, visuals, interrupts and procs.
- **Effects**: the three effects side by side with every column. **Requirements**: tools, reagents with counts, equipped item, target types, aura states, required auras, stances, reputation.
- **Attributes**: the eight attribute words as checklists with a filter box. **Translations**: the other locales.
- Checks: effects that apply an aura without one (or the other way round), effects with no target, reagents without a count or item, an icon that isn't in SpellIcon.dbc.
- New makes an instant, self-cast spell with the question mark icon; Duplicate copies a spell to a new id. Delete says when the spell is a skill recipe. Nothing is written until Save.
- **Export Spell.dbc** writes just that file to the export folder (49,839 rows; it can take a few seconds). Put it in a client patch (DBFilesClient) and the server's dbc folder, and restart worldserver.
- Not done: the other spell tables (SpellVisual, SpellDifficulty, SpellDescriptionVariables, SpellRuneCost…) are edited as ids only, and the server's own spell tables (`spell_proc`, `spell_bonus_data`, `spell_script_names`…).

### Preview (Creatures and Items)

The panel right of the editor (**Preview** in the header shows or hides it) shows the record as it is being edited, before it is saved:

- **Tooltip**, drawn like the 3.3.5 client: items with stats, sockets, spell texts ($s1, $d… filled in from Spell.dbc), set pieces and bonuses, sell price and icon; creatures with level, type, rank, faction and how Alliance and Horde see them (FactionTemplate.dbc, the same rules as TrinityCore's `IsHostileTo`/`IsFriendlyTo`; reputation isn't counted).
- **3D model** from the client's archives. Drag to turn, scroll to zoom, pick an animation; ↻ turns it slowly, ⌖ resets the camera.
  - Creatures: modelid1–4 (pick one) with the equipment set's weapons in hand (through Item.dbc, as the client does). Character NPCs (CreatureDisplayInfoExtra) get their baked texture, hair, helm, shoulders, cape and armor geosets.
  - Items: weapons, shields and held items alone, stood upright and turned 90° to the right; armor worn by a character (race and sex picked in the panel, remembered in settings).
- Reads only: archives are opened the first time a model is shown (not at startup) and never written.
- Particle emitters, animated colors and transparency, and scrolling/rotating textures are drawn (close to the client, not exact). Particle and effect textures without alpha get alpha from their brightness, so their black backgrounds disappear. Ribbons (trails) aren't drawn.

### Query sets (other servers)

Every statement the app runs has a name. The sets are files in the `queries` folder next to the exe, one folder for each core plugin and one for the app itself (`queries/creatures/trinitycore-3.3.5.sql` holds the statements the Creatures plugin runs). `Build.bat` puts the folder next to the exe, and the app writes any file that is missing, so they can be read and edited like any other; the text they are written from is in `src/main/database/queries/trinitycore-335.ts`. For a server whose schema differs, press **Make a Copy to Edit** on the Settings page (Core Plugins: one Query Set per tool, and one for the app's own statements). That writes `custom.sql` in that plugin's folder. Change what differs (or delete the statements that don't), pick the file under that tool's **Query Set** and save. A set of the old kind (one file holding everything, directly in `queries`) is cut into the plugins' folders the first time the app starts and kept as `.sql.old`. Each statement follows a `-- name: <name>` line; keep its `?`/`??` parameters and `{tokens}`. Statements left out of the file come from the text the app ships with. Saving the file takes effect on the next query, with no restart. A broken file is reported under the picker, and the shipped statements are used until it's fixed. The DBC database statements (import, export, item sync), the Titles page and the connection test are in the set too.

### Plugins

**Rendering and everything else is open to plugins.** `core.ui.createWorldView()` is the same 3D world view the Editor core plugin is built on (terrain, water, models, lights, creatures and objects), and the Editor's own pieces are there too: `core.ui.createMapEditor` (spawn, move, turn, scale, delete, waypoints, undo, one-transaction Save), `createMapInfoPanel` and `createSpawnTray`, `core.ui.createModelViewer()` the model view of Creatures and Items, and `core.services` every call the app's own pages make. With the Editor turned off a plugin can be the editor.

**Core plugins.** The app itself is a shell (sidebar, Plugins, Settings, the plugin API, the database); every tool in it, the Editor included, is a core plugin: built in, on by default, marked with a star (sidebar and Plugins page), and listed in a collapsible **Core plugins** section on the Plugins page. They work like any plugin: turn one off and its page goes, and the sidebar and the page the app opens on follow (the Editor, else the first tool that is on, else Plugins), which also lets a plugin of your own replace one. Their on/off state is `plugins.coreDisabled` in settings.json. In the main process each tool's repositories, caches and worker threads are built the first time something calls them and let go when its plugin is turned off (the Editor frees its world workers and server-data caches); the IPC channels stay, so a plugin that replaces a tool can use `core.services`. Each core plugin owns the SQL statements whose names start with its prefixes (`src/shared/core-plugins.ts`) and has its own **Query Set** dropdown, **Make a Copy to Edit** (writes `<id>.sql` with only its statements) and **Open Folder** on the Settings page, under Core Plugins, next to its settings; one that picked no set runs the TrinityCore 3.3.5 file. The app's own statements (connection test, name lookups, schema read, recorder) are the `app` entry there. Plugins' settings and query sets are on the same page, one panel per plugin. The generic table statements of Items, Spells, Titles and Noteworthy, and the quest givers' lookups, follow the tool that runs them. Writes follow the database's real columns, so a server whose tables have more or fewer columns than 3.3.5 still saves: missing ones are skipped, extra ones keep their value. Extra columns show on an **Other columns** tab of the record editor (only when the record has some), where they can be edited too. Node scripts read settings with `ctx.settings`. Source: `src/renderer/src/core-plugins/index.ts`.

Tools anyone can write, kept in the `Plugins` folder next to the exe: a folder each, with a `plugin.json` and a script (`plugin.js`; TypeScript works too, with no build step). The script uses the global `core` to add sidebar pages, sidebar items that open a dialog, whole editor pages like the app's own (`core.pages.registerRecordEditor`), tabs, buttons, checks and save hooks on any record editor, list columns, windows, and changes to any page; it can use the app's whole API (`core.services`), the app's own controls (`core.ui`: fields, tabs, tooltips, the 3D model viewer, folder pickers and more), raw SQL on the world and DBC databases (`core.database`), and with a node script (plugin.json `"node"`) Node.js itself. Everything a plugin adds is removed when it's turned off.

On the Plugins page each plugin shows whether it will load (**Check**): plugin.json, the syntax of every script (file, line and column), and a dry run of the script that records what it adds and finds mistakes (an unknown page, slot or icon, with a suggestion) without adding anything or touching the database. A plugin that won't load can't be turned on; turning one on asks first ("Don't ask again" turns that off). Saving a file of a plugin reloads it. **New Plugin** makes one from one of three templates: an editor page of its own under Plugins (it starts as a page_text editor), the same page opening in a window of its own (`window: true` on `core.pages.register` or `core.pages.registerRecordEditor`), or additions to one of the app's editors (a Notes tab, a header button, a check, a before-save hook and a list column, with an example written for the editor chosen). Each comes with `core.d.ts` and a `types` folder so VS Code completes the API, in plain JavaScript too; **DevTools** opens the developer tools (plugin files are under `plugin://`). `src/shared/plugin-api.ts` documents the API, and the Docs website (`D:\OathForge\Docs`, its own repository next to this one) explores it (the plugin API, `core.services`, every type, the tables and value lists, slots, lookup kinds and icons, with search); it's generated from the source, so run `node build-docs.mjs` there after changing the API. The API is versioned (`apiVersion` in plugin.json, currently 3); a plugin written for an older version is reported on the Plugins page instead of loading.

Loot Boxes, Chests and AI Integration are plugins kept in their own repository (`D:\OathForge\Plugins`), written with the same API as any plugin (Loot Boxes and Chests: `core.pages.registerRecordEditor`, `core.database`, `editor.lootGrid`, `core.loot.validate`; AI Integration: `core.services`, `core.ui.createWorldView`, a node script). Oath Forge doesn't ship or copy any plugins; install one by placing its folder in the Plugins folder next to the exe.

**Query sets for plugins.** A plugin keeps its SQL in `<plugin>/queries/*.sql` (same format as the app's own query sets: `-- name: <name>` blocks, `{token}` placeholders, and a `-- set: Title` line) and runs it by name with `core.database.queries.run(name, params?, { database, tokens })` and `.transaction([[name, params?, tokens?]])` (node scripts: `ctx.queries.run/transaction`). plugin.json `"defaultQuerySet": "<file name>"` names the default set; the other sets only hold the statements that differ (a statement a set leaves out comes from the default set, and a set with a name the default lacks can't be used). Each plugin's panel on the Settings page shows a **Query set** dropdown (kept with Save, in `pluginQueries` in settings.json), **Make a Copy to Edit** (writes `custom.sql`) and **Query Folder**; a plugin with no `queries` folder shows none. Loot Boxes and Chests ship one set, for TrinityCore 3.3.5. Code: `src/main/plugins/query-sets.ts`.

### Settings

**Appearance:** Settings → Appearance sets the theme (Dark or Light) and the accent colour (orange by default; eight presets or any colour). The two are independent: changing the theme keeps your accent. Changes show at once as a preview; Save keeps them, Revert (or leaving with Discard) undoes them. Every colour in the app is a CSS variable (`src/renderer/src/styles/base.css`); `lib/theme.ts` sets the accent ones from the chosen colour (the hover and text shades, and dark or white text on accent-filled buttons, whichever reads better) and the light theme is one `:root[data-theme='light']` block. Plugins can read and follow it with `core.ui.getAppearance()` and `core.ui.onAppearanceChange()`.

**Exports:** everything the app exports goes into one Exports folder: `Exports\Sessions` (the Record button writes a `session_<date>_<time>` folder of .sql files there when you stop) and `Exports\DBC` (exported DBC files). By default it's an `Exports` folder next to the Oath Forge exe (the project folder when run from source); if that can't be written to (Program Files, a macOS app bundle, a read-only install) it uses `Documents\Oath Forge\Exports` instead. Settings → Other Settings → Exports Folder sets the main folder; the DBC export folder (Settings → Other Settings, behind its checkbox) is optional, for DBC files only.

Each setting has an ⓘ icon: hover it for its description, click it to read it in a dialog. MySQL connection (including the DBC database name), the DBC folder, the DBC export folder (optional, behind a checkbox), the server's maps, vmaps and mmaps folders (optional, behind a checkbox; off uses the ones next to the DBC folder) and the client folder (the WoW 3.3.5 folder with Wow.exe; its Data\*.MPQ archives, including folder patches like patch-4.MPQ\, hold the models, textures and icons). Faction, spell, emote, model, item display, item set, skill, map, area, enchantment, holiday and client-only item names come from the DBC files; without the folder, those fields show only ids.

## Settings file

Every setting lives in one file: `settings.json` next to the exe (the project folder when run from source). The same folder holds `queries` (query sets), `plugin-data` (each plugin's stored data) and `Data` (the browser engine's cache and storage), so every copy of Oath Forge is on its own: one set up for one server and another for a different one never share a file. If the exe's folder can't be written to (Program Files), the system's per-user folder is used instead and copies share it. A copy with no `settings.json` of its own takes one copy of the old shared `%APPDATA%\Oath Forge` files the first time it starts; the old folder is left alone.

**Shared pieces (providers).** No tool uses another tool's code: what tools share (the quest giver tab of Creatures and Game Objects, the item and game object previews, the loot grid and checks, the world view, the map editor, its info panel and spawn tray, the lists of every table) is held by name and can be replaced or wrapped by a plugin: `core.providers.replace('giverQuestsTab', (below) => (options) => ({ ...below(options), label: 'Giving' }))`. The newest layer wins, `below` is the piece under it, and when the plugin stops its layers go and the app's own piece is back. `core.providers.names()` lists them, `core.providers.get(name)` gives the current one, and `core.indexes.get('items')` (creatures, items, gameobjects, quests, titles, professions, spells, npcText, vendors) gives a table's in-memory list. Replacing `recordIndex` changes where every tool's lists come from.

**Plugin settings.** A plugin's settings are in the same file under `pluginSettings.<plugin id>` and get a panel of their own on the Settings page, saved, reverted and reset with the rest. Declare them in plugin.json (`"settings": [{ "key": "retries", "label": "Retries", "type": "number", "default": 3, "min": 1 }]`) or with `core.settings.define([...])` (types: text, password, number, bool, select, folder, color); read with `core.settings.get(key)`, save with `core.settings.set`, follow with `core.settings.onChange`, read another plugin's with `core.settings.of(id)`. `core.settings.app` reads and writes the app's own settings (every section: connection, folders, appearance, the map's view…). Values stay in the file when the plugin is off; its panel is gone until it is on again.

- The MySQL password is stored encrypted with your Windows account (`passwordEncrypted`). A plain `"password"` typed into the file by hand is accepted and encrypted the next time the app saves.
- Missing or invalid values fall back to the defaults in `src/shared/settings.ts`.
- Older files are carried over when read: a set `dbcExportPath` turns on `customDbcExport`, and the old single `serverDataPath` becomes `mapsPath`, `vmapsPath` and `mmapsPath` (its maps, vmaps and mmaps subfolders) with `customServerData` on.
- The app used to be called BuildBuddy and kept its files in `%APPDATA%\BuildBuddy`. The first start under the new name copies `settings.json`, the query sets, the plugin data and any plugins from there to `%APPDATA%\Oath Forge` (the old folder is left alone).
- If the file can't be parsed, it is renamed to `settings.invalid-<time>.json` and the defaults are used.
- Edit it by hand only while the app is closed; the app rewrites it when it saves, and when the window closes.

To add a setting, add it with a default in `src/shared/settings.ts`. It is then read, validated and saved automatically.

## Project layout

```
src/
  shared/                  Types and definitions used by both sides
    schema.ts              Table/column definitions, value validation
    creature/tables.ts     The three creature tables, column by column
    creature/enums.ts      Value lists for dropdowns and flags (from the wiki and TrinityCore source)
    item/tables.ts         item_template, column by column
    item/enums.ts          Item value lists
    gameobject/tables.ts   gameobject_template and _addon; enums.ts has the types, flags and Data0–23 per type
    lookups.ts             Lookup kinds (id → name)
    languages.ts           Chat language list
    npc-text/tables.ts     npc_text, column by column
    dbc-database.ts        Types of the DBC page (status, jobs)
    model.ts               Models, scenes, textures and tooltip data sent to the 3D view
    world.ts               Map page: tiles, placements, lights; render coordinates = (−Y, Z, −X) of the server's
    settings.ts            Every setting and its default
    ipc.ts                 IPC channel names, the window.api interface and RECORD_APIS (record editor channels)
    text.ts                errorText, plural, sameFolder, baseName, modelName (both processes)
    schema.ts              Column and table definitions, validation, col() and optionList() for tables.ts/enums.ts
  main/                    Main process (Node): windows, files, MySQL, DBC
    index.ts               App start-up and shutdown
    window.ts              The main window; remembers its size and position
    ipc.ts                 Every IPC handler
    settings/store.ts      Reads and writes settings.json
    database/pool.ts       World database connection pool and transactions
    database/creatures.ts  Creature list, load, save, create, delete (three tables)
    database/single-table.ts  The same for any one-table record; items.ts and npc-text.ts build on it
    database/quests.ts     Quests: quest_template, its one-row tables and starters/enders together
    database/giver-quests.ts  The quests a creature or game object starts and ends, read and written with it
    database/sql.ts        Small SQL helpers
    database/repository.ts  Checks every repository shares: entry, name, Duplicate source, row lock, entry free
    database/gameobjects.ts  Game object list, load, save, create, delete (two tables)
    database/displays.ts   Which creatures and items use a display id (Display ID Finder)
    database/change-id.ts  Change ID: renumbers a record and the rows that point at it, in one transaction
    database/npc-vendor.ts  Vendors (npc_vendor), Noteworthy's Vendors tab
    database/queries/      The shipped SQL (trinitycore-335.ts); query-files.ts writes and reads the query set files
    database/rows.ts       Validates rows against the table definitions before writing
    dbc/                   DBC reader and the names taken from it (client-data.ts); item-sets.ts and
                           extended-costs.ts (Client Noteworthy, in the DBC database)
    dbc/database.ts        The DBC page: import into MySQL, export back, compare, delete
    dbc/codec.ts           Reads and writes whole DBC files
    dbc/meta/              Column definitions of every DBC file
    client/                The client's archives: mpq.ts (+ bzip2.ts), client-files.ts (load order),
                           blp.ts (textures), m2.ts (models, .skin, .anim), wmo.ts (WMOs), models.ts (creature and
                           item scenes: textures, geosets, attachments), tooltips.ts (spell texts…),
                           displays.ts (the Display ID Finder's lists), item-sets.ts (the Set Viewer's armor
                           appearances), launch.ts (Launch WoW)
    world/                 Map page: wdt.ts, adt.ts (terrain, alpha maps, placements, MH2O), placement.ts
                           (MDDF/MODF matrices), objects.ts (creatures, game objects, waypoints from the
                           world database, and saving the Editor's changes), game-events.ts (which events run now), loader.ts (runs in worker.ts threads,
                           pooled by workers.ts), service.ts (map list, lights, areas)
    server-data/           The server's maps, vmaps and mmaps: grid-map.ts (maps), vmap.ts (vmaps), mmap.ts (mmaps, Detour), index.ts (heights, paths, rays)
    lookups.ts             Resolves and searches ids for every lookup kind
    core-backends.ts       Each core plugin's services, built on first use and let go when it is turned off
    engine.ts              The replaceable file-format pieces (DBC, client files, world); engine-modules.ts loads game versions' modules
    folders.ts             dataFolder(): where settings.json, queries, plugin-data and Data live
    plugins/               The plugin host: host.ts (plugin:// files, checks, raw SQL, watching), node-scripts.ts,
                           query-sets.ts (plugins' SQL), templates.ts and template/ (New Plugin)
  preload/
    index.ts               Exposes window.api to the page; the only bridge between the two
  renderer/                The UI (browser side, no Node access)
    index.html
    src/
      main.ts              Starts the UI, switches pages, asks about unsaved changes
      components/          Reusable UI: fields, tabs, modal dialogs, search picker, callout.ts, folder-input.ts,
                           page-header.ts, toast.ts
      components/record/   List + tabbed editor + page with New/Duplicate/Delete/Save; every table page uses it.
                           row-list.ts lists link rows (quest starters/enders) with Open and Remove.
                           record-list.ts has entrySort/nameSort/amountSort, addon-tab.ts the optional addon row tab,
                           delete-plans.ts the Delete dialogs (spawns option, "still used here")
      components/model-view/  three.js viewer and the CPU skinning/animation (skeleton.ts)
      components/world/    Map page 3D view: world-view.ts (streaming, frames), camera.ts (Noggit controls),
                           terrain.ts, models.ts (doodads, WMOs, emitters), animate.ts (posing, batch animation),
                           water.ts (liquid materials, sky), materials.ts (model shader), lighting.ts,
                           texture-arrays.ts (model textures as array layers), batches.ts (still models drawn together),
                           movers.ts (walking and wandering creatures), server-ground.ts (the renderer's view of the server data), navmesh.ts (the Navmesh layer), labels.ts (names over the view)
      components/preview/  Preview panel, item and creature tooltips; pages add theirs in <page>/preview.ts
      data/indexes.ts      The lists loaded at startup
      core-plugins/index.ts  The core plugins (every tool, the Editor included) and the pages each adds
      plugins/             Plugins in the renderer: loader.ts, api.ts (the core object), registry.ts, providers.ts
                           (shared pieces), editor.ts and record-page-plugin.ts (record editor extensions)
      components/map-editor/  The Editor's pieces, also offered to plugins: editor.ts (modes, spawn / move / turn /
                           scale / waypoint editing, undo, Save), info.ts (the selection panel), spawn-panel.ts and
                           thumbnails.ts (the entity tray)
      layout/              App frame: sidebar
      pages/               index.ts: the shell's own pages (Plugins, Settings) and PageDef; one folder per tool's page
      pages/items/         Items page: the Item tab and Set Maker (set-maker.ts, set-picker.ts, gear-preview.ts,
                           gear-weights.ts)
      pages/dbc/           DBC page: index.ts (tabs), import-export.ts, items.ts, shared.ts (job tracking, status text)
      pages/titles/        Titles page (CharTitles.dbc in the DBC database)
      pages/professions/   Skills page (SkillLine, SkillLineAbility, SkillRaceClassInfo and recipe spells in the DBC database)
      pages/spells/        Spells page (Spell.dbc in the DBC database: tabs, tooltip preview, icon picker, checks)
      pages/quests/        Quests page: index.ts (page), layout.ts (tabs, Quest giver and Start & end tabs), issues.ts
      pages/map/           The Editor page: index.ts (header, find, zones, layers, phase, history, status), built on
                           components/world and components/map-editor
      pages/other/         Noteworthy page: index.ts (tabs), one file per table (npc-text.ts, npc-vendor.ts)
      pages/client-noteworthy/  Client Noteworthy page: index.ts (tabs), item-sets.ts, extended-costs.ts
      pages/displays/      Display ID Finder; set-viewer.ts is the Set Viewer
      lib/                 Helpers: dom.ts, icons.ts, lookup-cache.ts, navigation.ts (open another page at a record), theme.ts (theme and accent colour)
      styles/              index.css imports one file per part of the UI
```

### Adding a page

1. Create `src/renderer/src/pages/<name>.ts` (or a folder) exporting `render<Name>(root, args)`. Return `{ isDirty, canLeave, dispose }` if the page has unsaved changes or global listeners. `args.entry` is a record another page asked to open (`navigate(pageId, { entry })` in `lib/navigation.ts`); record pages pass it on as `openEntry`.
2. Add it to a core plugin's `pages` in `src/renderer/src/core-plugins/index.ts` (or a new core plugin there, with its name and SQL prefixes in `src/shared/core-plugins.ts`), with a title, a Font Awesome icon and its sidebar group (`'Client'`, `'Database'` or `'Tools'`; none puts it at the top with the Editor). `src/renderer/src/pages/index.ts` only holds the shell's own pages.

### Adding a table editor

1. Describe the table in `src/shared/<thing>/tables.ts`: one entry per column with its type, default and control (number, text, select, dependentSelect, flags, ref, …), plus value lists in `enums.ts`.
2. Main process: a repository (extend `SingleTableRepository` for one-table records; use the checks in `database/repository.ts`). Add it to `RECORD_APIS` in `src/shared/ipc.ts` and to `records` in `src/main/ipc.ts`: its list/load/save/create/delete/nextEntry channels and preload methods are made from that, so there is nothing to write per channel. Describe the methods in `Api`.
3. Renderer: add the list to `data/indexes.ts`, then a page folder with `layout.ts` (tabs and sections), `issues.ts` (checks) and `index.ts` (a `renderRecordPage` config; sorts from `entrySort()`/`nameSort()`/`amountSort()`, Delete dialogs from `delete-plans.ts`). Add the page to a core plugin in `core-plugins/index.ts`.

### Adding something the UI asks the main process for

1. Add a channel to `IpcChannel` and a method to `Api` in `src/shared/ipc.ts`. (A record editor method only needs adding to `RECORD_APIS`.)
2. Handle the channel in `src/main/ipc.ts`.
3. Wire the method in `src/preload/index.ts`.

### Adding a query

Repositories never write SQL inline: add the statement to `BUILT_IN_QUERIES` in `src/main/database/queries/trinitycore-335.ts` under a name (`<area>.<what>`), and run it with `sql('<name>', { token: value })` from `src/main/database/queries.ts`. Parts that change per call (a table chosen at run time, an ORDER direction) are `{tokens}`. Values are always `?` parameters, never tokens.

### Plugins (how they run)

- `src/main/plugins/host.ts` lists the plugin folders and serves them at `plugin://<id>.<nonce>/`. Every script gets one line in front, `const core = globalThis.__createPluginApi(import.meta.url)`, and TypeScript is turned into JavaScript on the way (Node's type stripping). The nonce starts with a letter: a host name ending in a number is read as an IP address. It also runs the file checks (`check`), raw SQL (`query`), watches the folder (`plugin:changed`), and starts node scripts (`node-scripts.ts`). `templates.ts` writes new plugins and their types (`src/shared` copied into `types/`).
- `src/renderer/src/plugins/loader.ts` starts each plugin that's on (file check, node script, import), checks plugins (the same import with a recording API), and reloads them when their files change.
- `src/renderer/src/plugins/api.ts` builds the `core` object for one plugin: in live mode it adds to the registry and records a cleanup for everything; in check mode it validates and records only, and data calls throw `CheckStop`. Validation lives there too.
- `src/renderer/src/plugins/registry.ts` holds what plugins added: pages (menu items are pages with an `action`), views, slots, page-open handlers, events and record editor extensions. A page offers a slot with `fillSlot(name, context)`; slot names are listed in `SlotContexts` in `plugin-api.ts`.
- `src/renderer/src/plugins/editor.ts` puts plugins' tabs, checks, buttons, save hooks and list columns into a record page (`renderRecordPage` calls `recordHooks` with the page's id), and turns a plugin `TabDef` into an editor tab with the app's field controls and `components/record/data-grid.ts`. `record-page-plugin.ts` draws `core.pages.registerRecordEditor` with `renderRecordPage`.
- The open page is drawn again when a plugin starts or stops, unless it has unsaved changes (then, and on the Editor, only its header slot and page-open handlers run again).
- New plugin's templates are `src/main/plugins/template/`: `editor.js` (Editor page and Window, which only adds `window`), `extend.js` plus the chosen section of `extend-examples.js` (one `// @@ <page>` section per editor in `EXTEND_TARGETS`, `src/shared/plugins.ts`). A new app editor page gets a section there.
- A plugin view or page in a window of its own is the same renderer opened with `#window=view:<plugin>/<view>` or `#window=page:<id>` (see `main.ts`).
- Changing `plugin-api.ts` changes what plugins are written against: add to it rather than change it, and raise `PLUGIN_API_VERSION` when something old stops working.

## Notes

- Stylesheets are linked from `index.html`, not imported from TypeScript: importing CSS can produce inline `<style>` tags, which the Content Security Policy blocks.
- Icons come from Font Awesome Free (solid), as SVG. Only the icons that are imported end up in the build.
- Everything written to the database is validated twice: in the UI (to show errors) and in the main process (`sanitizeRow`), and only columns from the table definitions are written.
