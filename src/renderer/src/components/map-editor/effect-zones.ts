/**
 * Where the original maps grow each ground effect: counted over every tile of the 3.3.5 client's four continents (the zone
 * of each cell an effect grows in). The number is the lowest id of the rows that scatter the same (GroundEffect.id);
 * a zone counts from a twentieth of what grows of it. A third of the effects are on none of these maps: their
 * models' family says where they were made for (FAMILIES).
 */
const ZONES: Record<string, { most: number[]; also?: number[] }> = {
  'Alterac Mountains': { most: [2307], also: [339, 370, 1744] },
  'Arathi Highlands': { most: [382, 389, 391, 1779] },
  Ashenvale: { most: [1908, 2520, 3638, 6378, 6389] },
  Azshara: { most: [3440, 3444, 3445, 3451, 6384, 6385] },
  'Azuremyst Isle': { most: [22923, 22924, 22925, 22929, 23251, 23257, 23344, 23526, 23606] },
  Badlands: { most: [447, 458, 459, 707] },
  "Blade's Edge Mountains": { most: [22862, 22869, 22871, 24191, 26694, 27322] },
  'Blasted Lands': { most: [918, 923, 925, 926, 2110, 2114] },
  'Bloodmyst Isle': {
    most: [22931, 22932, 22935, 23506, 23507, 23508, 23509, 23936, 24111, 24192, 24290, 24470],
    also: [22923]
  },
  'Borean Tundra': { most: [31240, 31241, 31244, 31690, 32270, 33316, 33757, 34658] },
  'Burning Steppes': { most: [453] },
  'Crystalsong Forest': { most: [37136, 37361, 39591, 39958, 39959] },
  Darkshore: { most: [3189, 3191, 3192, 3196] },
  'Deadwind Pass': { most: [541, 598, 599, 605] },
  Desolace: { most: [3033, 3035, 7241, 9015, 9186, 9187, 9578] },
  Dragonblight: { most: [33065, 33066, 33178, 33315, 34175, 36240, 41128] },
  'Dun Morogh': { most: [944, 948, 3751] },
  Durotar: { most: [1972, 2740, 4343], also: [577] },
  Duskwood: { most: [525, 580, 582, 1906], also: [996] },
  'Dustwallow Marsh': { most: [1075, 1077, 1078, 1080, 1131, 3558, 3680] },
  'Eastern Plaguelands': { most: [1741, 1963, 1966, 2103, 5678, 40199], also: [1483] },
  'Elwynn Forest': { most: [465, 512, 757, 758, 760, 761, 880, 883] },
  'Eversong Woods': { most: [21687, 21742, 22233, 22239], also: [22268, 22269] },
  Felwood: { most: [2643, 2653] },
  Feralas: { most: [2612, 2614, 2615, 4840, 4841] },
  'GM Island': { most: [], also: [22239, 22268] },
  Ghostlands: { most: [22234, 22241, 22268, 22269, 22272] },
  'Grizzly Hills': { most: [32730, 32731, 32732, 32733, 32734, 36417, 36418, 36419] },
  'Hellfire Peninsula': { most: [22375] },
  'Hillsbrad Foothills': { most: [339, 370, 1744] },
  'Howling Fjord': { most: [31030, 31031, 31042, 31237, 31837, 31838, 31889] },
  Hyjal: { most: [4344, 4346, 4348] },
  Icecrown: { most: [37022] },
  "Isle of Quel'Danas": { most: [34157, 34158, 34165] },
  'Loch Modan': { most: [430, 433, 1098, 1136, 1369, 1604, 4124, 4137] },
  Moonglade: { most: [], also: [1908, 2520] },
  Mulgore: { most: [1772, 1775, 1841, 1845, 1861, 1863] },
  Nagrand: { most: [22767, 22768, 22771, 23590, 23807] },
  Netherstorm: { most: [25976, 25977, 26150, 28041, 28042] },
  'Redridge Mountains': {
    most: [532, 856, 906, 1223, 3515, 3517, 3526, 3527, 3528, 3530, 3531, 3542, 3543, 3547, 3549, 3551]
  },
  'Searing Gorge': { most: [], also: [453] },
  'Shadowmoon Valley': { most: [25403] },
  'Shattrath City': { most: [26114] },
  'Sholazar Basin': { most: [34583, 34644, 34939, 34966] },
  'Silverpine Forest': { most: [1374, 1377, 1381] },
  'Stonetalon Mountains': { most: [3080, 3083, 3126, 3832, 3841, 3900, 3902, 3903, 3906, 4379, 4380] },
  'Stranglethorn Vale': { most: [569, 577, 587, 593, 671, 672, 820, 1244, 1277, 4687, 4688, 4690, 4691] },
  'Swamp of Sorrows': { most: [552, 560, 700, 937, 939, 940, 941] },
  Teldrassil: { most: [1471], also: [1908] },
  'Terokkar Forest': { most: [22792, 22795, 22796, 22797, 22798, 22857, 22858, 23367] },
  'The Barrens': { most: [647, 648, 1936, 5520, 5521, 5578] },
  'The Exodar': { most: [], also: [23606] },
  'The Frozen Sea': { most: [39894, 41124] },
  'The Great Sea': { most: [1804, 4114, 4115] },
  'The Hinterlands': { most: [365, 366, 374] },
  'Thousand Needles': { most: [3011, 3014] },
  'Tirisfal Glades': { most: [1143, 1144, 1148, 1372, 1481, 1708] },
  "Un'Goro Crater": { most: [3567, 4052, 4055, 4067, 4077], also: [2612, 2614, 2615] },
  'Western Plaguelands': { most: [1483], also: [1481] },
  Westfall: { most: [472, 474, 476, 477, 478, 479, 482, 494, 495, 496, 497, 503, 810, 878, 996] },
  Wetlands: { most: [403, 407, 1761, 1762] },
  Winterspring: { most: [4436] },
  Zangarmarsh: { most: [22837, 22849, 23354, 23356, 23505, 24731, 25348, 25350] },
  "Zul'Drak": { most: [36946, 36947, 36948, 36950] }
}

/** The start of the detail models' names, for the zones they are named after (each checked against the count above). */
const FAMILIES: Record<string, string> = {
  apk: 'Feralas',
  arh: 'Arathi Highlands',
  atc: 'Alterac Mountains',
  azh: 'Azshara',
  bad: 'Badlands',
  bar: 'The Barrens',
  bla: 'Blasted Lands',
  bmy: 'Bloodmyst Isle',
  bor: 'Borean Tundra',
  bst: 'Burning Steppes',
  drk: 'Darkshore',
  dsk: 'Duskwood',
  dsl: 'Desolace',
  dun: 'Dun Morogh',
  dur: 'Durotar',
  dwm: 'Dustwallow Marsh',
  dwp: 'Deadwind Pass',
  elw: 'Elwynn Forest',
  epl: 'Eastern Plaguelands',
  fel: 'Felwood',
  gst: 'Ghostlands',
  hyj: 'Hyjal',
  lch: 'Loch Modan',
  mul: 'Mulgore',
  nag: 'Nagrand',
  net: 'Netherstorm',
  red: 'Redridge Mountains',
  sho: 'Sholazar Basin',
  siv: 'Silverpine Forest',
  smy: 'Azuremyst Isle',
  sos: 'Swamp of Sorrows',
  stl: 'Stranglethorn Vale',
  stm: 'Stonetalon Mountains',
  tif: 'Tirisfal Glades',
  tkr: 'Terokkar Forest',
  unw: 'Zangarmarsh',
  wes: 'Westfall',
  wet: 'Wetlands'
}

const byEffect = new Map<number, string[]>()
for (const [zone, { most }] of Object.entries(ZONES)) for (const id of most) byEffect.set(id, [zone])
for (const [zone, { also }] of Object.entries(ZONES)) for (const id of also ?? []) byEffect.get(id)?.push(zone)

/** The zones an effect is from, the one it grows most in first; empty when nothing says so. */
export function zonesOf(effect: { id: number; doodads: { path: string }[] }): string[] {
  const counted = byEffect.get(effect.id)
  if (counted) return counted
  const file = effect.doodads[0]?.path.split(/[\\/]/).pop() ?? ''
  const family = FAMILIES[file.slice(0, 3).toLowerCase()]
  return family ? [family] : []
}
