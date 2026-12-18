/*
 * The Drunk Campaign's drinks (the Drinks tracker in the right column, js/trackers.js).
 *
 *   • Clicking a full cup drinks it (the cup empties). Then the character must wait 10 minutes
 *     before the next one: the full cups show the time left over them.
 *   • Each empty cup adds +1 to all of the character's rolls (to hit, damage, checks, saves...),
 *     up to +10. diceRoller() in mapControler.js asks drinkBonus().
 *   • While any cup is empty, every 5th action used (Select Targets: an attack is one action)
 *     makes them roll a drunk check: a Constitution save, without the drinks, against DC 10 + the
 *     drinks drunk. Failing it, they throw up every drink (all cups refill) and are unconscious
 *     for 1 minute (no actions until it ends).
 *   • A long rest refills the cups (and the count of actions starts again with the next drink).
 *
 * Monster tokens drink too: the DM controlling one rolls and acts with its drinks (drinker()).
 *
 * Saved in playerChar/<char>/stats: campaign-drinks-<n> (true = drunk), drinkLast (when the
 * last one was drunk, ms), drinkActions (actions since the first drink), drinkOut (unconscious
 * until, ms).
 */
import { setDoc, showPopup, sendDiscordMessage, DM_LOGIN } from './viMethods.js';

export const COOLDOWN = 10 * 60 * 1000;
const KNOCKED_OUT = 60 * 1000;
const MAX_BONUS = 10;
const CHECK_EVERY = 5;
const PREFIX = "campaign-drinks-";
const statsOf = (who) => window.wholeChar?.[who]?.["stats"] ?? {};
const path = (who, rest) => `playerChar/${who}/stats/${rest}`;
const num = (value, fallback = 0) => {let n = parseInt(String(value ?? "").replace("+", "")); return Number.isFinite(n) ? n : fallback;};
const clock = (ms) => {let s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;};
const nameOf = (who) => statsOf(who)["name"] || window.wholeChar?.[who]?.["charName"] || who;

/**
 * Whose drinks count for the rolls and actions being made: the token being controlled (a
 * monster's own sheet "@<id>", or a player character the DM controls), else your own.
 */
export function drinker()
{
    let token = window.wholeChar?.[window.player]?.["currentToken"];
    if(token && token != window.player)
    {
        if(window.wholeChar?.[`@${token}`]){return `@${token}`;}
        if(window.player == DM_LOGIN && window.wholeChar?.[token]?.["stats"]){return token;}
    }
    return window.player;
}

/** How many drinks the character has drunk (empty cups). */
export function drinksDrunk(who = drinker())
{
    if(window.campaign != "drunk"){return 0;}
    let stats = statsOf(who);
    return Object.keys(stats).filter((k) => k.startsWith(PREFIX) && stats[k] === true).length;
}

/** What the drinks add to every roll: +1 each, up to +10. */
export function drinkBonus(who = drinker())
{
    return Math.min(MAX_BONUS, drinksDrunk(who));
}

/** Time left before the next drink (ms, 0 = can drink now). */
export function cooldownLeft(who = drinker(), now = Date.now())
{
    return Math.max(0, num(statsOf(who)["drinkLast"]) + COOLDOWN - now);
}

/** Time left unconscious (ms, 0 = awake). */
export function knockedOutLeft(who = drinker(), now = Date.now())
{
    return Math.max(0, num(statsOf(who)["drinkOut"]) - now);
}

/**
 * A cup was clicked (or right-clicked): box is its checkbox, already changed. Drinking needs the
 * 10 minutes to have passed; putting one back is only for a mistake (it asks).
 */
export async function clickCup(box, id, who)
{
    let stats = statsOf(who);
    if(box.checked) //Drinking it
    {
        let out = knockedOutLeft(who), wait = cooldownLeft(who);
        if(out || wait)
        {
            box.checked = false;
            showPopup({title: "Drinks", message: out ? `${nameOf(who)} is unconscious for another ${clock(out)}.` : `${nameOf(who)} has to wait ${clock(wait)} before the next drink.`});
            return false;
        }
        let before = drinksDrunk(who);
        if(before == 0){setDoc(path(who, "drinkActions"), 0);} //The first drink: the drunk checks start counting again
        setDoc(path(who, id), true);
        setDoc(path(who, "drinkLast"), Date.now());
        let bonus = Math.min(MAX_BONUS, before + 1);
        sendDiscordMessage(`${nameOf(who)} finished a drink (${before + 1} so far). +${bonus} to all their rolls. Next drink in 10 minutes.`);
        return true;
    }
    let undo = await showPopup({title: "Drinks", message: "Put this drink back? Only for a mistake: the cups refill on a long rest.",
        buttons: [{label: "Put it back", value: true, primary: true}, {label: "Cancel", value: false}]});
    if(!undo){box.checked = true; return false;}
    setDoc(path(who, id), false);
    return true;
}

/** Use this before an action: false (and a message) while the character is unconscious. */
export function canAct(who = drinker())
{
    let out = knockedOutLeft(who);
    if(!out){return true;}
    showPopup({title: "Unconscious", message: `${nameOf(who)} is unconscious from drinking for another ${clock(out)}.`});
    return false;
}

/**
 * An action was used (Select Targets). With any drinks in them, every 5th one makes them roll
 * the drunk check: d20 + Constitution save (no drinks) against DC 10 + drinks.
 */
export async function actionDone(who = drinker())
{
    let drinks = drinksDrunk(who);
    if(!drinks){return;}
    let stats = statsOf(who);
    let count = num(stats["drinkActions"]) + 1;
    setDoc(path(who, "drinkActions"), count);
    if(count % CHECK_EVERY != 0){return;}

    let save = num(stats["ConstitutionSave"] ?? stats["Constitution"]);
    let d20 = 1 + Math.floor(Math.random() * 20);
    let total = d20 + save;
    let dc = 10 + drinks;
    let shown = `d20 (${d20}) ${save < 0 ? "-" : "+"} ${Math.abs(save)} = ${total} against DC ${dc}`;
    if(total >= dc)
    {
        sendDiscordMessage(`${nameOf(who)} made their drunk check: ${shown}. They hold it together.`);
        showPopup({title: "Drunk check: passed", html: `<p class="restLine">Constitution save, without your drinks:</p><p class="restLine">${shown}</p><p class="restBig">${total}</p><p class="restLine">You hold it together.</p>`, boxClass: "restPopup"});
        return;
    }
    for(let key of Object.keys(stats).filter((k) => k.startsWith(PREFIX))){setDoc(path(who, key), false);}
    setDoc(path(who, "drinkActions"), 0);
    setDoc(path(who, "drinkOut"), Date.now() + KNOCKED_OUT);
    sendDiscordMessage(`${nameOf(who)} failed their drunk check: ${shown}. They throw up all ${drinks} drink${drinks == 1 ? "" : "s"} and are unconscious for 1 minute.`);
    showPopup({title: "Drunk check: failed", html: `<p class="restLine">Constitution save, without your drinks:</p><p class="restLine">${shown}</p><p class="restBig">${total}</p><p class="restLine">You throw up all your drinks and are unconscious for 1 minute.</p>`, boxClass: "restPopup"});
}

/**
 * Puts the time left over the full cups (and an "Unconscious" line) in the Drinks tracker, and
 * keeps it ticking. area: where the tracker is drawn; who: whose drinks.
 */
export function showCooldown(area, who)
{
    let paint = () =>
    {
        if(!area.isConnected){return;}
        let wait = cooldownLeft(who), out = knockedOutLeft(who);
        let cups = area.querySelector(".drinkIcons");
        if(!cups){return;}
        for(let box of cups.querySelectorAll("input[data-use]"))
        {
            let icon = box.nextElementSibling;
            let cooling = !box.checked && (wait > 0 || out > 0);
            icon.classList.toggle("drinkCooling", cooling);
            icon.textContent = cooling ? clock(out || wait) : "";
        }
        let note = area.querySelector(".drinkNote");
        if(!note){note = document.createElement("p"); note.className = "drinkNote"; cups.after(note);}
        let drinks = drinksDrunk(who);
        note.textContent = out ? `Unconscious: ${clock(out)}` : drinks ? `+${Math.min(MAX_BONUS, drinks)} to all rolls. Drunk check in ${CHECK_EVERY - num(statsOf(who)["drinkActions"]) % CHECK_EVERY} action${CHECK_EVERY - num(statsOf(who)["drinkActions"]) % CHECK_EVERY == 1 ? "" : "s"} (DC ${10 + drinks}).` : "";
        note.hidden = !note.textContent;
    };
    paint();
    clearInterval(area.drinkTimer);
    area.drinkTimer = setInterval(paint, 1000);
}
