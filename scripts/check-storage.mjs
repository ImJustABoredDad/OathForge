// Run with Node 24 from the repository root. Uses only an in-memory database.
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@shared/')) specifier = pathToFileURL('src/shared/' + specifier.slice(8) + '.ts').href
    if (specifier.startsWith('.') && context.parentURL?.endsWith('.ts') && !specifier.endsWith('.ts'))
      specifier += '.ts'
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url.endsWith('.ts'))
      return {
        format: 'module',
        shortCircuit: true,
        source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' })
      }
    return next(url, context)
  }
})
const { changeId } = await import('../src/main/database/change-id.ts')
const { MapObjectRepository } = await import('../src/main/world/objects.ts')
import { DatabaseSync } from 'node:sqlite'
import mysql from 'mysql2'
import assert from 'node:assert/strict'
const db = new DatabaseSync(':memory:')
db.exec(`
CREATE TABLE smart_scripts(source_type INTEGER, entryorguid INTEGER);
INSERT INTO smart_scripts VALUES(0,10),(0,-10),(1,10);
CREATE TABLE creature_template(entry INTEGER PRIMARY KEY);
INSERT INTO creature_template VALUES(10),(11);
CREATE TABLE creature(guid INTEGER PRIMARY KEY,id INTEGER);
INSERT INTO creature VALUES(8,10);
CREATE TABLE creature_equip_template(CreatureID INTEGER,ItemID1 INTEGER);
INSERT INTO creature_equip_template VALUES(10,10);
CREATE TABLE item_template(entry INTEGER PRIMARY KEY);
INSERT INTO item_template VALUES(10);
CREATE TABLE npc_vendor(entry INTEGER,item INTEGER);
INSERT INTO npc_vendor VALUES(10,10);
CREATE TABLE creature_loot_template(Item INTEGER, Reference INTEGER);
INSERT INTO creature_loot_template VALUES(10,0),(10,7);
CREATE TABLE quest_template(ID INTEGER PRIMARY KEY,RequiredNpcOrGo1 INTEGER,RequiredNpcOrGo2 INTEGER);
INSERT INTO quest_template VALUES(10,10,-10);
CREATE TABLE gameobject_template(entry INTEGER PRIMARY KEY);
INSERT INTO gameobject_template VALUES(10);
CREATE TABLE gameobject(guid INTEGER PRIMARY KEY,id INTEGER,map INTEGER,position_x REAL,position_y REAL,position_z REAL,phaseMask INTEGER,spawnMask INTEGER,orientation REAL,animprogress INTEGER,state INTEGER);
CREATE TABLE npc_text(ID INTEGER PRIMARY KEY);
INSERT INTO npc_text VALUES(10);
CREATE TABLE gossip_menu(TextID INTEGER);
INSERT INTO gossip_menu VALUES(10);
`)
const conn = {
  async query(sql, params) {
    if (sql.includes('information_schema.COLUMNS'))
      return [
        db
          .prepare(
            "SELECT m.name AS TABLE_NAME,p.name AS COLUMN_NAME FROM sqlite_master m,pragma_table_info(m.name) p WHERE m.type='table'"
          )
          .all()
      ]
    if (sql === 'SHOW TABLES') return [[]]
    if (sql.startsWith('INSERT INTO')) {
      const [statement, row] = sql.startsWith('INSERT INTO ??')
        ? [mysql.format(sql, [params[0]]), params[1]]
        : [sql, params[0]]
      const result = db
        .prepare(
          statement.replace('SET ?', '(' + Object.keys(row) + ') VALUES (' + Object.keys(row).map(() => '?') + ')')
        )
        .run(...Object.values(row))
      return [{ affectedRows: result.changes, insertId: result.lastInsertRowid }]
    }
    const stmt = db.prepare(mysql.format(sql, params).replace(' FOR UPDATE', ''))
    if (!sql.startsWith('SELECT')) return [{ affectedRows: stmt.run().changes }]
    const rows = stmt.all()
    // MySQL's text protocol shortens bare FLOAT columns, unlike promoted expressions.
    for (const { column, name } of stmt.columns()) {
      if (column?.startsWith('position_')) for (const row of rows) row[name] = Number(row[name].toPrecision(6))
    }
    return [rows]
  }
}
const world = {
  async transaction(work) {
    db.exec('BEGIN')
    try {
      const result = await work(conn)
      db.exec('COMMIT')
      return result
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
}
const lookup =
  (table, key = 'entry') =>
  async (id) =>
    db.prepare('SELECT * FROM ' + table + ' WHERE ' + key + '=?').get(id)
const read = (sql) =>
  db
    .prepare(sql)
    .all()
    .map((row) => Object.values(row))
await assert.rejects(changeId(world, 'creature', 10, 11, lookup('creature_template')), /already/)
await assert.rejects(changeId(world, 'creature', 10, 0, lookup('creature_template')), /whole number/)
await assert.rejects(
  changeId(world, 'creature', 10, 21, async () => null),
  /read back/
)
assert.deepEqual(read('SELECT * FROM creature'), [[8, 10]])
await changeId(world, 'creature', 10, 21, lookup('creature_template'))
await changeId(world, 'item', 10, 22, lookup('item_template'))
await changeId(world, 'quest', 10, 23, lookup('quest_template', 'ID'))
await changeId(world, 'npcText', 10, 24, lookup('npc_text', 'ID'))
assert.deepEqual(read('SELECT * FROM creature'), [[8, 21]])
assert.deepEqual(read('SELECT * FROM npc_vendor'), [[21, 22]])
assert.deepEqual(read('SELECT * FROM creature_equip_template'), [[21, 22]])
assert.deepEqual(read('SELECT * FROM creature_loot_template'), [
  [22, 0],
  [10, 7]
])
assert.deepEqual(read('SELECT * FROM gossip_menu'), [[24]])
const repo = new MapObjectRepository(world, {})
const spawn = {
  kind: 'gameobject',
  guid: -1,
  isNew: true,
  entry: 10,
  map: 0,
  position: [1, 2, 3],
  phaseMask: 1,
  spawnMask: 1
}
const save = (spawns) => repo.save({ map: 0, spawns, deleted: [], paths: [], removedPaths: [] })
db.exec(`
  ALTER TABLE creature ADD COLUMN orientation REAL;
  ALTER TABLE creature ADD COLUMN map INTEGER;
  ALTER TABLE creature ADD COLUMN phaseMask INTEGER;
  ALTER TABLE creature ADD COLUMN spawnMask INTEGER;
  ALTER TABLE creature ADD COLUMN position_x REAL;
  ALTER TABLE creature ADD COLUMN position_y REAL;
  ALTER TABLE creature ADD COLUMN position_z REAL;
  INSERT INTO creature_template VALUES(60000);
`)
const position = [16229.7099609375, 16301.8984375, 13.177300453186035]
const creatureSpawn = { ...spawn, kind: 'creature', entry: 60000, map: 1, position }
const saved = await repo.save({ map: 1, spawns: [creatureSpawn], deleted: [], paths: [], removedPaths: [] })
assert.deepEqual(read('SELECT position_x,position_y,position_z FROM creature WHERE guid=' + saved.creatures[-1]), [
  position
])
const turnCreature = (orientation) =>
  repo.save({
    map: 1,
    deleted: [],
    paths: [],
    removedPaths: [],
    spawns: [{ kind: 'creature', entry: 60000, map: 1, guid: saved.creatures[-1], isNew: false, orientation }]
  })
await turnCreature(-Math.PI / 2)
const readFacing = () => read('SELECT orientation FROM creature WHERE guid=' + saved.creatures[-1])
assert.deepEqual(readFacing(), [[1.5 * Math.PI]])
db.exec(
  'CREATE TRIGGER bad_turn AFTER UPDATE OF orientation ON creature BEGIN UPDATE creature SET orientation=0 WHERE guid=new.guid; END'
)
await assert.rejects(turnCreature(Math.PI), /orientation expected/)
assert.deepEqual(readFacing(), [[1.5 * Math.PI]])
const result = await save([
  { ...spawn, position },
  { ...spawn, guid: -2 }
])
assert.deepEqual(result.gameObjects, { '-1': 1, '-2': 2 })
await assert.rejects(save([spawn, { ...spawn, guid: 999, isNew: false }]), /Could not verify/)
await changeId(world, 'gameobject', 10, 25, lookup('gameobject_template'))
assert.deepEqual(read('SELECT * FROM smart_scripts'), [
  [0, 21],
  [0, -10],
  [1, 25]
])
assert.deepEqual(read('SELECT * FROM quest_template'), [[23, 21, -25]])
assert.deepEqual(read('SELECT guid,id FROM gameobject'), [
  [1, 25],
  [2, 25]
])
await assert.rejects(save([spawn]), /Could not verify/)
db.exec(
  'CREATE TRIGGER corrupt AFTER INSERT ON gameobject BEGIN UPDATE gameobject SET position_x=100 WHERE guid=new.guid; END'
)
await assert.rejects(save([{ ...spawn, entry: 25 }]), /position_x expected 1, got 100/)
assert.deepEqual(read('SELECT COUNT(*) FROM gameobject'), [[2]])
console.log('ID and spawn regression checks passed')

// Set Viewer reads named sets, client-only pieces, server variants and custom sets together.
const { buildSetCatalog } = await import('../src/main/client/item-sets.ts')
const { DisplayRepository } = await import('../src/main/database/displays.ts')
db.exec(`
  DROP TABLE item_template;
  CREATE TABLE item_template(entry INTEGER, name TEXT, displayid INTEGER, InventoryType INTEGER, Quality INTEGER, ItemLevel INTEGER, itemset INTEGER);
  INSERT INTO item_template VALUES (10,'Helm',101,1,4,200,7),(11,'Helm variant',102,1,4,220,7),
    (12,'Custom',103,3,3,90,8),(13,'Outside set',104,3,3,90,0),(14,'Boots',105,8,3,90,0);
`)
const displays = new DisplayRepository({ pool: () => conn })
const models = {
  dbc(file) {
    if (file === 'ItemSet.dbc')
      return {
        records: 1,
        localized: () => 'Test Regalia',
        uint: (_, field) => ({ 0: 7, 18: 10, 19: 10, 20: 14, 34: 15 })[field] ?? 0
      }
    if (file === 'Item.dbc') return { uint: (_, field) => (field === 5 ? 106 : 5) }
    return { string: () => 'TestIcon' }
  },
  row: (_, id) => id
}
const catalog = await buildSetCatalog(models, (ids) => displays.setItems(ids))
assert.deepEqual(
  catalog.sets.map((s) => s.sourceSetId),
  [7, 7, 8]
)
const [higher, lower, custom] = catalog.sets
assert.notEqual(higher.entry, lower.entry)
assert.deepEqual(
  higher.pieces.map((p) => [p.slot, p.entry, p.displayId]),
  [
    ['head', 11, 102],
    ['chest', 15, 106],
    ['feet', 14, 105]
  ]
)
assert.deepEqual(
  lower.pieces.map((p) => p.displayId),
  [101, 106, 105]
)
assert.equal(custom.pieces[0].name, 'Custom')
const offline = await buildSetCatalog(models, async () => {
  throw Error('offline')
})
assert.match(offline.warning, /Client data only/)
assert.equal(offline.sets[0].pieces.length, 1)
assert.equal(offline.sets.length, 1) // identical appearances collapse
// Five versions per slot should still show just eight pieces, plus an optional cape.
const many = [1, 3, 5, 6, 7, 8, 9, 10, 20, 16, 2, 4, 11, 12, 13, 14, 17, 19, 21, 23, 28].flatMap((inventoryType, i) =>
  Array.from({ length: 5 }, (_, j) => ({
    entry: 1000 + i * 5 + j,
    setId: 55,
    inventoryType,
    level: 200 + j,
    displayId: 100 + i * 5 + j
  }))
)
const armor = await buildSetCatalog(models, async () => [
  ...many,
  ...many.filter((p) => p.inventoryType !== 16).map((p) => ({ ...p, entry: p.entry + 200, setId: 56 })),
  ...many.filter((p) => [11, 16, 17].includes(p.inventoryType)).map((p) => ({ ...p, entry: p.entry + 400, setId: 57 }))
])
const full = armor.sets.filter((s) => s.sourceSetId === 55)
assert.equal(full.length, 10) // Five levels with a robe and chest each.
assert.equal(new Set(armor.sets.map((s) => s.entry)).size, armor.sets.length)
for (const look of full) {
  assert.deepEqual(
    look.pieces.map((p) => p.slot),
    ['head', 'shoulders', 'chest', 'waist', 'legs', 'feet', 'wrists', 'hands', 'back']
  )
  assert.equal(new Set(look.pieces.map((p) => p.level)).size, 1)
}
assert.ok(full.some((s) => s.pieces.some((p) => p.inventoryType === 20)))
assert.ok(armor.sets.filter((s) => s.sourceSetId === 56).every((s) => s.pieces.length === 8))
assert.ok(!armor.sets.some((s) => s.sourceSetId === 57))
const reversed = await buildSetCatalog(models, async () => many.slice().reverse())
assert.deepEqual(
  reversed.sets.filter((s) => s.sourceSetId === 55),
  full
)
// An incomplete higher-level recolor must not override one slot of a complete set.
const mixed = await buildSetCatalog(models, async () =>
  many.filter((p) => p.level === 203 || (p.level === 204 && p.inventoryType === 1))
)
const matched = mixed.sets.filter((s) => s.sourceSetId === 55)
assert.ok(matched.some((s) => s.pieces.every((p) => p.level === 203)))
assert.ok(matched.some((s) => s.pieces.some((p) => p.level === 204)))
assert.ok(
  full.filter((s) => s.pieces.every((p) => p.level === 203)).every((s) => matched.some((m) => m.entry === s.entry))
)
// Same-level hats and robes are listed in opposite color orders, with one shared pair of boots.
const colors = await buildSetCatalog(
  {
    ...models,
    dbc(file) {
      if (file === 'ItemDisplayInfo.dbc')
        return { string: (id) => ([1, 4].includes(id) ? 'Robe_01Green_Chest_TU' : 'Robe_01Blue_Chest_TU') }
      return models.dbc(file)
    }
  },
  async () =>
    [1, 1, 20, 20, 8].map((inventoryType, i) => ({
      inventoryType,
      entry: i + 1,
      displayId: i + 1,
      level: 200,
      setId: 900
    }))
)
const looks = colors.sets.filter((s) => s.sourceSetId === 900)
assert.deepEqual(
  looks.map((s) => s.pieces.map((p) => p.entry)),
  [
    [1, 4, 5],
    [2, 3, 5]
  ]
)
assert.deepEqual(
  looks.map((s) => s.variant),
  ['Item level 200 / Green', 'Item level 200 / Blue']
)

// Reproduce rows with unrelated texture columns without needing the game archives.
const { ModelService } = await import('../src/main/client/models.ts')
const service = new ModelService({ has: () => true }, () => '')
const fields = {
  1: { 18: 'RobeChest', 20: 'RobeSkirt', 21: 'RobeHem' },
  2: { 16: 'GloveArm', 17: 'GloveHand', 18: 'WrongChest', 20: 'WrongLeg', 22: 'WrongBoot' },
  3: { 16: 'Wrist', 17: 'WrongHand', 19: 'WrongTorso', 22: 'WrongFoot' },
  4: { 15: 'WrongArm', 20: 'WrongBelt', 21: 'Boot', 22: 'Foot' }
}
service.table = () => ({ row: (id) => id, dbc: { uint: () => 0, string: (r, i) => fields[r][i] ?? '' } })
service.texture = () => ({ width: 8, height: 8, rgba: new Uint8Array(8 * 8 * 4).fill(255) })
const skin = service.composeSkin(
  { gender: 0, equipped: 'robe' },
  { chest: 1, gloves: 2, wrist: 3, boots: 4 },
  'base',
  () => undefined,
  () => '',
  []
)
assert.doesNotMatch(skin.key, /Wrong/)
for (const name of ['RobeChest', 'RobeSkirt', 'RobeHem', 'GloveArm', 'GloveHand', 'Wrist', 'Boot', 'Foot'])
  assert.ok(skin.key.includes(name))
console.log('Set Viewer regression checks passed')

// Create the eight pieces through the same repository used by the Items IPC channels.
const { ItemRepository } = await import('../src/main/database/items.ts')
const { GEAR_SLOTS, SCHOOLS, gearRows } = await import('../src/shared/item/set-maker.ts')
const { itemTemplate } = await import('../src/shared/item/tables.ts')
const gear = {
  name: ' Dawn ',
  firstEntry: 90001,
  subclass: 4,
  quality: 4,
  itemLevel: 245,
  requiredLevel: 80,
  robe: false,
  armor: 101,
  resistances: Object.fromEntries(SCHOOLS.map((s) => [s, 15])),
  stats: Array.from({ length: 10 }, (_, i) => ({ type: i === 0 ? 7 : 4, value: i === 0 ? 105 : i === 9 ? -5 : 0 })),
  sockets: [2, 4, 8],
  socketBonus: 345,
  pieces: Object.fromEntries(
    GEAR_SLOTS.map((s, i) => [s.slot, { suffix: i === 0 ? ' Crown ' : s.label, displayId: 100 + i }])
  )
}
db.exec(
  'DROP TABLE item_template; CREATE TABLE item_template (' +
    itemTemplate.fields
      .map((f) => mysql.escapeId(f.column) + (f.column === 'entry' ? ' INTEGER PRIMARY KEY' : ''))
      .join(',') +
    ')'
)
const items = new ItemRepository(world)
const madeItems = await items.createSet(gear)
assert.equal(madeItems.length, 8)
const column = (k) => madeItems.map((i) => i.template[k])
assert.deepEqual(column('InventoryType'), [1, 3, 5, 9, 10, 6, 7, 8])
assert.deepEqual(
  column('entry'),
  Array.from({ length: 8 }, (_, i) => 90001 + i)
)
assert.deepEqual(column('displayid'), [100, 101, 102, 103, 104, 105, 106, 107])
assert.deepEqual(column('stat_value1'), [95, 95, 105, 63, 95, 74, 105, 74])
assert.deepEqual(column('stat_value10'), [-5, -5, -5, -3, -5, -4, -5, -4])
assert.deepEqual(column('armor'), [91, 91, 101, 61, 91, 71, 101, 71])
for (const school of SCHOOLS) assert.deepEqual(column(school + '_res'), [14, 14, 15, 9, 14, 11, 15, 11])
assert.equal(column('name')[0], 'Dawn Crown')
for (const [key, n] of Object.entries({
  StatsCount: 10,
  AllowableClass: -1,
  bonding: 0,
  stat_type1: 7,
  Quality: 4,
  ItemLevel: 245,
  RequiredLevel: 80,
  class: 4,
  subclass: 4,
  socketColor_1: 2,
  socketColor_2: 4,
  socketColor_3: 8,
  socketBonus: 345,
  itemset: 0
}))
  assert.deepEqual(column(key), Array(8).fill(n))
assert.equal(gearRows({ ...gear, robe: true })[2].InventoryType, 20)
await assert.rejects(items.createSet({ ...gear, firstEntry: 89997 }), /already used/)
await assert.rejects(items.createSet({ ...gear, armor: 65536 }), /Armor/)
await assert.rejects(items.createSet({ ...gear, firstEntry: 4294967290 }), /room/)
await assert.rejects(items.createSet({ ...gear, stats: [] }), /ten valid/)
db.exec(
  "CREATE TRIGGER reject_fifth BEFORE INSERT ON item_template WHEN NEW.entry=91005 BEGIN SELECT RAISE(ABORT,'forced failure'); END"
)
await assert.rejects(items.createSet({ ...gear, firstEntry: 91001 }), /forced failure/)
assert.deepEqual(read('SELECT COUNT(*) FROM item_template'), [[8]])
const { defaultSettings } = await import('../src/shared/settings.ts')
const weights = { ...defaultSettings.setMakerWeights, head: 0.29, wrists: 0, feet: 1.25 }
const customSet = await items.createSet({
  ...gear,
  firstEntry: 92001,
  armor: 50,
  weights,
  allowableClass: 0x401,
  bonding: 2
})
for (const { template } of customSet) {
  assert.equal(template.AllowableClass, 0x401)
  assert.equal(template.bonding, 2)
}
for (const allowableClass of [0, -2, 0x200, 0x100000001, 1.5])
  assert.throws(() => gearRows({ ...gear, allowableClass }), /playable class/)
assert.throws(() => gearRows({ ...gear, bonding: 6 }), /binding/)
assert.equal(customSet[0].template.armor, 15)
assert.equal(customSet[0].template.stat_value1, 30)
assert.equal(customSet[0].template.fire_res, 4)
assert.equal(customSet[3].template.stat_value10, 0)
assert.equal(customSet[7].template.armor, 63)
assert.equal(customSet[7].template.socketBonus, 345)
for (const head of [-1, NaN, Infinity, 0.12345, undefined])
  assert.throws(() => gearRows({ ...gear, weights: { ...weights, head } }), /weight for Helm/)
console.log('Set Maker regression checks passed')

const series = (first) =>
  Array.from({ length: 10 }, (_, i) => ({
    template: {
      ...madeItems[0].template,
      entry: first + i,
      name: 'T' + (i + 1) + ' Test',
      stat_value1: Math.round(100 * 1.1 ** i)
    }
  }))
await assert.rejects(items.createSeries(series(89997)), /already used/)
await assert.rejects(items.createSeries(series(91001)), /forced failure/)
assert.deepEqual(read('SELECT COUNT(*) FROM item_template WHERE entry BETWEEN 91001 AND 91010'), [[0]])
const savedSeries = await items.createSeries(series(95001))
assert.deepEqual(
  savedSeries.map((r) => r.template.stat_value1),
  [100, 110, 121, 133, 146, 161, 177, 195, 214, 236]
)
assert.equal(savedSeries[9].template.entry, 95010)
console.log('Item series transaction checks passed')

const modifierRepo = new ItemRepository({ ...world, pool: () => conn })
const originals = await modifierRepo.modifierRows([95001,95002])
const edits = originals.map(before => ({before, changes: {stat_value1: before.stat_value1 + 20, dmg_min1: 40.5, dmg_max1:80}}))
const values = () => read('SELECT stat_value1,stat_type1,dmg_min1,dmg_max1,armor FROM item_template WHERE entry IN (95001,95002) ORDER BY entry')
const untouched = values()
await assert.rejects(modifierRepo.applyModifiers([{before:originals[0],changes:{stat_type1:1}}]), /Unsupported/)
await assert.rejects(modifierRepo.applyModifiers([{before:originals[0],changes:{stat_value1:32768}}]), /32767/)
await assert.rejects(modifierRepo.applyModifiers([{before:originals[0],changes:{dmg_min1:80,dmg_max1:10}}]), /minimum/)
await assert.rejects(modifierRepo.applyModifiers([edits[0],edits[0]]), /Duplicate/)
await assert.rejects(modifierRepo.modifierRows([95001,999999]), /no longer exist/)
db.exec("CREATE TRIGGER reject_change BEFORE UPDATE ON item_template WHEN NEW.entry=95002 BEGIN SELECT RAISE(ABORT,'forced failure'); END")
await assert.rejects(modifierRepo.applyModifiers(edits), /forced failure/)
assert.deepEqual(values(), untouched)
db.exec("DROP TRIGGER reject_change")
await assert.rejects(modifierRepo.applyModifiers([edits[0],{...edits[1],before:{...originals[1],stat_type1:4}}]), /changed since preview/)
assert.deepEqual(values(), untouched)
assert.equal(await modifierRepo.applyModifiers(edits), 2)
assert.deepEqual(values(),untouched.map(([value,type,,,armor])=>[value+20,type,40.5,80,armor]))
await assert.rejects(modifierRepo.applyModifiers(edits), /changed since preview/)
console.log('Item modifier transaction checks passed')
