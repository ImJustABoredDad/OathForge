/**
 * npc_text, column by column: the texts shown at the top of a gossip window (gossip_menu.TextID).
 * Matches the TrinityCore 3.3.5 world database and ObjectMgr::LoadGossipText.
 */
import { LANGUAGE } from '../languages'
import type { FieldDef, Row, TableDef } from '../schema'

/** Text options per row (text0_* … text7_*). The client picks one by probability. */
export const NPC_TEXT_OPTIONS = 8
/** Emotes per option (Emote<i>_0 … Emote<i>_2). */
export const NPC_TEXT_EMOTES = 3

/** The columns of option i, in table order. */
export function optionColumns(i: number): string[] {
  const emotes = Array.from({ length: NPC_TEXT_EMOTES }, (_, j) => [`EmoteDelay${i}_${j}`, `Emote${i}_${j}`]).flat()
  return [`text${i}_0`, `text${i}_1`, `BroadcastTextID${i}`, `lang${i}`, `Probability${i}`, ...emotes]
}

function optionFields(i: number): FieldDef[] {
  const emotes: FieldDef[] = []
  for (let j = 0; j < NPC_TEXT_EMOTES; j++) {
    emotes.push(
      {
        column: `EmoteDelay${i}_${j}`,
        label: `Delay ${j + 1}`,
        type: 'u16',
        default: 0,
        hint: 'Milliseconds before this emote is played'
      },
      {
        column: `Emote${i}_${j}`,
        label: `Emote ${j + 1}`,
        type: 'u16',
        default: 0,
        control: { kind: 'ref', lookup: 'emote' },
        hint: 'Emotes.dbc id the NPC plays with the text; the three play in order'
      }
    )
  }
  return [
    {
      column: `text${i}_0`,
      label: 'Text (male)',
      type: 'text',
      default: null,
      nullable: true,
      maxLength: 4294967295,
      control: { kind: 'text', multiline: true },
      hint: 'Shown when the NPC is male. When one of the two texts is empty, the other is used. $B = line break, $N = player name, $C = class, $R = race.'
    },
    {
      column: `text${i}_1`,
      label: 'Text (female)',
      type: 'text',
      default: null,
      nullable: true,
      maxLength: 4294967295,
      control: { kind: 'text', multiline: true },
      hint: 'Shown when the NPC is female. When one of the two texts is empty, the other is used.'
    },
    {
      column: `BroadcastTextID${i}`,
      label: 'Broadcast text',
      type: 'i32',
      default: 0,
      control: { kind: 'ref', lookup: 'broadcastText' },
      hint: 'broadcast_text.ID. When set, the client gets the broadcast text (and its translations) instead of these texts, and the server logs an error at startup if they differ.'
    },
    {
      column: `lang${i}`,
      label: 'Language',
      type: 'u8',
      default: 0,
      control: { kind: 'select', options: LANGUAGE }
    },
    {
      column: `Probability${i}`,
      label: 'Probability',
      type: 'float',
      default: 0,
      hint: 'Chance the client shows this option instead of the others (1 = always, 0.5 = half the time). The wiki says the options of a row should add up to 1.'
    },
    ...emotes
  ]
}

export const npcText: TableDef = {
  name: 'npc_text',
  key: ['ID'],
  fields: [
    { column: 'ID', label: 'ID', type: 'u32', default: 0, readonly: true, hint: 'Used by gossip_menu.TextID' },
    ...Array.from({ length: NPC_TEXT_OPTIONS }, (_, i) => optionFields(i)).flat(),
    {
      column: 'VerifiedBuild',
      label: 'Verified build',
      type: 'i32',
      default: null,
      nullable: true,
      hint: 'TrinityDB marker: 0 = not parsed, >0 = parsed from that client build, -1 = placeholder, negative build = parsed then edited by hand'
    }
  ]
}

/** npc_text has one row per record; `template` keeps the shape the record editor expects. */
export interface NpcTextRecord {
  template: Row
}

export interface NpcTextListItem {
  entry: number
  /** The first text of the row (or its broadcast text), for the list. */
  name: string
  /** How many gossip_menu rows show it. */
  menus: number
}

export interface NpcTextUsage {
  /** gossip_menu MenuIDs that show this text. */
  menus: number[]
}

/** broadcast_text's texts, to compare with the row's (the server logs an error when they differ). */
export interface BroadcastTextInfo {
  id: number
  text: string
  text1: string
  language: number
}
