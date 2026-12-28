/**
 * AzerothCore's query set: what its world database needs written differently from TrinityCore 3.3.5's
 * (./trinitycore-335.ts). Statements that aren't here are the same for both. The files the app writes
 * (queries/<plugin>/azerothcore-3.3.5.sql) hold the whole set, both parts together.
 *
 * The differences: a creature's models are rows of creature_template_model (up to four, Idx 0–3, each with its
 * scale and chance) instead of creature_template's modelid1–4 and scale; broadcast_text has MaleText and FemaleText;
 * pool members are in pool_creature and pool_gameobject; waypoints have a velocity and a smooth transition.
 */
export const AZEROTHCORE_SET = { id: 'azerothcore-3.3.5', name: 'AzerothCore 3.3.5' } as const

/** A creature's models as modelid1–4 and the first one's scale, for the statements whose rows are read as TrinityCore's. */
const MODEL_COLUMNS = `COALESCE(m1.CreatureDisplayID, 0) AS modelid1, COALESCE(m2.CreatureDisplayID, 0) AS modelid2,
  COALESCE(m3.CreatureDisplayID, 0) AS modelid3, COALESCE(m4.CreatureDisplayID, 0) AS modelid4`
const MODEL_SCALE = 'COALESCE(m1.DisplayScale, m2.DisplayScale, m3.DisplayScale, m4.DisplayScale, 1) AS scale'
const MODEL_JOINS = [0, 1, 2, 3]
  .map((i) => `LEFT JOIN creature_template_model m${i + 1} ON m${i + 1}.CreatureID = ct.entry AND m${i + 1}.Idx = ${i}`)
  .join('\n  ')

export const AZEROTHCORE_QUERIES = {
  'creature.load_models':
    'SELECT Idx, CreatureDisplayID, DisplayScale, Probability FROM creature_template_model WHERE CreatureID = ? ORDER BY Idx',
  'creature.upsert_model': `INSERT INTO creature_template_model (CreatureID, Idx, CreatureDisplayID, DisplayScale, Probability) VALUES (?, ?, ?, ?, ?)
  ON DUPLICATE KEY UPDATE CreatureDisplayID = VALUES(CreatureDisplayID), DisplayScale = VALUES(DisplayScale), Probability = VALUES(Probability)`,
  'creature.delete_model': 'DELETE FROM creature_template_model WHERE CreatureID = ? AND Idx = ?',
  'creature.delete_models': 'DELETE FROM creature_template_model WHERE CreatureID = ?',
  'display.creature_users': `SELECT entry, name FROM creature_template
  WHERE entry IN (SELECT CreatureID FROM creature_template_model WHERE CreatureDisplayID IN (?, ?, ?, ?)) ORDER BY entry`,
  'map.creature_details': `SELECT c.guid, c.id, c.position_x, c.position_y, c.position_z, c.orientation, 0 AS modelid, c.MovementType,
  c.wander_distance, c.spawntimesecs, c.phaseMask, c.spawnMask,
  ct.name, ct.subname, ct.minlevel, ct.maxlevel, ct.\`rank\`, ct.faction, ct.npcflag,
  ct.speed_walk, ct.speed_run, ${MODEL_COLUMNS},
  COALESCE(ca.path_id, cta.path_id, 0) AS path_id, ca.path_id AS own_path_id
  FROM creature c
  JOIN creature_template ct ON ct.entry = c.id
  ${MODEL_JOINS}
  LEFT JOIN creature_addon ca ON ca.guid = c.guid
  LEFT JOIN creature_template_addon cta ON cta.entry = c.id
  WHERE c.guid = ?`,
  'map.creature_spawns': `SELECT c.guid, c.id, c.position_x, c.position_y, c.position_z, c.orientation, 0 AS modelid, c.MovementType,
  c.wander_distance, c.currentwaypoint, c.phaseMask, c.equipment_id,
  ct.name, ct.subname, ct.faction, ${MODEL_COLUMNS}, ct.speed_walk,
  ct.speed_run, ${MODEL_SCALE}, COALESCE(ca.path_id, cta.path_id, 0) AS path_id
  FROM creature c
  JOIN creature_template ct ON ct.entry = c.id
  ${MODEL_JOINS}
  LEFT JOIN creature_addon ca ON ca.guid = c.guid
  LEFT JOIN creature_template_addon cta ON cta.entry = c.id
  WHERE c.map = ?`,
  'map.creature_template': `SELECT ct.entry, ct.name, ct.subname, ct.faction, ${MODEL_COLUMNS}, ${MODEL_SCALE}
  FROM creature_template ct
  ${MODEL_JOINS}
  WHERE ct.entry = ?`,
  'map.creature_template_list': `SELECT entry, name,
  COALESCE((SELECT m.CreatureDisplayID FROM creature_template_model m WHERE m.CreatureID = entry ORDER BY m.Idx LIMIT 1), 0) AS modelid1,
  0 AS modelid2, 0 AS modelid3, 0 AS modelid4 FROM creature_template {where} ORDER BY entry {order} LIMIT ? OFFSET ?`,
  // Every model of the creature by the same amount: the first one gets the new scale, the others keep their size next to it.
  'map.update_creature_scale': `UPDATE creature_template_model m
  JOIN (SELECT ? + 0e0 AS scale) n
  JOIN (SELECT CreatureID, DisplayScale FROM creature_template_model WHERE CreatureID = ? ORDER BY Idx LIMIT 1) f ON f.CreatureID = m.CreatureID
  SET m.DisplayScale = IF(m.DisplayScale > 0, m.DisplayScale, 1) * n.scale / IF(f.DisplayScale > 0, f.DisplayScale, 1)`,
  // AzerothCore has no table of holiday dates: its events use game_event and Holidays.dbc.
  'map.holiday_dates': 'SELECT 0 AS id, 0 AS date_id, 0 AS date_value, 0 AS holiday_duration FROM DUAL WHERE FALSE',
  // A spawn is in an event directly (game_event_creature) or through a pool the event runs (game_event_pool).
  'map.creature_events': `SELECT e.guid, e.eventEntry FROM game_event_creature e JOIN creature c ON c.guid = e.guid WHERE c.map = ?
  UNION SELECT c.guid, p.eventEntry FROM creature c JOIN pool_creature m ON m.guid = c.guid
  JOIN game_event_pool p ON p.pool_entry = m.pool_entry WHERE c.map = ?`,
  'map.gameobject_events': `SELECT e.guid, e.eventEntry FROM game_event_gameobject e JOIN gameobject g ON g.guid = e.guid WHERE g.map = ?
  UNION SELECT g.guid, p.eventEntry FROM gameobject g JOIN pool_gameobject m ON m.guid = g.guid
  JOIN game_event_pool p ON p.pool_entry = m.pool_entry WHERE g.map = ?`,
  'map.save_smooth_waypoints':
    'INSERT INTO waypoint_data (id, point, position_x, position_y, position_z, orientation, delay, move_type, action, action_chance, velocity, smoothTransition) VALUES ?',
  'map.waypoint_rows':
    'SELECT point, position_x, position_y, position_z, orientation, delay, move_type, action, action_chance, velocity, smoothTransition FROM waypoint_data WHERE id = ? ORDER BY point',
  'map.waypoint_points': `SELECT id, point, position_x, position_y, position_z, orientation, move_type, delay, action, action_chance, velocity, smoothTransition
  FROM waypoint_data WHERE id IN (?) ORDER BY id, point`,
  'map.waypoint_scripts': `SELECT s.id, s.delay, s.command, s.datalong, s.datalong2, t.MaleText AS Text, t.FemaleText AS Text1
  FROM waypoint_scripts s LEFT JOIN broadcast_text t ON s.command = 0 AND t.ID = s.dataint ORDER BY s.id, s.delay`,
  'npc_text.broadcast_texts':
    'SELECT ID, MaleText AS Text, FemaleText AS Text1, LanguageID FROM broadcast_text WHERE ID IN (?)',
  'npc_text.list': `SELECT t.ID AS entry,
  LEFT(COALESCE(NULLIF(t.text0_0, ''), NULLIF(t.text0_1, ''), NULLIF(b.MaleText, ''), b.FemaleText, ''), 160) AS name,
  COALESCE(g.n, 0) AS menus
  FROM npc_text t
  LEFT JOIN broadcast_text b ON b.ID = t.BroadcastTextID0
  LEFT JOIN (SELECT TextID, COUNT(*) AS n FROM gossip_menu GROUP BY TextID) g ON g.TextID = t.ID
  ORDER BY t.ID`
} as const satisfies Record<string, string>
