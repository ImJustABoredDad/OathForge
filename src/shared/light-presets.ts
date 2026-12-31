/**
 * The Lights tool's presets: the client's own zone lighting, whose sun, sky, fog and water colours were tuned together
 * over the whole day. Each is a Light.dbc record, read from the client's files when the tool opens; one the client
 * hasn't got is left out.
 */

export type LightPresetGroup = 'day' | 'dark' | 'colour' | 'worlds'

export interface LightPresetInfo {
  /** Light.dbc id. */
  light: number
  group: LightPresetGroup
  name: string
  /** Where the light is from, or how it looks. */
  about: string
}

const presets = (group: LightPresetGroup, list: [light: number, name: string, about: string][]): LightPresetInfo[] =>
  list.map(([light, name, about]) => ({ light, group, name, about }))

export const LIGHT_PRESETS: readonly LightPresetInfo[] = [
  ...presets('day', [
    [193, 'Barrens', 'Clear blue sky, warm sun'],
    [201, 'Mulgore', 'Bright plains'],
    [9, 'Stranglethorn', 'Hazy green jungle'],
    [16, 'Dun Morogh', 'Crisp snow light'],
    [12, 'Arathi', 'Soft grey highlands'],
    [8, 'Westfall', 'Golden fields'],
    [217, 'Feralas', 'Deep green forest'],
    [238, 'Azshara', 'Autumn coast'],
    [195, 'Tanaris', 'Dusty desert'],
    [467, 'Eversong', 'Golden spring haze'],
    [418, 'Nagrand', 'Pink and orange sky'],
    [1688, 'Sholazar', 'Northern jungle']
  ]),
  ...presets('dark', [
    [2, 'Duskwood', 'Cold blue gloom'],
    [27, 'Tirisfal', 'Murky green and purple'],
    [28, 'Silverpine', 'Damp and grey-green'],
    [13, 'Hillsbrad', 'Dark green haze'],
    [42, 'Plaguelands', 'Sick orange haze'],
    [214, 'Felwood', 'Poisoned green'],
    [5, 'Deadwind Pass', 'Bleak grey-blue'],
    [246, 'Desolace', 'Dead grey-brown'],
    [3, 'Sorrows', 'Thick brown swamp (Swamp of Sorrows)'],
    [1786, 'Fleshwerks', 'Scourge green'],
    [1813, 'Icecrown', 'Frozen blue'],
    [40, 'Forlorn Rowe', 'Deep violet night']
  ]),
  ...presets('colour', [
    [196, 'Teal', 'Moonglade'],
    [1901, 'Cyan', 'Hrothgar’s Landing'],
    [209, 'Blue', 'Ashenvale'],
    [1730, 'Indigo', 'Coldarra, with its sky'],
    [1846, 'Purple', 'Gjalerbron, Howling Fjord'],
    [259, 'Violet', 'Winterspring'],
    [218, 'Green', 'Demon Fall Canyon'],
    [249, 'Rust', 'Silithus'],
    [72, 'Orange', 'The Cauldron, Searing Gorge'],
    [204, 'Red', 'Durotar'],
    [1859, 'Amber', 'The Avalanche, Sholazar Basin'],
    [197, 'Grey', 'Darkshore']
  ]),
  ...presets('worlds', [
    [377, 'Hellfire', 'Broken Outland sky'],
    [512, 'Zangarmarsh', 'Glowing blue marsh'],
    [570, 'Terokkar', 'Pale green forest'],
    [455, 'Blade’s Edge', 'Pale gold haze'],
    [519, 'Shadowmoon', 'Fel green'],
    [502, 'Netherstorm', 'Purple nether'],
    [1802, 'Crystalsong', 'Pink crystal forest'],
    [1631, 'Zul’Drak', 'Dusty blue ruins'],
    [1777, 'Storm Peaks', 'Bright, cold and high'],
    [1435, 'Ember Clutch', 'Burning orange'],
    [2538, 'Ruby Sanctum', 'Red dragon sky'],
    [1826, 'Starry', 'Azjol-Nerub’s night sky']
  ])
]
