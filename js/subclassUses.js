/**
 * Subclass features with limited uses, for js/classUses.js. A subclass is found by `match` in
 * the Class box, near its class's name ("Fighter (Battle Master) 5", "Oath of Vengeance Paladin").
 *
 * The 2024 Player's Handbook subclasses, plus the common 2014 ones (Player's Handbook,
 * Xanathar's, Tasha's). Where a feature changed in 2024, the 2024 version is used. Subclasses
 * whose features have no limited uses of their own (they spend Rage, Bardic Inspiration, Channel
 * Divinity, Wild Shape, Focus or Sorcery Points) aren't listed.
 *
 * Each feature is written like the class features: id, name, level, uses(level, stats), tip,
 * desc, and short / regainOne / pool / unit / spell.
 */
const num = (value, fallback = 0) => {let n = parseInt(String(value ?? "").replace("+", "")); return Number.isFinite(n) ? n : fallback;};
const mod = (ability) => (lv, s) => Math.max(1, num(s[ability])); //An ability modifier, at least 1
const prof = (lv, s) => num(s["proficiency"], 2 + Math.floor((num(s["lv"], lv) - 1) / 4)); //Proficiency bonus
const once = () => 1;
const psionicDice = (lv) => lv < 5 ? 4 : lv < 9 ? 6 : lv < 13 ? 8 : lv < 17 ? 10 : 12;

const LONG = "You regain all expended uses when you finish a Long Rest.";
const SHORT = "You regain all expended uses when you finish a Short or Long Rest.";
const ONCE = "Once you use this feature, you can't use it again until you finish a Long Rest.";
const ONCE_SHORT = "Once you use this feature, you can't use it again until you finish a Short or Long Rest.";

/** A once-per-long-rest feature (the most common kind). */
const capstone = (id, name, level, text, extra = {}) => ({id, name, level, uses: once, tip: `${name}: ${text.split(". ")[0].replace(/\.$/, "")}. Once per long rest.`, desc: `${text}\n\n${ONCE}`, ...extra});

export const SUBCLASSES = {
    Artificer: [
        {id: "alchemist", name: "Alchemist", match: /alchemist/i, features: [
            {id: "elixir", name: "Experimental Elixir", level: 3, uses: (lv) => lv < 6 ? 1 : lv < 15 ? 2 : 3,
                tip: "Experimental Elixir: make free elixirs after a long rest (1, 2 at level 6, 3 at level 15).",
                desc: `When you finish a Long Rest, you can magically produce an experimental elixir in an empty flask you touch (roll for its effect). You make one (two at level 6, three at level 15). You can make more by expending a spell slot of level 1 or higher.\n\n${LONG}`}]},
        {id: "artillerist", name: "Artillerist", match: /artillerist/i, features: [
            capstone("cannon", "Eldritch Cannon", 3, "As a Magic action you create an Eldritch Cannon (flamethrower, force ballista or protector) in an empty space within 5 feet. You can make another by expending a spell slot of level 1 or higher.")]}
    ],
    Barbarian: [
        {id: "berserker", name: "Berserker", match: /berserker/i, features: [
            capstone("presence", "Intimidating Presence", 10, "As a Bonus Action, you strike terror: each creature of your choice in a 30-foot Emanation must make a Wisdom save or be Frightened of you for 1 minute. You can also restore this use by expending a use of Rage.")]},
        {id: "zealot", name: "Zealot", match: /zealot/i, features: [
            {id: "warriorGods", name: "Warrior of the Gods", level: 3, uses: (lv) => lv < 6 ? 4 : lv < 12 ? 5 : lv < 17 ? 6 : 7,
                tip: "Warrior of the Gods: a pool of d12s; as a Bonus Action, roll any number of them and heal that much. Refilled on a long rest.",
                desc: `You have a pool of d12s (four, five at level 6, six at level 12, seven at level 17). As a Bonus Action, you can spend dice from the pool, roll them, and regain Hit Points equal to the total.\n\nThe pool is refilled when you finish a Long Rest.`},
            capstone("zealousPresence", "Zealous Presence", 10, "As a Bonus Action, you unleash a battle cry: up to ten creatures of your choice within 60 feet gain Advantage on attack rolls and saving throws until the start of your next turn. You can also restore this use by expending a use of Rage.")]},
        {id: "ancestral", name: "Ancestral Guardian", match: /ancestral/i, features: [
            {id: "consult", name: "Consult the Spirits", level: 10, uses: once, short: true,
                tip: "Consult the Spirits: cast Augury or Clairvoyance without a slot. Back on a short or long rest.",
                desc: `You can cast Augury or Clairvoyance without a spell slot or material components, as your ancestral spirits advise you.\n\n${ONCE_SHORT}`}]},
        {id: "wildMagic", name: "Wild Magic", match: /wild\s*magic/i, features: [
            {id: "awareness", name: "Magic Awareness", level: 3, uses: prof,
                tip: "Magic Awareness: sense spells and magic items within 60 feet. Uses equal to your proficiency bonus, back on a long rest.",
                desc: `As an action, you open your awareness to magic: until the end of your next turn, you know the location of any spell or magic item within 60 feet that isn't behind total cover, and its school of magic.\n\nYou can use this feature a number of times equal to your proficiency bonus. ${LONG}`},
            {id: "bolstering", name: "Bolstering Magic", level: 6, uses: prof,
                tip: "Bolstering Magic: add 1d3 to attacks and checks, or restore a spell slot, for a creature you touch. Uses equal to your proficiency bonus.",
                desc: `As an action, you touch a creature (which can be you): for 10 minutes it can add 1d3 to attack rolls and ability checks, or it regains an expended spell slot of a level you roll on 1d3.\n\nYou can use this feature a number of times equal to your proficiency bonus. ${LONG}`}]}
    ],
    Bard: [
        {id: "glamour", name: "Glamour", match: /glamou?r/i, features: [
            capstone("beguiling", "Beguiling Magic", 3, "Right after you cast an Enchantment or Illusion spell with a slot, you can make a creature within 60 feet make a Wisdom save or be Charmed or Frightened by you for 1 minute. You can also restore this use by expending a Bardic Inspiration die."),
            capstone("mantle", "Mantle of Majesty", 6, "As a Bonus Action, you cast Command without a slot, and for 1 minute you can cast it as a Bonus Action each turn without a slot. You can also restore this use by expending a level 3 or higher spell slot."),
            {id: "unbreakable", name: "Unbreakable Majesty", level: 14, uses: once, short: true,
                tip: "Unbreakable Majesty: when a creature first hits you on a turn, it must make a Charisma save or miss instead. Back on a short or long rest.",
                desc: `As a Bonus Action, you take on a majestic presence for 1 minute. The first time each turn a creature hits you with an attack, it must succeed on a Charisma save or the attack misses instead.\n\n${ONCE_SHORT}`}]},
        {id: "creation", name: "Creation", match: /creation/i, features: [
            capstone("performance", "Performance of Creation", 6, "As an action, you create one nonmagical item of your choice in an unoccupied space within 10 feet, worth no more than 20 × your Bard level in GP. You can also do it again by expending a level 2 or higher spell slot.")]},
        {id: "whispers", name: "Whispers", match: /whispers/i, features: [
            capstone("shadowLore", "Shadow Lore", 14, "As an action, you whisper to a creature within 30 feet: it must make a Wisdom save or be charmed by you for 8 hours, believing you know its deepest secret.")]}
    ],
    Cleric: [
        {id: "light", name: "Light", match: /\blight\b/i, features: [
            {id: "wardingFlare", name: "Warding Flare", level: 1, uses: mod("Wisdom"), short: (lv) => lv >= 6,
                tip: "Warding Flare: a Reaction to give an attacker you can see Disadvantage. Uses equal to your Wisdom modifier; back on a long rest (short rest too from level 6).",
                desc: `When a creature you can see within 30 feet attacks you or another creature, you can take a Reaction to impose Disadvantage on the attack roll, causing light to flare.\n\nYou can use this feature a number of times equal to your Wisdom modifier (minimum of once). ${LONG} From level 6 (Improved Warding Flare) you also regain them on a Short Rest.`}]},
        {id: "war", name: "War", match: /\bwar\b(?!\s*magic)/i, features: [
            {id: "warPriest", name: "War Priest", level: 1, uses: mod("Wisdom"), short: true,
                tip: "War Priest: after you take the Attack action, make one more attack as a Bonus Action. Uses equal to your Wisdom modifier, back on a short or long rest.",
                desc: `As a Bonus Action, you can make one attack with a weapon or an Unarmed Strike.\n\nYou can use this Bonus Action a number of times equal to your Wisdom modifier (minimum of once). ${SHORT}`}]},
        {id: "tempest", name: "Tempest", match: /tempest/i, features: [
            {id: "wrath", name: "Wrath of the Storm", level: 1, uses: mod("Wisdom"),
                tip: "Wrath of the Storm: a Reaction to deal 2d8 lightning or thunder damage to a creature that hits you. Uses equal to your Wisdom modifier.",
                desc: `When a creature within 5 feet that you can see hits you with an attack, you can take a Reaction to make it make a Dexterity save: it takes 2d8 Lightning or Thunder damage (your choice) on a failure, or half as much on a success.\n\nYou can use this feature a number of times equal to your Wisdom modifier (minimum of once). ${LONG}`}]},
        {id: "grave", name: "Grave", match: /\bgrave\b/i, features: [
            {id: "eyes", name: "Eyes of the Grave", level: 1, uses: mod("Wisdom"),
                tip: "Eyes of the Grave: sense undead within 60 feet. Uses equal to your Wisdom modifier, back on a long rest.",
                desc: `As an action, you can sense the presence of any Undead within 60 feet that isn't behind total cover and isn't protected from divination magic, until the end of your next turn.\n\nYou can use this feature a number of times equal to your Wisdom modifier (minimum of once). ${LONG}`}]},
        {id: "forge", name: "Forge", match: /\bforge\b/i, features: [
            capstone("blessing", "Blessing of the Forge", 1, "At the end of a Long Rest, you can touch one nonmagical weapon or suit of armor (or a shield): until the end of your next Long Rest, it is a magic item with a +1 bonus to attack and damage rolls (or to AC).")]},
        {id: "peace", name: "Peace", match: /\bpeace\b/i, features: [
            {id: "bond", name: "Emboldening Bond", level: 1, uses: prof,
                tip: "Emboldening Bond: bond creatures so they can add 1d4 to a roll once per turn. Uses equal to your proficiency bonus.",
                desc: `As an action, you choose a number of willing creatures within 30 feet (which can include you) equal to your proficiency bonus. For 10 minutes, while within 30 feet of another bonded creature, each can roll a d4 and add it to an attack roll, ability check or saving throw, once per turn.\n\nYou can use this feature a number of times equal to your proficiency bonus. ${LONG}`}]}
    ],
    Druid: [
        {id: "land", name: "Land", match: /\bland\b/i, features: [
            capstone("recovery", "Natural Recovery", 2, "When you finish a Short Rest, you can recover expended spell slots with a combined level no higher than half your Druid level (round up), none of level 6 or higher. You can also cast one of your Circle Spells once without a slot.")]},
        {id: "stars", name: "Stars", match: /\bstars?\b/i, features: [
            {id: "starMap", name: "Guiding Bolt", spell: "Guiding Bolt", level: 2, uses: mod("Wisdom"),
                tip: "Star Map: cast Guiding Bolt without a spell slot. Uses equal to your Wisdom modifier, back on a long rest.",
                desc: `You have a star chart, which you can use as a Spellcasting Focus. While holding it, you know Guidance and Guiding Bolt, and you can cast Guiding Bolt without a spell slot.\n\nYou can do that a number of times equal to your Wisdom modifier (minimum of once). ${LONG}`},
            {id: "omen", name: "Cosmic Omen", level: 6, uses: mod("Wisdom"),
                tip: "Cosmic Omen: a Reaction to add or subtract 1d6 from a creature's D20 Test (Weal or Woe). Uses equal to your Wisdom modifier.",
                desc: `When you finish a Long Rest, you roll a die: even means Weal, odd means Woe. Whenever a creature you can see within 30 feet is about to make a D20 Test, you can take a Reaction to roll a d6 and add it to the roll (Weal) or subtract it (Woe).\n\nYou can use this Reaction a number of times equal to your Wisdom modifier (minimum of once). ${LONG}`}]},
        {id: "dreams", name: "Dreams", match: /dreams/i, features: [
            {id: "balm", name: "Balm of the Summer Court", level: 2, uses: (lv) => lv, pool: true, unit: "d6",
                tip: "Balm of the Summer Court: a pool of d6s (one per Druid level) to heal a creature as a Bonus Action. Refilled on a long rest.",
                desc: `You have a pool of fey energy: a number of d6s equal to your Druid level. As a Bonus Action, you choose a creature within 120 feet and spend up to half your Druid level in dice: it regains Hit Points equal to the total, and gains 1 Temporary Hit Point per die spent.\n\nThe pool is refilled when you finish a Long Rest.`}]}
    ],
    Fighter: [
        {id: "battleMaster", name: "Battle Master", match: /battle\s*master/i, features: [
            {id: "dice", name: "Superiority Dice", level: 3, uses: (lv) => lv < 7 ? 4 : lv < 15 ? 5 : 6, short: true,
                tip: "Superiority Dice: fuel your maneuvers. Back on a short or long rest.",
                desc: `You have four Superiority Dice (five at level 7, six at level 15), which are d8s (d10 at level 10, d12 at level 18). A die is expended when you use it on a maneuver.\n\n${SHORT}`}]},
        {id: "psiWarrior", name: "Psi Warrior", match: /psi\s*warrior|psionic\s*warrior/i, features: [
            {id: "psionicDice", name: "Psionic Energy Dice", level: 3, uses: psionicDice, regainOne: true,
                tip: "Psionic Energy Dice: fuel Protective Field, Psionic Strike and Telekinetic Movement. Regain one on a short rest, all on a long rest.",
                desc: "You have a number of Psionic Energy Dice (four, rising to twelve by level 17). You expend them on your Psi Warrior features.\n\nYou regain one expended die when you finish a Short Rest, and all of them when you finish a Long Rest."},
            capstone("bulwark", "Bulwark of Force", 7, "As a Bonus Action, you choose creatures within 30 feet (up to your Intelligence modifier, which can include you): each has Half Cover for 1 minute. You can also restore this use by expending a Psionic Energy Die."),
            capstone("tkMaster", "Telekinetic Master", 18, "You always have Telekinesis prepared and can cast it without a slot, using Intelligence. While concentrating on it, you can make one attack as a Bonus Action. You can also restore this use by expending a Psionic Energy Die.")]},
        {id: "samurai", name: "Samurai", match: /samurai/i, features: [
            {id: "spirit", name: "Fighting Spirit", level: 3, uses: () => 3,
                tip: "Fighting Spirit: a Bonus Action for Advantage on weapon attacks this turn and some Temporary HP. Three times per long rest.",
                desc: `As a Bonus Action, you give yourself Advantage on weapon attack rolls until the end of the current turn, and gain 5 Temporary Hit Points (10 at level 10, 15 at level 15).\n\nYou can use this feature three times. ${LONG}`},
            capstone("strength", "Strength before Death", 18, "When you take damage that reduces you to 0 Hit Points but doesn't kill you outright, you can use your Reaction to delay falling unconscious and immediately take an extra turn.")]},
        {id: "echoKnight", name: "Echo Knight", match: /echo\s*knight/i, features: [
            {id: "unleash", name: "Unleash Incarnation", level: 3, uses: mod("Constitution"),
                tip: "Unleash Incarnation: make one extra melee attack from your echo's position. Uses equal to your Constitution modifier.",
                desc: `Whenever you take the Attack action, you can make one additional melee attack from your echo's position.\n\nYou can use this feature a number of times equal to your Constitution modifier (minimum of once). ${LONG}`},
            {id: "martyr", name: "Shadow Martyr", level: 10, uses: once, short: true,
                tip: "Shadow Martyr: a Reaction to swap your echo in front of an attack on a creature. Back on a short or long rest.",
                desc: `As a Reaction when a creature you can see is hit by an attack, you teleport your echo into an unoccupied space within 5 feet of it, and the attack hits the echo instead.\n\n${ONCE_SHORT}`}]},
        {id: "runeKnight", name: "Rune Knight", match: /rune\s*knight/i, features: [
            {id: "giantsMight", name: "Giant's Might", level: 3, uses: prof,
                tip: "Giant's Might: a Bonus Action to grow Large for 1 minute, with Advantage on Strength checks and saves and +1d6 weapon damage once a turn. Uses equal to your proficiency bonus.",
                desc: `As a Bonus Action, you magically gain the following for 1 minute: you become Large (if there's room), you have Advantage on Strength checks and Strength saves, and once on each of your turns one weapon or unarmed attack deals an extra 1d6 damage.\n\nYou can use this feature a number of times equal to your proficiency bonus. ${LONG}`}]},
        {id: "arcaneArcher", name: "Arcane Archer", match: /arcane\s*archer/i, features: [
            {id: "arcaneShot", name: "Arcane Shot", level: 3, uses: () => 2, short: true,
                tip: "Arcane Shot: put one of your Arcane Shot options on an arrow that hits. Twice per short or long rest.",
                desc: `Once per turn when you hit with a magic arrow shot from a shortbow or longbow, you can use one of your Arcane Shot options on it.\n\nYou can use this feature twice. ${SHORT}`}]},
        {id: "cavalier", name: "Cavalier", match: /cavalier/i, features: [
            {id: "mark", name: "Unwavering Mark", level: 3, uses: mod("Strength"),
                tip: "Unwavering Mark: a Bonus Action attack with Advantage against a marked creature that attacked someone else. Uses equal to your Strength modifier.",
                desc: `If a creature you marked damages someone other than you, you can make a melee weapon attack against it as a Bonus Action on your next turn, with Advantage, dealing extra damage equal to half your Fighter level.\n\nYou can make this special attack a number of times equal to your Strength modifier (minimum of once). ${LONG}`},
            {id: "warding", name: "Warding Maneuver", level: 7, uses: mod("Constitution"),
                tip: "Warding Maneuver: a Reaction to add 1d8 to an ally's AC against an attack. Uses equal to your Constitution modifier.",
                desc: `When a creature within 5 feet of you is hit by an attack, you can take a Reaction to roll a d8 and add it to the target's AC against that attack; if it still hits, the target has Resistance to its damage.\n\nYou can use this feature a number of times equal to your Constitution modifier (minimum of once). ${LONG}`}]}
    ],
    Monk: [
        {id: "openHand", name: "Open Hand", match: /open\s*hand/i, features: [
            {id: "wholeness", name: "Wholeness of Body", level: 6, uses: mod("Wisdom"),
                tip: "Wholeness of Body: a Bonus Action to heal one roll of your Martial Arts die + Wisdom modifier. Uses equal to your Wisdom modifier.",
                desc: `As a Bonus Action, you roll your Martial Arts die and regain Hit Points equal to the number rolled plus your Wisdom modifier (minimum of 1).\n\nYou can use this feature a number of times equal to your Wisdom modifier (minimum of once). ${LONG}`}]},
        {id: "mercy", name: "Mercy", match: /mercy/i, features: [
            {id: "flurryHealing", name: "Flurry of Healing and Harm", level: 11, uses: mod("Wisdom"),
                tip: "Flurry of Healing and Harm: use Hand of Healing or Hand of Harm with Flurry of Blows without spending Focus. Uses equal to your Wisdom modifier.",
                desc: `When you use Flurry of Blows, you can replace each Unarmed Strike with a use of Hand of Healing without spending a Focus Point for it, and you can use Hand of Harm with a Flurry strike without spending a Focus Point.\n\nYou can do this a number of times equal to your Wisdom modifier (minimum of once). ${LONG}`},
            capstone("ultimateMercy", "Hand of Ultimate Mercy", 17, "As a Magic action, you touch the corpse of a creature that died within the past 24 hours and spend 5 Focus Points: it returns to life with 4d10 + your Wisdom modifier Hit Points, and its conditions are removed.")]}
    ],
    Paladin: [
        {id: "devotion", name: "Devotion", match: /devotion/i, features: [capstone("nimbus", "Holy Nimbus", 20, "As a Bonus Action, you shine with holy light for 10 minutes: Advantage on saves against Fiends and Undead, enemies starting their turn in it take radiant damage, and it's Bright Light. You can also restore this use by expending a level 5 spell slot.")]},
        {id: "glory", name: "Glory", match: /glory/i, features: [capstone("legend", "Living Legend", 20, "As a Bonus Action, you gain these benefits for 10 minutes: Advantage on Charisma checks, you can turn a missed attack into a hit once per turn, and you can reroll a failed saving throw as a Reaction. You can also restore this use by expending a level 5 spell slot.")]},
        {id: "ancients", name: "Ancients", match: /ancients/i, features: [
            capstone("sentinel", "Undying Sentinel", 15, "When you are reduced to 0 Hit Points and not killed outright, you can drop to 1 Hit Point instead and regain Hit Points equal to three times your Paladin level."),
            capstone("elder", "Elder Champion", 20, "As a Bonus Action, you take on the form of an ancient force of nature for 1 minute: you regain 10 Hit Points at the start of each turn, cast your Paladin spells as a Bonus Action, and enemies nearby have Disadvantage on saves against your spells. You can also restore this use by expending a level 5 spell slot.")]},
        {id: "vengeance", name: "Vengeance", match: /vengeance/i, features: [capstone("angel", "Avenging Angel", 20, "As a Bonus Action, you gain the benefits below for 10 minutes: a Fly Speed of 60 feet, and a menacing aura that can frighten enemies who start their turn near you. You can also restore this use by expending a level 5 spell slot.")]},
        {id: "conquest", name: "Conquest", match: /conquest/i, features: [capstone("invincible", "Invincible Conqueror", 20, "As an action, you gain these benefits for 1 minute: Resistance to all damage, an extra attack when you take the Attack action, and critical hits on a roll of 19 or 20.")]},
        {id: "watchers", name: "Watchers", match: /watchers/i, features: [capstone("bulwark", "Mortal Bulwark", 20, "As a Bonus Action, you gain these benefits for 1 minute: Truesight to 120 feet, Advantage on attacks against aberrations, celestials, elementals, fey and fiends, and you can banish a creature you hit. You can also restore this use by expending a level 5 spell slot.")]},
        {id: "crown", name: "Crown", match: /\bcrown\b/i, features: [capstone("exalted", "Exalted Champion", 20, "As an action, you gain these benefits for 1 hour: Resistance to bludgeoning, piercing and slashing damage from nonmagical weapons, and allies (and you) have Advantage on death saving throws and Wisdom saves.")]},
        {id: "oathbreaker", name: "Oathbreaker", match: /oathbreaker/i, features: [capstone("dreadLord", "Dread Lord", 20, "As an action, you surround yourself with an aura of gloom for 1 minute: dim light, frightened enemies take psychic damage, and you can make a spectral melee spell attack as a Bonus Action.")]}
    ],
    Ranger: [
        {id: "feyWanderer", name: "Fey Wanderer", match: /fey\s*wanderer/i, features: [
            {id: "misty", name: "Misty Step", spell: "Misty Step", level: 7, uses: mod("Wisdom"),
                tip: "Misty Wanderer: cast Misty Step without a spell slot. Uses equal to your Wisdom modifier, back on a long rest.",
                desc: `You can cast Misty Step without expending a spell slot, and when you do you can bring along one willing creature within 5 feet.\n\nYou can do this a number of times equal to your Wisdom modifier (minimum of once). ${LONG}`}]},
        {id: "gloomStalker", name: "Gloom Stalker", match: /gloom\s*stalker/i, features: [
            {id: "dreadful", name: "Dreadful Strike", level: 3, uses: mod("Wisdom"),
                tip: "Dreadful Strike: when you hit with a weapon, deal an extra 2d6 psychic damage. Uses equal to your Wisdom modifier.",
                desc: `When you attack a creature and hit it with a weapon, you can deal an extra 2d6 Psychic damage (2d8 at level 11). You can use this once per turn.\n\nYou can use it a number of times equal to your Wisdom modifier (minimum of once). ${LONG}`}]},
        {id: "horizon", name: "Horizon Walker", match: /horizon/i, features: [
            {id: "portal", name: "Detect Portal", level: 3, uses: once, short: true,
                tip: "Detect Portal: sense the nearest planar portal within 1 mile. Back on a short or long rest.",
                desc: `As an action, you detect the distance to and direction of the closest planar portal within 1 mile of you.\n\n${ONCE_SHORT}`}]},
        {id: "monsterSlayer", name: "Monster Slayer", match: /monster\s*slayer/i, features: [
            {id: "sense", name: "Hunter's Sense", level: 3, uses: mod("Wisdom"),
                tip: "Hunter's Sense: learn a creature's immunities, resistances and vulnerabilities. Uses equal to your Wisdom modifier.",
                desc: `As an action, you choose a creature you can see within 60 feet: you learn whether it has any damage immunities, resistances or vulnerabilities, and what they are.\n\nYou can use this feature a number of times equal to your Wisdom modifier (minimum of once). ${LONG}`}]},
        {id: "swarmkeeper", name: "Swarmkeeper", match: /swarmkeeper/i, features: [
            {id: "tide", name: "Writhing Tide", level: 7, uses: prof,
                tip: "Writhing Tide: a Bonus Action to gain a 10-foot Fly Speed and hover for 1 minute. Uses equal to your proficiency bonus.",
                desc: `As a Bonus Action, you condense your swarm under you: for 1 minute you gain a Fly Speed of 10 feet and can hover.\n\nYou can use this feature a number of times equal to your proficiency bonus. ${LONG}`}]},
        {id: "drakewarden", name: "Drakewarden", match: /drakewarden/i, features: [
            capstone("drake", "Drake Companion", 3, "As an action, you summon your drake companion in an unoccupied space within 30 feet. You can also summon it by expending a spell slot of level 1 or higher.")]}
    ],
    Rogue: [
        {id: "soulknife", name: "Soulknife", match: /soul\s*knife/i, features: [
            {id: "psionicDice", name: "Psionic Energy Dice", level: 3, uses: psionicDice, regainOne: true,
                tip: "Psionic Energy Dice: fuel Psi-Bolstered Knack, Psychic Whispers and more. Regain one on a short rest, all on a long rest.",
                desc: "You have a number of Psionic Energy Dice (four, rising to twelve by level 17). You expend them on your Soulknife features.\n\nYou regain one expended die when you finish a Short Rest, and all of them when you finish a Long Rest."},
            capstone("veil", "Psychic Veil", 13, "As a Magic action, you become Invisible for 1 hour or until you dismiss it, deal damage, or force a saving throw. You can also restore this use by expending a Psionic Energy Die."),
            capstone("rend", "Rend Mind", 17, "When you deal Sneak Attack damage with your Psychic Blades, you can force the target to make a Wisdom save or be Stunned for 1 minute. You can also restore this use by expending three Psionic Energy Dice.")]},
        {id: "phantom", name: "Phantom", match: /phantom/i, features: [
            {id: "wails", name: "Wails from the Grave", level: 3, uses: prof,
                tip: "Wails from the Grave: after Sneak Attack, deal half the Sneak Attack dice as necrotic damage to a second creature. Uses equal to your proficiency bonus.",
                desc: `Right after you deal Sneak Attack damage on your turn, you can target a second creature within 30 feet: roll half your Sneak Attack dice (round up) and deal that much Necrotic damage to it.\n\nYou can use this feature a number of times equal to your proficiency bonus. ${LONG}`},
            capstone("ghostWalk", "Ghost Walk", 13, "As a Bonus Action, you take a spectral form for 10 minutes: a 10-foot Fly Speed, hovering, attacks against you have Disadvantage, and you can move through creatures and objects. You can also restore this use by destroying a soul trinket.")]}
    ],
    Sorcerer: [
        {id: "clockwork", name: "Clockwork", match: /clockwork/i, features: [
            {id: "balance", name: "Restore Balance", level: 1, uses: mod("Charisma"),
                tip: "Restore Balance: a Reaction to cancel Advantage or Disadvantage on a roll near you. Uses equal to your Charisma modifier.",
                desc: `When a creature you can see within 60 feet is about to roll a D20 with Advantage or Disadvantage, you can take a Reaction to prevent the roll from being affected by it.\n\nYou can use this feature a number of times equal to your Charisma modifier (minimum of once). ${LONG}`},
            capstone("trance", "Trance of Order", 18, "As a Bonus Action, you enter a state of clockwork consciousness for 1 minute: attacks against you can't have Advantage, and you treat any D20 roll of 9 or lower on attacks, checks and saves as a 10. You can also restore this use by spending 5 Sorcery Points.")]},
        {id: "draconic", name: "Draconic", match: /draconic|\bdragon/i, features: [
            capstone("wings", "Dragon Wings", 14, "As a Bonus Action, you sprout draconic wings for 1 hour, gaining a Fly Speed of 60 feet. You can also restore this use by spending 3 Sorcery Points."),
            {id: "companion", name: "Summon Dragon", spell: "Summon Dragon", level: 18, uses: once,
                tip: "Dragon Companion: cast Summon Dragon once without a spell slot (no Concentration, 1 minute). Back on a long rest.",
                desc: `You can cast Summon Dragon without a Material component, and once without a spell slot; cast that way it doesn't require Concentration and lasts 1 minute.\n\n${ONCE}`}]},
        {id: "wildMagic", name: "Wild Magic", match: /wild\s*magic/i, features: [
            capstone("tides", "Tides of Chaos", 1, "You can give yourself Advantage on one D20 Test before you roll. You also regain this use if you roll on the Wild Magic Surge table.")]},
        {id: "divineSoul", name: "Divine Soul", match: /divine\s*soul/i, features: [
            {id: "favored", name: "Favored by the Gods", level: 1, uses: once, short: true,
                tip: "Favored by the Gods: add 2d4 to a failed saving throw or missed attack. Back on a short or long rest.",
                desc: `If you fail a saving throw or miss with an attack roll, you can roll 2d4 and add it to the total, possibly changing the outcome.\n\n${ONCE_SHORT}`}]},
        {id: "shadow", name: "Shadow", match: /shadow/i, features: [
            capstone("grave", "Strength of the Grave", 1, "When damage reduces you to 0 Hit Points (but not radiant damage or a critical hit), you can make a Charisma save (DC 5 + the damage taken): on a success, you drop to 1 Hit Point instead.")]}
    ],
    Warlock: [
        {id: "archfey", name: "Archfey", match: /archfey|\bfey\b/i, features: [
            {id: "steps", name: "Misty Step", spell: "Misty Step", level: 3, uses: mod("Charisma"),
                tip: "Steps of the Fey: cast Misty Step without a spell slot. Uses equal to your Charisma modifier, back on a long rest.",
                desc: `You can cast Misty Step without expending a spell slot, and when you do you can choose a Refreshing Step or Taunting Step effect.\n\nYou can do this a number of times equal to your Charisma modifier (minimum of once). ${LONG}`},
            capstone("beguiling", "Beguiling Defenses", 10, "You are immune to the Charmed condition. When a creature you can see hits you with an attack, you can take a Reaction to halve the damage and make the attacker make a Wisdom save or take psychic damage equal to the damage you took. You can also restore this use by expending a Pact Magic slot.")]},
        {id: "celestial", name: "Celestial", match: /celestial/i, features: [
            {id: "healingLight", name: "Healing Light", level: 1, uses: (lv) => 1 + lv, pool: true, unit: "d6",
                tip: "Healing Light: a pool of d6s (1 + Warlock level) to heal a creature as a Bonus Action. Refilled on a long rest.",
                desc: `You have a pool of d6s equal to 1 + your Warlock level. As a Bonus Action, you can heal a creature you can see within 60 feet by spending dice from the pool (no more than your Charisma modifier at once): roll them and it regains that many Hit Points.\n\nThe pool is refilled when you finish a Long Rest.`},
            capstone("searing", "Searing Vengeance", 14, "When you or an ally within 60 feet is about to make a death saving throw, you can let them regain half their Hit Points and stand up, and creatures near them take radiant damage and are Blinded.")]},
        {id: "fiend", name: "Fiend", match: /fiend/i, features: [
            {id: "luck", name: "Dark One's Own Luck", level: 6, uses: mod("Charisma"),
                tip: "Dark One's Own Luck: add 1d10 to an ability check or saving throw. Uses equal to your Charisma modifier (once per roll).",
                desc: `When you make an ability check or a saving throw, you can add 1d10 to your roll, after seeing the roll but before any effects occur.\n\nYou can use this feature a number of times equal to your Charisma modifier (minimum of once), but no more than once per roll. ${LONG}`},
            capstone("hurl", "Hurl Through Hell", 14, "Once per turn when you hit a creature with an attack roll, you can make it make a Charisma save: on a failure it vanishes through the lower planes until the end of your next turn, taking psychic damage. You can also restore this use by expending a Pact Magic slot.")]},
        {id: "greatOldOne", name: "Great Old One", match: /old\s*one/i, features: [
            {id: "clairvoyant", name: "Clairvoyant Combatant", level: 6, uses: once, short: true,
                tip: "Clairvoyant Combatant: with Awakened Mind, give a creature Disadvantage against you and you Advantage against it. Back on a short or long rest.",
                desc: `When you form a telepathic bond with a creature, you can force it to make a Wisdom save: on a failure, it has Disadvantage on attack rolls against you and you have Advantage on attack rolls against it for the bond's duration.\n\n${ONCE_SHORT} You can also restore it by expending a Pact Magic slot.`}]},
        {id: "hexblade", name: "Hexblade", match: /hexblade/i, features: [
            {id: "curse", name: "Hexblade's Curse", level: 1, uses: once, short: true,
                tip: "Hexblade's Curse: curse a creature for extra damage, crits on 19-20 and healing when it dies. Back on a short or long rest.",
                desc: `As a Bonus Action, you curse a creature you can see within 30 feet for 1 minute: you add your proficiency bonus to damage against it, score critical hits against it on a 19 or 20, and regain Hit Points if it dies.\n\n${ONCE_SHORT}`},
            capstone("specter", "Accursed Specter", 6, "When you slay a humanoid, you can cause its spirit to rise as a specter that serves you until the end of your next Long Rest.")]},
        {id: "genie", name: "Genie", match: /genie/i, features: [
            capstone("respite", "Bottled Respite", 1, "As an action, you can vanish into your genie's vessel for a number of hours up to twice your proficiency bonus, and leave it again as a Bonus Action."),
            capstone("wish", "Limited Wish", 14, "As an action, you ask your patron for a spell of level 6 or lower with a casting time of an action, and cast it without a slot or components. (After using it, you must finish 1d4 Long Rests before using it again.)")]},
        {id: "fathomless", name: "Fathomless", match: /fathomless/i, features: [
            {id: "tentacle", name: "Tentacle of the Deeps", level: 1, uses: prof,
                tip: "Tentacle of the Deeps: a Bonus Action to summon a spectral tentacle that strikes for cold damage. Uses equal to your proficiency bonus.",
                desc: `As a Bonus Action, you create a 10-foot tentacle within 60 feet for 1 minute. When you create it, and as a Bonus Action later, you can make a melee spell attack with it: 1d8 Cold damage and the target's speed is reduced by 10 feet.\n\nYou can use this feature a number of times equal to your proficiency bonus. ${LONG}`},
            {id: "tentacles", name: "Evard's Black Tentacles", spell: "Evard's Black Tentacles", level: 10, uses: once,
                tip: "Grasping Tentacles: cast Evard's Black Tentacles once without a spell slot. Back on a long rest.",
                desc: `You always have Evard's Black Tentacles prepared, and you can cast it once without a spell slot; when you do, you gain Temporary Hit Points and damage can't break your Concentration on it.\n\n${ONCE}`}]},
        {id: "undead", name: "Undead", match: /\bundead\b/i, features: [
            {id: "dread", name: "Form of Dread", level: 1, uses: prof,
                tip: "Form of Dread: a Bonus Action to transform for 1 minute (temp HP, can frighten on a hit). Uses equal to your proficiency bonus.",
                desc: `As a Bonus Action, you transform for 1 minute: you gain Temporary Hit Points (1d10 + your Warlock level), you're immune to the Frightened condition, and once per turn when you hit a creature you can make it make a Wisdom save or be Frightened of you.\n\nYou can use this feature a number of times equal to your proficiency bonus. ${LONG}`}]}
    ],
    Wizard: [
        {id: "abjurer", name: "Abjurer", match: /abjur/i, features: [
            {id: "ward", name: "Arcane Ward", level: 2, uses: (lv, s) => 2 * lv + num(s["Intelligence"]), pool: true, unit: "HP",
                tip: "Arcane Ward: a ward with 2 × Wizard level + Intelligence modifier HP that takes damage for you. Casting Abjuration spells restores it; full again after a long rest.",
                desc: `When you cast an Abjuration spell with a spell slot, you can create a magical ward on yourself that lasts until you finish a Long Rest. It has Hit Points equal to twice your Wizard level plus your Intelligence modifier, and takes damage for you. Casting an Abjuration spell with a slot restores Hit Points to it equal to twice the slot's level (or you can spend a slot as a Bonus Action).\n\nThe ward is full again when you finish a Long Rest.`}]},
        {id: "diviner", name: "Diviner", match: /divin/i, features: [
            {id: "portent", name: "Portent", level: 2, uses: (lv) => lv < 14 ? 2 : 3,
                tip: "Portent: after a long rest, roll two d20s (three at level 14) and replace any roll you can see with one of them.",
                desc: "When you finish a Long Rest, roll two d20s (three at level 14, Greater Portent) and record the numbers. You can replace any D20 Test made by you or a creature you can see with one of these rolls, before the roll. Each roll can be used only once.\n\nUnused rolls are lost when you finish a Long Rest."},
            {id: "thirdEye", name: "The Third Eye", level: 10, uses: once, short: true,
                tip: "The Third Eye: a Bonus Action for Darkvision, Greater Comprehension or See Invisibility. Back on a short or long rest.",
                desc: `As a Bonus Action, you gain one of these until you start a Short or Long Rest: Darkvision 120 feet, the ability to read any language, or seeing Invisible creatures within 10 feet.\n\n${ONCE_SHORT}`}]},
        {id: "evoker", name: "Evoker", match: /evoc|evoker/i, features: [
            capstone("overchannel", "Overchannel", 14, "When you cast a Wizard spell of level 1 to 5 that deals damage, it deals maximum damage. Using it again before a Long Rest costs you necrotic damage (2d12 per spell level, more each time).")]},
        {id: "illusionist", name: "Illusionist", match: /illusion/i, features: [
            {id: "illusorySelf", name: "Illusory Self", level: 10, uses: once, short: true,
                tip: "Illusory Self: a Reaction to make an attack automatically miss you. Back on a short or long rest.",
                desc: `When a creature hits you with an attack roll, you can take a Reaction to put an illusory duplicate between you and it: the attack automatically misses you.\n\n${ONCE_SHORT} You can also restore it by expending a level 2 or higher spell slot.`}]},
        {id: "transmuter", name: "Transmuter", match: /transmut/i, features: [
            {id: "shapechanger", name: "Polymorph", spell: "Polymorph", level: 10, uses: once, short: true,
                tip: "Shapechanger: cast Polymorph on yourself without a spell slot (a beast of CR 1 or lower). Back on a short or long rest.",
                desc: `You can cast Polymorph without a spell slot, targeting only yourself and turning into a beast whose challenge rating is 1 or lower.\n\n${ONCE_SHORT}`}]},
        {id: "bladesinger", name: "Bladesinger", match: /bladesing/i, features: [
            {id: "bladesong", name: "Bladesong", level: 2, uses: prof,
                tip: "Bladesong: a Bonus Action for 1 minute of +Int to AC, faster speed and better Concentration. Uses equal to your proficiency bonus.",
                desc: `As a Bonus Action, you start the Bladesong for 1 minute: you add your Intelligence modifier to your AC and Concentration saves, your speed goes up by 10 feet, and you have Advantage on Dexterity (Acrobatics) checks.\n\nYou can use this feature a number of times equal to your proficiency bonus. ${LONG}`}]},
        {id: "chronurgist", name: "Chronurgy", match: /chronurg/i, features: [
            {id: "shift", name: "Chronal Shift", level: 2, uses: () => 2,
                tip: "Chronal Shift: a Reaction to make a creature reroll an attack, check or save. Twice per long rest.",
                desc: `When you or a creature you can see within 30 feet makes an attack roll, ability check or saving throw, you can take a Reaction to force it to reroll (after seeing the roll, before the outcome). It must use the new roll.\n\nYou can use this feature twice. ${LONG}`}]}
    ]
};
