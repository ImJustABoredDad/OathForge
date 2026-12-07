// The part of a new "extend a tool" plugin that's about the chosen page, one section per page
// id. templates.ts puts the chosen section into extend.js ({{example}}); this file is never run.

// @@ items
// The record: { template } — the item_template row (columns as in src/shared/item/tables.ts).

// A button in the editor's header: changes the open item; Save writes it.
core.editors.addButton(PAGE, {
  label: 'Sell for ¼',
  icon: 'coins',
  title: 'Set the vendor sell price to a quarter of the buy price',
  onClick: (editor) =>
    editor.update((item) => (item.template.SellPrice = Math.floor(toNumber(item.template.BuyPrice) / 4)))
})

// A check, run after every change: a text is a warning, { level: 'error' } blocks Save.
core.editors.addValidator(PAGE, (item) => {
  if (toNumber(item.template.SellPrice) > toNumber(item.template.BuyPrice))
    return 'Sells for more than it costs: buying and selling it makes money.'
})

// Runs before Save: change the record, or throw to stop the save with a message.
core.editors.onBeforeSave(PAGE, (item) => {
  item.template.name = toText(item.template.name).trim()
})

// @@ creatures
// The record: { template, addon, equipment, spells, resistances, … } (src/shared/creature/tables.ts).

// A button in the editor's header: changes the open creature; Save writes it.
core.editors.addButton(PAGE, {
  label: 'Level +1',
  icon: 'arrow-up',
  title: 'Raise the minimum and maximum level by one',
  onClick: (editor) =>
    editor.update((creature) => {
      creature.template.minlevel = toNumber(creature.template.minlevel) + 1
      creature.template.maxlevel = toNumber(creature.template.maxlevel) + 1
    })
})

// A check, run after every change: a text is a warning, { level: 'error' } blocks Save.
core.editors.addValidator(PAGE, (creature) => {
  if (toNumber(creature.template.minlevel) > toNumber(creature.template.maxlevel))
    return { level: 'error', message: 'The minimum level is above the maximum level.' }
})

// Runs before Save: change the record, or throw to stop the save with a message.
core.editors.onBeforeSave(PAGE, (creature) => {
  creature.template.name = toText(creature.template.name).trim()
})

// @@ gameobjects
// The record: { template, addon, questStarts, questEnds } (src/shared/gameobject/tables.ts).

// A button in the editor's header: changes the open game object; Save writes it.
core.editors.addButton(PAGE, {
  label: 'Size ×2',
  icon: 'arrow-up',
  title: 'Double the model scale',
  onClick: (editor) => editor.update((object) => (object.template.size = toNumber(object.template.size) * 2))
})

// A check, run after every change: a text is a warning, { level: 'error' } blocks Save.
core.editors.addValidator(PAGE, (object) => {
  if (toNumber(object.template.size) <= 0)
    return { level: 'error', message: 'The size must be above 0, or it is invisible.' }
  if (toNumber(object.template.size) > 10) return 'Bigger than 10 times its model: is that on purpose?'
})

// Runs before Save: change the record, or throw to stop the save with a message.
core.editors.onBeforeSave(PAGE, (object) => {
  object.template.name = toText(object.template.name).trim()
})

// @@ quests
// The record: { template, addon, details, requestItems, offerReward, … starters and enders }
// (src/shared/quest/tables.ts).

// A button in the editor's header: changes the open quest; Save writes it.
core.editors.addButton(PAGE, {
  label: 'Money ×2',
  icon: 'coins',
  title: 'Double the money reward',
  onClick: (editor) => editor.update((quest) => (quest.template.RewardMoney = toNumber(quest.template.RewardMoney) * 2))
})

// A check, run after every change: a text is a warning, { level: 'error' } blocks Save.
core.editors.addValidator(PAGE, (quest) => {
  const level = toNumber(quest.template.QuestLevel)
  if (level > 0 && toNumber(quest.template.MinLevel) > level) return 'Players can only take it above its own level.'
})

// Runs before Save: change the record, or throw to stop the save with a message.
core.editors.onBeforeSave(PAGE, (quest) => {
  quest.template.LogTitle = toText(quest.template.LogTitle).trim()
})

// @@ loot
// The record: { entry, name, users, rows } — rows of the open loot table (src/shared/loot/tables.ts).

// A button in the editor's header: changes the open loot; Save writes it.
core.editors.addButton(PAGE, {
  label: 'Sort by chance',
  icon: 'list',
  title: 'Put the likeliest drops first',
  onClick: (editor) => editor.update((loot) => loot.rows.sort((a, b) => toNumber(b.Chance) - toNumber(a.Chance)))
})

// A check, run after every change: a text is a warning, { level: 'error' } blocks Save.
core.editors.addValidator(PAGE, (loot) => {
  const free = loot.rows.filter(
    (r) => toNumber(r.GroupId) === 0 && toNumber(r.Reference) === 0 && toNumber(r.Chance) >= 100
  )
  if (free.length > 5) return `${free.length} items always drop: is that much loot on purpose?`
})

// Runs before Save: change the record, or throw to stop the save with a message.
core.editors.onBeforeSave(PAGE, (loot) => {
  for (const row of loot.rows) if (toNumber(row.MaxCount) < toNumber(row.MinCount)) row.MaxCount = row.MinCount
})

// @@ titles
// The record: { template } — the chartitles row: male_enus, female_enus, translations… (src/shared/title/tables.ts).

// A button in the editor's header: changes the open title; Save writes it.
core.editors.addButton(PAGE, {
  label: 'Female = male',
  icon: 'copy',
  title: 'Use the male English title for women too',
  onClick: (editor) => editor.update((title) => (title.template.female_enus = title.template.male_enus))
})

// A check, run after every change: a text is a warning, { level: 'error' } blocks Save.
core.editors.addValidator(PAGE, (title) => {
  if (!toText(title.template.male_enus).includes('%s')) return "The title has no %s: the player's name won't show."
})

// Runs before Save: change the record, or throw to stop the save with a message.
core.editors.onBeforeSave(PAGE, (title) => {
  if (!toText(title.template.female_enus).trim()) title.template.female_enus = title.template.male_enus
})

// @@ other
// Noteworthy → NPC Text. The record: { template } — the npc_text row: text0_0 (male),
// text0_1 (female), … up to text7_1 (src/shared/npc-text/tables.ts).

// A button in the editor's header: changes the open text; Save writes it.
core.editors.addButton(PAGE, {
  label: 'Female = male',
  icon: 'copy',
  title: 'Use the first male text for women too',
  onClick: (editor) => editor.update((text) => (text.template.text0_1 = text.template.text0_0))
})

// A check, run after every change: a text is a warning, { level: 'error' } blocks Save.
core.editors.addValidator(PAGE, (text) => {
  if (!toText(text.template.text0_0).trim() && !toText(text.template.text0_1).trim())
    return 'The first option has no text.'
})

// Runs before Save: change the record, or throw to stop the save with a message.
core.editors.onBeforeSave(PAGE, (text) => {
  text.template.text0_0 = toText(text.template.text0_0).trim()
})
