/**
 * The built-in query set: every statement the app runs, written for TrinityCore 3.3.5's world
 * database (and the DBC database the app builds itself, the titles in it and the connection test). A query set file (see ../queries.ts) replaces any of them by name, so the
 * app can work with another server's schema without code changes.
 *
 * In each statement: ? is a value and ?? a table or column name, filled in order by mysql2
 * ("SET ?" takes a whole row); {token}s are filled in by the code that runs it (a loot table's
 * name, a column list, a WHERE clause it built…). An override must keep both.
 */
export const BUILT_IN_SET = { id: 'trinitycore-3.3.5', name: 'TrinityCore 3.3.5' } as const

export const BUILT_IN_QUERIES = {
  'connection.databases': 'SHOW DATABASES',
  'connection.version': 'SELECT VERSION() AS v',
  'creature.count_spawns': 'SELECT COUNT(*) AS n FROM creature WHERE id = ?',
  'creature.delete_addon': 'DELETE FROM creature_template_addon WHERE entry = ?',
  'creature.delete_equipment': 'DELETE FROM creature_equip_template WHERE CreatureID = ?',
  'creature.delete_movement': 'DELETE FROM creature_template_movement WHERE CreatureId = ?',
  'creature.delete_onkill_reputation': 'DELETE FROM creature_onkill_reputation WHERE creature_id = ?',
  'creature.delete_resistance': 'DELETE FROM creature_template_resistance WHERE CreatureID = ? AND School = ?',
  'creature.delete_resistances': 'DELETE FROM creature_template_resistance WHERE CreatureID = ?',
  'creature.delete_spawn_addons': 'DELETE ca FROM creature_addon ca JOIN creature c ON c.guid = ca.guid WHERE c.id = ?',
  'creature.delete_spawns': 'DELETE FROM creature WHERE id = ?',
  'creature.delete_spell': 'DELETE FROM creature_template_spell WHERE CreatureID = ? AND `Index` = ?',
  'creature.delete_spells': 'DELETE FROM creature_template_spell WHERE CreatureID = ?',
  'creature.delete_template': 'DELETE FROM creature_template WHERE entry = ?',
  'creature.insert_addon': 'INSERT INTO creature_template_addon SET ?',
  'creature.insert_equipment': 'INSERT INTO creature_equip_template SET ?',
  'creature.insert_movement': 'INSERT INTO creature_template_movement SET ?',
  'creature.insert_onkill_reputation': 'INSERT INTO creature_onkill_reputation SET ?',
  'creature.insert_template': 'INSERT INTO creature_template SET ?',
  'creature.list': 'SELECT entry, name, subname, minlevel, maxlevel, `rank` FROM creature_template ORDER BY entry',
  'creature.load_addon': 'SELECT * FROM creature_template_addon WHERE entry = ?',
  'creature.load_equipment': 'SELECT * FROM creature_equip_template WHERE CreatureID = ? ORDER BY ID',
  'creature.load_movement': 'SELECT * FROM creature_template_movement WHERE CreatureId = ?',
  'creature.load_onkill_reputation': 'SELECT * FROM creature_onkill_reputation WHERE creature_id = ?',
  'creature.load_resistances': 'SELECT School, Resistance FROM creature_template_resistance WHERE CreatureID = ?',
  'creature.load_spells': 'SELECT `Index`, Spell FROM creature_template_spell WHERE CreatureID = ?',
  'creature.load_template': 'SELECT * FROM creature_template WHERE entry = ?',
  'creature.lock_template': 'SELECT entry FROM creature_template WHERE entry = ? FOR UPDATE',
  'creature.name_of_entry': 'SELECT name FROM creature_template WHERE entry = ?',
  'creature.next_entry': 'SELECT COALESCE(MAX(entry), 0) + 1 AS next FROM creature_template',
  'creature.update_template': 'UPDATE creature_template SET ? WHERE entry = ?',
  'creature.upsert_resistance':
    'INSERT INTO creature_template_resistance (CreatureID, School, Resistance) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE Resistance = VALUES(Resistance)',
  'creature.upsert_spell':
    'INSERT INTO creature_template_spell (CreatureID, `Index`, Spell) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE Spell = VALUES(Spell)',
  'dbc.add_checksum': 'INSERT IGNORE INTO {table} (table_name, checksum) VALUES (?, 0)',
  'dbc.checksum_table': 'CHECKSUM TABLE {table}',
  'dbc.create_checksum_table':
    'CREATE TABLE IF NOT EXISTS {table} (table_name VARCHAR(255) NOT NULL PRIMARY KEY, checksum BIGINT UNSIGNED NOT NULL DEFAULT 0)',
  'dbc.create_database': 'CREATE DATABASE IF NOT EXISTS {database} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci',
  'dbc.create_table': 'CREATE TABLE {table} ({columns}) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 ROW_FORMAT=DYNAMIC',
  'dbc.database_exists': 'SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?',
  'dbc.drop_database': 'DROP DATABASE IF EXISTS {database}',
  'dbc.drop_table': 'DROP TABLE IF EXISTS {table}',
  'dbc.insert_rows': 'INSERT INTO {table} ({columns}) VALUES ?',
  'dbc.item_table_exists': `SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'item'`,
  'dbc.item_template_values': 'SELECT entry, name, Quality, {columns} FROM {world}.item_template ORDER BY entry',
  'dbc.item_values': 'SELECT id, {columns} FROM {table}',
  'dbc.read_rows': 'SELECT {columns} FROM {table} ORDER BY {order}',
  'dbc.row_count': 'SELECT {name} AS t, COUNT(*) AS n FROM {table}',
  'dbc.set_checksum':
    'INSERT INTO {table} (table_name, checksum) VALUES (?, ?) ON DUPLICATE KEY UPDATE checksum = VALUES(checksum)',
  'dbc.stored_checksum': 'SELECT checksum FROM {table} WHERE table_name = ?',
  'dbc.tables': 'SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?',
  'dbc.upsert_items': 'INSERT INTO {table} ({columns}) VALUES ? ON DUPLICATE KEY UPDATE {update}',
  'display.creature_users': `SELECT entry, name FROM creature_template
  WHERE modelid1 = ? OR modelid2 = ? OR modelid3 = ? OR modelid4 = ? ORDER BY entry`,
  'display.gameobject_users': 'SELECT entry, name FROM gameobject_template WHERE displayId = ? ORDER BY entry',
  'display.item_types': `SELECT displayid AS id, class, subclass, InventoryType AS slot, COUNT(*) AS n FROM item_template
  WHERE displayid > 0 GROUP BY displayid, class, subclass, InventoryType`,
  'display.set_items': `SELECT entry, name, displayid, InventoryType, Quality, ItemLevel, itemset
    FROM item_template WHERE itemset > 0 OR entry IN (?) ORDER BY entry`,
  'display.item_users': 'SELECT entry, name, Quality FROM item_template WHERE displayid = ? ORDER BY entry',
  'extended_cost.item_names': 'SELECT entry, name FROM item_template WHERE entry IN (?)',
  'extended_cost.vendors': `SELECT v.entry, v.item, ct.name AS vendor_name, it.name AS item_name
FROM npc_vendor v
LEFT JOIN creature_template ct ON ct.entry = v.entry
LEFT JOIN item_template it ON it.entry = v.item
WHERE v.ExtendedCost = ? ORDER BY v.entry, v.slot, v.item`,
  'gameobject.count_spawns': 'SELECT COUNT(*) AS n FROM gameobject WHERE id = ?',
  'gameobject.delete_addon': 'DELETE FROM gameobject_template_addon WHERE entry = ?',
  'gameobject.delete_spawn_addons':
    'DELETE ga FROM gameobject_addon ga JOIN gameobject g ON g.guid = ga.guid WHERE g.id = ?',
  'gameobject.delete_spawns': 'DELETE FROM gameobject WHERE id = ?',
  'gameobject.delete_template': 'DELETE FROM gameobject_template WHERE entry = ?',
  'gameobject.insert_addon': 'INSERT INTO gameobject_template_addon SET ?',
  'gameobject.insert_template': 'INSERT INTO gameobject_template SET ?',
  'gameobject.list': 'SELECT entry, name, type, displayId FROM gameobject_template ORDER BY entry',
  'gameobject.load_addon': 'SELECT * FROM gameobject_template_addon WHERE entry = ?',
  'gameobject.load_template': 'SELECT * FROM gameobject_template WHERE entry = ?',
  'gameobject.lock_template': 'SELECT entry FROM gameobject_template WHERE entry = ? FOR UPDATE',
  'gameobject.name_of_entry': 'SELECT name FROM gameobject_template WHERE entry = ?',
  'gameobject.next_entry': 'SELECT COALESCE(MAX(entry), 0) + 1 AS next FROM gameobject_template',
  'gameobject.update_template': 'UPDATE gameobject_template SET ? WHERE entry = ?',
  'giver.count_quests':
    'SELECT (SELECT COUNT(*) FROM {starts} WHERE id = ?) + (SELECT COUNT(*) FROM {ends} WHERE id = ?) AS n',
  'giver.delete_quests': 'DELETE FROM {table} WHERE id = ?',
  'giver.load_quests': 'SELECT * FROM {table} WHERE id = ? ORDER BY quest',
  'item.modifier_rows': 'SELECT ?? FROM item_template WHERE entry IN (?) ORDER BY entry',
  'item.lock_modifiers': 'SELECT ?? FROM item_template WHERE entry IN (?) ORDER BY entry FOR UPDATE',
  'item.count_equipped':
    'SELECT COUNT(*) AS n FROM creature_equip_template WHERE ItemID1 = ? OR ItemID2 = ? OR ItemID3 = ?',
  'item.count_loot_rows': 'SELECT COUNT(*) AS n FROM {table} WHERE Item = ? AND Reference = 0',
  'item.count_vendors': 'SELECT COUNT(*) AS n FROM npc_vendor WHERE item = ?',
  'item_set.assign': 'UPDATE item_template SET itemset = ? WHERE entry IN (?)',
  'item_set.assigned': 'SELECT entry FROM item_template WHERE itemset = ? ORDER BY entry',
  'item_set.engines': `SELECT ENGINE FROM information_schema.TABLES WHERE ENGINE = 'InnoDB'
  AND ((TABLE_SCHEMA = ? AND TABLE_NAME = 'itemset') OR (TABLE_SCHEMA = ? AND TABLE_NAME = 'item_template'))`,
  'item_set.lock': 'SELECT * FROM ??.itemset WHERE id = ? FOR UPDATE',
  'item_set.lock_members': 'SELECT entry, itemset FROM item_template WHERE entry IN (?) ORDER BY entry FOR UPDATE',
  'item_set.unassign': 'UPDATE item_template SET itemset = 0 WHERE itemset = ? AND entry IN (?)',
  'item_set.update': 'UPDATE ??.itemset SET ? WHERE id = ?',
  'lookup.count_uses': 'SELECT {column} AS id, COUNT(*) AS n FROM {table} WHERE {column} IN (?) GROUP BY {column}',
  'lookup.item_cards':
    'SELECT entry AS id, name, Quality, displayid, InventoryType, ItemLevel, itemset FROM item_template WHERE entry IN (?)',
  'lookup.item_display_types': `SELECT displayid AS id, class, subclass, InventoryType AS slot, COUNT(*) AS n FROM item_template
  WHERE displayid > 0 GROUP BY displayid, class, subclass, InventoryType`,
  'lookup.creature_displays': 'SELECT DisplayID AS id FROM creature_model_info WHERE DisplayID IN (?)',
  'lookup.quest_giver_creatures': 'SELECT entry AS id, name, npcflag FROM creature_template WHERE entry IN (?)',
  'lookup.quest_giver_objects': 'SELECT entry AS id, name, type FROM gameobject_template WHERE entry IN (?)',
  'lookup.resolve_names': 'SELECT {id} AS id, {name} AS name FROM {table} WHERE {id} IN (?)',
  'lookup.search_counted': `SELECT {id} AS id, COUNT(*) AS n FROM {table} WHERE CAST({id} AS CHAR) LIKE ?
  GROUP BY {id} ORDER BY {id}`,
  'lookup.search_gossip_menus': `SELECT MenuID, MIN(OptionText) AS text, COUNT(*) AS n FROM gossip_menu_option
  WHERE CAST(MenuID AS CHAR) LIKE ? OR OptionText LIKE ? GROUP BY MenuID ORDER BY MenuID`,
  'lookup.search_names':
    'SELECT {id} AS id, {name} AS name{detail} FROM {table} WHERE {name} LIKE ? ORDER BY {name} = ? DESC, {id}',
  'lookup.search_names_or_id':
    'SELECT {id} AS id, {name} AS name{detail} FROM {table} WHERE {id} = ? OR {name} LIKE ? ORDER BY {id} = ? DESC, {name} = ? DESC, {id}',
  'lookup.search_scripts': `SELECT ScriptName, COUNT(*) AS n FROM {script} WHERE ScriptName <> '' AND ScriptName LIKE ?
  GROUP BY ScriptName ORDER BY ScriptName`,
  'loot.count_references': 'SELECT COUNT(*) AS n FROM {table} WHERE Reference = ?',
  'loot.delete_entry': 'DELETE FROM {table} WHERE Entry = ?',
  'loot.entry_exists': 'SELECT 1 FROM {table} WHERE Entry = ? LIMIT 1',
  'loot.insert_rows': 'INSERT INTO {table} (??) VALUES ?',
  'loot.list': 'SELECT Entry AS entry, COUNT(*) AS n FROM {table} GROUP BY Entry ORDER BY Entry',
  'loot.load': 'SELECT * FROM {table} WHERE Entry = ? ORDER BY GroupId, Reference, Item',
  'loot.next_entry': 'SELECT COALESCE(MAX(Entry), 0) + 1 AS next FROM {table}',
  'loot.sources_achievement_mail': `SELECT MailTemplateID AS id, MIN(CONCAT('Achievement ', ID)) AS name, COUNT(*) AS n FROM achievement_reward
  WHERE MailTemplateID > 0{where} GROUP BY {group}`,
  'loot.sources_creature':
    'SELECT {creatureColumn} AS id, MIN(name) AS name, COUNT(*) AS n FROM creature_template WHERE {creatureColumn} > 0{where} GROUP BY {group}',
  'loot.sources_disenchant':
    'SELECT DisenchantID AS id, MIN(name) AS name, COUNT(*) AS n FROM item_template WHERE DisenchantID > 0{where} GROUP BY {group}',
  'loot.sources_gameobject':
    'SELECT Data1 AS id, MIN(name) AS name, COUNT(*) AS n FROM gameobject_template WHERE type IN (3, 25) AND Data1 > 0{where} GROUP BY {group}',
  'loot.sources_item': 'SELECT entry AS id, name, 1 AS n FROM item_template WHERE entry > 0{where}',
  'loot.sources_level_mail': `SELECT mailTemplateId AS id, MIN(CONCAT('Level ', level, ' reward')) AS name, COUNT(*) AS n FROM mail_level_reward
  WHERE mailTemplateId > 0{where} GROUP BY {group}`,
  'loot.sources_quest_mail': `SELECT a.RewardMailTemplateID AS id, MIN(q.LogTitle) AS name, COUNT(*) AS n FROM quest_template_addon a
  JOIN quest_template q ON q.ID = a.ID WHERE a.RewardMailTemplateID > 0{where} GROUP BY {group}`,
  'loot.sources_reference': `SELECT r.Entry AS id, SUBSTRING_INDEX(GROUP_CONCAT(i.name ORDER BY r.Chance DESC SEPARATOR ', '), ', ', 3) AS name, 0 AS n
  FROM reference_loot_template r JOIN item_template i ON i.entry = r.Item AND r.Reference = 0 WHERE 1{where} GROUP BY {group}`,
  'loot.sources_referencing': `SELECT Reference AS id, '' AS name, COUNT(*) AS n FROM {table} WHERE Reference > 0{where} GROUP BY {group}`,
  'map.clear_creature_path': 'UPDATE creature_addon SET path_id = 0 WHERE guid = ? AND path_id = ?',
  'map.creature_details': `SELECT c.guid, c.id, c.position_x, c.position_y, c.position_z, c.orientation, c.modelid, c.MovementType,
  c.wander_distance, c.spawntimesecs, c.phaseMask, c.spawnMask,
  ct.name, ct.subname, ct.minlevel, ct.maxlevel, ct.\`rank\`, ct.faction, ct.npcflag,
  ct.speed_walk, ct.speed_run, ct.modelid1, ct.modelid2, ct.modelid3, ct.modelid4,
  COALESCE(ca.path_id, cta.path_id, 0) AS path_id, ca.path_id AS own_path_id
  FROM creature c
  JOIN creature_template ct ON ct.entry = c.id
  LEFT JOIN creature_addon ca ON ca.guid = c.guid
  LEFT JOIN creature_template_addon cta ON cta.entry = c.id
  WHERE c.guid = ?`,
  'map.creature_spawns': `SELECT c.guid, c.id, c.position_x, c.position_y, c.position_z, c.orientation, c.modelid, c.MovementType,
  c.wander_distance, c.currentwaypoint, c.phaseMask, c.equipment_id,
  ct.name, ct.subname, ct.faction, ct.modelid1, ct.modelid2, ct.modelid3, ct.modelid4, ct.speed_walk,
  ct.speed_run, ct.scale, COALESCE(ca.path_id, cta.path_id, 0) AS path_id
  FROM creature c
  JOIN creature_template ct ON ct.entry = c.id
  LEFT JOIN creature_addon ca ON ca.guid = c.guid
  LEFT JOIN creature_template_addon cta ON cta.entry = c.id
  WHERE c.map = ?`,
  // A spawn's own creature_addon row stands in for the template's whole, as on the server.
  'map.creature_poses': `SELECT c.guid, IF(ca.guid IS NULL, cta.mount, ca.mount) AS mount,
    IF(ca.guid IS NULL, cta.emote, ca.emote) AS emote FROM creature c
  LEFT JOIN creature_addon ca ON ca.guid = c.guid
  LEFT JOIN creature_template_addon cta ON cta.entry = c.id
  WHERE c.map = ? HAVING mount > 0 OR emote > 0`,
  'map.template_pose': 'SELECT mount, emote FROM creature_template_addon WHERE entry = ?',
  'map.creature_equipment': `SELECT e.CreatureID, e.ID, e.ItemID1, e.ItemID2, e.ItemID3 FROM creature_equip_template e
  WHERE e.CreatureID IN (SELECT DISTINCT id FROM creature WHERE map = ?) ORDER BY e.CreatureID, e.ID`,
  'map.creature_formations':
    'SELECT f.leaderGUID, f.memberGUID, f.dist, f.angle FROM creature_formations f JOIN creature c ON c.guid = f.memberGUID WHERE c.map = ?',
  'map.creature_template':
    'SELECT entry, name, subname, faction, modelid1, modelid2, modelid3, modelid4, scale FROM creature_template WHERE entry = ?',
  'map.creature_template_list':
    'SELECT entry, name, modelid1, modelid2, modelid3, modelid4 FROM creature_template {where} ORDER BY entry {order} LIMIT ? OFFSET ?',
  'map.delete_pool_member': 'DELETE FROM pool_members WHERE type = ? AND spawnId = ?',
  'map.delete_spawn_group_member': 'DELETE FROM spawn_group_spawns WHERE spawnType = ? AND spawnId = ?',
  'map.delete_typed_spawn_link': 'DELETE FROM `{link}` WHERE spawnType = ? AND spawnId = ?',
  'map.delete_spawn_smart_scripts': 'DELETE FROM smart_scripts WHERE source_type = ? AND entryorguid = ?',
  'map.delete_linked_respawn':
    'DELETE FROM linked_respawn WHERE (guid = ? AND linkType IN (?)) OR (linkedGuid = ? AND linkType IN (?))',
  'map.creature_path_ids': 'SELECT path_id FROM creature_addon WHERE guid = ? AND path_id <> 0',
  'map.path_other_users': 'SELECT COUNT(*) AS n FROM creature_addon WHERE path_id = ? AND guid <> ?',
  'map.count_link': 'SELECT COUNT(*) AS n FROM `{link}` WHERE `{column}` IN (?)',
  'map.count_pool_members': 'SELECT COUNT(*) AS n FROM pool_members WHERE type = ? AND spawnId IN (?)',
  'map.count_spawn_group_members':
    'SELECT COUNT(*) AS n FROM spawn_group_spawns WHERE spawnType = ? AND spawnId IN (?)',
  'map.count_typed_spawn_link': 'SELECT COUNT(*) AS n FROM `{link}` WHERE spawnType = ? AND spawnId IN (?)',
  'map.count_spawn_smart_scripts':
    'SELECT COUNT(*) AS n FROM smart_scripts WHERE source_type = ? AND entryorguid IN (?)',
  'map.count_linked_respawns':
    'SELECT COUNT(*) AS n FROM linked_respawn WHERE (guid IN (?) AND linkType IN (?)) OR (linkedGuid IN (?) AND linkType IN (?))',
  'map.creature_paths': 'SELECT DISTINCT path_id FROM creature_addon WHERE guid IN (?) AND path_id <> 0',
  'map.path_users_outside': 'SELECT COUNT(*) AS n FROM creature_addon WHERE path_id = ? AND guid NOT IN (?)',
  'map.count_waypoints': 'SELECT COUNT(*) AS n FROM waypoint_data WHERE id = ?',
  'creature.spawn_guids': 'SELECT guid FROM creature WHERE id = ?',
  'map.delete_spawn': 'DELETE FROM `{table}` WHERE guid = ?',
  'map.delete_spawn_link': 'DELETE FROM `{link}` WHERE `{column}` = ?',
  'map.delete_waypoints': 'DELETE FROM waypoint_data WHERE id = ?',
  'map.gameobject_details': `SELECT g.guid, g.id, g.position_x, g.position_y, g.position_z, g.orientation,
  g.rotation0, g.rotation1, g.rotation2, g.rotation3,
  g.spawntimesecs, g.phaseMask, g.spawnMask, g.state,
  gt.name, gt.type, gt.displayId, gt.size
  FROM gameobject g
  JOIN gameobject_template gt ON gt.entry = g.id
  WHERE g.guid = ?`,
  'map.gameobject_spawns': `SELECT g.guid, g.id, g.position_x, g.position_y, g.position_z, g.orientation,
  g.rotation0, g.rotation1, g.rotation2, g.rotation3, g.phaseMask, gt.name, gt.displayId, gt.size
  FROM gameobject g
  JOIN gameobject_template gt ON gt.entry = g.id
  WHERE g.map = ?`,
  'map.game_events': `SELECT eventEntry, UNIX_TIMESTAMP(start_time) AS start, UNIX_TIMESTAMP(end_time) AS end, occurence,
  length, holiday, holidayStage, description, world_event FROM game_event`,
  'map.holiday_dates': 'SELECT id, date_id, date_value, holiday_duration FROM holiday_dates',
  // A spawn is in an event directly (game_event_creature) or through a pool the event runs (game_event_pool).
  'map.creature_events': `SELECT e.guid, e.eventEntry FROM game_event_creature e JOIN creature c ON c.guid = e.guid WHERE c.map = ?
  UNION SELECT c.guid, p.eventEntry FROM creature c JOIN pool_members m ON m.type = 0 AND m.spawnId = c.guid
  JOIN game_event_pool p ON p.pool_entry = m.poolSpawnId WHERE c.map = ?`,
  'map.gameobject_events': `SELECT e.guid, e.eventEntry FROM game_event_gameobject e JOIN gameobject g ON g.guid = e.guid WHERE g.map = ?
  UNION SELECT g.guid, p.eventEntry FROM gameobject g JOIN pool_members m ON m.type = 1 AND m.spawnId = g.guid
  JOIN game_event_pool p ON p.pool_entry = m.poolSpawnId WHERE g.map = ?`,
  'map.gameobject_template': 'SELECT entry, name, displayId, size FROM gameobject_template WHERE entry = ?',
  'map.gameobject_template_list':
    'SELECT entry, name, displayId FROM gameobject_template {where} ORDER BY entry {order} LIMIT ? OFFSET ?',
  // Promote FLOAT coordinates to DOUBLE before MySQL's text protocol rounds them to six significant digits.
  'map.verify_spawns': `SELECT s.guid, s.id, s.map, s.position_x + 0e0 AS position_x,
  s.position_y + 0e0 AS position_y, s.position_z + 0e0 AS position_z,
  s.orientation + 0e0 AS orientation, s.phaseMask, s.spawnMask
  FROM \`{table}\` s JOIN \`{table}_template\` t ON t.entry = s.id WHERE s.guid IN (?) FOR UPDATE`,
  'map.insert_spawn': 'INSERT INTO `{table}` SET ?',
  'map.save_waypoints':
    'INSERT INTO waypoint_data (id, point, position_x, position_y, position_z, orientation, delay, move_type, action, action_chance) VALUES ?',
  'map.next_waypoint_id': 'SELECT COALESCE(MAX(id), 0) + 1 AS next FROM waypoint_data',
  'map.set_creature_path':
    'INSERT INTO creature_addon (guid, path_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE path_id = VALUES(path_id)',
  'map.show_tables': 'SHOW TABLES',
  'map.update_creature_scale': 'UPDATE creature_template SET scale = ? WHERE entry = ?',
  'map.update_spawn': 'UPDATE `{table}` SET ? WHERE guid = ?',
  'map.waypoint_rows':
    'SELECT point, position_x, position_y, position_z, orientation, delay, move_type, action, action_chance FROM waypoint_data WHERE id = ? ORDER BY point',
  'map.emotes': 'SELECT id, emote_slash_command FROM ??.emotes',
  'map.waypoint_scripts': `SELECT s.id, s.delay, s.command, s.datalong, s.datalong2, t.Text, t.Text1
  FROM waypoint_scripts s LEFT JOIN broadcast_text t ON s.command = 0 AND t.ID = s.dataint ORDER BY s.id, s.delay`,
  'map.waypoint_points': `SELECT id, point, position_x, position_y, position_z, orientation, move_type, delay, action, action_chance
  FROM waypoint_data WHERE id IN (?) ORDER BY id, point`,
  'npc_text.broadcast_texts': 'SELECT ID, Text, Text1, LanguageID FROM broadcast_text WHERE ID IN (?)',
  'npc_text.delete': 'DELETE FROM npc_text WHERE ID = ?',
  'npc_text.delete_locales': 'DELETE FROM npc_text_locale WHERE ID = ?',
  'npc_text.exists': 'SELECT ID FROM npc_text WHERE ID = ?',
  'npc_text.gossip_menus': 'SELECT MenuID FROM gossip_menu WHERE TextID = ? ORDER BY MenuID',
  'npc_text.insert': 'INSERT INTO npc_text SET ?',
  'npc_text.list': `SELECT t.ID AS entry,
  LEFT(COALESCE(NULLIF(t.text0_0, ''), NULLIF(t.text0_1, ''), NULLIF(b.Text, ''), b.Text1, ''), 160) AS name,
  COALESCE(g.n, 0) AS menus
  FROM npc_text t
  LEFT JOIN broadcast_text b ON b.ID = t.BroadcastTextID0
  LEFT JOIN (SELECT TextID, COUNT(*) AS n FROM gossip_menu GROUP BY TextID) g ON g.TextID = t.ID
  ORDER BY t.ID`,
  'npc_text.load': 'SELECT * FROM npc_text WHERE ID = ?',
  'npc_vendor.count': 'SELECT COUNT(*) AS n FROM npc_vendor WHERE entry = ?',
  'npc_vendor.creature': 'SELECT entry, name, subname, npcflag FROM creature_template WHERE entry = ?',
  'npc_vendor.delete': 'DELETE FROM npc_vendor WHERE entry = ?',
  'npc_vendor.included_by': 'SELECT DISTINCT entry FROM npc_vendor WHERE item = ? ORDER BY entry',
  'npc_vendor.insert':
    'INSERT INTO npc_vendor (entry, slot, item, maxcount, incrtime, ExtendedCost, VerifiedBuild) VALUES ?',
  'npc_vendor.copy': `INSERT INTO npc_vendor (entry, slot, item, maxcount, incrtime, ExtendedCost, VerifiedBuild)
  SELECT ?, slot, item, maxcount, incrtime, ExtendedCost, VerifiedBuild FROM npc_vendor WHERE entry = ?`,
  'npc_vendor.items_exist': 'SELECT entry FROM item_template WHERE entry IN (?)',
  'npc_vendor.list': `SELECT v.entry, c.name, c.subname, c.npcflag, c.entry IS NULL AS missing, COUNT(*) AS items
  FROM npc_vendor v LEFT JOIN creature_template c ON c.entry = v.entry
  GROUP BY v.entry, c.entry, c.name, c.subname, c.npcflag ORDER BY v.entry`,
  'npc_vendor.load_items':
    'SELECT entry, slot, item, maxcount, incrtime, ExtendedCost, VerifiedBuild FROM npc_vendor WHERE entry = ? ORDER BY slot, item',
  'npc_vendor.set_flags': 'UPDATE creature_template SET npcflag = ? WHERE entry = ?',
  'recorder.auto_increment_column':
    "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND EXTRA LIKE '%auto_increment%'",
  'profession.count_abilities': 'SELECT COUNT(*) AS n FROM skilllineability WHERE skill_line = ?',
  'profession.count_races': 'SELECT COUNT(*) AS n FROM skillraceclassinfo WHERE skill_id = ?',
  'profession.crafting_spells':
    'SELECT id FROM spell WHERE id IN (?) AND effect_1 = 24 AND effect_item_type_1 > 0 AND (attributes & 32) <> 0',
  'profession.default_rule': `SELECT r.* FROM skillraceclassinfo r JOIN skillline s ON s.id = r.skill_id
    WHERE s.category = 11 ORDER BY r.skill_id, r.id LIMIT 1`,
  'profession.delete_abilities': 'DELETE FROM skilllineability WHERE skill_line = ?',
  'profession.delete_races': 'DELETE FROM skillraceclassinfo WHERE skill_id = ?',
  'profession.delete_skill': 'DELETE FROM skillline WHERE id = ?',
  'profession.icons': 'SELECT id, icon_id FROM skillline WHERE icon_id > 0',
  'profession.insert_ability': 'INSERT INTO skilllineability SET ?',
  'profession.insert_race': 'INSERT INTO skillraceclassinfo SET ?',
  'profession.insert_skill': 'INSERT INTO skillline SET ?',
  'profession.insert_spell': 'INSERT INTO spell SET ?',
  'profession.list': `SELECT s.id, s.name_enus, s.category, COALESCE(a.n, 0) AS recipes, COALESCE(r.n, 0) AS rules
    FROM skillline s
    LEFT JOIN (SELECT skill_line, COUNT(*) AS n FROM skilllineability GROUP BY skill_line) a ON a.skill_line = s.id
    LEFT JOIN (SELECT skill_id, COUNT(*) AS n FROM skillraceclassinfo GROUP BY skill_id) r ON r.skill_id = s.id
    ORDER BY s.id`,
  'profession.load_abilities': 'SELECT * FROM skilllineability WHERE skill_line = ? ORDER BY min_skill_value, id',
  'profession.load_races': 'SELECT * FROM skillraceclassinfo WHERE skill_id = ? ORDER BY id',
  'profession.load_skill': 'SELECT * FROM skillline WHERE id = ?',
  'profession.load_spell': 'SELECT * FROM spell WHERE id = ?',
  'profession.lock_skill': 'SELECT id FROM skillline WHERE id = ? FOR UPDATE',
  'profession.name_of_id': 'SELECT name_enus AS name FROM skillline WHERE id = ?',
  'profession.next_ability': 'SELECT COALESCE(MAX(id), 0) + 1 AS next FROM skilllineability',
  'profession.next_race': 'SELECT COALESCE(MAX(id), 0) + 1 AS next FROM skillraceclassinfo',
  'profession.next_skill': 'SELECT COALESCE(MAX(id), 0) + 1 AS next FROM skillline',
  'profession.next_spell': 'SELECT COALESCE(MAX(id), 0) + 1 AS next FROM spell',
  'profession.recipe_info': `SELECT id, spell_name_enus, effect_1, effect_2, effect_3, effect_item_type_1, effect_base_points_1,
    reagent_1, reagent_2, reagent_3, reagent_4, reagent_5, reagent_6, reagent_7, reagent_8,
    reagent_count_1, reagent_count_2, reagent_count_3, reagent_count_4, reagent_count_5, reagent_count_6,
    reagent_count_7, reagent_count_8, spell_desc_enus, spell_icon_id, totem_1, totem_2, totem_category_1,
    totem_category_2, spell_focus_object, cast_time_index FROM spell WHERE id IN (?)`,
  'profession.skill_spells': `SELECT id, spell_name_enus, spell_subtext_enus, spell_icon_id,
    CASE WHEN effect_1 = 118 AND effect_misc_value_a_1 = ? THEN effect_base_points_1 + 1
         WHEN effect_2 = 118 AND effect_misc_value_a_2 = ? THEN effect_base_points_2 + 1
         ELSE effect_base_points_3 + 1 END AS tier
    FROM spell
    WHERE (effect_1 = 118 AND effect_misc_value_a_1 = ?) OR (effect_2 = 118 AND effect_misc_value_a_2 = ?)
       OR (effect_3 = 118 AND effect_misc_value_a_3 = ?)
    ORDER BY tier, id`,
  'profession.spell_exists': 'SELECT spell_name_enus AS name FROM spell WHERE id = ?',
  'profession.tiers': 'SELECT * FROM skilltiers ORDER BY id',
  'profession.update_skill': 'UPDATE skillline SET ? WHERE id = ?',
  'profession.update_spell': 'UPDATE spell SET ? WHERE id = ?',
  'quest.delete_givers': 'DELETE FROM {table} WHERE quest = ?',
  'quest.delete_offer_reward_locale': 'DELETE FROM quest_offer_reward_locale WHERE ID = ?',
  'quest.delete_part': 'DELETE FROM {table} WHERE {key} = ?',
  'quest.delete_poi': 'DELETE FROM quest_poi WHERE QuestID = ?',
  'quest.delete_poi_points': 'DELETE FROM quest_poi_points WHERE QuestID = ?',
  'quest.delete_request_items_locale': 'DELETE FROM quest_request_items_locale WHERE ID = ?',
  'quest.delete_template': 'DELETE FROM quest_template WHERE ID = ?',
  'quest.delete_template_locale': 'DELETE FROM quest_template_locale WHERE ID = ?',
  'quest.insert_row': 'INSERT INTO {table} SET ?',
  'quest.insert_template': 'INSERT INTO quest_template SET ?',
  'quest.linked_quests': `SELECT q.ID, q.LogTitle, CASE
    WHEN q.RewardNextQuest = ? THEN 'its next quest (RewardNextQuest)'
    WHEN a.NextQuestID = ? THEN 'its next quest (NextQuestID)'
    WHEN ABS(a.PrevQuestID) = ? THEN 'its previous quest (PrevQuestID)'
    ELSE 'the quest it leads to (BreadcrumbForQuestId)' END AS how
  FROM quest_template q LEFT JOIN quest_template_addon a ON a.ID = q.ID
  WHERE q.RewardNextQuest = ? OR a.NextQuestID = ? OR a.PrevQuestID IN (?, ?) OR ABS(a.BreadcrumbForQuestId) = ?
  ORDER BY q.ID`,
  'quest.list':
    'SELECT ID AS entry, LogTitle AS name, QuestLevel AS level, MinLevel AS minLevel, QuestSortID AS sort FROM quest_template ORDER BY ID',
  'quest.load_givers': 'SELECT * FROM {table} WHERE quest = ? ORDER BY id',
  'quest.load_part': 'SELECT * FROM {table} WHERE {key} = ?',
  'quest.load_template': 'SELECT * FROM quest_template WHERE ID = ?',
  'quest.lock_template': 'SELECT ID FROM quest_template WHERE ID = ? FOR UPDATE',
  'quest.name_of_entry': 'SELECT LogTitle AS name FROM quest_template WHERE ID = ?',
  'quest.next_entry': 'SELECT COALESCE(MAX(ID), 0) + 1 AS next FROM quest_template',
  'quest.update_template': 'UPDATE quest_template SET ? WHERE ID = ?',
  'smart-ai.scripts.list':
    'SELECT s.source_type, s.entryorguid, COUNT(*) AS events,\n       COALESCE(ct.name, ct2.name, gt.name, gt2.name, ct3.name) AS owner_name,\n       COALESCE(ct.AIName, ct2.AIName, gt.AIName, gt2.AIName) AS ai_name\nFROM smart_scripts s\nLEFT JOIN creature_template ct ON s.source_type = 0 AND s.entryorguid > 0 AND ct.entry = s.entryorguid\nLEFT JOIN creature c ON s.source_type = 0 AND s.entryorguid < 0 AND c.guid = -s.entryorguid\nLEFT JOIN creature_template ct2 ON ct2.entry = c.id\nLEFT JOIN gameobject_template gt ON s.source_type = 1 AND s.entryorguid > 0 AND gt.entry = s.entryorguid\nLEFT JOIN gameobject g ON s.source_type = 1 AND s.entryorguid < 0 AND g.guid = -s.entryorguid\nLEFT JOIN gameobject_template gt2 ON gt2.entry = g.id\nLEFT JOIN creature_template ct3 ON s.source_type = 9 AND ct3.entry = FLOOR(s.entryorguid / 100)\nGROUP BY s.source_type, s.entryorguid, owner_name, ai_name\nORDER BY s.source_type, ABS(s.entryorguid), s.entryorguid',
  'smart-ai.scripts.select': 'SELECT * FROM smart_scripts WHERE source_type = ? AND entryorguid = ? ORDER BY id',
  'smart-ai.scripts.exists': 'SELECT COUNT(*) AS n FROM smart_scripts WHERE source_type = ? AND entryorguid = ?',
  'smart-ai.scripts.exist-in':
    'SELECT DISTINCT entryorguid FROM smart_scripts WHERE source_type = 9 AND entryorguid IN ({ids})',
  'smart-ai.scripts.delete': 'DELETE FROM smart_scripts WHERE source_type = ? AND entryorguid = ?',
  'smart-ai.scripts.insert': 'INSERT INTO smart_scripts ({columns}) VALUES ({placeholders})',
  'smart-ai.owner.creature': 'SELECT entry, name, AIName, ScriptName FROM creature_template WHERE entry = ?',
  'smart-ai.owner.creature-spawn':
    'SELECT ct.entry, ct.name, ct.AIName, ct.ScriptName\nFROM creature c JOIN creature_template ct ON ct.entry = c.id WHERE c.guid = ?',
  'smart-ai.owner.gameobject': 'SELECT entry, name, AIName, ScriptName FROM gameobject_template WHERE entry = ?',
  'smart-ai.owner.gameobject-spawn':
    'SELECT gt.entry, gt.name, gt.AIName, gt.ScriptName\nFROM gameobject g JOIN gameobject_template gt ON gt.entry = g.id WHERE g.guid = ?',
  'smart-ai.owner.set-creature-ai': "UPDATE creature_template SET AIName = 'SmartAI' WHERE entry = ?",
  'smart-ai.owner.set-gameobject-ai': "UPDATE gameobject_template SET AIName = 'SmartGameObjectAI' WHERE entry = ?",
  'smart-ai.text.exists': 'SELECT COUNT(*) AS n FROM creature_text WHERE CreatureID = ? AND GroupID = ?',
  'spell.cast_times': 'SELECT id, time, time_per_level, min_time FROM spellcasttimes ORDER BY id',
  'spell.count_recipes': 'SELECT COUNT(*) AS n FROM skilllineability WHERE spell_id = ?',
  'spell.durations': 'SELECT id, base_duration, per_level, max_duration FROM spellduration ORDER BY id',
  'spell.focus_objects': 'SELECT id, name_enus AS name FROM spellfocusobject ORDER BY id',
  'spell.crafted_items': `SELECT id, effect_item_type_1 AS item FROM spell
    WHERE effect_1 = 24 AND effect_item_type_1 > 0 AND (attributes & 32) <> 0`,
  'spell.icons': 'SELECT id, name FROM spellicon ORDER BY id',
  'spell.list': `SELECT id, spell_name_enus, spell_subtext_enus, effect_1, effect_2, effect_3,
    effect_apply_aura_name_1, effect_apply_aura_name_2, effect_apply_aura_name_3, spell_class_set, spell_icon_id
    FROM spell ORDER BY id`,
  'spell.radii': 'SELECT id, radius, radius_per_level, max_radius FROM spellradius ORDER BY id',
  'spell.ranges': 'SELECT id, min_range_hostile, max_range_hostile, name_enus AS name FROM spellrange ORDER BY id',
  'schema.lock_id': 'SELECT ?? FROM ?? WHERE ?? = ? FOR UPDATE',
  'schema.change_id': 'UPDATE ?? SET ?? = ? WHERE ?? = ?',
  'schema.change_script_owner': 'UPDATE smart_scripts SET entryorguid = ? WHERE source_type = ? AND entryorguid = ?',
  'schema.change_spawn_entry': 'UPDATE ?? SET entry = ? WHERE spawnType = ? AND entry = ?',
  'schema.change_loot_item': 'UPDATE ?? SET Item = ? WHERE Item = ? AND Reference = 0',
  'schema.columns': 'SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()',
  'table.delete_row': 'DELETE FROM ?? WHERE ?? = ?',
  'table.insert_row': 'INSERT INTO ?? SET ?',
  'table.list': 'SELECT ?? FROM ?? ORDER BY ??',
  'table.load': 'SELECT * FROM ?? WHERE ?? = ?',
  'table.lock_row': 'SELECT ?? FROM ?? WHERE ?? = ? FOR UPDATE',
  'table.name_of_entry': 'SELECT ?? AS name FROM ?? WHERE ?? = ?',
  'table.next_entry': 'SELECT COALESCE(MAX(??), 0) + 1 AS next FROM ??',
  'table.update_row': 'UPDATE ?? SET ? WHERE ?? = ?',
  'title.insert': 'INSERT INTO chartitles SET ?',
  'title.list': 'SELECT id, male_enus, female_enus, mask_id FROM chartitles ORDER BY id',
  'title.load': 'SELECT * FROM chartitles WHERE id = ?',
  'title.mask_ids': 'SELECT mask_id FROM chartitles',
  'title.name_of_id': 'SELECT male_enus FROM chartitles WHERE id = ?'
} as const satisfies Record<string, string>

/** The name of a statement the app runs. */
export type QueryName = keyof typeof BUILT_IN_QUERIES
