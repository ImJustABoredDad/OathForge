/** The links the website opens Oath Forge with: "oathforge://install/<plugin id>" asks to install a plugin. */
export const LINK_PROTOCOL = 'oathforge'

/** Whether the app was started with this by a link, a good one or not. */
export const isAppLink = (arg: string): boolean => arg.toLowerCase().startsWith(`${LINK_PROTOCOL}:`)

/** The plugin an install link names, or null. Any website can open one: whatever isn't exactly that is no link. */
export function linkedPlugin(text: string): string | null {
  return /^oathforge:\/\/install\/([a-z0-9][a-z0-9-]{0,62})\/?$/i.exec(text)?.[1]?.toLowerCase() ?? null
}
