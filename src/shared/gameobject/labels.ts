import { GO_TYPE } from './enums'

/** A game object type's name ("Chest", "Door"…), for lists, tooltips and the Data tab. */
export const typeLabel = (type: unknown): string =>
  GO_TYPE.find((t) => t.value === type)?.label ?? `Type ${String(type)}`
