# Oath Forge

**MMORPG Framework Editor**

An open-source desktop editor for TrinityCore and AzerothCore 3.3.5 servers. It edits the world database, the client's DBC files and the maps in one app.

[Website](https://www.oathforge.app) · [Download](https://www.oathforge.app/download.html) · [Documentation](https://www.oathforge.app/docs/) · [Plugins](https://www.oathforge.app/plugins.html)

> Oath Forge is made for educational and private use. It is not affiliated with or endorsed by any game publisher. It includes no game files; you need your own copy of the client.

## Features

- **Map editor:** place creatures, game objects and waypoints in 3D, and edit terrain, textures, water and lighting.
- **Database editors:** creatures, items, game objects, quests, loot, vendors, NPC text and Smart AI.
- **Client editors:** spells, skills, titles, item sets, maps and DBC import and export.
- **Viewer:** browse creature, item, object, building and spell models.
- **Record:** save the changes you make as one SQL file.
- **Plugins:** add your own tools, or install them from the library.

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
