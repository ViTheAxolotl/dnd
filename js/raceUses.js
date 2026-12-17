/**
 * Racial abilities with limited uses, on the dashboard under the spell-slot table. The section
 * is labelled with the race ("Fire Genasi") and has a row per ability with one icon per use.
 * Click an icon to mark it used; a long rest brings them all back (a short rest brings back
 * the ones marked `short`). Uses are saved as playerChar/<char>/stats/race-<id>-<n>.
 *
 * Races: the base races from the 2014 and 2024 Player's Handbooks (the 2024 version where both
 * have one) and the four Genasi (Mordenkainen Presents: Monsters of the Multiverse). Races with
 * no limited-use abilities (Half-Elf, Halfling, Human) show nothing. Cantrips aren't listed:
 * they have no uses to track.
 *
 * The race comes from the sheet's Race box. If it doesn't say which subrace ("Elf" rather than
 * "High Elf"), the section shows a dropdown to pick one. The pick is written into the Race box
 * ("High Elf") and saved as stats/subrace.
 */
import { setDoc } from './viMethods.js';

/*
 * Each race: name, the words that find it in the Race box, its subraces (each with its own
 * words), and abilities. An ability: id, name, what it is (tooltip), uses (a number, or "pb"
 * for the proficiency bonus), level it unlocks at, short (also comes back on a short rest),
 * and sub (only for that subrace).
 */
const RACES = [
    {key: "genasi", name: "Genasi", words: ["genasi"], subLabel: "Element",
        subs: {air: {name: "Air", words: ["air"]}, earth: {name: "Earth", words: ["earth"]}, fire: {name: "Fire", words: ["fire"]}, water: {name: "Water", words: ["water"]}},
        abilities: [
            {id: "featherFall", sub: "air", name: "Feather Fall", tip: "Mingle with the Wind: cast Feather Fall once per long rest (or with a spell slot).", uses: 1, level: 3},
            {id: "levitate", sub: "air", name: "Levitate", tip: "Mingle with the Wind: cast Levitate once per long rest (or with a spell slot).", uses: 1, level: 5},
            {id: "passWithoutTrace", sub: "earth", name: "Pass without Trace", tip: "Merge with Stone: cast Pass without Trace once per long rest (or with a spell slot).", uses: 1, level: 5},
            {id: "burningHands", sub: "fire", name: "Burning Hands", tip: "Reach to the Blaze: cast Burning Hands once per long rest (or with a spell slot).", uses: 1, level: 3},
            {id: "flameBlade", sub: "fire", name: "Flame Blade", tip: "Reach to the Blaze: cast Flame Blade once per long rest (or with a spell slot).", uses: 1, level: 5},
            {id: "createWater", sub: "water", name: "Create or Destroy Water", tip: "Call to the Wave: cast Create or Destroy Water once per long rest (or with a spell slot).", uses: 1, level: 3},
            {id: "waterWalk", sub: "water", name: "Water Walk", tip: "Call to the Wave: cast Water Walk once per long rest (or with a spell slot).", uses: 1, level: 5}
        ]},
    {key: "halfOrc", name: "Half-Orc", words: ["half-orc", "half orc", "halforc"],
        abilities: [
            {id: "relentless", name: "Relentless Endurance", tip: "When you drop to 0 HP but aren't killed outright, drop to 1 HP instead. Once per long rest.", uses: 1}
        ]},
    {key: "halfElf", name: "Half-Elf", words: ["half-elf", "half elf", "halfelf"], abilities: []},
    {key: "aasimar", name: "Aasimar", words: ["aasimar"],
        abilities: [
            {id: "healingHands", name: "Healing Hands", tip: "Touch a creature and roll d4s equal to your proficiency bonus; it regains that much HP. Once per long rest.", uses: 1},
            {id: "celestialRevelation", name: "Celestial Revelation", tip: "Transform for 1 minute (Heavenly Wings, Inner Radiance or Necrotic Shroud). Once per long rest.", uses: 1, level: 3}
        ]},
    {key: "dragonborn", name: "Dragonborn", words: ["dragonborn"],
        abilities: [
            {id: "breathWeapon", name: "Breath Weapon", tip: "Exhale destructive energy in a 15 ft cone or 30 ft line. Uses equal to your proficiency bonus, per long rest.", uses: "pb"},
            {id: "draconicFlight", name: "Draconic Flight", tip: "Sprout spectral wings for 10 minutes (fly speed equal to your speed). Once per long rest.", uses: 1, level: 5}
        ]},
    {key: "dwarf", name: "Dwarf", words: ["dwarf", "dwarves"],
        abilities: [
            {id: "stonecunning", name: "Stonecunning", tip: "Bonus action: Tremorsense 60 ft for 10 minutes while on or touching stone. Uses equal to your proficiency bonus, per long rest.", uses: "pb"}
        ]},
    {key: "elf", name: "Elf", words: ["elf", "elven", "drow"], subLabel: "Lineage",
        subs: {drow: {name: "Drow", words: ["drow", "dark elf", "dark-elf"]}, high: {name: "High Elf", words: ["high"]}, wood: {name: "Wood Elf", words: ["wood"]}},
        abilities: [
            {id: "faerieFire", sub: "drow", name: "Faerie Fire", tip: "Elven Lineage: cast Faerie Fire once per long rest (or with a spell slot).", uses: 1, level: 3},
            {id: "darkness", sub: "drow", name: "Darkness", tip: "Elven Lineage: cast Darkness once per long rest (or with a spell slot).", uses: 1, level: 5},
            {id: "detectMagic", sub: "high", name: "Detect Magic", tip: "Elven Lineage: cast Detect Magic once per long rest (or with a spell slot).", uses: 1, level: 3},
            {id: "mistyStep", sub: "high", name: "Misty Step", tip: "Elven Lineage: cast Misty Step once per long rest (or with a spell slot).", uses: 1, level: 5},
            {id: "longstrider", sub: "wood", name: "Longstrider", tip: "Elven Lineage: cast Longstrider once per long rest (or with a spell slot).", uses: 1, level: 3},
            {id: "passWithoutTrace", sub: "wood", name: "Pass without Trace", tip: "Elven Lineage: cast Pass without Trace once per long rest (or with a spell slot).", uses: 1, level: 5}
        ]},
    {key: "gnome", name: "Gnome", words: ["gnome"], subLabel: "Lineage",
        subs: {forest: {name: "Forest Gnome", words: ["forest"]}, rock: {name: "Rock Gnome", words: ["rock"]}},
        abilities: [
            {id: "speakWithAnimals", sub: "forest", name: "Speak with Animals", tip: "Gnomish Lineage: cast Speak with Animals without a spell slot. Uses equal to your proficiency bonus, per long rest.", uses: "pb"}
        ]},
    {key: "goliath", name: "Goliath", words: ["goliath"], subLabel: "Giant Ancestry",
        subs: {cloud: {name: "Cloud", words: ["cloud"]}, fire: {name: "Fire", words: ["fire"]}, frost: {name: "Frost", words: ["frost"]}, hill: {name: "Hill", words: ["hill"]}, stone: {name: "Stone", words: ["stone"]}, storm: {name: "Storm", words: ["storm"]}},
        abilities: [
            {id: "cloudsJaunt", sub: "cloud", name: "Cloud's Jaunt", tip: "Bonus action: teleport up to 30 ft to a space you can see. Uses equal to your proficiency bonus, per long rest.", uses: "pb"},
            {id: "firesBurn", sub: "fire", name: "Fire's Burn", tip: "When you hit with an attack roll, deal an extra 1d10 fire damage. Uses equal to your proficiency bonus, per long rest.", uses: "pb"},
            {id: "frostsChill", sub: "frost", name: "Frost's Chill", tip: "When you hit with an attack roll, deal an extra 1d6 cold damage and reduce its speed by 10 ft. Uses equal to your proficiency bonus, per long rest.", uses: "pb"},
            {id: "hillsTumble", sub: "hill", name: "Hill's Tumble", tip: "When you hit a Large or smaller creature, knock it Prone. Uses equal to your proficiency bonus, per long rest.", uses: "pb"},
            {id: "stonesEndurance", sub: "stone", name: "Stone's Endurance", tip: "Reaction when you take damage: roll 1d12 + Con and reduce the damage by that much. Uses equal to your proficiency bonus, per long rest.", uses: "pb"},
            {id: "stormsThunder", sub: "storm", name: "Storm's Thunder", tip: "Reaction when damaged by a creature within 60 ft: deal 1d8 thunder damage to it. Uses equal to your proficiency bonus, per long rest.", uses: "pb"},
            {id: "largeForm", name: "Large Form", tip: "Bonus action: become Large for 10 minutes (advantage on Strength checks, +10 ft speed). Once per long rest.", uses: 1, level: 5}
        ]},
    {key: "halfling", name: "Halfling", words: ["halfling"], abilities: []},
    {key: "human", name: "Human", words: ["human"], abilities: []},
    {key: "orc", name: "Orc", words: ["orc"],
        abilities: [
            {id: "adrenalineRush", name: "Adrenaline Rush", tip: "Bonus action: Dash, and gain temp HP equal to your proficiency bonus. Uses equal to your proficiency bonus, per short or long rest.", uses: "pb", short: true},
            {id: "relentless", name: "Relentless Endurance", tip: "When you drop to 0 HP but aren't killed outright, drop to 1 HP instead. Once per long rest.", uses: 1}
        ]},
    {key: "tiefling", name: "Tiefling", words: ["tiefling"], subLabel: "Fiendish Legacy",
        subs: {abyssal: {name: "Abyssal", words: ["abyssal"]}, chthonic: {name: "Chthonic", words: ["chthonic"]}, infernal: {name: "Infernal", words: ["infernal"]}},
        abilities: [
            {id: "rayOfSickness", sub: "abyssal", name: "Ray of Sickness", tip: "Fiendish Legacy: cast Ray of Sickness once per long rest (or with a spell slot).", uses: 1, level: 3},
            {id: "holdPerson", sub: "abyssal", name: "Hold Person", tip: "Fiendish Legacy: cast Hold Person once per long rest (or with a spell slot).", uses: 1, level: 5},
            {id: "falseLife", sub: "chthonic", name: "False Life", tip: "Fiendish Legacy: cast False Life once per long rest (or with a spell slot).", uses: 1, level: 3},
            {id: "rayOfEnfeeblement", sub: "chthonic", name: "Ray of Enfeeblement", tip: "Fiendish Legacy: cast Ray of Enfeeblement once per long rest (or with a spell slot).", uses: 1, level: 5},
            {id: "hellishRebuke", sub: "infernal", name: "Hellish Rebuke", tip: "Fiendish Legacy: cast Hellish Rebuke once per long rest (or with a spell slot).", uses: 1, level: 3},
            {id: "darkness", sub: "infernal", name: "Darkness", tip: "Fiendish Legacy: cast Darkness once per long rest (or with a spell slot).", uses: 1, level: 5}
        ]}
];

/** What the Race box should say for a race and subrace ("High Elf", "Fire Genasi", "Stone Goliath"). */
function fullRaceName(race, sub)
{
    let subName = race.subs[sub].name;
    return subName.includes(race.name) || race.key == "elf" ? subName : `${subName} ${race.name}`;
}

const hasWord = (text, word) => new RegExp(`(^|[^a-z])${word.replace(/[-]/g, "[- ]?")}($|[^a-z])`, "i").test(text);

/**
 * The race and subrace for a sheet: {race, sub, subName, needsSub, title, abilities: [{...ability,
 * count}]} with only the abilities unlocked at the character's level. Null when the Race box
 * names none of these races.
 */
export function raceInfo(stats)
{
    let text = String(stats?.["race"] ?? "").toLowerCase();
    let race = RACES.find((r) => r.words.some((w) => hasWord(text, w)));
    if(!race){return null;}

    let sub = null;
    if(race.subs)
    {
        sub = Object.keys(race.subs).find((k) => race.subs[k].words.some((w) => hasWord(text, w)));
        if(race.key == "elf" && hasWord(text, "drow")){sub = "drow";}
        sub ??= race.subs[stats?.["subrace"]] ? stats["subrace"] : null;
    }

    let level = parseInt(stats?.["lv"]) || 1;
    let pb = parseInt(String(stats?.["proficiency"] ?? "").replace("+", "")) || (Math.ceil(level / 4) + 1);
    let abilities = race.abilities
        .filter((a) => (!a.sub || a.sub == sub) && level >= (a.level ?? 1))
        .map((a) => ({...a, count: a.uses == "pb" ? pb : a.uses}));

    let subName = sub ? race.subs[sub].name : null;
    let title = race.key == "genasi" ? `${subName ? subName + " " : ""}Genasi`
        : subName && race.key == "goliath" ? `Goliath (${subName} Giant)`
        : subName && race.key == "tiefling" ? `${subName} Tiefling`
        : subName || race.name;
    let needsSub = !!race.subs && !sub && race.abilities.some((a) => a.sub);
    return {race, sub, subName, needsSub, title, abilities};
}

/** Saved keys of used racial abilities to clear on a rest ("long": all, "short": the short-rest ones). */
export function raceUsesToClear(stats, type)
{
    let info = raceInfo(stats);
    let shortIds = new Set((info?.race.abilities ?? []).filter((a) => a.short).map((a) => a.id));
    return Object.keys(stats ?? {}).filter((key) =>
    {
        let match = key.match(/^race-(.+)-\d+$/);
        return match && stats[key] == true && (type == "long" || shortIds.has(match[1]));
    });
}

/**
 * character() returns whose abilities to show (or null to hide). Returns show(), to call
 * whenever the character data changes.
 */
export function setUpRaceUses(character)
{
    let area = document.getElementById("raceUses");
    let drawnFor = null;

    return function show()
    {
        if(!area){return;}
        let who = character();
        let stats = who ? window.wholeChar?.[who]?.["stats"] : null;
        let info = stats ? raceInfo(stats) : null;
        if(!info || (info.abilities.length == 0 && !info.needsSub)){area.hidden = true; drawnFor = null; return;}
        area.hidden = false;

        let key = `${who}|${info.title}|${info.needsSub}|${info.abilities.map((a) => a.id + a.count).join(",")}`;
        if(key != drawnFor)
        {
            drawnFor = key;
            let el = (tag, cls, text) => {let e = document.createElement(tag); if(cls){e.className = cls;} if(text != null){e.textContent = text;} return e;};
            let parts = [el("h6", "raceUsesTitle", info.title)];

            if(info.needsSub) //"Elf" with no lineage: pick one
            {
                let pick = el("label", "raceUsesPick", `${info.race.subLabel}: `);
                let select = el("select");
                select.appendChild(new Option("Choose…", ""));
                for(let [k, s] of Object.entries(info.race.subs)){select.appendChild(new Option(s.name, k));}
                select.onchange = () =>
                {
                    if(!select.value){return;}
                    setDoc(`playerChar/${who}/stats/subrace`, select.value);
                    setDoc(`playerChar/${who}/stats/race`, fullRaceName(info.race, select.value)); //The sheet's Race box says it too
                };
                pick.appendChild(select);
                parts.push(pick);
            }

            if(info.abilities.length)
            {
                let list = el("div", "raceUsesList");
                for(let a of info.abilities)
                {
                    let item = el("div", "raceUse");
                    item.title = a.tip;
                    item.appendChild(el("div", "raceUseName", a.name));
                    let icons = el("div", "slotBarSlots");
                    for(let n = 0; n < a.count; n++)
                    {
                        let id = `race-${a.id}-${n}`;
                        let box = el("input");
                        box.type = "checkbox";
                        box.id = `bar-${id}`;
                        box.className = "spell-check-hidden";
                        box.dataset.use = id;
                        box.onchange = () => setDoc(`playerChar/${who}/stats/${id}`, box.checked);
                        let icon = el("label", "spell-slot-label");
                        icon.setAttribute("for", box.id);
                        icon.title = `${a.name}${a.count > 1 ? ` (use ${n + 1})` : ""}: click to mark it used or unused`;
                        icons.append(box, icon);
                    }
                    item.appendChild(icons);
                    list.appendChild(item);
                }
                parts.push(list);
            }
            area.replaceChildren(...parts);
        }

        for(let box of area.querySelectorAll("input[data-use]")){box.checked = stats[box.dataset.use] == true;}
    };
}
