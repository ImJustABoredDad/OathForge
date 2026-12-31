# Oath Forge

**MMORPG Framework Editor**

An open-source desktop editor for TrinityCore and AzerothCore 3.3.5 servers. It edits the world database, the client's DBC files and the maps in one app.

[Website](https://www.oathforge.app) · [Download](https://www.oathforge.app/download.html) · [Documentation](https://www.oathforge.app/docs/) · [Plugins](https://www.oathforge.app/plugins.html)

> Oath Forge is made for educational and private use. It is not affiliated with or endorsed by any game publisher. It includes no game files; you need your own copy of the client.

## Features

Oath Forge covers a zone from start to finish: shape the land, fill it with creatures and quests, script them, and export the result for your server and client.

**World building**

- **Spawns:** drag creatures and game objects into the 3D world, then move, turn and set them up in place.
- **Waypoints:** draw patrol routes right on the ground.
- **Terrain:** sculpt, smooth, flatten, copy and stamp land, cut holes, and paint textures, ground effects, shading and shadows.
- **Scenery:** place, swap and arrange models and buildings, and add water, lights and skyboxes.
- **Maps:** create new maps, add tiles to existing ones, and set zones and areas.

**Game content**

- **Creatures and game objects:** edit their templates beside a live model preview.
- **Quests:** edit a quest and everything linked to it in one place.
- **Smart AI:** script fights and behavior, read each step as a plain sentence, and get warned about mistakes.
- **Items, loot and vendors:** make items, fill loot tables, and set what vendors sell and for what price.
- **NPC text:** write what characters say when players talk to them.

**Client data**

- **Spells, skills and titles:** edit them in full editors instead of raw tables, including recipes and who can learn them.
- **Item sets and vendor costs:** set bonuses, and prices in honor, arena points or items.
- **DBC files:** import them into MySQL and export them back for the client and server.

**Tools**

- **Viewer:** browse creature, item, armor set, object, building and spell models, and copy their display IDs.
- **Record:** press Record, work in any database editor, and get every change as one SQL file to share.
- **Plugins:** install more tools from the plugin library, or build your own with the plugin API.

## Requirements

- Windows 10 or 11 (64-bit)
- A TrinityCore or AzerothCore 3.3.5 server with its MySQL database
- Your own copy of the 3.3.5 client and its extracted DBC files

## Getting started

1. Download the latest version, extract it and run `Oath Forge.exe`.
2. In **Settings**, enter your MySQL login and choose your client and DBC folders.
3. Back up your database before you edit.

## Building from source

Requires [Node.js](https://nodejs.org).

```
npm install
npm run dev
```

`npm run dev` runs the app from source. `Build.bat` makes the packaged app in `build\`.

## License

[MIT](LICENSE)
