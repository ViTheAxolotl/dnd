/**
 * Class features with limited uses, on the dashboard between the racial abilities and the feats.
 * It works like the racial abilities (js/raceUses.js): click an icon to mark it used, click the
 * name for its description, right-click to use it (opened in the Actions tab when the site has
 * it; a free spell, like a Ranger's Hunter's Mark, opens without using a slot). Big pools (Lay on
 * Hands, Focus Points, Sorcery Points) show as "left / max" with − and + instead of icons.
 *
 * Rests (2024 rules): a long rest brings everything back. A short rest brings back the features
 * marked `short`, and one use of those marked `regainOne` (Rage, Second Wind, Channel Divinity,
 * Wild Shape).
 *
 * Classes come from the sheet's Class box, every class named in it ("Fighter 5 / Wizard 3"), so a
 * multiclass character gets each class's features at that class's level. A class written without
 * a level uses the character's total level for now.
 *
 * Saved as playerChar/<char>/stats/class-<id>-<n> (icons) or class-<id>-used (pools).
 * Base classes from the 2024 Player's Handbook; subclasses are in js/subclassUses.js.
 */
import { makeUseRow, tickUses, describe } from './raceUses.js';
import { setDoc } from './viMethods.js';
import { SUBCLASSES } from './subclassUses.js';

const CLASSES = ["Artificer", "Barbarian", "Bard", "Cleric", "Druid", "Fighter", "Monk", "Paladin", "Ranger", "Rogue", "Sorcerer", "Warlock", "Wizard"];
const num = (value, fallback = 0) => {let n = parseInt(String(value ?? "").replace("+", "")); return Number.isFinite(n) ? n : fallback;};
const byLevel = (table) => (lv) => table[Math.min(lv, 20)] ?? 0; //table[level]

/*
 * Each feature: id, name, level (unlocks at), uses(level, stats), tip, desc, and how it comes
 * back: short (all on a short rest; may be a function of level), regainOne (one on a short rest),
 * otherwise long rest only. pool: shown as a counter. spell: the spell it casts for free.
 */
const FEATURES = {
    Artificer: [
        {id: "flashOfGenius", name: "Flash of Genius", level: 7, uses: (lv, s) => Math.max(1, num(s["Intelligence"])),
            tip: "Flash of Genius: a Reaction to add your Intelligence modifier to a D20 Test. Uses equal to your Intelligence modifier, back on a long rest.",
            desc: "When you or a creature you can see within 30 feet fails an ability check or a saving throw, you can take a Reaction to add your Intelligence modifier to the roll, possibly turning it into a success.\n\nYou can use this Reaction a number of times equal to your Intelligence modifier (minimum of once), and regain all expended uses when you finish a Long Rest."}
    ],
    Barbarian: [
        {id: "rage", name: "Rage", uses: byLevel([0, 2, 2, 3, 3, 3, 4, 4, 4, 4, 4, 4, 5, 5, 5, 5, 5, 6, 6, 6, 6]), regainOne: true,
            tip: "Rage: a Bonus Action. Regain one use on a short rest, all on a long rest.",
            desc: "As a Bonus Action you can enter a Rage if you aren't wearing Heavy armor. While raging you have Resistance to Bludgeoning, Piercing and Slashing damage, add your Rage Damage to Strength-based attacks, and have Advantage on Strength checks and saves. You can't cast or concentrate on spells.\n\nIt lasts until the end of your next turn, and you can keep it going each turn (up to 10 minutes) by attacking, forcing a save, or using a Bonus Action.\n\nYou regain one expended use when you finish a Short Rest, and all of them when you finish a Long Rest."}
    ],
    Bard: [
        {id: "inspiration", name: "Bardic Inspiration", uses: (lv, s) => Math.max(1, num(s["Charisma"])), short: (lv) => lv >= 5,
            tip: "Bardic Inspiration: give a creature a Bardic Inspiration die. Uses equal to your Charisma modifier; back on a long rest (short rest too from level 5, Font of Inspiration).",
            desc: "As a Bonus Action, you inspire a creature within 60 feet that can see or hear you. Once within the next hour, when it fails a D20 Test, it can roll your Bardic Inspiration die and add the number to the roll, possibly turning the failure into a success.\n\nYou can do this a number of times equal to your Charisma modifier (minimum of once). You regain all expended uses when you finish a Long Rest, and from level 5 (Font of Inspiration) also when you finish a Short Rest.\n\nThe die is a d6, a d8 at level 5, a d10 at level 10 and a d12 at level 15."}
    ],
    Cleric: [
        {id: "channel", name: "Channel Divinity", level: 2, uses: (lv) => lv < 6 ? 2 : lv < 18 ? 3 : 4, regainOne: true,
            tip: "Channel Divinity (Divine Spark, Turn Undead, your domain's options). Regain one use on a short rest, all on a long rest.",
            desc: "You can channel divine energy for an effect: Divine Spark (heal or harm a creature within 30 feet), Turn Undead, or your Divine Domain's options.\n\nYou can use it twice (three times at level 6, four at level 18). You regain one expended use when you finish a Short Rest, and all of them when you finish a Long Rest."},
        {id: "intervention", name: "Divine Intervention", level: 10, uses: () => 1,
            tip: "Divine Intervention: cast any Cleric spell of level 5 or lower without a slot or components. Once per long rest.",
            desc: "As a Magic action, choose any Cleric spell of level 5 or lower that doesn't require a Reaction to cast. You cast it without expending a spell slot or needing Material components.\n\nYou can't use this feature again until you finish a Long Rest."}
    ],
    Druid: [
        {id: "wildShape", name: "Wild Shape", level: 2, uses: (lv) => lv < 6 ? 2 : lv < 17 ? 3 : 4, regainOne: true,
            tip: "Wild Shape: turn into a beast you know (also fuels Wild Companion). Regain one use on a short rest, all on a long rest.",
            desc: "As a Bonus Action, you shape-shift into a Beast form you have learned, for a number of hours equal to half your Druid level. You can also spend a use to cast Find Familiar without a slot (Wild Companion).\n\nYou can use it twice (three times at level 6, four at level 17). You regain one expended use when you finish a Short Rest, and all of them when you finish a Long Rest."}
    ],
    Fighter: [
        {id: "secondWind", name: "Second Wind", uses: (lv) => lv < 4 ? 2 : lv < 10 ? 3 : 4, regainOne: true,
            tip: "Second Wind: a Bonus Action to regain 1d10 + Fighter level HP (also fuels Tactical Mind). Regain one use on a short rest, all on a long rest.",
            desc: "As a Bonus Action, you regain Hit Points equal to 1d10 plus your Fighter level. From level 2 you can also spend a use when you fail an ability check to roll 1d10 and add it (Tactical Mind; the use isn't spent if it still fails).\n\nYou can use it twice (three times at level 4, four at level 10). You regain one expended use when you finish a Short Rest, and all of them when you finish a Long Rest."},
        {id: "actionSurge", name: "Action Surge", level: 2, uses: (lv) => lv < 17 ? 1 : 2, short: true,
            tip: "Action Surge: take one more action on your turn (not Magic). Back on a short or long rest.",
            desc: "On your turn, you can take one additional action, except the Magic action.\n\nOnce you use this feature, you can't do so again until you finish a Short or Long Rest. From level 17 you can use it twice before a rest, but only once on a turn."},
        {id: "indomitable", name: "Indomitable", level: 9, uses: (lv) => lv < 13 ? 1 : lv < 17 ? 2 : 3,
            tip: "Indomitable: reroll a failed saving throw with a bonus equal to your Fighter level. Back on a long rest.",
            desc: "If you fail a saving throw, you can reroll it with a bonus equal to your Fighter level. You must use the new roll.\n\nYou can use this feature once (twice at level 13, three times at level 17), and regain all uses when you finish a Long Rest."}
    ],
    Monk: [
        {id: "focus", name: "Focus Points", level: 2, uses: (lv) => lv, short: true, pool: true,
            tip: "Focus Points: spend them on Flurry of Blows, Patient Defense, Step of the Wind and more. Back on a short or long rest.",
            desc: "You have a number of Focus Points equal to your Monk level. You spend them to fuel features such as Flurry of Blows, Patient Defense and Step of the Wind.\n\nYou regain all expended Focus Points when you finish a Short or Long Rest."},
        {id: "metabolism", name: "Uncanny Metabolism", level: 2, uses: () => 1,
            tip: "Uncanny Metabolism: when you roll Initiative, regain all Focus Points and heal Martial Arts die + Monk level. Once per long rest.",
            desc: "When you roll Initiative, you can regain all expended Focus Points. When you do, roll your Martial Arts die and regain Hit Points equal to your Monk level plus the number rolled.\n\nOnce you use this feature, you can't use it again until you finish a Long Rest."}
    ],
    Paladin: [
        {id: "layOnHands", name: "Lay on Hands", uses: (lv) => 5 * lv, pool: true, unit: "HP",
            tip: "Lay on Hands: a pool of healing (5 × Paladin level HP); 5 HP also removes the Poisoned condition. Refilled on a long rest.",
            desc: "As a Bonus Action, you can touch a creature and draw power from your pool of healing to restore Hit Points to it, up to the amount left in the pool. You can also spend 5 Hit Points from the pool to remove the Poisoned condition.\n\nThe pool holds 5 × your Paladin level Hit Points, and is refilled when you finish a Long Rest."},
        {id: "smite", name: "Divine Smite", spell: "Divine Smite", level: 2, uses: () => 1,
            tip: "Paladin's Smite: cast Divine Smite once without a spell slot, back on a long rest.",
            desc: "You always have Divine Smite prepared. You can cast it without expending a spell slot, but you must finish a Long Rest before you can cast it this way again."},
        {id: "channel", name: "Channel Divinity", level: 3, uses: (lv) => lv < 11 ? 2 : 3, regainOne: true,
            tip: "Channel Divinity (Divine Sense, your oath's options). Regain one use on a short rest, all on a long rest.",
            desc: "You can channel divine energy for an effect: Divine Sense, or your Sacred Oath's options.\n\nYou can use it twice (three times at level 11). You regain one expended use when you finish a Short Rest, and all of them when you finish a Long Rest."},
        {id: "steed", name: "Find Steed", spell: "Find Steed", level: 5, uses: () => 1,
            tip: "Faithful Steed: cast Find Steed once without a spell slot, back on a long rest.",
            desc: "You always have Find Steed prepared. You can cast it once without expending a spell slot, and you regain that use when you finish a Long Rest."}
    ],
    Ranger: [
        {id: "huntersMark", name: "Hunter's Mark", spell: "Hunter's Mark", uses: byLevel([0, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 6, 6]),
            tip: "Favored Enemy: cast Hunter's Mark without a spell slot a few times, back on a long rest.",
            desc: "You always have Hunter's Mark prepared. You can cast it a number of times without expending a spell slot (twice, rising to six by level 17), and regain all those uses when you finish a Long Rest."},
        {id: "tireless", name: "Tireless", level: 10, uses: (lv, s) => Math.max(1, num(s["Wisdom"])),
            tip: "Tireless: a Magic action to gain 1d8 + Wisdom modifier temp HP. Uses equal to your Wisdom modifier, back on a long rest.",
            desc: "As a Magic action, you can give yourself Temporary Hit Points equal to 1d8 plus your Wisdom modifier (minimum of 1). You can use this action a number of times equal to your Wisdom modifier (minimum of once), and regain all expended uses when you finish a Long Rest.\n\n(Whenever you finish a Short Rest, your Exhaustion level also goes down by 1.)"}
    ],
    Rogue: [
        {id: "strokeOfLuck", name: "Stroke of Luck", level: 20, uses: () => 1, short: true,
            tip: "Stroke of Luck: turn a failed D20 Test into a 20. Back on a short or long rest.",
            desc: "If you fail a D20 Test, you can turn the roll into a 20.\n\nOnce you use this feature, you can't use it again until you finish a Short or Long Rest."}
    ],
    Sorcerer: [
        {id: "innate", name: "Innate Sorcery", uses: () => 2,
            tip: "Innate Sorcery: a Bonus Action for 1 minute of +1 spell save DC and Advantage on Sorcerer spell attacks. Twice per long rest.",
            desc: "As a Bonus Action, you can unleash your innate magic for 1 minute. While it lasts, your Sorcerer spells' save DC goes up by 1 and you have Advantage on attack rolls for Sorcerer spells you cast.\n\nYou can use this feature twice, and you regain all expended uses when you finish a Long Rest."},
        {id: "points", name: "Sorcery Points", level: 2, uses: (lv) => lv, pool: true,
            tip: "Sorcery Points: fuel Metamagic and Flexible Casting. Back on a long rest.",
            desc: "You have a number of Sorcery Points equal to your Sorcerer level. You spend them on Metamagic options, or to turn into spell slots and back (Flexible Casting).\n\nYou regain all expended Sorcery Points when you finish a Long Rest."},
        {id: "restoration", name: "Sorcerous Restoration", level: 5, uses: () => 1,
            tip: "Sorcerous Restoration: when you finish a short rest, regain Sorcery Points up to half your Sorcerer level. Once per long rest.",
            desc: "When you finish a Short Rest, you can regain expended Sorcery Points, but no more than a number equal to half your Sorcerer level (round down).\n\nOnce you use this feature, you can't do so again until you finish a Long Rest."}
    ],
    Warlock: [
        {id: "cunning", name: "Magical Cunning", level: 2, uses: () => 1,
            tip: "Magical Cunning: a 1-minute rite to regain half your Pact Magic slots. Once per long rest.",
            desc: "You can perform an esoteric rite for 1 minute. At the end of it, you regain expended Pact Magic spell slots, but no more than a number equal to half your maximum (round up).\n\nOnce you use this feature, you can't do so again until you finish a Long Rest."},
        {id: "contactPatron", name: "Contact Other Plane", spell: "Contact Other Plane", level: 9, uses: () => 1,
            tip: "Contact Patron: cast Contact Other Plane without a spell slot to reach your patron (you succeed on the save). Once per long rest.",
            desc: "You always have Contact Other Plane prepared. You can cast it without expending a spell slot to contact your patron, and you automatically succeed on the spell's saving throw.\n\nOnce you cast it this way, you can't do so again until you finish a Long Rest."},
        ...[6, 7, 8, 9].map((spell, i) => ({id: `arcanum${spell}`, name: `Mystic Arcanum (level ${spell})`, level: 11 + 2 * i, uses: () => 1,
            tip: `Mystic Arcanum: cast your level ${spell} arcanum spell once without a spell slot, back on a long rest.`,
            desc: `You chose a level ${spell} Warlock spell as an arcanum. You can cast it once without a spell slot, and you must finish a Long Rest before you can do so again.`}))
    ],
    Wizard: [
        {id: "arcaneRecovery", name: "Arcane Recovery", uses: () => 1,
            tip: "Arcane Recovery: after a short rest, get back spell slots totalling up to half your Wizard level (none of level 6+). Once per long rest.",
            desc: "When you finish a Short Rest, you can choose expended spell slots to recover. The slots can have a combined level equal to no more than half your Wizard level (round up), and none of them can be level 6 or higher.\n\nOnce you use this feature, you can't do so again until you finish a Long Rest."}
    ]
};

/**
 * The classes named in the Class box, in order: [{name, level, subclass}]. Each class's subclass
 * is looked for in the text around its name, up to the next class ("Paladin (Vengeance) 6 /
 * Warlock (Fiend) 2", "Battle Master Fighter 5").
 */
export function classesIn(stats)
{
    let text = String(stats?.["class"] ?? "");
    let total = num(stats?.["lv"], 1);
    let found = [];
    for(let name of CLASSES)
    {
        let match = text.match(new RegExp(`\\b${name}(?![a-z])(?:[^\\d/,&+]*?(\\d+))?`, "i"));
        if(match){found.push({name, level: match[1] ? num(match[1]) : null, at: match.index, end: match.index + match[0].length});}
    }
    found.sort((a, b) => a.at - b.at);
    found.forEach((c, i) =>
    {
        c.level ??= total; //No level by it: the character's level (for now)
        let around = text.slice(found[i - 1]?.end ?? 0, found[i + 1]?.at ?? text.length);
        c.subclass = (SUBCLASSES[c.name] ?? []).find((sub) => sub.match.test(around)) ?? null;
        delete c.at; delete c.end;
    });
    return found;
}

/** One feature as a row's ability: its saved id, label, uses at this level and how it rests. */
function ability(f, c, stats, sub)
{
    let source = sub ? `${sub.name} (${c.name})` : c.name;
    let a = {...f, id: `${c.name.toLowerCase()}${sub ? `-${sub.id.toLowerCase()}` : ""}-${f.id}`, label: f.name, className: c.name, source,
        count: Math.max(0, f.uses(c.level, stats ?? {})), short: typeof f.short == "function" ? f.short(c.level) : !!f.short, quiet: true};
    a.tip = `${a.tip}\n(${source})`;
    if(f.spell){Object.assign(a, {name: f.spell, spell: true, from: `From ${source}: ${f.tip.replace(/^[^:]*:\s*/, "")}`});}
    else{delete a.spell; a.desc = `${source}\n\n${a.desc}`;}
    return a;
}

/**
 * {title: "Fighter (Battle Master) & Paladin", abilities: [...]} with the class and subclass
 * features unlocked at each class's level, or null when there are none.
 */
export function classInfo(stats)
{
    let classes = classesIn(stats);
    let unlocked = (c) => (f) => c.level >= (f.level ?? 1);
    let abilities = classes.flatMap((c) => [
        ...(FEATURES[c.name] ?? []).filter(unlocked(c)).map((f) => ability(f, c, stats)),
        ...(c.subclass?.features ?? []).filter(unlocked(c)).map((f) => ability(f, c, stats, c.subclass))
    ]).filter((a) => a.count > 0);
    if(!abilities.length){return null;}
    for(let a of abilities) //Two with the same name (Channel Divinity from two classes): say whose
    {
        if(abilities.some((o) => o != a && o.label == a.label)){a.label = `${a.label} (${a.className})`;}
    }
    return {title: classes.map((c) => c.subclass ? `${c.name} (${c.subclass.name})` : c.name).join(" & "), abilities};
}

/**
 * What a rest puts back, as [[saved key, value, what it is], ...]. "long": everything. "short":
 * the short-rest features, and one use of the regain-one features (the last one marked).
 */
export function classUsesReset(stats, type)
{
    let out = [];
    for(let a of classInfo(stats)?.abilities ?? [])
    {
        if(a.pool)
        {
            let spent = num(stats?.[`class-${a.id}-used`]);
            if(spent <= 0){continue;}
            if(type == "long" || a.short){out.push([`class-${a.id}-used`, 0, a.label]);}
            else if(a.regainOne){out.push([`class-${a.id}-used`, spent - 1, `one of ${a.label}`]);}
            continue;
        }
        let used = Object.keys(stats ?? {}).filter((k) => new RegExp(`^class-${a.id}-\\d+$`).test(k) && stats[k] == true)
            .sort((x, y) => num(x.split("-").pop()) - num(y.split("-").pop()));
        if(type == "long" || a.short){used.forEach((k) => out.push([k, false, a.label]));}
        else if(a.regainOne && used.length){out.push([used.at(-1), false, /Dice\b/.test(a.label) ? `one ${a.label.replace(/Dice\b/, "Die")}` : `one use of ${a.label}`]);}
    }
    return out;
}

/** A pool (Lay on Hands, Focus Points...): "left / max" with − (spend one) and + (get one back). */
function makePoolRow(a, who)
{
    let el = (tag, cls, text) => {let e = document.createElement(tag); if(cls){e.className = cls;} if(text != null){e.textContent = text;} return e;};
    let key = `playerChar/${who}/stats/class-${a.id}-used`;
    let saved = () => Math.min(a.count, Math.max(0, num(window.wholeChar?.[who]?.["stats"]?.[`class-${a.id}-used`])));
    let spent = saved(); //Kept here too, so quick clicks count before the last one is saved
    let used = () => spent;
    let item = el("div", "raceUse classPool");
    item.title = `${a.tip}\nClick the name for the full description. − spends one, + gets one back (right-click also spends one).`;
    let label = el("div", "raceUseName", a.label);
    label.onclick = () => describe(a);
    let row = el("div", "classPoolRow");
    let minus = el("button", "classPoolStep", "-");
    let shown = el("span", "classPoolLeft");
    let plus = el("button", "classPoolStep", "+");
    minus.type = plus.type = "button";
    minus.title = "Spend one";
    plus.title = "Get one back";
    let save = (n) => {spent = Math.min(a.count, Math.max(0, n)); item.refresh(false); setDoc(key, spent);};
    minus.onclick = () => save(used() + 1);
    plus.onclick = () => save(used() - 1);
    item.oncontextmenu = (e) => {e.preventDefault(); save(used() + 1);};
    row.append(minus, shown, plus);
    item.append(label, row);
    item.refresh = (fromSaved = true) => {if(fromSaved){spent = saved();} shown.textContent = `${a.count - used()} / ${a.count}${a.unit ? ` ${a.unit}` : ""}`;};
    return item;
}

/**
 * character() returns whose class features to show (or null to hide). Returns show(), to call
 * whenever the character data changes.
 */
export function setUpClassUses(character)
{
    let area = document.getElementById("classUses");
    let drawnFor = null;
    let pools = [];

    return function show()
    {
        if(!area){return;}
        let who = character();
        let stats = who ? window.wholeChar?.[who]?.["stats"] : null;
        let info = stats ? classInfo(stats) : null;
        if(!info){area.hidden = true; drawnFor = null; return;}
        area.hidden = false;

        let key = `${who}|${info.title}|${info.abilities.map((a) => a.id + a.count).join(",")}`;
        if(key != drawnFor)
        {
            drawnFor = key;
            let title = document.createElement("h6");
            title.className = "raceUsesTitle";
            title.textContent = info.title;
            let list = document.createElement("div");
            list.className = "raceUsesList";
            pools = [];
            for(let a of info.abilities)
            {
                if(a.pool){let row = makePoolRow(a, who); pools.push(row); list.appendChild(row);}
                else{list.appendChild(makeUseRow(a, who, "class"));}
            }
            area.replaceChildren(title, list);
        }
        tickUses(area, stats);
        for(let row of pools){row.refresh();}
    };
}
