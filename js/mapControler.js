/**
 * mapControler.js — every control on the dashboard (index.html) below the map.
 *
 * map.js draws the board; this file handles what the player DOES with it:
 *   • the token panel: D-pad / Ctrl+arrow movement, HP and temp-HP steppers, status
 *     keywords, map and sheet zoom, Change Token
 *   • the tab buttons (Stats, Actions, ★ Favorites, Sheet, Skill Tree...) and the spell /
 *     ability browser with search
 *   • using a spell or ability on targets: rolling to hit, damage, saves, healing,
 *     summons, and posting the result (handleUseAction — the rules engine)
 *   • the dice roller, quests, turn-order arrows and the DM's Interactive popups
 *
 * It starts once character data first arrives (setWholeCharCont -> init).
 *
 * Spells and abilities are written in a small markup inside their descriptions, which
 * handleUseAction() reads. The main tags:
 *   {@damage 2d8+3}        roll to hit against each target's AC, then this damage
 *   {@save 2d6}            the targets must make a save (the ability is found from the text,
 *                          or given with {@skill Perception}); optional damage
 *   {@respond}             answer the DM's current save/check request
 *   {@sDice 3d6}           extra dice (sneak attack, upcasting...) applied to every target
 *   {@scaledamage a|b|c}   upcasting: adds a level dropdown that grows the damage dice
 *   {@temp 5}              give temporary HP     {@Summon name:hp:border:AC:mods:qty}
 *   {@Rage}  {@infuseRate}  {@sneak}  {@absorb}  {@Choice} (bullet list)  $stat$ (a stat value)
 */

"use strict";

import { ref, onValue } from 'https://www.gstatic.com/firebasejs/9.15.0/firebase-database.js';
import { toTitleCase, database, createCard, DM_LOGIN, setDoc, deleteDoc, placeBefore, createLabel, clenseInput, reload, setMapValue, quickAction, setQuickAction, skillDecrypt, sendDiscordMessage, storage, tokenCategory, makeCategoryFilter, CHARACTER_CATEGORY, dbRef, showPopup, findSpell, findAbility, rollTagHelp, removeNamed , submitOnEnter, templateFor } from './viMethods.js';
import { isRich, richHtml, richToCodes } from './richText.js';
import { tidyCodes, codeSpellText, codeAbilityText } from './spellText.js';
import { searchOnline, loadOnline, siteOf } from './onlineSearch.js';
import { modsForUse, targetMods, saveBonus, rollBonus, addToRoll, applyLasting, applyOnFail, clearEnded, roundsFrom, nameOf, setUpEffects, lastingDiceOut, endEffect, addEffect, conditionMods, wakeOnDamage, effectsOn } from './effects.js';
import { fullScreenButton, isFull } from './expandView.js';
import { setUpPortrait } from './portrait.js';
import { setUpRest, checkRestRequest } from './rest.js';
import { setUpSlotBar } from './slotBar.js';
import { setUpTrackers } from './trackers.js';
import { drinkBonus, actionDone, canAct, drinker } from './drinks.js';
import { askForSaves, checkSaveRequests, respondToSave, respondOrRoll, pushFeet, offerPush } from './saves.js';
import { statBlockToSheet } from '../src/statBlock.js';
import { openSpellEditor, shareSpell, shareAbility } from './spellEditor.js';
import { uploadBytes, getDownloadURL, ref as sRef } from "https://www.gstatic.com/firebasejs/9.15.0/firebase-storage.js";
import imageCompression from 'https://cdn.jsdelivr.net/npm/browser-image-compression@2.0.2/dist/browser-image-compression.mjs';

// Grid maths for token positions (see setMapValue in viMethods.js).
let map = setMapValue();
let currentPos;
// The pictures of the token this player controls (picture, ring, HP bar).
let currentCharacter;
let playerName = document.getElementById("name");
let key;
let keyControl;
let arrows = [];
let currentHp = document.getElementById("current");
let maxHp = document.getElementById("max");
let tempHp = document.getElementById("temp");
let buttons;
let bounds;
let firstRun = true;
let firstMenu;
let secondMenu;
let spellBtn;
let rollDiceBtn;
let actionBtn;
let wholeRolls = {};
let currentLv;
let spellLevel;
let freeCast = null; //A spell opened from a racial ability: cast without a slot
let curClass;
let searchBar = document.getElementsByName("search");
let upper = document.getElementById("cards");
let favorite = false;
// The spell/ability list currently shown (site list or the player's favourites).
let db;
// The spell / ability card last clicked, i.e. the one that will be used.
let lastSpell;
let lastAbility;
let searchFromCard = false; //True when the search text was filled in by clicking a card (not typed)
let changeTokenBtn;
let currentAction;
let zoomLevel = 100;
let grid = document.getElementById("grid");
let discription;
let currentToken;
let favoriteRef;

/**
 * parent.js calls this when the DM pushes an Interactive popup: show it
 * (skipped on the very first load).
 */
export function setWholeInteractive(data)
{ 
    if(!firstRun) //On the first load, init() shows it once the page is set up
    {
        displayInteractive();
    }
}

/** How long a DM Interactive popup stays live after it's sent. */
const INTERACTIVE_LIFETIME = 5 * 60 * 1000;

/**
 * The skill tree's meter under the stats (e.g. "Infusion Rate: 50%"); hidden when the
 * campaign's tree has none.
 */
function showControlledName(data = window.wholeChar)
{
    let line = playerName ?? document.getElementById("name");
    if(!line){return;}
    let id = data?.[window.player]?.["currentToken"];
    line.textContent = data?.[id]?.["charName"] || toTitleCase(id ?? ""); //A character's chosen name (set on their sheet), else the token's id
}

function showMeter(data = window.wholeChar)
{
    let line = document.getElementById("infusionRate");
    if(!line){return;}
    let meter = window.skillMeter;
    line.style.display = meter ? "block" : "none";
    if(meter){line.innerHTML = `${meter.name}: ${data?.[window.player]?.["stats"]?.[meter.stat] || 0}%`;}
}

/**
 * parent.js calls this whenever character data changes. Updates the AC, infusion %
 * and bardic inspiration lines, applies the player's saved map zoom and sheet zoom,
 * and on the first call starts everything (init).
 */
export function setWholeCharCont(data)
{
    showMeter(data);
    showPortrait();
    showSlotBar();
    showTrackers();
    showEffects();
    if(!firstRun){showControlledName(data); checkSaveRequests(); refreshTokenSwitch();}
    let ac = document.getElementById("ac");
    ac.innerHTML = `${ac.title} ${data[window.player]["stats"]["AC"]}`;

    if(firstRun) //The first time it loads
    {
        firstRun = false;
        init();
        setUpRest(document.getElementById("restBtn"));
        displayInteractive(); //A popup the DM sent in the last few minutes
    }
    checkRestRequest(data); //A short rest the DM called

    if(window.wholeChar[window.player]["bardicInspo"])
    {
        let inspo = document.getElementById("inspo");
        inspo.style.display = "block";
        inspo.innerHTML = `${inspo.title} 1`;
    }

    else
    {
        let inspo = document.getElementById("inspo");
        inspo.style.display = "none";
        inspo.innerHTML = `${inspo.title} 0`;
    }

    if(window.wholeChar[window.player]["zoomLevel"])
    {
        zoomLevel = window.wholeChar[window.player]["zoomLevel"];
        document.getElementById("gridMap").style.zoom = `${zoomLevel}%`;
        sizeMapFull();
    }

    if(window.wholeChar[window.player]["zoomSheetLevel"])
    {
        //document.getElementById("statSheet").style.zoom = `${window.wholeChar[player]["zoomSheetLevel"]}%`;
        applySheetZoom(window.wholeChar[window.player]["zoomSheetLevel"]);
    }
}

/**
 * Shows the Sheet tab at `level`% zoom. The frame is scaled down from its top-left corner,
 * so it is made wider and taller by 100/level to still fill the space once shrunk. Its
 * layout box stays that big, so a negative bottom margin of exactly
 * (layout height - shown height) pulls the zoom buttons back up under the sheet.
 */
function applySheetZoom(level)
{
    let frame = document.getElementById("statSheet");
    if(!frame || !level){return;}

    let scale = level / 100;
    frame.style.transformOrigin = "left top";
    frame.style.transform = `scale(${scale})`;
    frame.style.width = `${100 / scale}%`;

    if(isFull(document.getElementById("sheet"))) //Full screen: down to just above the zoom buttons
    {
        let shownPx = Math.max(200, window.innerHeight - 90);
        frame.style.height = `${shownPx / scale}px`;
        frame.style.marginBottom = `-${shownPx / scale - shownPx}px`;
        return;
    }

    let layout = (100 / level) * 50 + 40;   //Height before scaling, in vh (same as before)
    let shown = layout * scale;             //Height it takes on screen
    frame.style.height = `${layout}vh`;
    frame.style.marginBottom = `-${layout - shown}vh`;
}

/**
 * True only for a real summon that's on the summons list. isSummon was sometimes saved as the text "false", which
 * counts as true in an if(); every move, HP or status change on such a token then also
 * wrote a stray copy into playerChar/Vi/summons.
 */
function isSummonToken(id)
{
    let value = window.wholeDB[id]?.["isSummon"];
    //Only copy changes to a summon that's actually on the summons list. A numbered copy
    //(milo1 placed from the Summons screen) has no entry there, and writing just its
    //position would create a scrap entry with no name.
    let isListed = window.wholeSummons?.[id] != undefined && typeof window.wholeSummons[id] == "object";
    return (value === true || value === "true") && isListed;
}

/** Hidden quest that keeps playerChar/Vi/quests from being empty; never shown. */
const QUEST_PLACEHOLDER = "Placeholder";

/**
 * parent.js calls this when quests change: shows the active quest's title and text.
 */
export function setWholeQuests(data)
{
    let questTitle = document.getElementById("questTitle");
    let questText = document.getElementById("questText");
    
    for(let quest of Object.keys(window.wholeQuests ?? {}))
    {
        if(quest == QUEST_PLACEHOLDER){continue;}
        if(window.wholeQuests[quest]["activeQuest"])
        {
            questTitle.innerHTML = window.wholeQuests[quest]["name"];
            questText.innerHTML = richHtml(window.wholeQuests[quest]["Desc"]); //Formatting kept, anything unsafe removed
            questText.classList.add("richText");
        }
    }
}

/**
 * Hooks up the D-pad arrows, Ctrl+arrow keys, HP boxes, search bar, dice buttons and
 * quest card, and remembers which token the player controls.
 */
function init()
{
    arrows.push(document.getElementById("up"));
    arrows.push(document.getElementById("left"));
    arrows.push(document.getElementById("right"));
    arrows.push(document.getElementById("down"));
    
    maxHp.innerHTML = "/ " + window.wholeChar[window.player]["stats"]["maxHp"];
    showHpText();
    //The list updates as you type (a short pause so fast typing doesn't redraw every key)
    let searchTimer;
    searchBar[0].oninput = () => {searchFromCard = false; if(document.getElementById("searchNote")){searchNote("");} clearTimeout(searchTimer); searchTimer = setTimeout(() => {handleSearch(); switchToMatch();}, 120);};
    searchBar[0].onchange = () => {clearTimeout(searchTimer); handleSearch();};
    searchBar[0].onkeydown = (e) => {if(e.key == "Enter"){e.preventDefault(); e.stopPropagation(); searchLookup();}}; //Not in the list: look it up on Open5e (and not the dice boxes' Enter-to-roll)

    for(let arrow of arrows)
    {
        arrow.onclick = handleArrow;
        arrow.touchstart = handleArrow;
    }

    //Moving the token: Ctrl + an arrow key, Ctrl + W/A/S/D, or W/A/S/D alone when not typing in a box
    //(the browser keeps Ctrl+W for closing the tab, so plain W is the reliable way up)
    const WASD = {w: "up", a: "left", s: "down", d: "right"};
    document.addEventListener("keydown", (ev) =>
    {
        keyControl = ev;
        let typing = ev.target?.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true']") || document.getElementById("statusMenu") || document.querySelector(".popupBackdrop");
        let letter = ev.key.length == 1 ? WASD[ev.key.toLowerCase()] : null;
        if(ev.key.startsWith("Arrow")){key = ev.key.slice(5).toLowerCase(); if(ev.ctrlKey){handleArrow();} return;}
        key = undefined;
        if(!letter || ev.altKey || ev.metaKey){return;}
        if(ev.ctrlKey ? ev.shiftKey : (ev.shiftKey || typing)){return;} //Ctrl+Shift+S etc. and typing stay the browser's
        if(!currentCharacter?.[1]){return;}
        key = letter;
        handleArrow();
    });
    setMainVaribles();
    grid.onclick = function(e){handleGridClick(e);};
    currentLv = window.wholeChar[window.player]["stats"]["lv"] + "th level";
    currentToken = window.wholeChar[window.player]["currentToken"];

    //The Skill Tree tab only shows when this campaign has a tree (made on the DM Site) that isn't
    //switched off for this character; the tree's meter (e.g. Infusion Rate) shows under the stats
    onValue(dbRef("skillTree"), (snapshot) =>
    {
        let tree = snapshot.val();
        //(The DM controlling a player's token sees that character's tree)
        let token = window.wholeChar?.[window.player]?.["currentToken"];
        let whose = window.player == "Vi" && token && window.wholeChar?.[token]?.["stats"] ? token : window.player;
        let has = !!tree?.nodes && !tree.off?.[whose];
        document.querySelector('button[name="skills"]')?.classList.toggle("noSkillTreeTab", !has);
        window.skillMeter = has && tree.meter?.name && tree.meter?.stat ? tree.meter : null;
        showMeter();
    });

    for(let diceSelect of document.getElementsByClassName("diceSelect")){diceSelect.onclick = handleDiceSelect;}
    document.getElementById("questCard").onclick = handleLoadQuests;
}

/**
 * Tokens on the map for a list, sorted: creatures (and characters) first by name, then the
 * scenery (walls, floors, items: the invisible border). `keep(id)` filters them. Each comes with
 * a label like "Arcane Guard (10L)".
 */
function sortedTokens(keep = () => true)
{
    let db = window.wholeDB ?? {};
    let label = (id) => `${window.wholeChar?.[id]?.["charName"] || toTitleCase(id)} (${db[id]["xPos"] ?? "?"}${db[id]["yPos"] ?? ""})`;
    let ids = Object.keys(db).filter((id) => db[id] && typeof db[id] == "object" && !["map", "spawnPoint", "invisible"].includes(id) && db[id]["name"] && keep(id))
        .sort((x, y) => label(x).localeCompare(label(y), undefined, {numeric: true}));
    return {label, creatures: ids.filter((id) => db[id]["border"] != "invisible"), scenery: ids.filter((id) => db[id]["border"] == "invisible")};
}

/**
 * The ▾ next to the name: every token this person can control (the DM: all of them, creatures
 * first and scenery after; a player: their own token and summons). Picking one takes control of
 * it, like clicking it on the map: handy for a token that's hard to click (under a wall).
 */
let refreshTokenSwitch = () => {};
//Set up on its own, not at the end of init(), so nothing else going wrong at the start can keep it away
try{setUpTokenSwitch();} catch(error){console.error(error);}
setInterval(() => refreshTokenSwitch(), 3000); //And checked now and then, in case an update was missed
function setUpTokenSwitch()
{
    let btn = document.getElementById("tokenSwitchBtn");
    let menu = document.getElementById("tokenMenu");
    if(!btn || !menu){return;}
    let mine = (id) =>
    {
        if(window.player == "Vi"){return true;}
        if(id == window.wholeChar?.[window.player]?.["token"]?.["id"] || id == window.player){return true;}
        let title = String(window.wholeDB?.[id]?.["title"] ?? "");
        return title.split(",")[0].trim() == window.player; //A summon: its status starts with their name (as clicking it checks)
    };
    let esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
    let close = () => {menu.hidden = true; btn.setAttribute("aria-expanded", "false");};
    let fill = () =>
    {
        let {label, creatures, scenery} = sortedTokens(mine);
        let current = window.wholeChar?.[window.player]?.["currentToken"];
        let item = (id) => `<button type="button" class="tokenMenuItem${id == current ? " current" : ""}" data-id="${esc(id)}">${esc(label(id))}</button>`;
        //Scenery (walls, floors, items) waits behind Show all, unless it's what you're controlling
        let open = scenery.includes(current);
        menu.innerHTML = creatures.map(item).join("")
            + (scenery.length ? `<button type="button" class="tokenMenuAll"${open ? " hidden" : ""}>Show all (${scenery.length} scenery)</button><div class="tokenMenuScenery"${open ? "" : " hidden"}><div class="tokenMenuGroup">Scenery</div>${scenery.map(item).join("")}</div>` : "");
        return creatures.length + scenery.length;
    };
    //Hidden when there's nothing else to switch to; checked again whenever the map or the characters
    //change (the map may not have loaded yet when the page starts)
    refreshTokenSwitch = () => {if(menu.hidden){btn.hidden = sortedTokens(mine).creatures.length + sortedTokens(mine).scenery.length < 2;}};
    refreshTokenSwitch();
    fill();
    btn.onclick = (e) =>
    {
        e.stopPropagation();
        if(!menu.hidden){close(); return;}
        fill(); //Fresh each time (tokens move, appear, go)
        menu.hidden = false;
        btn.setAttribute("aria-expanded", "true");
        menu.querySelector(".current")?.scrollIntoView({block: "nearest"});
    };
    menu.onclick = (e) =>
    {
        e.stopPropagation();
        if(e.target.closest(".tokenMenuAll"))
        {
            e.target.closest(".tokenMenuAll").hidden = true;
            menu.querySelector(".tokenMenuScenery").hidden = false;
            return;
        }
        let id = e.target.closest(".tokenMenuItem")?.dataset.id;
        if(!id){return;}
        close();
        if(id == window.wholeChar?.[window.player]?.["currentToken"]){return;}
        setDoc(`playerChar/${window.player}/currentToken`, id);
        location.reload();
    };
    document.addEventListener("click", () => {if(!menu.hidden){close();}});
    document.addEventListener("keydown", (e) => {if(e.key == "Escape" && !menu.hidden){close();}});
}

/**
 * Connects all the panel buttons: the tab rows, spell-level and action-tag buttons, every
 * +/- stepper (they all share changeValue), Roll, Quick Action and Change Token.
 * Hides DM-only controls (class "isVi") from everyone except Vi, and works out the map edges.
 */
function setMainVaribles()
{   
    changeTokenBtn = document.getElementById("changeTokenBtn");
    changeTokenBtn.onclick = handleChangeToken;
    setupFullScreen();
    document.getElementById("statusMenuBtn").onclick = openStatusMenu;
    listenFavorites(); //Folders bubbles on the Actions tab need the favourites too
    buttons = document.getElementsByClassName("inOrDe");
    showControlledName();
    //Only map tokens ("tokens <id>"): a token id can also be a page class (the "invisible" token
    //matched every hidden element on the page, so Change Token and HP changes broke)
    currentCharacter = document.getElementsByClassName(`tokens ${window.wholeChar[window.player]["currentToken"]}`);
    let hiddenVi = document.getElementsByClassName("isVi");
    firstMenu = document.getElementsByClassName("firstMenu");
    for(let fButton of firstMenu){fButton.onclick = handleChangeFirstDisplay;} //for each of the first row
    secondMenu = document.getElementsByClassName("secondMenu");
    for(let sButton of secondMenu){sButton.onclick = handleChangeSecondDisplay;} //for each of the second row
    spellBtn = document.getElementsByClassName("spell");
    for(let sButton of spellBtn){sButton.onclick = handleShowSpells;} //for each of the spells row
    actionBtn = document.getElementsByClassName("action");
    for(let aButton of actionBtn){aButton.onclick = handleShowActions;} //for each of the actions row
    rollDiceBtn = document.getElementById("rollDice").onclick = handleDiceRoll;
    submitOnEnter(document.getElementById("rollDice").parentElement, () => document.activeElement?.closest("#diceRoller") ? document.getElementById("rollDice") : null); //Enter in the dice boxes rolls (only those: the search, HP and other boxes in this panel don't)
    document.getElementById("quickAction").onclick = handleQuickAction;

    if(window.player != "Vi") //If player isn't me
    {
        for(let elem of hiddenVi) //Hides the controls to change turn order
        {
            elem.style.display = "none";
        }
    }

    map = setMapValue();
    
    bounds = [map.pos[0], map.pos[25]]; //Left, Right, Up, and Down walls

    for(let button of buttons) //All + and - buttons
    {
        button.onclick = changeValue;
    }
}

/**
 * Clicking the map drops a "bubble" ring (in the player's border colour) where they
 * clicked, so everyone sees where they're pointing. map.js animates and removes it.
 */
function handleGridClick(e)
{
    let bubbleDB = {id : `${window.player}-bubble`, x : (e.offsetX * (100/zoomLevel) - map.bubble), y : (e.offsetY * (100/zoomLevel) - map.bubble), size : 1, src : window.imgs["borders"][window.wholeDB[window.wholeChar[window.player]["currentToken"]].border]};
    if(bubbleDB.src.includes("invisible")){bubbleDB.src = window.imgs["borders"]["blue"];}
    setDoc(`bubbles/${bubbleDB.id}`, bubbleDB);
}

/**
 * Opens the Quick Action overlay: the player's favourites as compact buttons, so they can
 * act on the token they just clicked without leaving the map.
 */
function handleQuickAction()
{
    let viewDiv = document.getElementById("cover");

    setQuickAction(true);
    handleFavoriteSelect();

    document.getElementById("quickDiv").children[0].classList = "center";

    for(let elm of viewDiv.children[0].children)
    {
        if(elm.id != "hideCover")
        {
            elm.classList = `invisible ${elm.classList[0]}`;
            elm.style.zIndex = "0";
        }
    }
}

/**
 * Rolls `amount` dice with `dice` sides and returns each result in a list.
 */
function basicRoll(amount, dice)
{
    let rolls = [];

    for(let i = 0; i < amount; i++) //Rolls for each dice needed
    {
        let random = Math.random();
        let roll = Math.floor(random * (parseInt(dice))) + 1; //Gives random roll
        rolls.push(roll);
    }

    return rolls; //Returns all rolls
}

/**
 * Rolls amountd(dice)+modifier and returns a message like " *2d6+3* : *(4+2)+3=* **9** ".
 * ifName: "discord" puts the player's name in front; "finalResult" returns just the total.
 * On a d20, a player holding Bardic Inspiration is asked whether to add a d6 (and it's used up).
 */
/**
 * Who is rolling, for the messages: the token being controlled (a monster's sheet name, a
 * player character the DM controls, or a token's title), else the player.
 */
function rollerName()
{
    let who = drinker();
    if(who != window.player){return window.wholeChar?.[who]?.["charName"] || toTitleCase(String(who).replace(/^@/, ""));}
    let token = window.wholeChar?.[window.player]?.["currentToken"];
    if(window.player == DM_LOGIN && token && token != window.player && window.wholeDB?.[token])
    {
        return String(window.wholeDB[token]["title"] ?? "").split(":")[0].split(",")[0].trim() || toTitleCase(token);
    }
    return window.player;
}

function diceRoller(amount, dice, modifier, ifName, opts = {})
{
    let drunk = String(dice) == "100" ? 0 : drinkBonus(); //The Drunk Campaign: +1 per drink (js/drinks.js), not on d100s
    if(drunk){modifier = (parseInt(modifier) || 0) + drunk;}
    let rolls = basicRoll(amount, dice); //rolls each die
    let shownRolls = rolls.map(String);
    //Lasting effects (js/effects.js): reroll low damage dice once, or count them as a minimum
    if(opts.reroll){rolls = rolls.map((r, i) => {if(r > opts.reroll){return r;} let again = basicRoll(1, dice)[0]; shownRolls[i] = `${r}→${again}`; return again;});}
    if(opts.min){rolls = rolls.map((r, i) => {if(r >= opts.min){return r;} shownRolls[i] = `${shownRolls[i]}→${opts.min}`; return opts.min;});}
    let sum = 0;
    let inspo = false;
    let viewMod = `${modifier}`;
    if(modifier >= 0 && !viewMod.includes("+")){viewMod = "+" + modifier;} //Adds the + if the modifier is positive
    let message = ""; 
    if(ifName == "discord"){message = `${rollerName()} rolled `;} //Creates the message for discord
    message += ` *${amount}d${dice}${viewMod}* : *(`;
    
    rolls.forEach((roll, i) => //For each die that was rolled
    {
        sum += roll; //Adds the result to the sum
        message += `${shownRolls[i]}+`; //Adds the number to the message
    });

    if(message[message.length-1] == "+") //If the last thing in the message is +
    {
        message = message.slice(0, message.length - 1); //Removes the +
    }
    
    let finalResult = sum + parseInt(modifier); //Adds the sum and modifier
    
    if(window.wholeChar[window.player]["bardicInspo"] && dice == "20")
    {
        inspo = confirm(`You have rolled a ${finalResult} on your d20. You do have a Bardic Inspiration Die, would you like to roll it and add it to the total?`);
    }

    if(inspo)
    {
        let iDice = basicRoll("1", "6");

        finalResult += parseInt(iDice);
        message += `)${viewMod}+${iDice} (Inspiration)=* **${finalResult}** `;
        deleteDoc(`playerChar/${window.player}/bardicInspo`);

        let vis = document.getElementById("inspo");
        vis.style.display = "none";
    }

    else{message += `)${viewMod}=* **${finalResult}** `;}

    if(drunk){message += `(+${drunk} from drinks) `;}
    if(ifName == "finalResult"){message = `${finalResult}`;}

    return message;
}

/**
 * The Roll button. Basic: XdY+Z from the three boxes. Checks / Saves / Misc: d20 + the bonus
 * of the chosen stat. Advantage/Disadvantage rolls twice and keeps the higher/lower.
 * The result is posted to Discord and the Display feed.
 * Saves -> InfusedRate is a d100 infusion save; and if the chosen check/save is the one the
 * DM asked for, it's sent as the answer instead.
 */
let justRoll = false; //"Just roll" was picked: roll the asked-for save as a plain roll
function handleDiceRoll()
{
    let modifier;
    
    if(document.getElementById("diceMod"))
    {
        modifier = document.getElementById("diceMod").innerHTML;
        modifier = modifier.split(": ");
    }
    
    switch(document.getElementsByClassName("selected-dice")[0].innerHTML)
    {
        case "Basic":
            let amount = parseInt(document.getElementById("diceToRoll").value);
            let dice = parseInt(document.getElementById("sides").value);
            modifier = parseInt(document.getElementById("modifier").value);
        
            if(!Number.isNaN(amount) && !Number.isNaN(dice) && !Number.isNaN(modifier)) //If all three values are given
            {
                if(document.getElementById("adv").value != "Advantage/Disadvantage") 
                { 
                    let take = parseInt(diceRoller(`${amount}`, `${dice}`, `${modifier}`, "finalResult"));
                    let take2 = parseInt(diceRoller(`${amount}`, `${dice}`, `${modifier}`, "finalResult"));
                    let usersRoll;

                    switch(document.getElementById("adv").value)
                    {
                        case "Advantage":
                            if(take > take2){usersRoll = take;} else {usersRoll = take2;}
                            break;

                        case "Disadvantage":
                            if(take < take2){usersRoll = take;} else {usersRoll = take2;}
                            break;
                    }

                    sendDiscordMessage(`${rollerName()} rolled ${amount}d${dice}+${modifier}: (${parseInt(usersRoll)-modifier})+${modifier}= ${usersRoll}. First Roll: ${take}, Second Roll: ${take2}.`);
                }

                else
                {
                    sendDiscordMessage(diceRoller(amount, dice, modifier, "discord")); //Rolls the dice given and send the result to discord
                }
            }

            else{alert("Need input in all 3 inputs.");} //If one or more of the values are missed
        break;

        case "Saves":
            if(modifier[0] == "InfusedRate")
            {
                let dc = parseInt(modifier[1]);
                let roll = diceRoller("1", "100", "0");
                roll = roll.slice(roll.indexOf("**") + 2);
                roll = roll.slice(0, roll.indexOf("**"));
                alert(roll);
                roll = parseInt(roll);

                if(roll <= dc)
                {
                    sendDiscordMessage(`${rollerName()} has failed their infusion save, with a roll of ${roll}, needed at least ${dc}.`);
                }

                else
                {
                    sendDiscordMessage(`${rollerName()} has succeeded their infusion save, with a roll of ${roll}, got above ${dc}.`);
                }
                break;
            }
        // Saves fall through into Checks, and both fall through to the normal d20 roll below.
        case "Checks":
            //The save or check the DM asked for: for that request (Response), or just a roll of its own
            if(modifier[0] == window.saveOrCheck && !justRoll)
            {
                respondOrRoll().then((choice) =>
                {
                    if(choice == "respond"){window.handleUseAction([window.wholeDB[window.player]], "{@respond}");}
                    else if(choice == "roll"){justRoll = true; try{handleDiceRoll();} finally{justRoll = false;}}
                });
                break;
            }
    
        default:
            if(document.getElementById("adv").value != "Advantage/Disadvantage") 
            { 
                let take = parseInt(diceRoller(`1`, `20`, `${modifier[1]}`, "finalResult"));
                let take2 = parseInt(diceRoller(`1`, `20`, `${modifier[1]}`, "finalResult"));
                let usersRoll;

                switch(document.getElementById("adv").value)
                {
                    case "Advantage":
                        if(take > take2){usersRoll = take;} else {usersRoll = take2;}
                        break;

                    case "Disadvantage":
                        if(take < take2){usersRoll = take;} else {usersRoll = take2;}
                        break;
                }

                sendDiscordMessage(`${rollerName()} rolled 1d20+${modifier[1]}: (${parseInt(usersRoll)-modifier[1]})+${modifier[1]}= ${usersRoll} on their ${modifier[0]}. First Roll: ${take}, Second Roll: ${take2}.`);
            }

            else
            {
                sendDiscordMessage(`${diceRoller("1", "20", modifier[1], "discord")} on their ${modifier[0]}.`);
            }
            break;
    }
}

/**
 * One of the main tab buttons was clicked: show that tab's section, hide the others,
 * and move the highlight. The ★ tab also loads the player's favourites.
 */
function handleChangeFirstDisplay()
{
    if(!this.classList.contains("Selected")) //If they have clicked a new button
    {
        emptyCards(); 
        document.getElementById("searchDiv").style.display = "none"; //Makes sure the search bar is hidden.
        searchBar[0].value = ""; //A new tab starts with a fresh search
        lastSpell = "";
        lastAbility = "";

        for(let fButton of firstMenu) //For each button in the first list
        {
            let prop;
            favorite = false; 

            if(this.name != fButton.name) //If current button isn't the button that was clicked
            {
                prop = document.getElementById(fButton.name);
                prop.style.display = "none"; //Hide's the div associated
                
                if(fButton.classList.contains("selected")) //If it was the button selected last
                {
                    fButton.classList.remove("selected");
                }
            }

            else //If this is the button that was clicked
            {
                prop = document.getElementById(this.name);
                prop.style.display = "block"; //Make it's div visible
                this.classList.add("selected");
            }
        }

        if(this.name == "favorites") //If the button clicked was the favorite button
        {
            handleFavoriteSelect();
        }

        //Actions: the search bar shows straight away (it searches the Spells / Abilities list picked)
        if(this.name == "actions" && !quickAction){spellLevel = undefined; curClass = undefined; document.getElementById("searchDiv").style.display = "block";}
    }
}

/* ------------------------------------------------------------------------------------ *
 *  Favourites and folders (the ★ tab, and Quick Action)                                 *
 *  Every favourite lives once in playerChar/<Player>/favorites/spells/<level>/<name> or *
 *  .../actions/<tag>/<name>. The first folder, named after the character, shows all of  *
 *  them. Extra folders (favorites/folders/<id>: {name, spells: {<level>: {<name>:       *
 *  true}}, actions: {...}}) only point at favourites, so the same spell can be in       *
 *  several folders and editing it changes it everywhere.                                *
 * ------------------------------------------------------------------------------------ */
let favFolder = null;            //The extra folder being viewed (null = the character's own folder)
let favoritesListening = false;  //The favourites listener is only set up once

/**
 * Opens the favourites: listens to them (once) and draws the folder bar and the
 * spell-level / ability-tag buttons. In Quick Action they go into the overlay instead.
 */
function handleFavoriteSelect()
{
    favorite = true;
    listenFavorites();
    renderFavorites();
}

/** Starts listening to the favourites (once), so the Folders bubbles know them on any tab. */
function listenFavorites()
{
    if(!favoritesListening && window.player)
    {
        favoritesListening = true;
        favoriteRef = dbRef(`playerChar/${window.player}/favorites/`); //Connects the the favorites database
        onValue(favoriteRef, (snapshot) => 
        {
            window.wholeFavorite = snapshot.val() ?? {};
            if(favorite){renderFavorites();}
        });
    }
}

/**
 * The favourites in the folder being viewed: {spells: {<level>: {<name>: spell}}, actions: {...}}.
 * Includes the "hold" entries, which become the Create New buttons.
 */
function favoritesView()
{
    let all = window.wholeFavorite ?? {};
    let folder = favFolder ? all["folders"]?.[favFolder] : null;

    if(!folder) //The character's own folder: every favourite except ones taken out of it
    {
        let hidden = all["notInMain"] ?? {};
        let mainOnly = (kind) =>
        {
            let out = {};
            for(let [group, names] of Object.entries(all[kind] ?? {}))
            {
                for(let [name, item] of Object.entries(names ?? {}))
                {
                    if(!hidden[kind]?.[group]?.[name]){(out[group] ??= {})[name] = item;}
                }
            }
            out["hold"] = all[kind]?.["hold"] ?? {hold: "hold"}; //Create New
            return out;
        };
        return {spells: mainOnly("spells"), actions: mainOnly("actions")};
    }

    let pick = (kind) =>
    {
        let out = {};
        for(let [group, names] of Object.entries(folder[kind] ?? {}))
        {
            for(let name of Object.keys(names ?? {}))
            {
                let item = all[kind]?.[group]?.[name];
                if(item){(out[group] ??= {})[name] = item;}
            }
        }
        out["hold"] = {hold: "hold"}; //Create New
        return out;
    };

    return {spells: pick("spells"), actions: pick("actions")};
}

/**
 * Draws the folder bar and the spell-level / ability-tag buttons for the folder being viewed.
 */
function renderFavorites()
{
    if(favFolder && !window.wholeFavorite?.["folders"]?.[favFolder]){favFolder = null;} //Folder was deleted

    let spellDiv = document.getElementById("spellsF");
    let actionDiv = document.getElementById("abilityF");
    let folderDiv = document.getElementById("favFolders");

    if(quickAction == true)
    {
        spellDiv = document.getElementById("spellsFQ");
        actionDiv = document.getElementById("abilityFQ");
        folderDiv = document.getElementById("favFoldersQ");

        if(!folderDiv) //The overlay's folder bar is made when Quick Action opens
        {
            folderDiv = document.createElement("div");
            folderDiv.id = "favFoldersQ";
            document.getElementById("quickDiv").appendChild(folderDiv);
        }
    }

    renderFolderBar(folderDiv);

    spellDiv.replaceChildren();
    actionDiv.replaceChildren();
    spellDiv.classList.add("center"); //Centers the spells
    actionDiv.classList.add("center"); //Centers the actions

    let view = favoritesView();

    for(let spellLv of Object.keys(view["spells"])) //For each spell level in this folder
    {
        let lvlBtn = document.createElement("button"); //Creates the button
        lvlBtn.name = spellLv;
        lvlBtn.classList = "gridButton spell";
        lvlBtn.innerHTML = `Lvl ${spellLv}`;
        lvlBtn.onclick = handleShowSpells;
        if(spellLv == "0"){lvlBtn.innerHTML = "Cantrips";} //If the spell level is 0 change the name to cantrips
        else if(spellLv == "hold"){if(!quickAction){lvlBtn.innerHTML = "Create New Spell"; lvlBtn.onclick = handleCreateNew;} else{continue;}} //After they reach the last button make it the create new button
        spellDiv.appendChild(lvlBtn); //Adds the buttons to the div
    }

    for(let actionTag of Object.keys(view["actions"])) //For each ability tag in this folder
    {
        let tagBtn = document.createElement("button"); //Creates the button
        tagBtn.name = actionTag;
        tagBtn.classList = "gridButton action";
        tagBtn.innerHTML = `${actionTag}`;
        tagBtn.onclick = handleShowActions;
        if(actionTag == "hold"){if(!quickAction){tagBtn.innerHTML = "Create New Ability"; tagBtn.onclick = handleCreateNew;} else{continue;}} //After they reach the last button make it the create new button
        actionDiv.appendChild(tagBtn); //Adds the buttons to the div
    }
}

/**
 * The row of folders: the character's own folder, their extra folders, and (outside Quick
 * Action) New Folder, plus Rename / Delete Folder while an extra folder is open.
 */
function renderFolderBar(folderDiv)
{
    if(!folderDiv){return;}
    folderDiv.replaceChildren();
    folderDiv.className = "center favFolders";

    let folders = window.wholeFavorite?.["folders"] ?? {};
    let button = (label, cls, onclick) =>
    {
        let b = document.createElement("button");
        b.className = "gridButton " + cls;
        b.textContent = label;
        b.onclick = onclick;
        folderDiv.appendChild(b);
        return b;
    };

    let open = (id) => () =>
    {
        if(favFolder == id){return;}
        favFolder = id;
        spellLevel = undefined;
        curClass = undefined;
        emptyCards();
        renderFavorites();
    };

    let own = button(toTitleCase(window.player), "favFolder", open(null));
    own.title = "All your favourites";
    if(favFolder == null){own.classList.add("selected");}

    let ids = Object.keys(folders).sort((x, y) => String(folders[x]?.["name"]).localeCompare(String(folders[y]?.["name"])));
    for(let id of ids)
    {
        let b = button(folders[id]?.["name"] ?? id, "favFolder", open(id));
        if(favFolder == id){b.classList.add("selected");}
    }

    if(quickAction){return;}

    button("+ New Folder", "favFolderTool", newFavFolder);

    if(favFolder)
    {
        button("Rename Folder", "favFolderTool", renameFavFolder);

        let del = button("Delete Folder", "favFolderTool", function()
        {
            //Two clicks, like Manage Tokens. Only the folder goes; its spells stay in your favourites.
            if(!this.dataset.armed)
            {
                this.dataset.armed = "1";
                this.textContent = "Click again to delete";
                setTimeout(() => {if(this.isConnected){delete this.dataset.armed; this.textContent = "Delete Folder";}}, 4000);
                return;
            }

            deleteDoc(`playerChar/${window.player}/favorites/folders/${favFolder}`);
            favFolder = null;
            emptyCards();
        });
        del.title = "Removes the folder only; its spells and abilities stay in your favourites";
    }
}

/** A folder's database key from its name ("Arcane Guard" -> "arcaneGuard"), unique. */
function folderKey(name)
{
    let words = name.replace(/[^A-Za-z0-9 ]/g, " ").trim().split(/\s+/).filter(Boolean);
    let key = words.map((w, i) => i == 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()).join("") || "folder";
    let folders = window.wholeFavorite?.["folders"] ?? {};
    let unique = key;
    for(let n = 2; folders[unique]; n++){unique = key + n;}
    return unique;
}

async function newFavFolder()
{
    let name = await showPopup({title: "New folder", message: "What should the folder be called?", input: {placeholder: "e.g. Arcane Guard"}, buttons: [{label: "Cancel", value: null}, {label: "Create", value: true, primary: true}]});
    name = String(name ?? "").trim();
    if(!name){return;}

    let id = folderKey(name);
    window.wholeFavorite ??= {};
    (window.wholeFavorite["folders"] ??= {})[id] = {name}; //Show it straight away
    favFolder = id;
    setDoc(`playerChar/${window.player}/favorites/folders/${id}/name`, name);
    emptyCards();
    renderFavorites();
}

async function renameFavFolder()
{
    let current = window.wholeFavorite?.["folders"]?.[favFolder]?.["name"] ?? "";
    let name = await showPopup({title: "Rename folder", input: {value: current}, buttons: [{label: "Cancel", value: null}, {label: "Rename", value: true, primary: true}]});
    name = String(name ?? "").trim();
    if(name && name != current){setDoc(`playerChar/${window.player}/favorites/folders/${favFolder}/name`, name);}
}

/** True if the favourite is in the character's own folder (not taken out of it). */
function inMainFolder(kind, group, name)
{
    return !window.wholeFavorite?.["notInMain"]?.[kind]?.[group]?.[name];
}

/** How many folders (the character's own one included) hold this favourite. */
function folderCount(kind, group, name)
{
    let folders = window.wholeFavorite?.["folders"] ?? {};
    let count = inMainFolder(kind, group, name) ? 1 : 0;
    for(let id of Object.keys(folders)){if(folders[id]?.[kind]?.[group]?.[name]){count++;}}
    return count;
}

/**
 * The Folders row on a spell / ability card: a bubble for the character's own folder and
 * one per extra folder (✓ = it's in that folder), plus "+ New Folder". It works the same
 * whether or not the card is a favourite yet:
 *   ticking a folder favourites it there (only there, unless their own folder is ticked too)
 *   unticking the last folder removes it from favourites
 * `item` is what gets saved when it becomes a favourite.
 */
function folderChips(kind, group, name, item)
{
    let base = `playerChar/${window.player}/favorites`;
    let all = window.wholeFavorite ?? {};
    let folders = all["folders"] ?? {};
    let ids = Object.keys(folders).sort((x, y) => String(folders[x]?.["name"]).localeCompare(String(folders[y]?.["name"])));

    let favourited = !!all[kind]?.[group]?.[name];
    let isIn = {"": favourited && inMainFolder(kind, group, name)};
    for(let id of ids){isIn[id] = favourited && !!folders[id]?.[kind]?.[group]?.[name];}

    let row = document.createElement("div");
    row.className = "favFolderChips";
    let label = document.createElement("span");
    label.textContent = "Folders:";
    row.appendChild(label);

    let chips = [];
    let setStar = (on) =>
    {
        let star = row.closest(".card")?.querySelector("#favoriteBtn") ?? document.getElementById("favoriteBtn");
        if(star){star.src = on ? "images/favorited.png" : "images/unFavorite.png";}
    };
    let refresh = () =>
    {
        for(let chip of chips)
        {
            let on = !!isIn[chip.dataset.folder];
            chip.classList.toggle("on", on);
            chip.title = on ? "In this folder: click to take it out" : "Click to put it in this folder";
        }
    };

    let tick = (id, on) =>
    {
        let count = Object.values(isIn).filter(Boolean).length;

        if(on)
        {
            if(!favourited) //Becomes a favourite, in just this folder
            {
                setDoc(`${base}/${kind}/${group}/${name}`, item);
                favourited = true;
                if(id != ""){setDoc(`${base}/notInMain/${kind}/${group}/${name}`, true);}
                setStar(true);
            }

            if(id == ""){deleteDoc(`${base}/notInMain/${kind}/${group}/${name}`);}
            else{setDoc(`${base}/folders/${id}/${kind}/${group}/${name}`, true);}
        }

        else if(count <= 1) //Its last folder: no longer a favourite
        {
            deleteDoc(`${base}/${kind}/${group}/${name}`);
            removeFolderRefs(kind, group, name);
            favourited = false;
            setStar(false);
        }

        else
        {
            if(id == ""){setDoc(`${base}/notInMain/${kind}/${group}/${name}`, true);}
            else{deleteDoc(`${base}/folders/${id}/${kind}/${group}/${name}`);}
        }

        isIn[id] = on;
        refresh();
    };

    let addChip = (id, text) =>
    {
        let chip = document.createElement("button");
        chip.className = "statusChip";
        chip.dataset.folder = id;
        chip.textContent = text;
        chip.onclick = (e) => {e.stopPropagation(); tick(id, !isIn[id]);};
        chips.push(chip);
        newBtn ? row.insertBefore(chip, newBtn) : row.appendChild(chip);
        return chip;
    };

    let newBtn = null;
    addChip("", toTitleCase(window.player));
    for(let id of ids){addChip(id, folders[id]?.["name"] ?? id);}

    //"+ New Folder": turns into a name box; Enter makes the folder and puts this card in it
    newBtn = document.createElement("button");
    newBtn.className = "statusChip favNewFolder";
    newBtn.textContent = "+ New Folder";
    newBtn.onclick = (e) =>
    {
        e.stopPropagation();
        let box = document.createElement("input");
        box.className = "favNewFolderBox";
        box.placeholder = "Folder name, then Enter";
        newBtn.replaceWith(box);
        box.focus();

        let finished = false;
        let done = (save) =>
        {
            if(finished){return;} //Enter, then the blur that follows
            finished = true;
            let folderName = box.value.trim();
            box.replaceWith(newBtn);
            if(!save || !folderName){return;}

            let id = folderKey(folderName);
            window.wholeFavorite ??= {};
            (window.wholeFavorite["folders"] ??= {})[id] = {name: folderName};
            setDoc(`${base}/folders/${id}/name`, folderName);
            isIn[id] = false;
            addChip(id, folderName);
            tick(id, true);
        };

        box.onclick = (e) => e.stopPropagation();
        box.onkeydown = (e) => {e.stopPropagation(); if(e.key == "Enter"){done(true);} else if(e.key == "Escape"){done(false);}};
        box.onblur = () => {if(box.isConnected){done(true);}};
    };
    row.appendChild(newBtn);

    refresh();
    return row;
}

/** Redraws the card's Folders bubbles (after the star changed things). */
function refreshFolderChips(kind, group, name)
{
    let old = document.querySelector("#optionDiv .favFolderChips");
    if(!old){return;}
    setTimeout(() =>
    {
        let item = window.wholeFavorite?.[kind]?.[group]?.[name] ?? (kind == "spells" ? window.wholeSpells?.[group]?.[name] : window.wholeActions?.[group]?.[name]);
        if(old.isConnected){old.replaceWith(folderChips(kind, group, name, item));}
    }, 50);
}

/**
 * Keeps folders pointing at a favourite after it's renamed or moved to another level/tag
 * (and adds it to the open folder when it was made there).
 */
function moveFolderRefs(kind, oldGroup, oldName, newGroup, newName)
{
    let folders = window.wholeFavorite?.["folders"] ?? {};

    if(!inMainFolder(kind, oldGroup, oldName) && (oldGroup != newGroup || oldName != newName))
    {
        deleteDoc(`playerChar/${window.player}/favorites/notInMain/${kind}/${oldGroup}/${oldName}`);
        setDoc(`playerChar/${window.player}/favorites/notInMain/${kind}/${newGroup}/${newName}`, true);
    }

    for(let id of Object.keys(folders))
    {
        let had = !!folders[id]?.[kind]?.[oldGroup]?.[oldName];
        let moved = oldGroup != newGroup || oldName != newName;

        if(had && moved)
        {
            deleteDoc(`playerChar/${window.player}/favorites/folders/${id}/${kind}/${oldGroup}/${oldName}`);
        }

        if((had && moved) || (id == favFolder && !had))
        {
            setDoc(`playerChar/${window.player}/favorites/folders/${id}/${kind}/${newGroup}/${newName}`, true);
        }
    }
}

/** Takes a favourite out of every folder (when it's removed from favourites). */
function removeFolderRefs(kind, group, name)
{
    if(!inMainFolder(kind, group, name)){deleteDoc(`playerChar/${window.player}/favorites/notInMain/${kind}/${group}/${name}`);}
    let folders = window.wholeFavorite?.["folders"] ?? {};
    for(let id of Object.keys(folders))
    {
        if(folders[id]?.[kind]?.[group]?.[name]){deleteDoc(`playerChar/${window.player}/favorites/folders/${id}/${kind}/${group}/${name}`);}
    }
}

/**
 * Spells / Abilities toggle under the Actions tab: shows that list of buttons and the search bar.
 */
function handleChangeSecondDisplay()
{
    if(!this.classList.contains("Selected"))
    {
        emptyCards();

        spellLevel = undefined;
        curClass = undefined;
        document.getElementById("searchDiv").style.display = "block"; //Displays search bar

        for(let sButton of secondMenu) //For each button in the second list
        {
            let prop;

            if(this.name != sButton.name) //If button isn't the one that was clicked
            {
                prop = document.getElementById(sButton.name);
                prop.style.display = "none"; //Hides associated div
                
                if(sButton.classList.contains("selected")) //If button was last one clicked
                {
                    sButton.classList.remove("selected");
                }
            }

            else //If button is the one that was clicked
            {
                prop = document.getElementById(this.name);
                prop.style.display = "block"; //Shows the correct div
                this.classList.add("selected");
            }
        }

        for(let spell of spellBtn){if(spell.classList.contains("selected")){spell.classList.remove("selected");}} //Unselects buttons if they were previously clicked
        for(let action of actionBtn){if(action.classList.contains("selected")){action.classList.remove("selected");}} //Unselects buttons if they were previously clicked

        //Text already in the search: look for it in the other list
        if(document.getElementById("searchNote")){searchNote("");}
        if(this.closest("#actions") && searchBar[0].value.trim() && !searchFromCard){handleSearch(); switchToMatch();}
    }
}

/**
 * Saves the temp-HP box (never below 0) to the token on the map, to the player's own
 * token copy if it's theirs, and to the DM's summon list if it's a summon.
 */
function tempHpUpdate()
{
    let tHp = parseInt(tempHp.value);
    
    if(tHp < 0) //If the hp was decreased into the negatives
    {
        tempHp.value = "0";
    }

    setDoc(`currentMap/${currentCharacter[0].classList[1]}/tempHp`, tempHp.value);

    if(window.player == currentCharacter[0].classList[1]){setDoc(`playerChar/${window.player}/token/tempHp`, tempHp.value);}
    if(isSummonToken(currentCharacter[0].classList[1])){setDoc(`playerChar/Vi/summons/${currentCharacter[0].classList[1]}/tempHp`, tempHp.value);}
}

/**
 * Shared handler for every +/- stepper; the button's name says which one:
 *   current / temp   HP up or down (current is meant to stay between 0 and max)
 *   zoom             map zoom 70%–170% (saved per player)
 *   zoomSheet        sheet zoom 30%–100%
 *   title            add/remove the keyword in the status box to the token's title. Players
 *                    always keep their own name and "Infused" in it.
 *   turn             DM's arrows to move the current turn
 */
function changeValue()
{
    let cHp = parseInt(currentHp.value) || 0;
    // maxHp is the "/ 24" heading (not an input), so read the number out of its text
    let mHp = parseInt(maxHp.innerHTML.replace("/", ""));
    let tHp = parseInt(tempHp.value) || 0;
    let modifier = this.innerHTML;

    switch(this.name) //Checks case on the property of which name was clicked
    {
        case "current": 
            if(modifier == "+") //If plus button is clicked
            {
                if(!(cHp + 1 > mHp)) //If the current hp + 1 isn't higher then the max hp can go
                {
                    currentHp.value = `${cHp + 1}`; //Adds one to the current hp
                }
            }

            else //minus button is clicked
            {
                if(!(cHp - 1 < 0)) //If current hp - 1 isn't in the negatives
                {
                    currentHp.value = `${cHp - 1}`; //Minus one from the current hp
                }
            }

            showHpText();
            updateHp();
            break;
        
        case "temp":
            if(modifier == "+") //If plus button is clicked
            {
                tempHp.value = `${tHp + 1}`; //Increases your temp hp by one
            }

            else //minus button is clicked
            {
                if(tHp > 0) //If temp hp - 1 isn't in the negatives
                {
                    tempHp.value = `${tHp - 1}`; //Minus one from the temp hp
                }
            }

            showHpText();
            tempHpUpdate();
            break; 

        case "zoom":
            let zoomLevel = 100; if(window.wholeChar[window.player]["zoomLevel"]){zoomLevel = window.wholeChar[window.player]["zoomLevel"];}
            if(modifier == "+") //If plus button is 
            {
                if(zoomLevel < 170){zoomLevel += 10;}
            }

            else //minus button is clicked
            {
                zoomLevel -= 10;
                if (zoomLevel < 70){zoomLevel = 70;}
            }

            setDoc(`playerChar/${window.player}/zoomLevel`, zoomLevel);
            break;

        case "zoomSheet":
            let zoomSheetLevel = 100; if(window.wholeChar[window.player]["zoomSheetLevel"]){zoomSheetLevel = window.wholeChar[window.player]["zoomSheetLevel"];}
            if(modifier == "+") //If plus button is 
            {
                if(zoomSheetLevel < 100){zoomSheetLevel += 10;}
            }

            else //minus button is clicked
            {
                zoomSheetLevel -= 10;
                if (zoomSheetLevel < 30){zoomSheetLevel = 30;}
            }

            setDoc(`playerChar/${window.player}/zoomSheetLevel`, zoomSheetLevel);
            break;
        
        case "title":
        {
            //Command line: + adds the typed keyword(s), - removes them (commas separate several)
            let typed = statusParts(toTitleCase(document.getElementById("status").value));
            let parts = statusParts(document.getElementById("title").innerHTML);

            if(modifier == "+"){for(let word of typed){if(!parts.includes(word)){parts.push(word);}}}
            else{parts = parts.filter((part) => !typed.includes(part));}

            document.getElementById("status").value = ""; //Ready for the next one
            commitStatus(parts);
            break;
        }
        
        case "turn":
            if(modifier == "↓") //If plus button is clicked
            {
                handleChangeInTurn("up");
            }

            else //minus button is clicked
            {
                handleChangeInTurn("down");
            }
            return;
    }
}

/* ------------------------------------------------------------------------------------ *
 *  Status menu                                                                          *
 *  The "Change Status" button under the Status line opens a picker for the token        *
 *  keywords (the title words map.js reads: Large, Top, Rotate 45, Dup X4...).           *
 *  Everything saves straight away. The command line at the bottom still takes any       *
 *  keyword by hand with + / -.                                                          *
 * ------------------------------------------------------------------------------------ */

/** "Status: Mistah, Large, Rotate 45," (or a bare title) -> ["Mistah", "Large", "Rotate 45"] */
function statusParts(text)
{
    let body = String(text ?? "");
    if(body.includes(":")){body = body.slice(body.indexOf(":") + 1);}
    return body.split(",").map((part) => part.trim()).filter((part) => part != "" && part != ".");
}

/**
 * Saves a new status for the token being controlled: updates the Status line, the map
 * token, the character's own token and (for summons) the DM's summon list. A player's
 * status always starts with their name (it's how they control their summons), plus
 * "Infused" in the Infused campaign.
 */
function commitStatus(parts)
{
    parts = parts.map((part) => part.trim()).filter((part) => part != "" && part != ".");

    if(window.player != "Vi")
    {
        parts = parts.filter((part) => part != window.player);
        parts.unshift(window.player);
        if(window.campaign == "infused" && !parts.includes("Infused")){parts.splice(1, 0, "Infused");}
    }

    let title = parts.length ? parts.join(", ") + "," : " "; //Never "": a blank status is " "
    document.getElementById("title").innerHTML = "Status: " + title.trim();

    setDoc(`currentMap/${currentToken}/title`, title);
    if(currentToken == window.player){setDoc(`playerChar/${window.player}/token/title`, title);}
    if(isSummonToken(currentCharacter[0]?.classList[1])){setDoc(`playerChar/Vi/summons/${currentCharacter[0].classList[1]}/title`, title);}

    if(document.getElementById("statusMenu")){drawStatusMenu();}
}

// The pickable keywords. match: finds this keyword among the status words. make: the word to
// save. nums: number boxes (value, min, max). dm: only shown to Vi.
const STATUS_CHIPS =
[
    {card: "look", label: "Invisible", hint: "Only you can see your token", match: /^Invisible$/i, make: () => "Invisible"},
    {card: "look", label: "Hidden", hint: "Only the DM and the token's owner see it", match: /^Hidden$/i, make: () => "Hidden", dm: true},
    {card: "look", label: "Flip X", hint: "Mirror left to right", match: /^Flip\s*X$/i, make: () => "FlipX"},
    {card: "look", label: "Flip Y", hint: "Mirror top to bottom", match: /^Flip\s*Y$/i, make: () => "FlipY"},
    {card: "look", label: "Rotate", unit: "°", hint: "Turn clockwise (negative turns the other way)", match: /^Rot(?:ate)?\s*(-?\d+(?:\.\d+)?)$/i, nums: [[90, -360, 360]], make: (d) => `Rotate ${d}`},
    {card: "look", label: "Opacity", unit: "%", hint: "How see-through it is", match: /^Opac\s*(\d+)$/i, nums: [[50, 5, 95]], make: (o) => `Opac${String(o).padStart(2, "0")}`},
    {card: "repeat", label: "Dup X", hint: "Copies to the right", match: /^Dup\s*X\s*(\d+)$/i, nums: [[2, 1, 25]], make: (n) => `Dup X${n}`},
    {card: "repeat", label: "Dup Y", hint: "Copies downward", match: /^Dup\s*Y\s*(\d+)$/i, nums: [[2, 1, 25]], make: (n) => `Dup Y${n}`},
    {card: "repeat", label: "Dup XY", join: "×", hint: "Fills a box: wide × tall", match: /^Dup\s*XY\s*(\d+)(?:\s*x\s*(\d+))?$/i, nums: [[3, 1, 25], [3, 1, 25]], make: (w, h) => w == h ? `Dup XY${w}` : `Dup XY${w}x${h}`},
    {card: "repeat", label: "Exp X", hint: "Stretches to the right", match: /^Exp\s*X\s*(\d+)$/i, nums: [[2, 1, 26]], make: (n) => `Exp X${n}`},
    {card: "repeat", label: "Exp Y", hint: "Stretches downward", match: /^Exp\s*Y\s*(\d+)$/i, nums: [[2, 1, 26]], make: (n) => `Exp Y${n}`}
];

// Size and layer: one choice each, picked from a dropdown
const STATUS_SELECTS =
[
    {label: "Size", options: ["Medium", "Large", "Huge", "Gargantuan"], hint: "Large 2×2, Huge 3×3, Gargantuan 4×4"},
    {label: "Layer", options: ["Normal", "Top", "Bottom"], hint: "Above or below other tokens"}
];

// Conditions put on the token by hand (saved as lasting effects, so they show as icons on the map
// and change rolls like a spell's would). "Asleep" is Unconscious that ends when it takes damage.
const STATUS_CONDITIONS = ["Asleep", "Blinded", "Charmed", "Deafened", "Exhaustion", "Frightened", "Grappled", "Incapacitated", "Paralyzed", "Petrified", "Poisoned", "Prone", "Restrained", "Stunned", "Unconscious"];

/** The condition toggles for the status menu's Conditions, Size & Position card. */
function conditionChips()
{
    let tokenId = currentToken;
    let wrap = document.createElement("div");
    wrap.className = "statusConditions";
    let heading = document.createElement("span");
    heading.className = "statusLabel";
    heading.textContent = "Conditions";
    wrap.appendChild(heading);
    let grid = document.createElement("div");
    grid.className = "statusCondGrid";
    let has = (cond, e) => cond == "Asleep" ? e.mods?.endsOnDamage && (e.mods?.conditions ?? []).includes("Unconscious") : (e.mods?.conditions ?? []).includes(cond) && !(cond == "Unconscious" && e.mods?.endsOnDamage);
    for(let cond of STATUS_CONDITIONS)
    {
        let on = effectsOn(tokenId).filter((e) => has(cond, e));
        let chip = document.createElement("button");
        chip.className = "statusChip" + (on.length ? " on" : "");
        chip.textContent = cond;
        chip.title = on.length ? `On from ${on.map((e) => e.name + (e.byName ? ` (${e.byName})` : "")).join(", ")}. Click to remove.` : `Give ${nameOf(tokenId)} the ${cond} condition`;
        chip.onclick = () =>
        {
            if(on.length){for(let e of on){endEffect(tokenId, e.id);}}
            else
            {
                let mods = conditionMods(cond == "Asleep" ? "unconscious" : cond);
                if(cond == "Asleep"){mods.endsOnDamage = true; mods.notes = [...(mods.notes ?? []), "Wakes up if it takes damage or someone uses an action to shake it awake"];}
                addEffect(tokenId, {name: cond, from: cond, by: "status", byName: "", expires: null, conc: false, mods});
            }
            drawStatusMenu();
        };
        grid.appendChild(chip);
    }
    wrap.appendChild(grid);
    return wrap;
}

/** Opens the status menu (a popup over the dashboard). */
function openStatusMenu()
{
    if(!document.getElementById("statusMenu"))
    {
        let overlay = document.createElement("div");
        overlay.id = "statusMenu";
        overlay.onclick = (e) => {if(e.target == overlay){closeStatusMenu();}}; //Click outside to close
        document.body.appendChild(overlay);
        document.addEventListener("keydown", statusMenuKeys);
    }

    drawStatusMenu();
}

function closeStatusMenu()
{
    document.getElementById("statusMenu")?.remove();
    document.removeEventListener("keydown", statusMenuKeys);
}

function statusMenuKeys(e)
{
    if(e.key == "Escape"){closeStatusMenu();}
}

/** (Re)draws the menu from the current Status line. */
function drawStatusMenu()
{
    let overlay = document.getElementById("statusMenu");
    let parts = statusParts(document.getElementById("title").innerHTML);
    let typedBefore = document.getElementById("status")?.value ?? "";

    let el = (tag, cls, text) => {let e = document.createElement(tag); if(cls){e.className = cls;} if(text != undefined){e.textContent = text;} return e;};
    let card = (title) => {let c = el("section", "statusCard"); c.appendChild(el("h4", "", title)); return c;};

    let box = el("div", "statusBox");
    box.appendChild(el("h3", "", "Status"));

    //What's on now
    let current = el("div", "statusCurrent");
    let shown = parts.filter((part) => window.player == "Vi" || (part != window.player && part != "Infused"));
    if(shown.length == 0){current.appendChild(el("span", "statusNone", "No keywords on"));}
    for(let part of shown){current.appendChild(el("span", "statusTag", part));}
    box.appendChild(current);

    let cards = el("div", "statusCards");

    //Conditions, Size & Position
    let sizeCard = card("Conditions, Size & Position");
    for(let pick of STATUS_SELECTS)
    {
        let row = el("label", "statusRow");
        row.appendChild(el("span", "statusLabel", pick.label));
        let select = el("select");
        for(let option of pick.options){select.appendChild(new Option(option, option));}
        select.value = pick.options.find((option) => parts.includes(option)) ?? pick.options[0];
        select.onchange = () =>
        {
            let rest = parts.filter((part) => !pick.options.includes(part));
            if(select.selectedIndex > 0){rest.push(select.value);} //The first option means "none"
            commitStatus(rest);
        };
        row.appendChild(select);
        row.title = pick.hint;
        sizeCard.appendChild(row);
    }
    sizeCard.appendChild(conditionChips());
    cards.appendChild(sizeCard);

    //Look, and Repeat & Stretch: toggle chips
    for(let [key, heading] of [["look", "Look"], ["repeat", "Repeat & Stretch"]])
    {
        let chipCard = card(heading);

        for(let chip of STATUS_CHIPS.filter((c) => c.card == key && (!c.dm || window.player == "Vi")))
        {
            let found = parts.find((part) => chip.match.test(part));
            let values = (chip.nums ?? []).map(([start], i) =>
            {
                let m = found?.match(chip.match);
                return m?.[i + 1] ?? (i == 1 ? m?.[1] : undefined) ?? start; //Dup XY3 = 3 × 3
            });

            let row = el("div", "statusRow");
            let button = el("button", "statusChip" + (found ? " on" : ""), chip.label);
            button.title = chip.hint;
            row.appendChild(button);

            let inputs = [];
            (chip.nums ?? []).forEach(([start, min, max], i) =>
            {
                if(i > 0){row.appendChild(el("span", "statusJoin", chip.join ?? ""));}
                let input = el("input", "statusNum");
                input.type = "number";
                input.min = min; input.max = max; input.value = values[i];
                input.setAttribute("aria-label", `${chip.label} ${i == 0 ? "" : "height"}`.trim());
                inputs.push(input);
                row.appendChild(input);
            });
            if(chip.unit){row.appendChild(el("span", "statusJoin", chip.unit));}

            //The keyword built from the boxes (each kept inside its min/max)
            let build = () => chip.make(...inputs.map((input, i) =>
            {
                let [start, min, max] = chip.nums[i];
                let n = Math.round(parseFloat(input.value));
                return isNaN(n) ? start : Math.min(max, Math.max(min, n));
            }));
            let without = () => parts.filter((part) => !chip.match.test(part));

            button.onclick = () => commitStatus(found ? without() : [...without(), build()]);
            for(let input of inputs){input.onchange = () => {if(found){commitStatus([...without(), build()]);}};} //Changing a number updates it if it's on

            chipCard.appendChild(row);
        }

        cards.appendChild(chipCard);
    }

    //Command line: any keyword by hand
    let lineCard = card("Command line");
    lineCard.classList.add("statusLine");
    let line = el("div", "statusRow");
    let minus = el("button", "inOrDe", "-");
    let input = el("input");
    let plus = el("button", "inOrDe", "+");
    minus.name = plus.name = "title";
    minus.onclick = plus.onclick = changeValue;
    input.id = "status";
    input.type = "text";
    input.placeholder = "e.g. Rotate 45, Large";
    input.value = typedBefore;
    input.onkeydown = (e) => {if(e.key == "Enter"){plus.click();}};
    line.appendChild(minus);
    line.appendChild(input);
    line.appendChild(plus);
    lineCard.appendChild(line);
    lineCard.appendChild(el("p", "statusHint", "+ adds what you type, - removes it. Separate several with commas."));
    cards.appendChild(lineCard);

    box.appendChild(cards);

    let done = el("button", "gridButton statusDone", "Save");
    done.onclick = closeStatusMenu;
    box.appendChild(done);

    overlay.replaceChildren(box);
}

/**
 * Saves one turn-order entry with selected = "true" (its turn) or "false".
 */
function changeTOValue(data, isSet)
{
    let sel = "false"; //Assume that we are unsetting selected
    
    if(isSet == "set") //If we are setting selected
    {
        sel = "true";
    }

    setDoc(`currentTO/${data.charName}`,
    {
        charName : data.charName,
        position : data.position,
        selected : sel
    }); //Updates the data
}

/**
 * Moves "whose turn it is" to the next (or previous) position. Going past the last
 * position wraps to the first and adds one to the turn counter (and the reverse).
 */
function handleChangeInTurn(direction)
{
    let curSelected;
    let newSelected;
    let newPosition;
    let currentTurn = window.wholeTO["Var"]["currentTurn"];

    for(let key of Object.keys(window.wholeTO)) //For each turn of the turn order
    {
        if(window.wholeTO[key].selected == "true") //If the current turn is this turn
        {
            curSelected = key; 
            break;
        }
    }

    if(direction == "up") //If the + button is hit
    {
        if(window.wholeTO[curSelected].position == Object.keys(window.wholeTO).length - 1){newPosition = "1"; setDoc("currentTO/Var/currentTurn", currentTurn + 1);} //If the selected is the last one in the order move to the beginning
        else{newPosition = `${parseInt(window.wholeTO[curSelected].position) + 1}`} //Else move down one in the order
    }
        
    else if(direction == "down") //If the - button is hit
    {
        if(window.wholeTO[curSelected].position == "1"){newPosition = `${Object.keys(window.wholeTO).length - 1}`; setDoc("currentTO/Var/currentTurn", currentTurn - 1);} //If the selected is the first one in the order move to the end
        else{newPosition = `${parseInt(window.wholeTO[curSelected].position) - 1}`} //Else move up one in the order
    }

    for(let key of Object.keys(window.wholeTO)) //For each turn in the turn order
    {
        if(direction == "up" && window.wholeTO[key].position == newPosition){newSelected = key; break;} //If we are moving up in turn order and the current turn is the new turn
        else if(direction == "down" && window.wholeTO[key].position == newPosition){newSelected = key; break;} //If we are moving down in turn order and the current turn is the new turn
    }

    if(document.getElementById(`${curSelected}-div`)) //If the turns are currently visible
    {
        document.getElementById(`${curSelected}-div`).classList.remove("selected"); //Removes selected class from last turn
        document.getElementById(`${newSelected}-div`).classList.add("selected"); //Adds selected class to the new turn
    }

    changeTOValue(window.wholeTO[curSelected], "unset");
    changeTOValue(window.wholeTO[newSelected], "set");
}

/**
 * Saves a new grid position for the controlled token after converting pixels back to
 * a column number / row letter. Also updates the player's token copy or the summon list.
 */
function moveChar(xPos, yPos)
{
    let x, y;
    x = map.xPos[map.pos.indexOf(xPos)];
    y = map.yPos[map.pos.indexOf(yPos)];
    
    let currentId = currentCharacter[0].classList[1];
    
    setDoc(`currentMap/${currentId}/xPos`, x);
    setDoc(`currentMap/${currentId}/yPos`, y);
    
    if(currentId == window.player)
    {
        setDoc(`playerChar/${window.player}/token/xPos`, x);
        setDoc(`playerChar/${window.player}/token/yPos`, y);
    }
    if(isSummonToken(currentId))
    {
        setDoc(`playerChar/Vi/summons/${currentId}/xPos`, x);
        setDoc(`playerChar/Vi/summons/${currentId}/yPos`, y);
    }
}

/**
 * Shows the HP as text between the - and + buttons: "12 / 30" and the temp HP. The numbers
 * live in hidden inputs (#current, #temp) that map.js fills in and the buttons change.
 */
function showHpText()
{
    let max = parseInt(maxHp.innerHTML.replace("/", ""));
    document.getElementById("currentShow").textContent = `${currentHp.value || 0} / ${Number.isNaN(max) ? "?" : max}`;
    document.getElementById("tempShow").textContent = `${tempHp.value || 0}`;
}
window.showHpText = showHpText;

/**
 * Saves the current-HP box to the controlled token (and the player's copy / summon list).
 */
function updateHp()
{
    let current = document.getElementById("current");
    let was = parseInt(window.wholeDB?.[currentCharacter[0].classList[1]]?.currentHp);
    if(parseInt(current.value) < was){wakeOnDamage(currentCharacter[0].classList[1]);} //Asleep (Sleep): damage wakes it

    setDoc(`currentMap/${currentCharacter[0].classList[1]}/currentHp`, `${current.value}`);

    if(currentCharacter[0].classList[1] == window.player)
    {
        setDoc(`playerChar/${window.player}/token/currentHp`, `${current.value}`);
    }

    if(isSummonToken(currentCharacter[0].classList[1])){setDoc(`playerChar/Vi/summons/${currentCharacter[0].classList[1]}/currentHp`, `${current.value}`);}
}

/**
 * Moves the controlled token one square (D-pad click or Ctrl+arrow). Bigger creatures
 * have a closer edge so their whole body stays on the map.
 */
function handleArrow()
{
    let direction = "";
    currentPos = [parseInt(currentCharacter[1].style.left.replace("px", "")), parseInt(currentCharacter[1].style.top.replace("px", ""))]; //Gets both X and Y location of token

    for(let token of currentCharacter) //For each image in the current character
    {
        let title = token.title;

        if(title != undefined) //If token has keywords in their title
        {
            if(title.includes("Large")) //If the token is 3X3
            {
                bounds = [map.pos[0], map.pos[24]]; //Stops the token from moving outside the borders
                break;
            }

            else if(title.includes("Huge")) //If the token is 4x4
            {
                bounds = [map.pos[0], map.pos[23]]; //Stops the token from moving outside the borders
                break;
            }

            else if (title.includes("Gargantuan")) //If the token is 5x5
            {
                bounds = [map.pos[0], map.pos[22]]; //Stops the token from moving outside the borders
                break;
            }

            else //If token is 2x2
            {
                bounds = [map.pos[0], map.pos[25]]; //Sets normal borders
            }
        }
    }

    if(key != undefined) //If the arrow key was hit
    {
        keyControl.preventDefault(); //Stops page from moving 
        direction = key;
    }

    if (this != undefined) //If dPad button is hit
    {
        direction = this.id;
    }

    switch(direction) //Switch on which direction their trying to move
    {
        case "up":
            if(bounds[0] < currentPos[1]) //If they are not on the top border
            {
                moveChar(currentPos[0], currentPos[1] - map.movement, "up");
            }  
            break;
        
        
        case "down":
            if(bounds[1] > currentPos[1]) //If they are not on the bottom border
            {
                moveChar(currentPos[0], currentPos[1] + map.movement, "down");
            }    
            break;
        
        case "left": 
            if(bounds[0] < currentPos[0]) //If they are not on the left border
            {
                moveChar(currentPos[0] - map.movement, currentPos[1], "left");
            }
            break;
        
        case "right":
            if(bounds[1] > currentPos[0]) //If they are not on the right border
            {
                moveChar(currentPos[0] + map.movement, currentPos[1], "right");
            } 
            break;
    }
}

/**
 * Removes every spell/ability card from the list (or from the quick-action overlay).
 */
function emptyCards()
{
    if(quickAction)
    {
        upper = document.getElementById("qaCards");
    }

    else
    {
        upper = document.getElementById("cards");
    }

    while(upper.children.length > 0) //While cards are still present
    {
        upper.removeChild(upper.lastChild); //Removes the last card there
    }
}

/**
 * A spell-level button was clicked: show every spell of that level as a card (from the
 * site's list, or from the player's favourites on the ★ tab). If the search box has text,
 * only matching spells are shown.
 */
function handleShowSpells()
{
    spellLevel = this.name;
    curClass = undefined;
    db = window.wholeSpells;
    if(favorite){db = favoritesView()["spells"];} //Favourites: only the ones in the folder being viewed
    let spells = db[spellLevel];
    
    for(let spell of spellBtn) //For each spell button
    {
        if(spell.classList.contains("selected")) //If this button was selected last
        {
            spell.classList.remove("selected"); 
        }
    }

    this.classList.add("selected");

    emptyCards()

    //The search bar always shows with a list (even when old search text filters it), so it
    //can be changed or cleared
    if(!quickAction){document.getElementById("searchDiv").style.display = "block";}

    //A card's name put in the search by clicking it doesn't carry over to another list
    if(searchFromCard){searchBar[0].value = ""; searchFromCard = false; lastSpell = ""; lastAbility = "";}

    if(searchBar[0].value != "") //If there is something in hte search bar
    {
        handleSearch();
    }

    else //If nothing is in the search bar
    {
        document.getElementById("searchDiv").style.display = "block"; //Makes search bar visible

        for(let spell of Object.keys(spells)) //For spells in the spell level
        {
            let location = "cards";
            if(quickAction){location = "qaCards"; setQuickAction(false); emptyCards(); setQuickAction(true);}

            createCard(spell, setUpText(spell, spells), location);
        }

        for(let key of document.getElementsByClassName("card-body")){key.onclick = handleCardClick;} //For each spell created change it's on click
    }
}

/**
 * An ability-tag button (Barbarian, Misc...) was clicked: show those abilities as cards,
 * the same way as handleShowSpells.
 */
function handleShowActions()
{
    spellLevel = undefined;
    curClass = this.name;
    db = window.wholeActions;
    if(favorite){db = favoritesView()["actions"];} //Favourites: only the ones in the folder being viewed
    let actions = db[curClass];

    for(let action of actionBtn) //For each action buttons
    {
        if(action.classList.contains("selected")) //If the button was selected last
        {
            action.classList.remove("selected");
        }
    }

    this.classList.add("selected");

    emptyCards();

    //The search bar always shows with a list (even when old search text filters it), so it
    //can be changed or cleared
    if(!quickAction){document.getElementById("searchDiv").style.display = "block";}

    //A card's name put in the search by clicking it doesn't carry over to another list
    if(searchFromCard){searchBar[0].value = ""; searchFromCard = false; lastSpell = ""; lastAbility = "";}

    if(searchBar[0].value != "") //If search bar has something in it
    {
        handleSearch();
    }

    else //If the user wants to see all actions
    {
        document.getElementById("searchDiv").style.display = "block"; //Makes search bar visible

        for(let action of Object.keys(actions)) //For each action in the tag
        {
            let location = "cards";
            if(quickAction){location = "qaCards"; setQuickAction(false); emptyCards(); setQuickAction(true);}

            createCard(action, setUpText(action, actions), location);
        }

        for(let key of document.getElementsByClassName("card-body")){key.onclick = handleCardClick;} //Changes onclick for the new cards created
    }
}

/**
 * Turns one spell/ability entry into the lines shown on its card: casting time, range,
 * components, duration (spells only), then the description. {@Choice} lines become
 * bullet points and {@enter} starts a new paragraph.
 */
function setUpText(current, lst, plainOnly = false)
{
    let txt = [""];
    
    if(spellLevel) //If it is a spell create fields to show all of them
    {
        txt = [`Casting Time: ${toTitleCase(lst[current]["castTime"])}`, `Range: ${toTitleCase(lst[current]["range"])}`, `Components: ${lst[current]["components"]}`, `Duration: ${toTitleCase(lst[current]["duration"])}`];
        if(lst[current]["concentration"] == "true"){txt.push(`Concentration`);}
        txt.push(" ");
    }

    let lineNum = txt.length - 1; //Keep track of line number when list is involved.
    
    let fullText = lst[current]["description"];

    //Written with the formatting toolbar: cards show it as written; messages get it as plain lines
    if(isRich(fullText))
    {
        if(!plainOnly){txt.push(`<div class="richText">${tidyCodes(richHtml(fullText))}</div>`); return withSource(txt, lst[current], plainOnly);}
        fullText = richToCodes(fullText);
    }

    if(JSON.stringify(fullText))
    {
        let temp = JSON.stringify(fullText).replaceAll("\"", "").split("\\n"); //gets rid of \ and splits it by paragraphs

        for(let t in temp) //For each line in the description
        {
            if(temp[t].includes("{@Choice}")) //If its is a list
            {
                txt.push(temp[t].replace("{@Choice}", "<li>") + "</li>"); //Makes the choice into a list
                lineNum++;
            }

            else if(temp[t].includes("{@enter}"))
            {
                txt.push(temp[t].replace("{@enter}", "</p><p>")); //New Line?
                lineNum++;
            }

            else //If the line isn't apart of the list
            {
                if(lineNum > 0 && txt[`${lineNum}`].includes("<li>")) //If the last line was apart of the list
                {
                    lineNum++;
                    txt.push("");
                }

                txt[`${lineNum}`] = txt[`${lineNum}`] + ` ${temp[t]}`; //Adds the sentence to the text
            }
        }
        
        return withSource(txt.map((line) => line == " " ? line : tidyCodes(line)), lst[current], plainOnly); //Roll codes read as plain dice ({@damage 2d6} → 2d6); the saved text keeps them

    }
    
    else
    {
        return [""];
    }
}

/**
 * A spell/ability from another website (onlineSearch.js) says which one, first on its card
 * (with a link to its page) and in its message.
 */
function withSource(lines, entry, plainOnly)
{
    if(!entry?.source){return lines;}
    let safe = (text) => String(text).replace(/[<>&"]/g, (c) => ({"<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;"})[c]);
    if(plainOnly){return [`From ${entry.source}`, ...lines];}
    let page = /^https:\/\//.test(entry.sourceUrl ?? "") ? ` <a href="${safe(entry.sourceUrl)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">page</a>` : "";
    return [`<span class="cardFrom">From ${safe(entry.source)}${page}</span>`, ...lines];
}

/**
 * What the search is looking through: "spell" or "ability". With no level / tab picked yet it
 * goes by the Spells / Abilities toggle on the Actions tab. null in the favourites / quick action.
 */
function searchKind()
{
    if(spellLevel){return "spell";}
    if(curClass){return "ability";}
    if(quickAction || favorite){return null;}
    let toggle = document.querySelector('#actions .secondMenu.selected');
    return toggle ? (toggle.name == "spells" ? "spell" : "ability") : null;
}

let onlineAdded = {spell: {}, ability: {}}; //group -> {key: entry}: picked from other websites this visit (kept if the list reloads)
let onlineTimer, onlineAsked = "";

/**
 * Lists the other websites' results for the search under the cards ("On other websites"),
 * a short while after typing stops. Picking one adds it to this list and shows its card.
 */
function showOnlineResults(search)
{
    clearTimeout(onlineTimer);
    let old = document.getElementById("onlineResults");
    let term = search.replace(/\s+/g, " ").trim();
    let kind = searchKind();
    if(quickAction || favorite || searchFromCard || term.length < 3 || /\((2024 Wiki|Open5e|D&D Wiki|online)\)$/.test(term) || !kind){old?.remove(); onlineAsked = ""; return;}
    let asked = `${kind}|${term.toLowerCase()}`;

    let box = document.createElement("div");
    box.id = "onlineResults";
    box.innerHTML = `<h5>On other websites</h5><p class="onlineNote">Searching the D&D 2024 Wiki, Open5e and D&D Wiki…</p>`;
    if(old && onlineAsked == asked){box = old;} //Same search: keep what's shown
    document.getElementById("cards").appendChild(box);
    if(old && onlineAsked == asked){return;}
    onlineAsked = asked;

    onlineTimer = setTimeout(async () =>
    {
        let {results, error} = await searchOnline(kind, term);
        if(onlineAsked != asked || !box.isConnected){return;} //The search changed meanwhile
        let note = box.querySelector(".onlineNote");
        let have = Object.values(kind == "spell" ? window.wholeSpells ?? {} : window.wholeActions ?? {}).flatMap((list) => Object.keys(list ?? {}));
        if(error){note.textContent = error; note.classList.add("error"); return;}
        if(!results.length){note.textContent = `Nothing called "${term}" on the other websites.`; return;}
        note.textContent = "Pick one to add it to this list for now (star it to keep it).";

        for(let r of results.slice(0, 12))
        {
            let button = document.createElement("button");
            button.type = "button";
            button.className = "onlineResult";
            let detail = kind == "spell" ? (r.level == "0" ? "Cantrip" : r.level ? `Level ${r.level}` : "") : String(r.book ?? "").split(" · ").slice(0, -1).join(" · ") || r.kind || "";
            button.innerHTML = `<b></b><span class="onlineDetail"></span><span class="onlineSite"></span>`;
            button.children[0].textContent = r.name;
            button.children[1].textContent = detail;
            button.children[2].textContent = siteOf(r);
            button.onclick = () => pickOnline(kind, r, button, have);
            box.appendChild(button);
        }
    }, 600);
}

/** Loads a website's result, adds it to the list as "<name> (<site>)" and shows its card. */
async function pickOnline(kind, r, button, have)
{
    let all = kind == "spell" ? window.wholeSpells : window.wholeActions;
    let groups = Object.keys(all ?? {}).filter((g) => g != "hold");
    button.disabled = true;
    let note = document.querySelector("#onlineResults .onlineNote");
    if(note){note.textContent = `Loading ${r.name}…`; note.classList.remove("error");}
    let found;
    try{found = await loadOnline(kind, r, groups);}
    catch(error)
    {
        button.disabled = false;
        if(note){note.textContent = `Couldn't load ${r.name}: ${error.message}`; note.classList.add("error");}
        return;
    }
    if(!found.length){button.disabled = false; if(note){note.textContent = `${r.name} had nothing to add.`; note.classList.add("error");} return;}

    for(let {key, group, entry} of found)
    {
        (onlineAdded[kind][group] ??= {})[key] = entry;
        (all[group] ??= {})[key] = entry;
    }

    //One entry: show its card. A subclass's features: show them all
    let first = found[0];
    let shared = found.length == 1 ? first.key : first.key.replace(/^.*?(\([^)]*\))$/, "$1");
    searchFromCard = false;
    searchBar[0].value = shared;
    let buttons = [...(kind == "spell" ? spellBtn : actionBtn)].filter((b) => !b.classList.contains("create"));
    let tab = buttons.find((b) => b.name == first.group);
    if(tab && first.group != (kind == "spell" ? spellLevel : curClass)){tab.click();}
    else{handleSearch();}
    searchNote(found.length == 1 ? `Added ${first.key} for now: star it to keep it.` : `Added ${found.length} features from ${r.name} for now: star them to keep them.`);
}

/**
 * The search box changed: show only the spells/abilities whose names contain the text.
 */
function handleSearch()
{
    let search = searchBar[0].value; //Gets what is written
    let listOf;

    if(!spellLevel && !curClass) //No level / tab picked yet: only the other websites and Create (typing picks the tab that has it)
    {
        emptyCards();
        showOnlineResults(search);
        addCreateButton(search);
        return;
    }

    if(spellLevel) //If we are viewing spells
    {
        listOf = db[spellLevel];
    }

    else //If we are viewing actions
    {
        listOf = db[curClass];
    }

    if(!favorite) //Picked from other websites this visit: still listed if the list reloaded
    {
        for(let [key, entry] of Object.entries(onlineAdded[spellLevel ? "spell" : "ability"][spellLevel ?? curClass] ?? {})){if(listOf && !listOf[key]){listOf[key] = entry;}}
    }

    emptyCards();
    
    for(let elm of Object.keys(listOf)) //For each spell/action in the db
    {
        if(elm.toLowerCase().includes(search.toLowerCase())) //If the spell has any of the search term in it
        {
            createCard(elm, setUpText(elm, listOf), "cards"); //Add it to the cards
        }
    }

    for(let key of document.getElementsByClassName("card-body")){key.onclick = handleCardClick;} //Changes onclick to what it needs to be
    showOnlineResults(search);
    addCreateButton(search);
}

/**
 * "Create Spell" / "Create Action" at the bottom of the search results: the same editor as
 * the ★ tab's Create New button (saves to their favourites), with the searched name filled in.
 */
function addCreateButton(search)
{
    let term = search.replace(/\s+/g, " ").trim();
    let kind = searchKind();
    if(quickAction || favorite || searchFromCard || !term || !kind){return;}
    let group = spellLevel ?? curClass ?? (kind == "spell" ? "1" : "Misc");
    let row = document.createElement("div");
    row.id = "searchCreate";
    let button = document.createElement("button");
    button.type = "button";
    button.className = "gridButton";
    button.textContent = kind == "spell" ? "Create Spell" : "Create Action";
    button.onclick = () => editFavorite(kind, /\((2024 Wiki|Open5e|D&D Wiki|online)\)$/.test(term) ? null : {name: toTitleCase(term)}, group, "");
    let hint = document.createElement("p");
    hint.textContent = `Can't find it? Make your own ${kind == "spell" ? "spell" : "action"}: it's saved to your favourites (★).`;
    row.append(hint, button);
    document.getElementById("cards").appendChild(row);
}

/**
 * While typing: if nothing in the list being viewed matches, but another spell level / ability
 * tab has it, show that one ("fireball" on Lvl 1 goes to Lvl 3). Not in the favourites.
 */
function switchToMatch()
{
    let lower = searchBar[0].value.replace(/\s+/g, " ").trim().toLowerCase();
    let kind = searchKind();
    if(quickAction || favorite || lower.length < 3 || !kind){return;}
    let all = kind == "spell" ? window.wholeSpells : window.wholeActions;
    let names = (list) => Object.keys(list ?? {}).filter((key) => key != "hold");
    if((spellLevel ?? curClass) && names(all?.[spellLevel ?? curClass]).some((key) => key.toLowerCase().includes(lower))){return;} //Already showing
    let groups = Object.entries(all ?? {}).filter(([, list]) => names(list).some((key) => key.toLowerCase().includes(lower)));
    let best = groups.find(([, list]) => names(list).some((key) => key.toLowerCase() == lower)) ?? groups[0]; //An exact name first

    if(!best){return;}
    let tab = [...(kind == "spell" ? spellBtn : actionBtn)].filter((b) => !b.classList.contains("create")).find((b) => b.name == best[0]);
    if(!tab){return;}
    tab.click(); //Keeps the search text and shows the matches there
    searchNote(`Found it in ${kind == "spell" ? (best[0] == "0" ? "Cantrips" : `Lvl ${best[0]}`) : best[0]}.`);
}

/**
 * A line under the search bar for lookup results ("Looking up…", "Added Acid Arrow…").
 */
function searchNote(text, isError)
{
    let note = document.getElementById("searchNote");

    if(!note)
    {
        note = document.createElement("p");
        note.id = "searchNote";
        document.getElementById("searchDiv").appendChild(note);
    }

    note.textContent = text;
    note.classList.toggle("error", !!isError);
}

/**
 * Enter in the search bar. If nothing in the list being viewed matches, it looks further:
 * another spell level / ability tab that has it, then Open5e through the Worker, which adds
 * it to the list (and keeps it for both sites). Then it shows that level / tab with the
 * spell or ability in it. Not used in the favourites (they only show what's been starred).
 */
async function searchLookup()
{
    let term = searchBar[0].value.replace(/\s+/g, " ").trim();
    let lower = term.toLowerCase();
    let kind = searchKind();
    if(favorite || !kind){return;}
    let isSpell = kind == "spell";
    if(term.length < 3){searchNote("Type at least 3 letters, then press Enter to look it up.", true); return;}

    //Exactly the name of something on the other side (Spells / Abilities) and not this one:
    //show it there ("rage" on the spells opens the Rage ability). Only what's in the site's own
    //lists counts (not ones picked from another website), so a homebrew ability that shares a
    //spell's name stays where it is.
    let exactIn = (lists) => Object.values(lists ?? {}).some((list) => Object.entries(list ?? {}).some(([key, entry]) => key != "hold" && key.toLowerCase() == lower && !entry?.source));
    let otherToggle = document.querySelector(`#actions .secondMenu[name="${isSpell ? "ability" : "spells"}"]`);
    if(otherToggle && !exactIn(isSpell ? window.wholeSpells : window.wholeActions) && exactIn(isSpell ? window.wholeActions : window.wholeSpells))
    {
        otherToggle.click(); //Searches that side and opens the level / tab that has it
        return;
    }

    let all = isSpell ? window.wholeSpells : window.wholeActions;
    let here = all?.[(isSpell ? spellLevel : curClass) ?? ""] ?? {};
    if(Object.keys(here).some((key) => key.toLowerCase().includes(lower))){searchNote(""); return;} //Already showing

    //Another level / tab that has it
    let elsewhere = Object.entries(all ?? {}).find(([group, list]) => Object.keys(list ?? {}).some((key) => key != "hold" && key.toLowerCase().includes(lower)));
    let found = null;
    let note = "";

    if(elsewhere)
    {
        found = {group: elsewhere[0], name: Object.keys(elsewhere[1]).find((key) => key.toLowerCase().includes(lower))};
        note = `Found ${found.name} in ${isSpell ? (found.group == "0" ? "Cantrips" : `Lvl ${found.group}`) : found.group}.`;
    }

    else
    {
        searchNote(`Looking up "${term}"…`);
        searchBar[0].disabled = true;

        try
        {
            if(isSpell)
            {
                let spell = await findSpell(term, window.wholeSpells);
                if(spell){found = {group: spell.level, name: spell.key}; note = `Added ${spell.key} (${spell.level == "0" ? "cantrip" : `level ${spell.level}`}) from Open5e.`;}
            }

            else
            {
                let ability = await findAbility(term, curClass ?? "Misc", window.wholeActions);
                if(ability){found = {group: ability.tag, name: ability.key}; note = `Added ${ability.key} (${ability.tag}) from Open5e.`;}
            }
        }

        finally{searchBar[0].disabled = false;}
    }

    if(!found){searchNote(`Couldn't find "${term}" in the list or on Open5e.`, true); return;}

    searchFromCard = false;
    searchBar[0].value = found.name;
    let buttons = [...(isSpell ? spellBtn : actionBtn)].filter((button) => !button.classList.contains("create"));
    let tab = buttons.find((button) => button.name == found.group);

    if(tab && found.group != (isSpell ? spellLevel : curClass)){tab.click();} //Shows that list, filtered by the search
    else{handleSearch();}
    searchNote(note);
}

/**
 * A spell/ability card was clicked. The first click narrows the list to that card. Then
 * it shows the card's options: favourite star, advantage, upcast level (spells with
 * {@scaledamage} / {@absorb}), Sneak Attack (rogues), the crit option (Kody/Vi), flanking,
 * Edit (on favourites) and the Select Targets / Use button. Clicking the same card
 * again clears the search and shows the full list.
 */
function handleCardClick()
{
    freeCast = null; //Picked by hand: a normal cast (openToUse sets it again for a racial spell)
    let children = this.childNodes; 
    let currentTitle = children[0].innerHTML; //Get title from card
    
    if(currentTitle == undefined)
    {
        currentTitle = this.innerHTML;
    }

    for(let card of this.parentNode.children)
    {
        card.classList.remove("selected");
    }

    this.classList.add("selected");
    
    let temp = document.getElementById("optionDiv");
    if(temp){temp.remove();} //Removes other cards options that was visible

    let favBtn = document.getElementById("favBtn");
    if(favBtn){favBtn.remove();} //Removes other cards options that was visible

    let anchor = document.createElement("a");
    if(!quickAction)
    {
        anchor.href = "#searchDiv";
        anchor.click();
    }

    if(lastAbility != currentTitle && lastSpell != currentTitle) //If they didn't click the same card twice
    {
        //Options show once the list is narrowed to this card's name (a partial search like
        //"tele" can still list several cards, so it's narrowed first, below)
        if(searchBar[0].value == currentTitle || quickAction)
        {
            let optionDiv = document.createElement("div");
            optionDiv.classList.add("center");
            optionDiv.id = "optionDiv";

            let targetsDiv = document.createElement("div");
            targetsDiv.id = "targetsDiv";
            targetsDiv.style.display = "none";
            targetsDiv.style.margin = "5px";

            let favoriteBtn = document.createElement("img");
            favoriteBtn.setAttribute("id", "favoriteBtn");
            favoriteBtn.classList.add(currentTitle.replaceAll(" ", "_"));
            favoriteBtn.style.height = "20px";
            favoriteBtn.style.width = "20px";
            favoriteBtn.setAttribute("src", "images/unFavorite.png");

            let wrapper = document.createElement("button");
            wrapper.classList.add("gridButton");
            wrapper.classList.add("center");
            wrapper.onclick = handleFavoriteBtn;
            wrapper.id = "favBtn";
            if(!quickAction){wrapper.appendChild(favoriteBtn);}

            let castBtn = document.createElement("button");
            castBtn.classList.add("gridButton");
            castBtn.onclick = displaySelect;
            if(quickAction){castBtn.onclick = useAbility;}
            if(document.getElementsByClassName("selected-temp").length > 0){castBtn.innerHTML = "Use Ability/Spell";}
            else{castBtn.innerHTML = "Select Targets";}
            castBtn.name = currentTitle;
            castBtn.style.margin = "0px 5px";
            castBtn.style.backgroundColor = "green";
            castBtn.id = "castBtn";

            let individual = ["Advantage/Disadvantage", "Advantage", "Disadvantage"];
            let slotSelect = document.createElement("select");
            slotSelect.name = "advantage";
            slotSelect.id = "advantage";
            slotSelect.style.margin = "0px 5px";

            for(let i = 0; i < individual.length; i++)
            {
                let option = document.createElement("option");
                option.value = individual[i];
                option.text = individual[i];
                slotSelect.appendChild(option);
            }

            slotSelect.selectedIndex = "0";

            let sneak = ["Sneak-Attack?", "Sneak-Attack!"];
            let sneakSelect = document.createElement("select");
            sneakSelect.name = "sneak";
            sneakSelect.id = "sneak";
            sneakSelect.style.margin = "0px 5px";

            for(let i = 0; i < sneak.length; i++)
            {
                let option = document.createElement("option");
                option.value = sneak[i];
                option.text = sneak[i];
                sneakSelect.appendChild(option);
            }

            sneakSelect.selectedIndex = "0";

            let flank = ["Flanking?", "Flanking!"];
            let flankSelect = document.createElement("select");
            flankSelect.name = "flanking";
            flankSelect.id = "flanking";
            flankSelect.style.margin = "0px 5px";

            for(let i = 0; i < flank.length; i++)
            {
                let option = document.createElement("option");
                option.value = flank[i];
                option.text = flank[i];
                flankSelect.appendChild(option);
            }

            flankSelect.selectedIndex = "0";

            let kodyCrit = ["Angiorian's Crit?", "Activate Crit!"];
            let critSelect = document.createElement("select");
            critSelect.name = "crit";
            critSelect.id = "crit";
            critSelect.style.margin = "0px 5px";

            for(let i = 0; i < kodyCrit.length; i++)
            {
                let option = document.createElement("option");
                option.value = kodyCrit[i];
                option.text = kodyCrit[i];
                critSelect.appendChild(option);
            }

            critSelect.selectedIndex = "0";

            if(spellLevel) //If it was a spell clicked
            {
                lastSpell = currentTitle;
                let spellDisc = richToCodes(db[spellLevel][currentTitle]["description"]);
                if(favorite){spellDisc = richToCodes(window.wholeFavorite["spells"][spellLevel][currentTitle]["description"]);}

                if(window.wholeChar[window.player]["favorites"]["spells"][spellLevel])
                {
                    if(window.wholeChar[window.player]["favorites"]["spells"][spellLevel][currentTitle])
                    {
                        favoriteBtn.setAttribute("src", "images/favorited.png");
                    }
                }

                if(spellDisc.includes("spell slot") && spellDisc.includes("scaledamage"))
                {
                    let scale = spellDisc.slice(spellDisc.indexOf("scaledamage"), spellDisc.indexOf("} for each slot"));
                    let individual = scale.split(" ");
                    individual = individual[1].split("|");
                    let slotSelect = document.createElement("select");
                    slotSelect.name = "upcast";
                    slotSelect.id = individual[0] + "|" + individual[2];
                    slotSelect.style.margin = "0px 5px";

                    for(let i = parseInt(spellLevel); i < 10; i++)
                    {
                        let option = document.createElement("option");
                        let suff = ["st", "nd", "rd", "th"];
                        if(i > 3){suff = suff[3];}
                        else{suff = suff[i - 1];}
                        option.value = individual[0];
                        if(i > parseInt(spellLevel))
                        {
                            let inisal = individual[0].split("d");
                            let multiplier = individual[2].split("d");
                            let total = parseInt(inisal[0]) + parseInt(multiplier[0]) * (i - parseInt(spellLevel));
                            option.value = `${total}d${inisal[1]}`;
                        }
                        option.text = `${i}${suff} Level Slot (${option.value})`;
                        slotSelect.appendChild(option);
                    }

                    optionDiv.appendChild(slotSelect);
                }
            }

            else
            {
                lastAbility = currentTitle;
                let abilityDisc = richToCodes(db[curClass][currentTitle]["description"]);
                if(favorite){abilityDisc = richToCodes(window.wholeFavorite["actions"][curClass][currentTitle]["description"]);}

                if(window.wholeChar[window.player]["favorites"]["actions"][curClass])
                {
                    if(window.wholeChar[window.player]["favorites"]["actions"][curClass][currentTitle])
                    {
                        favoriteBtn.setAttribute("src", "images/favorited.png");
                    }
                }

                if(abilityDisc.includes("{@absorb}"))
                {
                    let dice = 4;
                    let lvlSelect = document.createElement("select");
                    lvlSelect.name = "upcast";
                    lvlSelect.style.margin = "0px 5px";

                    for(let i = 1; i < 10; i++)
                    {
                        let option = document.createElement("option");
                        let suff = ["st", "nd", "rd", "th"];
                        if(i > 3){suff = suff[3];}
                        else{suff = suff[i - 1];}

                        option.value = `1d${dice}`;
                        dice = dice + 2;
                        option.text = `${i}${suff} Level Slot (1 on ${option.value})`;
                        lvlSelect.appendChild(option);
                    }

                    optionDiv.appendChild(lvlSelect);
                }

                castBtn.innerHTML = "Select Targets";
            }

            let folderRow = null; //Which folders this favourite is in (goes under the buttons)

            if(favorite) 
            {
                let edit = document.createElement("button");
                edit.classList.add("gridButton");
                edit.onclick = handleEditFavorite;
                edit.innerHTML = "Edit";
                edit.name = currentTitle;
                edit.style.margin = "0px 5px";
                if(!quickAction){optionDiv.appendChild(edit);}

                //Which extra folders this favourite is in

            }

            optionDiv.appendChild(slotSelect);
            if(window.wholeChar[window.player]["stats"]["class"].toLowerCase().includes("rogue")){optionDiv.appendChild(sneakSelect);}
            if(window.player == "Kody" || window.player == "Vi"){optionDiv.appendChild(critSelect);}
            optionDiv.appendChild(flankSelect);
            optionDiv.appendChild(castBtn);
            if(!quickAction)
            {
                //Folders bubbles: pick which favourites folders this is in (also favourites it)
                let kind = spellLevel ? "spells" : "actions";
                let group = spellLevel ?? curClass;
                let key = currentTitle.replaceAll("/", " or ");
                let item = favorite ? window.wholeFavorite?.[kind]?.[group]?.[key] : (spellLevel ? window.wholeSpells?.[spellLevel]?.[currentTitle] : window.wholeActions?.[curClass]?.[currentTitle]);
                if(item){folderRow = folderChips(kind, group, key, item);}
            }

            if(folderRow){optionDiv.appendChild(folderRow);}
            
            if(!quickAction)
            {
                this.parentNode.appendChild(wrapper);    //On the card that was clicked
                this.parentNode.appendChild(targetsDiv);
                if(this.parentNode.nextSibling != null){placeBefore(optionDiv, this.parentNode.nextSibling);}
                else{document.getElementById("cards").appendChild(optionDiv);}
            }

            else
            {
                document.getElementById("qaCards").appendChild(optionDiv);
            }
        }

        else
        {
            //Narrow the list to this card's name, then open the clicked card again (the old
            //card elements are replaced, so find it by its title)
            searchBar[0].value = currentTitle;
            searchFromCard = true;
            handleSearch();
            let again = [...document.querySelectorAll("#cards .card-body")].find((card) => (card.childNodes[0]?.innerHTML ?? card.innerHTML) == currentTitle);
            again?.click();
        }
        
    }

    else
    {
        searchBar[0].value = "";
        lastSpell = "";
        lastAbility = "";
        handleSearch();
    }
}

/**
 * Shows a checkbox list of every token on the map (with its position) to pick targets.
 */
function handleTargetButton()
{
    let div = document.getElementById("targetsDiv");
    div.style.display = "block";
    let title = document.createElement("h3");
    title.innerHTML = "Choose the Targets";
    div.appendChild(title);

    //Creatures first by name, then the scenery under its own heading (like the ▾ by the name)
    let {label: tokenLabel, creatures, scenery} = sortedTokens();
    for(let token of [...creatures, ...(scenery.length ? ["@scenery"] : []), ...scenery])
    {
        if(token == "@scenery")
        {
            //Scenery (walls, floors, items) waits behind Show all
            let all = document.createElement("button");
            all.type = "button";
            all.classList = "gridButton targetShowAll";
            all.textContent = `Show all (${scenery.length} scenery)`;
            let box = document.createElement("div");
            box.classList = "targetScenery";
            box.hidden = true;
            all.onclick = () => {all.remove(); box.hidden = false;};
            let heading = document.createElement("h6");
            heading.classList = "targetGroup";
            heading.textContent = "Scenery";
            box.appendChild(heading);
            div.appendChild(all);
            div.appendChild(box);
            div = box; //The scenery's ticks go inside it
            continue;
        }
        {
            let select = document.createElement("input");
            select.type = "checkbox";
            select.id = token;
            select.name = token;
            select.value = token;
            select.onchange = handleSelectedTarget;
            select.style.margin = "5px";
            select.style.marginLeft = "20vw";

            let label = document.createElement("label");
            /**label.htmlFor = token;
            label.innerHTML = `${token}: Position: ${window.wholeDB[token].xPos}, ${window.wholeDB[token].yPos}`;*/
            label.appendChild(select);

            let labelText = document.createTextNode(tokenLabel(token));
            label.appendChild(labelText);

            let br = document.createElement("br");

            //div.appendChild(select);
            div.appendChild(label);
            div.appendChild(br);
        }
    }
}

/**
 * A target checkbox changed: highlight or un-highlight that token on the map, and switch
 * the button between "Select Targets" and "Use Ability".
 */
function handleSelectedTarget()
{
    if(this.checked)
    {
        let tokens = document.getElementsByClassName(`tokens ${this.id}`); //Map tokens only
        for(let token of tokens)
        {
            if(token.classList.contains("border_"))
            {
                token.classList.add("selected-temp");

                if(document.getElementsByName(token.classList[1]))
                {
                    document.getElementsByName(token.classList[1])[0].checked = true;
                }
            }
        }

        let castBtn = document.getElementById("castBtn");
        if(castBtn){castBtn.innerHTML = "Use Ability";}
    }

    else
    {
        let tokens = document.getElementsByClassName(`tokens ${this.id}`); //Map tokens only
        let selected = document.getElementsByClassName("selected-temp");
        for(let token of tokens)
        {
            if(token.classList.contains("border_"))
            {
                token.classList.remove("selected-temp");
            }
        }


        let castBtn = document.getElementById("castBtn");
        if(selected.length < 1 && castBtn)
        {
            castBtn.innerHTML = "Select Targets";
        }
    }
}

/**
 * The rules engine: resolves the chosen spell/ability against `targets` (the highlighted
 * token pictures) and posts what happened. `manual` is "{@respond}" when answering a save.
 * In order it:
 *   1. picks the entry, swaps in the upcast dice, and replaces $stat$ with the player's stats
 *   2. handles each tag in the description (see the list at the top of this file):
 *      saves ask the DM's response slot for a roll, {@respond} rolls the save and applies
 *      full or half damage, {@damage} rolls to hit against each target's AC (natural 20
 *      doubles the dice), healing spells add HP instead, {@sDice} adds extra dice,
 *      summons create tokens, and so on
 *   3. saves every changed token in one write (currentMap/)
 *   4. if it lasts a while, records it in the turn order so the timer icon shows
 *   5. sends the summary to Discord and the Display feed.
 */
function handleUseAction(targets, manual = null)
{
    let display;
    let useInfo;
    let damage;
    let upcast = document.getElementsByName("upcast");
    let listOf;
    let lastUse;

    //Answering a save (Response, or rolling the asked-for save): the save popup (js/saves.js)
    if(manual == "{@respond}"){respondToSave(); return;}

    if(spellLevel){listOf = db[spellLevel]; lastUse = lastSpell;}
    else{listOf = db[curClass]; lastUse = lastAbility;}
    if(String(listOf?.[lastUse]?.["description"] ?? "").includes("{@respond}")){respondToSave(); return;}

    //A spell with both versions written in ("... 5.5e Version: ..."): only the one picked at Select Targets
    let both = manual ? null : versionsOf(richToCodes(listOf[lastUse]["description"]));
    if(both)
    {
        let version = pickedVersion?.key == lastUse ? pickedVersion.version : "5e";
        listOf = {...listOf, [lastUse]: {...listOf[lastUse], description: version == "5.5e" ? both.new : both.old}};
    }

    let description = looseCodes(richToCodes(listOf[lastUse]["description"])); //Plain text with roll codes, even if written with formatting
    let entry = listOf[lastUse];
    //Written without roll codes ("Damage 1d8+4"): work them out, so it still rolls
    if(!manual && !description.includes("{@")){description = spellLevel ? codeSpellText(description) : codeAbilityText(description);}
    //A lasting spell's dice (Bless's d4, Hunter's Mark's and Hex's extra damage) land on later rolls, not when it's cast
    if(!manual){description = lastingDiceOut(description, entry["duration"], entry["concentration"]);}
    discription = description;

    //Lasting effects (js/effects.js): what changes this use, and the targets as token ids
    clearEnded();
    let userToken = window.wholeChar[window.player]?.["currentToken"] || window.player;
    let tokenIdOf = (el) => window.wholeDB?.[el.classList[1]] ? el.classList[1] : String(el.title ?? "").split(":")[0];
    let targetIds = Array.from(targets ?? []).map(tokenIdOf).filter((id) => window.wholeDB?.[id]);
    let useMods = manual ? [] : modsForUse({user: userToken, who: drinker(), name: lastUse, description, isSpell: !!spellLevel});
    let effectNotes = [];
    let hitIds = []; //Tokens an attack roll hit (for a push)
    for(let u of useMods){for(let n of u.mods.notes ?? []){effectNotes.push(`${u.own ? lastUse : u.name}: you can also ${n}`);}}
    if(!manual && spellLevel && spellLevel != "0"){spendSpellSlot(parseInt(spellLevel) + (upcast[0]?.selectedIndex ?? 0), lastUse);}
    
    useInfo = manual ? [""] : setUpText(lastUse, listOf, true); //(A response's message is written below; a spell card left open mustn't be read as it)
    useInfo = useInfo.join("\n");

    if(upcast[0])
    {
        if(description.includes("{@scaledamage")){if(!description.includes("{@save") && description.includes("{@damage")){description = `{@damage ${upcast[0].value}}`;} else if (!description.includes("{@save") && description.includes("{@sDice")){description = `{@sDice ${upcast[0].value}}`;}}
        else if(description.includes("{@absorb")){description = `{@sDice ${upcast[0].value}}`}
    }

    // Bardic Inspiration: give each target an inspiration die.
    if(description.includes("Bardic Inspiration die"))
    {
        display += "Giving Bardic Die to: "

        for(key in Object.keys(targets))
        {
            let target = toTitleCase(targets[key].classList[1]);

            if(window.wholeChar[target])
            {
                setDoc(`playerChar/${target}/bardicInspo`, true);
            }

            else
            {
                setDoc(`playerChar/Vi/bardicInspo`, true);
            }

            display += target;
        }
    }

    // $stat$ in a description is replaced by that stat from the player's sheet (e.g. $spellBonus$).
    if(description.includes("$"))
    {
        let stat;
        let isDollar = true;
        let mod;

        while(isDollar)
        {
            stat = description.slice(description.indexOf("$")+1);
            stat = stat.slice(0, stat.indexOf("$"));
            mod = parseInt(window.wholeChar[window.player]["stats"][stat]) + "";
            description = description.replaceAll(`$${stat}$`, mod);

            if(!description.includes("$")){isDollar = false;}
        }
    }

    if(description.includes("{@"))
    {
        if(description.includes("{@Choice"))
        {
            display = `${window.wholeChar[window.player]["charName"]} cast:\n${lastUse} on `;
            for(key in Object.keys(targets)){display += `${toTitleCase(targets[key].classList[1])}, `;}
            display = display.slice(0, display.length - 2);
            display += `\n${useInfo}`;
            if(curClass){display = display.replaceAll("cast", "use the ability");}
        }

        // {@save}: store the request in playerChar/Vi/responses (which ability, DC, who cast it)
        // so targets can answer with {@respond}.
        if(description.includes("{@save")) 
        {
            let skill = "unknown";
            let setDC = description.match(/\{DC\s*(\d+)\}/i); //{DC15}: this save's own DC (monster abilities), no need to ask
            let toBeat = setDC ? parseInt(setDC[1]) : parseInt(spellOrAttackBonus("@save"));
            let isSpell = true;
            let ind;
            let castUp = false;

            if(curClass){isSpell = false; ind = curClass;}
            else{ind = spellLevel;}
            if(upcast[0]){castUp = `{@save ${upcast[0].value}}`;}

            if(description.includes("{@skill")) //Get the skill check
            {
                skill = description.slice(description.indexOf("{@skill"));
                skill = skill.slice(7, skill.indexOf("}")).trim();
            }

            else //search for what to check
            {
                let abilityNames = ["Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"];

                for(let save in abilityNames)
                {
                    if(description.includes(abilityNames[save]))
                    {
                        skill = abilityNames[save] + "Save";
                        break;
                    }
                }
            }

            setDoc(`playerChar/Vi/responses`, {"ability" : skill, "currentResponse" : lastUse, "toBeat" : toBeat, "castBy" : window.wholeChar[window.player]["charName"], "byToken" : userToken, "isSpell" : isSpell, "ind" : ind, "castUp" : castUp});

            display = `${toTitleCase(window.wholeChar[window.player]["currentToken"])} cast,\n${lastUse} on `;
            for(key in Object.keys(targets)){display += `${toTitleCase(targets[key].classList[1])}, `}
            display = display.slice(0, display.length - 2);
            display += `\n${useInfo}\nSave: ${skill.replace(/Save$/, "")} saving throw, DC **${Number.isFinite(toBeat) ? toBeat : "?"}**`;

            //Each target's save bonus, where the site knows it (a character's sheet or a monster token's)
            let bonuses = [];
            for(let target of Array.from(targets ?? []))
            {
                let id = target.classList[1];
                let sheet = window.wholeChar?.[`@${id}`] ?? window.wholeChar?.[toTitleCase(id)] ?? window.wholeChar?.[id];
                let bonus = sheet?.["stats"]?.[skill];
                if(bonus != null && bonus !== ""){bonuses.push(`${sheet["charName"] || toTitleCase(id)} ${/^[+-]/.test(bonus) ? bonus : `+${bonus}`}`);}
            }
            if(bonuses.length){display += `\nTheir ${skill.replace(/Save$/, "")} save bonus: ${bonuses.join(", ")}`;}

            //The damage, rolled once for every target (half on a successful save when the spell says so)
            let saveDamage = null, saveHalf = false, saveDamageHurt = null;
            if(/\{@save\s+\d+d\d+/.test(description) || (castUp && /\d+d\d+/.test(castUp)))
            {
                let dice;
                //A cantrip: the dice for the caster's level ("5th level ({@save 2d8}), 11th level ({@save 3d8})...")
                let charLevel = parseInt(window.wholeChar[window.player]?.["stats"]?.["lv"]) || 0;
                let tiers = [...description.matchAll(/(\d+)(?:st|nd|rd|th)[- ]level \(\{@save (\d+d\d+[^}]*)\}\)/gi)].filter((m) => parseInt(m[1]) <= charLevel);
                if(tiers.length && (!spellLevel || spellLevel == "0")){dice = splitRoll(`{@save ${tiers[tiers.length - 1][2]}}`, "@save");}
                else if(description.includes("{@scaledamage") && castUp){dice = splitRoll(castUp, "@save");}
                else if(currentLv && description.includes(currentLv)){dice = splitRoll(description.slice(description.indexOf(currentLv)), "@save");}
                else{dice = splitRoll(description, "@save");}
                let rolled = diceRoller(dice[0], dice[1], dice[2], "message");
                let total = parseInt(rolled.match(/\*\*(-?\d+)\*\*/)?.[1]);
                display += `\nDamage:${rolled}`;
                saveHalf = /\bhalf\b[^.]{0,40}(?:damage|success)/i.test(description);
                if(Number.isFinite(total)){saveDamage = Math.max(0, total);}
                if(saveHalf && Number.isFinite(total)){display += `(half on a successful save: **${Math.floor(total / 2)}**)`;}
                //Toll the Dead: bigger dice against a target that's already hurt ("or d12 if damaged"), rolled now too
                let hurt = description.match(/\b\d*d(\d+)s?(?:\s+(?:\w+\s+){0,2}?(?:damage|instead))?,?\s+if (?:it(?:'s| is) |the target (?:is )?)?(?:damaged|hurt|missing any of its hit points)/i) ?? description.match(/missing any of its hit points[^.]{0,60}?\bd(\d+)\b/i);
                if(hurt && parseInt(hurt[1]) != parseInt(dice[1]))
                {
                    let rolledHurt = diceRoller(dice[0], hurt[1], dice[2], "message");
                    let totalHurt = parseInt(rolledHurt.match(/\*\*(-?\d+)\*\*/)?.[1]);
                    if(Number.isFinite(totalHurt)){saveDamageHurt = Math.max(0, totalHurt); display += `\nIf already hurt (d${hurt[1]}s):${rolledHurt}`;}
                }
            }

            //Each target's controller gets a popup to roll it (js/saves.js); the damage above is what they take
            if(targetIds.length)
            {
                askForSaves({name: lastUse, ability: skill, dc: Number.isFinite(toBeat) ? toBeat : null, damage: saveDamage, damageHurt: saveDamageHurt, half: saveHalf, push: pushFeet(discription),
                    byName: window.player == DM_LOGIN && /^invisible$/i.test(userToken) ? "the DM" : rollerName(), byToken: userToken,
                    effect: {description: discription, duration: entry["duration"] ?? "", concentration: `${entry["concentration"] ?? ""}`},
                    targets: targetIds});
                display += `\n(${targetIds.length == 1 ? "The target gets" : "The targets get"} a popup to roll; anyone missed can use Response.)`;
            }

            if(!spellLevel){display = display.replaceAll("cast", "used the ability");} //At the end
        }

        if(discription.includes("{@temp"))
        {
            let increase = discription.indexOf("@temp") + 6;
            increase = discription.slice(increase, discription.indexOf("}"));
            handleChangeHp(increase, window.wholeDB[targets[key].title.split(":")[0]], "+")
        }

        // {@Summon name:hp:border:AC:modifiers:quantity}: create that many tokens on the map.
        // HP can be based on level, e.g. currentLv*5.
        if(discription.includes("{@Summon"))
        {
            let info = discription.slice(discription.indexOf("{@Summon"));
            info = info.slice(info.indexOf(" ") + 1, info.indexOf("}"));
            info = prompt("Are you sure you want this token this way, you can edit it here. The instructions are as follows: pictureName:Hp:border:AC:Modifiers:Quantity. Picture name decides which picture and id it will have, ask me for an exact one a universal one is 'genericA'. Hp is the max and current hp the token will have. Border is the color border it will have. Ex. genericA:10:blue:15:none:4 Summons 4 generic tokens, with 10 hp, and 15 AC, with no token modifiers.", info);
            info = info.split(":");

            for(let z = 1; z <= parseInt(info[5]); z++)
            {
                let token = {border : "blue", currentHp : `0`, maxHp : `0`, tempHp : "0", map : "", id : "", name : "", title : ` ${window.player}, `, xPos : "1", yPos : "A", isSummon : false, AC : "10"};
                 
                token.AC = (info[3] == undefined || info[3].trim() == "") ? "10" : `${info[3]}`; //Old {@Summon} strings have no AC part
                if(info[4] != "none"){token.title += `${info[4]}, `;}
                let currentToken = window.wholeDB[window.wholeChar[window.player]["currentToken"]];
                
                token.name = info[0] + "-";
                let id = info[0];

                if(Object.keys(window.wholeDB).includes(id))
                {
                    id = id + "1";
            
                    while(Object.keys(window.wholeDB).includes(id))
                    {
                        id = id.slice(0, id.length - 1) + (parseInt(id.charAt(id.length - 1)) + 1);
                    }
                }

                token.id = id;

                let fin;
                if(info[1].includes("currentLv"))
                {
                    let operation = info[1].replace("currentLv", "");
                    operation = operation.charAt(0);
                    let cL = parseInt(currentLv.charAt(0));
                    let num = parseFloat(info[1].slice(info[1].indexOf(operation) + 1));

                    switch(operation)
                    {
                        case "+":
                            fin = cL + num;
                            break;
                        
                        case "-":
                            fin = cL - num;
                            break;

                        case "*":
                            fin = cL * num;
                            break;

                        case "/":
                            fin = cL / num;
                            break;
                    }
                }
                else{fin = parseFloat(info[1]);}
                token.maxHp = `${fin}`;
                token.currentHp = `${fin}`;
                token.border = info[2];

                setDoc(`currentMap/${token.id}`, token);
            }

            if(display == undefined)
            {
                display = `${toTitleCase(window.wholeChar[window.player]["currentToken"])} cast: ${lastUse}\n${useInfo}`;
                if(curClass){display = display.replaceAll("cast", "use the ability");}  
            }
        }

        if(description.includes("{@Rage"))
        {
            setDoc(`playerChar/${window.player}/rage`, true);
        }
        
        // {@damage}: attack roll (d20 + bonus, +2 when flanking) against each target's AC,
        // then damage. A natural 20 doubles the number of dice; rage adds +2.
        if(description.includes("{@damage"))
        {
            let userAddTo = "";
            let fail = true;

            if(description.includes("toHit}"))
            {
                let toHit = description.slice(0, description.indexOf("toHit}"));
                toHit = toHit.slice(toHit.lastIndexOf("{") + 1);
                
                if(toHit.length > 2)
                {
                    toHit = toHit.replaceAll("+", "/");
                    toHit = toHit.replaceAll("-", "/-");
                    if(toHit[0]=="/"){toHit = toHit.slice(1);}
                    toHit = toHit.split("/");
                    let total = 0;

                    for(let hit in toHit)
                    {
                        total += parseInt(toHit[hit]);
                    }

                    if(total >= 0){toHit = `+${total}`;}
                }
                
                userAddTo = toHit;
            }

            else{userAddTo = spellOrAttackBonus("@damage")}

            if(flankingActive())
            {
                userAddTo = `${parseInt(userAddTo) + 2}`;
                if(parseInt(userAddTo) > 0){userAddTo = "+" + userAddTo;} else{userAddTo = "-" + userAddTo;}
            }

            //Advantage from the dropdown and from lasting effects (Reckless Attack, Faerie Fire, Blur...): both cancel out
            let advSel = document.getElementById("advantage")?.value ?? "Advantage/Disadvantage";
            let advWhy = [];
            {
                let up = advSel == "Advantage" ? 1 : 0, down = advSel == "Disadvantage" ? 1 : 0;
                for(let u of useMods)
                {
                    if(u.mods.adv){up++; advWhy.push(`Advantage from ${u.name}`);}
                    if(u.mods.dis){down++; advWhy.push(`Disadvantage from ${u.name}`);}
                }
                let sides = targetIds.map((id) => ({id, ...targetMods(id)}));
                if(sides.length && sides.every((t) => t.grantAdv)){up++; advWhy.push(`Advantage against ${sides.map((t) => nameOf(t.id)).join(", ")}`);}
                if(sides.length && sides.every((t) => t.grantDis)){down++; advWhy.push(`Disadvantage against ${sides.map((t) => nameOf(t.id)).join(", ")}`);}
                advSel = up && down ? "Advantage/Disadvantage" : up ? "Advantage" : down ? "Disadvantage" : "Advantage/Disadvantage";
                if(up && down && advWhy.length){advWhy.push("they cancel out");}
            }

            let accurcy = diceRoller(1, 20, userAddTo, "false");
            let ending = "Damage";
            let ad_dis = "";

            if(advSel != "Advantage/Disadvantage")
            {
                let rollOne = accurcy;
                let take = accurcy;
                take = take.slice(take.indexOf("**") + 2);
                take = parseInt(take.slice(0, take.indexOf("**")));
                let rollTwo = diceRoller(1, 20, userAddTo, "false");
                let take2 = rollTwo;
                take2 = take2.slice(take2.indexOf("**") + 2);
                take2 = parseInt(take2.slice(0, take2.indexOf("**")));

                switch(advSel)
                {
                    case "Advantage":
                        if(take > take2){accurcy = rollOne;} else {accurcy = rollTwo;}
                        break;

                    case "Disadvantage":
                        if(take < take2){accurcy = rollOne;} else {accurcy = rollTwo;}
                        break;
                }

                ad_dis = ` <strong>First Roll: ${take}, Second Roll: ${take2}.</strong>`;
            }
            if(advWhy.length){ad_dis += ` (${advWhy.join(", ")})`;}

            //Bonus dice to hit (Bless, Bane, Magic Weapon)
            for(let u of useMods)
            {
                if(u.mods.attack){let r = rollBonus(u.mods.attack); accurcy = addToRoll(accurcy, r.total, ` ${r.shown} (${u.name})`); if(u.mods.once && u.id){endEffect(userToken, u.id);}}
            }
            
            // Cantrips get stronger at levels 5, 11 and 17: use the matching part of the description
            // when it has its own roll code ("At 5th level ... {@damage 2d10}"), else multiply the
            // base dice ("The damage increases by 1d8 when you reach levels 5 (2d8)..." in 2024 spells).
            if(spellLevel == "0")
            {
                let lv = parseInt(window.wholeChar[window.player]["stats"]["lv"]) || 1;
                let tier = lv >= 17 ? 4 : lv >= 11 ? 3 : lv >= 5 ? 2 : 1;
                if(tier > 1)
                {
                    let at = description.indexOf(["", "", "5th level", "11th level", "17th level"][tier]);
                    if(at >= 0 && description.slice(at).includes("{@damage")){description = description.slice(at);}
                    else{description = description.replace(/\{@damage (\d+)d(\d+)/i, (whole, count, die) => `{@damage ${parseInt(count) * tier}d${die}`);}
                }
            }

            if(description.includes("infused") && targets[0].title.includes("Infused"))
            {
                damage = splitRoll(description, "@infused");
            }

            else
            {
                damage = splitRoll(description, "@damage");
            }

            
            if(accurcy.includes("(20)"))
            {
                damage[0] = `${parseInt(damage[0]) * 2}`;
            }

            if(document.getElementById("crit"))
            {
                if(critActive())
                {
                    damage[0] = `${parseInt(damage[0]) * 2}`;
                }
            }

            if(damage[2].length > 2)
            {
                damage[2] = damage[2].replaceAll("+", "/");
                damage[2] = damage[2].replaceAll("-", "/-");
                if(damage[2][0]=="/"){damage[2] = damage[2].slice(1);}
                damage[2] = damage[2].split("/");
                let total = 0;

                for(let hit in damage[2])
                {
                    total += parseInt(damage[2][hit]);
                }

                if(total >= 0){damage[2] = `+${total}`;}
            }

            
            //Rerolled or raised low dice, extra damage (Divine Favor), extra damage on marked targets (Hunter's Mark, Hex), resistance
            let reroll = Math.max(0, ...useMods.map((u) => u.mods.reroll ?? 0));
            let minDie = Math.max(0, ...useMods.map((u) => u.mods.min ?? 0));
            damage = diceRoller(damage[0], damage[1], damage[2], "false", {reroll, min: minDie});
            if(reroll && damage.includes("→")){effectNotes.push(`Rerolled ${reroll == 2 ? "1s and 2s" : "1s"} on the damage (${useMods.filter((u) => u.mods.reroll).map((u) => u.name).join(", ")})`);}
            for(let u of useMods)
            {
                if(u.mods.damage && !u.vs){let r = rollBonus(u.mods.damage); damage = addToRoll(damage, r.total, ` ${r.shown} (${u.name})`);}
            }
            let hitNotes = [];
            let dealt = (id, hp) =>
            {
                let n = parseInt(hp) || 0;
                for(let u of useMods)
                {
                    if(u.mods.damage && u.vs?.includes(id)){let r = rollBonus(u.mods.damage); n += r.total; hitNotes.push(`${nameOf(id)} takes ${r.shown} more (${u.name})`);}
                }
                let t = targetMods(id);
                if(t.resist == "all" || (t.resist == "bps" && !spellLevel)){n = Math.floor(n / 2); hitNotes.push(`${nameOf(id)} resists it: half, ${n}`);}
                return `${n}`;
            };

            if(window.wholeChar[window.player]["rage"] && !description.includes("{noRage"))
            {
                let dealt = damage.slice(damage.indexOf("**") + 2);
                dealt = dealt.slice(0, dealt.indexOf("**"));
                damage = damage.replace("=", "+2(Rage)="); 
                damage = damage.replace(dealt, `${parseInt(dealt) + 2}`);
            }

            if(display)
            {
                display += `\nAccurcy: ${accurcy} to Hit.\n`;
                if(critActive()){display += "- Changed to Crit with the power of Angiorian!\n"}
                if(flankingActive()){display += "- Added +2 to accuracy for flanking with Ally.\n"}
                let roll = accurcy.split("**")[1];

                for(let key in Object.keys(targets))
                {
                    let ac = (parseInt(window.wholeDB[targets[key].title.split(":")[0]].AC) || 0) + targetMods(tokenIdOf(targets[key])).ac;

                    if(display.includes("regain"))
                    {
                        fail = false;
                        handleChangeHp(damage.split("**")[1], window.wholeDB[targets[key].title.split(":")[0]], "+");
                        display = display.split("Accurcy:")[0];
                        ending = "Healing";
                    }

                    else if(parseInt(roll) >= parseInt(ac) || critActive())
                    {
                        display += `(Success Hit) ${targets[key].title.split(":")[0]}, `;
                        hitIds.push(tokenIdOf(targets[key]));
                        fail = false; 
                        let hp = damage.split("**")[1];
                        if(window.wholeChar[targets[key].title.split(":")[0]]){let targe = targets[key].title.split(":")[0]; if(window.wholeChar[targe]["rage"] && !description.includes("{noRage") && !spellLevel){let past = damage.slice(damage.indexOf("**") + 2); past = past.slice(0, damage.indexOf("**")); let hp = Math.floor(parseInt(past)/2); damage = damage.replace(past, `${hp}** (1/2 Rage)`);}}
                        handleChangeHp(dealt(tokenIdOf(targets[key]), hp), window.wholeDB[targets[key].title.split(":")[0]], "-");
                        if(sneakActive()){description += `{@sDice ${Math.floor(parseInt(window.wholeChar[window.player]["stats"]["lv"])/2)}d6} Sneak Attack.`;}
                    }

                    else
                    {
                        display += `(Fail Hit) ${targets[key].title.split(":")[0]}, `;
                    }

                }

                display = display.slice(0, display.length - 2);
                if(fail == false){display += `Dealing: ${damage} ${ending}.\n`;}
            }
            else
            {
                display = `${toTitleCase(window.wholeChar[window.player]["currentToken"])} cast, ${lastUse} on `;
                for(key in Object.keys(targets)){display += `${toTitleCase(targets[key].classList[1])}, `;}
                display = display.slice(0, display.length - 2);
                display += `\n${useInfo}\nAccurcy: ${accurcy} to Hit.\n`;
                if(document.getElementById("crit")){if(critActive()){display+= "- Changed to Crit with Angiorian Strength!\n";}}
                if(flankingActive()){display += "- Added +2 to accuracy for flanking with Ally.\n"}
                let roll = accurcy.split("**")[1];

                for(let key in Object.keys(targets))
                {
                    let ac = (parseInt(window.wholeDB[targets[key].classList[1]].AC) || 0) + targetMods(tokenIdOf(targets[key])).ac;
                    
                    if(display.includes("regains"))
                    {
                        fail = false;
                        handleChangeHp(damage.split("**")[1], window.wholeDB[targets[key].classList[1]], "+");
                        display = display.split("Accurcy:")[0];
                        ending = "Healing";
                    }

                    else if(parseInt(roll) >= parseInt(ac) || critActive())
                    {
                        display += `(Success Hit) ${targets[key].title.split(":")[0]}, `;
                        hitIds.push(tokenIdOf(targets[key]));
                        fail = false; 
                        if(window.wholeChar[targets[key].title.split(":")[0]]){let targe = targets[key].title.split(":")[0]; if(window.wholeChar[targe]["rage"] && !description.includes("{noRage") && !spellLevel){let past = damage.slice(damage.indexOf("**") + 2); past = past.slice(0, damage.indexOf("**")); let hp = parseInt(past)/2; damage = damage.replace(past, `${hp}** (1/2 Rage)`);}}
                        handleChangeHp(dealt(tokenIdOf(targets[key]), damage.split("**")[1]), window.wholeDB[targets[key].classList[1]], "-");
                        if(document.getElementById("sneak")){if(sneakActive()){description += `{@sDice ${Math.floor(parseInt(window.wholeChar[window.player]["stats"]["lv"])/2)}d6} Sneak Attack.`;}}
                    }

                    else
                    {
                        display += `(Fail Hit) ${targets[key].title.split(":")[0]}, `;
                    }
                }

                display = display.slice(0, display.length - 2);
                if(fail == false){display += `\nDealing: ${damage} ${ending}.\n`;}
            }
            if(!spellLevel){display = display.replaceAll("cast", "used the ability");}

            display += ad_dis;
            if(hitNotes.length){display += `\n${hitNotes.join(". ")}.`;}
            let sideNotes = targetIds.flatMap((id) => [...targetMods(id).names, ...targetMods(id).notes].map((n) => `${nameOf(id)}: ${n}`));
            if(sideNotes.length){display += `\n(${sideNotes.join("; ")})`;}
        }
        
        // {@sDice}: extra damage dice that always land (no attack roll), on every target.
        if(description.includes("{@sDice"))
        {
            let sDices = description.split("{@sDice");

            if(description.includes("Sneak Attack"))
            {
                display += "\nRolling Sneak Attack at end!";
            }

            for(let i = 0; i < sDices.length; i++)
            {
                if(i == 0){continue;}
                let sDice = "{@sDice" + sDices[i];

                damage = splitRoll(sDice, "@sDice");
                damage = diceRoller(damage[0], damage[1], damage[2], "false");
                for(let key in Object.keys(targets)){handleChangeHp(damage.split("**")[1], window.wholeDB[targets[key].title.split(":")[0]], "-");}
            
                if(display){display += `\nResult: ${damage}. \n`;}
                else{display = `${window.wholeChar[window.player]["charName"]} used the ability, ${lastUse}:\n${useInfo}\n\nResult: ${damage}. \n`;}
            }
        }

        // {@infuseRate}: d100 against the player's infusion rate.
        if(description.includes("{@infuseRate"))
        {
            let stat = window.skillMeter?.stat || "InfusedRate"; //The skill tree's meter: the same number shown under the stats
            let rate = parseInt(window.wholeChar[window.player]["stats"]?.[stat]) || 0;
            let roll = diceRoller("1", "100", "0");
            let result;

            roll = roll.slice(roll.indexOf("**") + 2);
            roll = parseInt(roll.slice(0, roll.indexOf("**")));

            if(rate <= roll)//Succeded
            {
                result = "Succeded";
            }

            else //Failure
            {
                result = "Failed";
            }

            if(display){display += `\nInfusion Check: ${result}, rolled ${roll}, needs to be above ${rate}. \n`;}
            else{display = `${window.wholeChar[window.player]["charName"]} used the ability, ${lastUse}:\n${useInfo}\n\nInfusion Check: ${result}, rolled ${roll}, needs to be above ${rate}.\n`;}
        }

        if(description.includes("{@sneak"))
        {
            let lvl = currentLv.charAt(0);
            damage = [`${Math.ceil(parseInt(lvl) / 2)}`, "6", "0"];
            damage = diceRoller(damage[0], damage[1], damage[2], "false");
    
            if(display){display += `nResult: ${damage}. \n`;}
            else{display = `${window.wholeChar[window.player]["charName"]} used the ability, ${lastUse}:\n${useInfo}\n\nResult: ${damage}. \n`;}
        }

        if(useInfo.includes("</p><p>"))
        {
            useInfo = useInfo.replaceAll("</p><p>", "\n\n");
            if(display){display = display.replaceAll("</p><p>", "\n\n");} //(Not written yet when nothing rolled: it used to stop the cast here)
        }

        if(display === undefined) //Only label tags ({@skill Perception}): the plain message
        {
            display = `${toTitleCase(window.wholeChar[window.player]["currentToken"])} cast: ${lastUse}\n${useInfo}`;
            if(curClass){display = display.replaceAll("cast", "use the ability");}
        }

        setDoc("currentMap/", window.wholeDB);
    }

    else
    {
        display = `${toTitleCase(window.wholeChar[window.player]["currentToken"])} cast: ${lastUse}\n${useInfo}`;
        if(curClass){display = display.replaceAll("cast", "use the ability");}
    }

    // How long it lasts, in turns, for the turn-order timer.
    // A D&D round is 6 seconds, so 1 minute = 10 turns and 1 hour = 600 turns.
    let timeActive = "0";

    if(listOf[lastUse]["duration"]) //spell set turn count down
    {
        let time = listOf[lastUse]["duration"].split(" ");
        
        switch(time[1])
        {
            case "hour":
                timeActive = parseInt(time[0]) * 600;
                break;

            case "minute":
                timeActive = parseInt(time[0]) * 10;
                break;

            case "round":
                timeActive = parseInt(time[0]);
                break;
        }
    }

    else if(useInfo.toLowerCase().includes("hour") || useInfo.toLowerCase().includes("minute") || useInfo.toLowerCase().includes("turns") || useInfo.toLowerCase().includes("round"))
    {
        let usedInfo = useInfo.toLowerCase();
        let cut;

        if(usedInfo.includes("hour")){cut = "hour";}
        else if(usedInfo.includes("minute")){cut = "minute";}
        else if(usedInfo.includes("turns")){cut = "turns";}
        else if(usedInfo.includes("round")){cut = "round";}

        usedInfo = usedInfo.slice(0, usedInfo.indexOf(cut) - 1);
        usedInfo = usedInfo.slice(usedInfo.lastIndexOf(" ") + 1);
        let remove = 0;

        for(let char of usedInfo)
        {
            if(!isNaN(Number(char)))
            {
                break;
            }

            else
            {
                remove++;
            }
        }

        usedInfo = usedInfo.slice(remove)

        switch(cut)
        {
            case "hour":
                timeActive = parseInt(usedInfo) * 600;
                break;

            case "minute":
                timeActive = parseInt(usedInfo) * 10;
                break;

            case "turns":
            case "round":
                timeActive = parseInt(usedInfo);
                break;
        }
    }

    if(timeActive != "0")
    {
        if(window.player != "Vi"){setDoc(`currentTO/Var/${window.wholeChar[window.player]["charName"]}/${lastUse}`, {"expires" : window.wholeTO["Var"]["currentTurn"] + timeActive, "castOn": window.wholeTO["Var"]["currentTurn"], "id" : lastUse});}
        else{setDoc(`currentTO/Var/Enemy/${lastUse}`, {"expires" : window.wholeTO["Var"]["currentTurn"] + timeActive, "castOn": window.wholeTO["Var"]["currentTurn"], "id" : lastUse});}
    }

    //A push on a hit (Unarmed Strike, Thunderous Smite...): offered as a button instead of a reminder
    let pushBy = discription.includes("{@damage") ? (pushFeet(discription) ?? useMods.flatMap((u) => u.mods.notes ?? []).map(pushFeet).find((f) => f)) : null;
    if(pushBy){effectNotes = effectNotes.filter((n) => !/\bpush/i.test(n));}

    //A hit-point pool spell (5e Sleep, Color Spray): roll the pool, lowest HP first
    let pool = manual ? null : hpPool(lastUse, discription, entry, targetIds, userToken, parseInt(spellLevel) + (upcast[0]?.selectedIndex ?? 0));
    if(pool){display += `\n${pool.join("\n")}`;}

    //What it leaves behind (Bless on the targets, Hunter's Mark on its target, Shield on you...) and reminders
    if(!manual && !pool)
    {
        let lines = applyLasting({user: userToken, userName: rollerName(), targets: targetIds, entry: {name: lastUse, description: discription, duration: entry["duration"], concentration: entry["concentration"]}, saveSpell: discription.includes("{@save")});
        if(effectNotes.length){display += `\n${effectNotes.map((n) => `- ${n}`).join("\n")}`;}
        if(lines.length){display += `\n${lines.join("\n")}`;}
    }

    display = display.replaceAll("<li>", "\n- ");
    display = display.replaceAll("</li>", "");
    sendDiscordMessage(display);
    if(pushBy && hitIds.length){setTimeout(() => offerPush(hitIds, userToken, pushBy, lastUse), 200);}
}

/**
 * 5e Sleep and Color Spray: "Roll 5d8; the total is how many hit points of creatures this spell can
 * affect", lowest current HP first (0 HP skipped), plus the upcast dice. Each one the pool covers gets
 * the condition (Unconscious / Blinded) for the duration; Sleep's ends when it takes damage.
 * Undead, creatures immune to being charmed, and (for Sleep) elves aren't affected.
 * Returns the message lines, or null when it isn't one of these spells.
 */
function hpPool(spellName, text, entry, targetIds, userToken, slotLevel)
{
    let plain = String(text ?? "").replace(/\{@\w+\s*([^}]*)\}/g, "$1");
    let base = plain.match(/\broll (\d+)d(\d+)\b[^.]*?\btotal is how many hit points of creatures/i);
    if(!base){return null;}
    let count = parseInt(base[1]), size = parseInt(base[2]);
    let more = plain.match(/additional (\d+)d(\d+) for each slot level above (\d+)/i);
    if(more && parseInt(more[2]) == size && slotLevel > parseInt(more[3])){count += parseInt(more[1]) * (slotLevel - parseInt(more[3]));}
    let dice = Array.from({length: count}, () => Math.floor(Math.random() * size) + 1);
    let total = dice.reduce((a, b) => a + b, 0);

    let cond = plain.match(/\bfalls? (unconscious)\b/i)?.[1] ?? plain.match(/\b(?:is|are|becomes?) (blinded|unconscious|stunned|paralyzed|incapacitated|frightened|charmed|poisoned|restrained)\b/i)?.[1] ?? "unconscious";
    let sleep = /unconscious/i.test(cond) || /slumber|\bsleep\b/i.test(plain);
    let skipUndead = /undead/i.test(plain), skipCharm = /immune to being charmed/i.test(plain);
    let about = (id) => {let t = window.wholeDB?.[id] ?? {}; let ch = window.wholeChar?.[toTitleCase(id)] ?? window.wholeChar?.[t.title?.trim()]; return JSON.stringify([t.statBlock, t.stats, ch?.stats?.race, ch?.stats?.features, t.title, t.name]);};
    let why = (id) =>
    {
        let a = about(id);
        if(skipUndead && /\bundead\b/i.test(a)){return "undead";}
        if(skipCharm && /immun[^"]{0,80}charm/i.test(a)){return "can't be charmed";}
        if(sleep && /magic can'?t put (?:you|it|them) to sleep|\belf\b|\belven\b|half-elf|\bdrow\b|fey ancestry/i.test(a)){return "magic can't put it to sleep";}
        return null;
    };
    let hpOf = (id) => parseInt(window.wholeDB?.[id]?.currentHp) || 0;
    let rounds = roundsFrom(entry["duration"], plain);
    let now = window.wholeTO?.["Var"]?.["currentTurn"];
    let expires = rounds != null && now != null ? now + rounds - 1 : null;
    let conc = String(entry["concentration"]) == "true" || /concentration/i.test(String(entry["duration"] ?? ""));
    let mods = conditionMods(cond);
    if(sleep){mods.endsOnDamage = true; mods.notes = [...(mods.notes ?? []), "Wakes up if it takes damage or someone uses an action to shake it awake"];}
    let label = sleep ? `Asleep (${toTitleCase(cond)})` : toTitleCase(cond);

    let left = total, hit = [], missed = [];
    let order = [...new Set(targetIds)].sort((a, b) => hpOf(a) - hpOf(b));
    for(let id of order)
    {
        let hp = hpOf(id), reason = why(id);
        if(hp <= 0){missed.push(`${nameOf(id)} (0 HP)`); continue;}
        if(reason){missed.push(`${nameOf(id)} (${reason})`); continue;}
        if(hp > left){missed.push(`${nameOf(id)} (${hp} HP, only ${left} left)`); continue;}
        left -= hp;
        addEffect(id, {name: spellName, from: spellName, by: userToken, byName: rollerName(), expires, conc, mods: structuredClone(mods)});
        hit.push(`${nameOf(id)} (${hp} HP)`);
    }
    let lines = [`Rolled ${count}d${size}: *(${dice.join("+")})=* **${total}** hit points of creatures.`];
    lines.push(hit.length ? `${label}: ${hit.join(", ")}.` : `No one was affected.`);
    if(missed.length){lines.push(`Not affected: ${missed.join(", ")}.`);}
    if(sleep && hit.length){lines.push("They wake up if they take damage, or if someone uses an action to shake them awake.");}
    return lines;
}

window.handleUseAction = handleUseAction;
window.respondOrRoll = respondOrRoll; //The sheet asks the same when rolling the asked-for save (stats.js)

/**
 * Opens a spell or ability by name in the Actions tab, ready to use, like picking it there by
 * hand: the Actions tab, then its spell level / ability tag, then its card (which shows the
 * upcast, advantage and Select Targets options). Used by right-click on a racial ability.
 * Spells missing from the list are looked up (Open5e). Resolves false when neither list has it.
 */
/**
 * Casting a levelled spell marks one slot of that level used on the caster's sheet (the
 * upcast level when one is picked). Not for monsters, or for a racial ability's free cast.
 * With none of that level left it says so (nothing is marked).
 */
function spendSpellSlot(level, name)
{
    if(freeCast && freeCast == name){freeCast = null; return;}
    let who = portraitCharacter();
    let stats = who ? window.wholeChar?.[who]?.["stats"] : null;
    if(!stats){return;}
    let count = parseInt(stats[`level${level}-slot`]) || 0;
    for(let i = 0; i < count; i++)
    {
        if(stats[`level${level}-cb-${i}`] != true){stats[`level${level}-cb-${i}`] = true; setDoc(`playerChar/${who}/stats/level${level}-cb-${i}`, true); return;}
    }
    showPopup({title: name, message: count ? `You have no level ${level} spell slots left, so none were marked used.` : `You have no level ${level} spell slots on your sheet, so none were marked used.`});
}

async function openToUse(name, kind = null, free = false)
{
    let lower = String(name ?? "").trim().toLowerCase();
    let plain = lower.replace(/\s*\(.*?\)/g, "").replace(/[+-]\s*\d+/g, "").replace(/\s+/g, " ").trim(); //"Longsword +1 (versatile)" → "longsword"
    let group = null, key = null, isSpell = false;

    let exact = kind == "weapon" || kind == "ability" ? null : Object.entries(window.wholeSpells ?? {}).map(([level, list]) => [level, Object.keys(list ?? {}).find((k) => k.toLowerCase() == lower)]).find(([, k]) => k); //"Fireball (2024 Wiki)": that one
    let spell = exact ? {level: exact[0], key: exact[1]} : kind == "weapon" || kind == "ability" ? null : await findSpell(plain || lower, window.wholeSpells).catch(() => null);
    if(spell){group = String(spell.level); key = spell.key; isSpell = true;}
    else
    {
        let lists = Object.entries(window.wholeActions ?? {});
        let names = (list) => Object.keys(list ?? {}).filter((k) => k != "hold");
        for(let [tag, list] of lists)
        {
            let match = names(list).find((k) => k.toLowerCase() == lower || k.toLowerCase() == plain);
            if(match){group = tag; key = match; break;}
        }
        if(!key && kind == "weapon") //"Flame Tongue Longsword" → the Longsword card
        {
            let words = ` ${plain.replace(/[^a-z' ]/g, " ")} `;
            let best = names(window.wholeActions?.["Weapons"]).filter((k) => words.includes(` ${k.toLowerCase()} `)).sort((a, b) => b.length - a.length)[0];
            if(best){group = "Weapons"; key = best;}
        }
        if(!key && kind == "weapon") //A spell written in the attacks box (Healing Word...): its spell card
        {
            let found = await findSpell(plain || lower, window.wholeSpells).catch(() => null);
            if(found){group = String(found.level); key = found.key; isSpell = true;}
        }
    }
    if(!key){return false;}

    document.querySelector('.firstMenu[name="actions"]')?.click();
    let buttons = [...(isSpell ? spellBtn : actionBtn)].filter((button) => !button.classList.contains("create"));
    let tab = buttons.find((button) => button.name == group);
    if(!tab){return false;}
    searchFromCard = false;
    searchBar[0].value = key;
    tab.click(); //Shows that list, filtered to this name
    let card = [...document.querySelectorAll("#cards .card-body")].find((c) => (c.childNodes[0]?.innerHTML ?? c.innerHTML) == key);
    if(!card){return false;}
    card.click(); //Selects it and shows its options (Select Targets...)
    if(free && isSpell){freeCast = key;} //A racial spell: no slot when it's cast
    card.scrollIntoView({behavior: "smooth", block: "center"});
    return true;
}
window.openToUse = openToUse;

/**
 * Roll codes typed a little differently still work: "{+7tohit}" / "{+7 to hit}" / "{@+6toHit}" -> "{+7toHit}",
 * "{Damage 1d8 + 4}" / "{damage: 1d8+4}" -> "{@damage 1d8+4}" (also save, sDice and scaledamage),
 * "{dc 15}" -> "{DC15}".
 */
function looseCodes(text)
{
    const NAMES = {damage: "damage", save: "save", sdice: "sDice", scaledamage: "scaledamage"};
    return String(text ?? "")
        .replace(/\{\s*@?\s*([+-]?)\s*(\d+)\s*to\s*hit\s*\}/gi, (w, sign, n) => `{${sign || "+"}${n}toHit}`)
        .replace(/\{\s*@?\s*(damage|save|sdice|scaledamage)\b\s*:?\s*([^}]*)\}/gi, (w, name, rest) => `{@${NAMES[name.toLowerCase()]}${rest.trim() ? " " + rest.replace(/\s+/g, "") : ""}}`)
        .replace(/\{\s*dc\s*(\d+)\s*\}/gi, (w, n) => `{DC${n}}`);
}

/**
 * Gets the number to add to an attack roll ("@damage") or the save DC to beat ("@save").
 * The DM is always asked (and the answer is remembered). Players use their saved spell
 * bonus / spell DC, and are asked only if it's missing.
 */
function spellOrAttackBonus(usage)
{
    let userAddTo;

    if(window.player == "Vi")
    {
        if(usage == "@damage")
        {
            if(spellLevel){userAddTo = prompt("What is your Spell Attack Bonus?", window.wholeChar[window.player]["stats"]["addToSpell"]);}
            else{userAddTo = prompt("What is your Attack Bonus?", window.wholeChar[window.player]["stats"]["attackBonus"]);}
            userAddTo = userAddTo.replaceAll(" ", "");
    
            if(spellLevel){setDoc(`playerChar/${window.player}/stats/addToSpell`, userAddTo);}
            else{setDoc(`playerChar/${window.player}/stats/attackBonus`, userAddTo);}
        }
        
        else if(usage == "@save")
        {
            userAddTo = prompt("What is the DC to beat (Spell DC)?", window.wholeChar[window.player]["stats"]["spellDC"]);
            setDoc(`playerChar/${window.player}/stats/spellDC`, userAddTo);
        }
    }

    else
    {
        if(usage == "@damage")
        {
            if(spellLevel){if(!window.wholeChar[window.player]["stats"]["spellBonus"]){userAddTo = prompt("What is your Spell Attack Bonus?", window.wholeChar[window.player]["stats"]["spellBonus"]);} else{userAddTo = window.wholeChar[window.player]["stats"]["spellBonus"];}}
            else
            {
                //Strength, or Dexterity when it's higher for a finesse or ranged weapon, or a Monk's unarmed strike
                let st = window.wholeChar[window.player]["stats"] ?? {};
                let str = parseInt(st["Strength"]) || 0, dex = parseInt(st["Dexterity"]) || 0;
                let text = `${lastAbility ?? ""} ${discription ?? ""}`;
                let dexOk = /\b(finesse|ranged|bow|crossbow|dart|sling|dexterity)\b/i.test(text) || (/unarmed|martial arts/i.test(text) && /monk/i.test(st["class"] ?? ""));
                userAddTo = `${(parseInt(st["proficiency"]) || 0) + (dexOk ? Math.max(str, dex) : str)}`;
            }
            userAddTo = userAddTo.replaceAll(" ", "");
        }
        
        else if(usage == "@save")
        {
            let stats = window.wholeChar[window.player]["stats"] ?? {};
            //No Spell DC on the sheet: 8 + proficiency + the spellcasting ability, else ask
            let worked = 8 + (parseInt(stats["proficiency"]) || 0) + (parseInt(stats[stats["spellAbility"]]) || 0);
            if(parseInt(stats["spellDC"])){userAddTo = stats["spellDC"];}
            else if(stats["spellAbility"] && parseInt(stats["proficiency"])){userAddTo = `${worked}`;}
            else{userAddTo = prompt("What is the DC to beat (Spell DC)?", "") ?? "";}
            if(parseInt(userAddTo)){setDoc(`playerChar/${window.player}/stats/spellDC`, `${parseInt(userAddTo)}`);}
        }
    }

    return userAddTo;
}

/**
 * The crit / Sneak Attack / flanking dropdowns on a card only exist for some players
 * (crit: Kody and Vi, Sneak Attack: rogues) and not at all for {@respond} rolls.
 * These read them safely: a missing dropdown just means "not chosen".
 */
function critActive()
{
    let crit = document.getElementById("crit");
    return crit != null && crit.value == "Activate Crit!";
}

function sneakActive()
{
    let sneak = document.getElementById("sneak");
    return sneak != null && sneak.value != "Sneak-Attack?";
}

function flankingActive()
{
    let flanking = document.getElementById("flanking");
    return flanking != null && flanking.value == "Flanking!";
}

/**
 * Pulls a dice expression out of a description: for "{@damage 2d8+3}" and "@damage" it
 * returns ["2", "8", "+3"] (count, sides, modifier; "0" if there is no modifier).
 */
function splitRoll(discription, splitValue)
{[].join()
    let damage;
    damage = discription.slice(discription.indexOf(splitValue));
    damage = damage.slice(splitValue.length + 1, damage.indexOf("}"));
    damage = damage.split("d");
    if(damage[1].includes("+")){let temp = damage[1].split("+"); damage[1] = temp[0]; temp[0] = ""; temp = temp.join("+"); damage.push(temp);}
    else if(damage[1].includes("-")){let temp = damage[1].split("-"); damage[1] = temp[0]; temp[0] = ""; temp = temp.join("-"); damage.push(temp);}
    else{damage.push("0");}
    return damage;
}

/**
 * "Create New Spell" / "Create New Ability" on the ★ tab: the spell / ability editor, empty
 * (paste one in and press Sort it, or fill the boxes yourself).
 */
function handleCreateNew()
{
    editFavorite(this.innerHTML == "Create New Spell" ? "spell" : "ability", null, "", "");
}

/**
 * Edit on a favourite's card: the editor, filled in with that favourite.
 */
function handleEditFavorite()
{
    if(spellLevel){editFavorite("spell", window.wholeFavorite?.["spells"]?.[spellLevel]?.[lastSpell], spellLevel, lastSpell);}
    else{editFavorite("ability", window.wholeFavorite?.["actions"]?.[curClass]?.[lastAbility], curClass, lastAbility);}
}

/**
 * Opens spellEditor.js for one of the player's favourites. Saving writes it to their favourites
 * (a new level / tag or name moves it, and the folders it's in follow). Ticking the share box also
 * puts it in the spell / ability list for everyone (both sites for spells), replacing a copy with
 * the same name.
 */
function editFavorite(kind, entry, oldGroup, oldName)
{
    let isSpell = kind == "spell";
    let base = isSpell ? "spells" : "actions";
    let tags = [...new Set([...Object.keys(window.wholeActions ?? {}), ...Object.keys(window.wholeFavorite?.["actions"] ?? {})])].filter((t) => t != "hold");

    openSpellEditor({kind, entry, group: oldGroup, tags, help: rollTagHelp(),
        checks: [{id: "seShare", label: isSpell ? "Also add it to the spell list for everyone (both sites)" : "Also add it to the ability list for everyone", checked: false}],
        onSave: async (values, ticked) =>
        {
            let group = values.level;

            if(oldName && (oldGroup != group || oldName != values.name)) //Moved or renamed: the old one goes
            {
                deleteDoc(`playerChar/${window.player}/favorites/${base}/${oldGroup}/${oldName}`);
                moveFolderRefs(base, oldGroup, oldName, group, values.name); //Folders follow it
            }

            await setDoc(`playerChar/${window.player}/favorites/${base}/${group}/${values.name}`, values);
            oldGroup = group; //Saving again edits this one
            oldName = values.name;
            emptyCards(); //The old card may be out of date
            let note = `Saved ${values.name} to your favourites.`;

            if(ticked["seShare"])
            {
                if(isSpell)
                {
                    let data = await shareSpell(values);
                    removeNamed(window.wholeSpells, data.spell.name);
                    ((window.wholeSpells ??= {})[data.level] ??= {})[data.spell.name] = data.spell;
                }

                else
                {
                    let data = await shareAbility(values);
                    removeNamed(window.wholeActions, data.ability.name);
                    ((window.wholeActions ??= {})[data.tag] ??= {})[data.ability.name] = data.ability;
                }

                note += " It's in the list for everyone too.";
            }

            return note;
        }});
}

/**
 * The star on a card: adds the spell/ability to the player's favourites (gold star) or
 * removes it (empty star). "/" in names is saved as " or " because "/" can't be in a database key.
 */
function handleFavoriteBtn()
{
    let cardName = this.lastChild.classList[0].replaceAll("_", " ");
    let titleName = cardName.replaceAll("/", " or ");

    if(this.lastChild.src.includes("images/unFavorite.png")) //Add to favrites
    {
        //The star puts it in their own folder (the Folders bubbles under the card pick others)
        let kind = spellLevel ? "spells" : "actions";
        let group = spellLevel ?? curClass;
        this.lastChild.src = "images/favorited.png";
        setDoc(`playerChar/${window.player}/favorites/${kind}/${group}/${titleName}`, spellLevel ? window.wholeSpells[spellLevel][cardName] : window.wholeActions[curClass][cardName]);
        refreshFolderChips(kind, group, titleName);
    }

    else //Remove from favorites
    {
        this.lastChild.src = "images/unFavorite.png";
        let kind = spellLevel ? "spells" : "actions";
        let group = spellLevel ?? curClass;

        if(favorite && favFolder && folderCount(kind, group, titleName) > 1)
        {
            //Inside an extra folder the star only takes it out of that folder
            deleteDoc(`playerChar/${window.player}/favorites/folders/${favFolder}/${kind}/${group}/${titleName}`);
        }

        else
        {
            deleteDoc(`playerChar/${window.player}/favorites/${kind}/${group}/${titleName}`);
            removeFolderRefs(kind, group, titleName); //And out of every folder
        }
        
        if(favorite){emptyCards();} //On the ★ tab the card goes; elsewhere it stays, unstarred
        else{refreshFolderChips(kind, group, titleName);}
    }
}

/**
 * Full-screen buttons (icon only) for the battle map, the Sheet tab and the Maps tab, plus
 * the Maps tab's own zoom. The switching itself is in expandView.js; this only resizes each
 * area's contents for the space it gets.
 */
function setupFullScreen()
{
    fullScreenButton(document.getElementById("mapFullBtn"), document.getElementById("gridMapWrapper"), {onChange: sizeMapFull});
    fullScreenButton(document.getElementById("sheetFullBtn"), document.getElementById("sheet"), {onChange: () => applySheetZoom(window.wholeChar?.[window.player]?.["zoomSheetLevel"] || 100)});
    fullScreenButton(document.getElementById("mapsFullBtn"), document.getElementById("maps"), {onChange: () => applyMapsZoom()});

    let zoomIn = document.getElementById("mapsZoomIn"), zoomOut = document.getElementById("mapsZoomOut");
    if(zoomIn){zoomIn.onclick = () => applyMapsZoom(mapsZoom() + 25);}
    if(zoomOut){zoomOut.onclick = () => applyMapsZoom(mapsZoom() - 25);}
    applyMapsZoom();

    //Skill Tree (Infused characters only: the tab is hidden for everyone else). The zoom lives in the tree page itself.
    fullScreenButton(document.getElementById("skillFullBtn"), document.getElementById("skills"));
    let treeZoom = (step) =>
    {
        let tree = document.getElementById("iFrameSkill")?.contentWindow;
        if(!tree?.setTreeZoom){return;} //Not loaded yet
        let level = 100;
        try{level = parseInt(localStorage.getItem("skillTreeZoom")) || 100;}catch(e){}
        tree.setTreeZoom(level + step);
    };
    let skillIn = document.getElementById("skillZoomIn"), skillOut = document.getElementById("skillZoomOut");
    if(skillIn){skillIn.onclick = () => treeZoom(25);}
    if(skillOut){skillOut.onclick = () => treeZoom(-25);}
}

/**
 * Battle map in full screen: the map is as tall as the screen minus the zoom buttons. The
 * map box is zoomed with CSS zoom, which also grows its height, so the height is divided by
 * the zoom. Out of full screen it goes back to its usual 90% of the panel.
 */
function sizeMapFull()
{
    let wrapper = document.getElementById("gridMapWrapper"), map = document.getElementById("gridMap");
    if(!wrapper || !map){return;}
    if(!isFull(wrapper)){map.style.height = "90%"; return;}
    let zoom = (parseFloat(window.wholeChar?.[window.player]?.["zoomLevel"]) || 100) / 100;
    map.style.height = `${Math.max(200, window.innerHeight - 80) / zoom}px`;
}

/** The Maps tab zoom (50%–300%), kept on this device. */
function mapsZoom()
{
    let level = 100;
    try{level = parseInt(localStorage.getItem("mapsZoom")) || 100;}catch(e){}
    return level;
}

/**
 * Shows the Maps tab pictures at `level`% (or the saved zoom). 100% is the usual width (most
 * of the screen); bigger scrolls sideways and down inside the picture box.
 */
function applyMapsZoom(level)
{
    if(level == undefined){level = mapsZoom();}
    level = Math.min(300, Math.max(50, level));
    try{localStorage.setItem("mapsZoom", level);}catch(e){}

    let maps = document.getElementById("maps");
    if(!maps){return;}
    let base = isFull(maps) ? 96 : 70; //vw at 100%: full screen uses nearly the whole width
    for(let img of maps.querySelectorAll(".carousel-item img")){img.style.width = `${base * level / 100}vw`;}
}

/**
 * "Change Token": turns the button into Submit and shows picture and border dropdowns
 * (standard + custom images) plus Manage Custom Images and Cancel.
 */
function handleChangeToken()
{
    let token = window.wholeDB?.[currentCharacter[0]?.id] ?? window.wholeDB?.[window.wholeChar[window.player]?.["currentToken"]];
    if(!token) //The token being controlled isn't on this map
    {
        alert("The token you're controlling isn't on the map. Click your token on the map first.");
        return;
    }

    changeTokenBtn.innerHTML = "Submit";
    changeTokenBtn.onclick = handleUpdateToken;

    let labels = ["Character", "Border"];
    let selects = [document.createElement("div"), document.createElement("div")];

    let cancelBtn = document.createElement("button");
    cancelBtn.innerHTML = "Cancel";
    cancelBtn.onclick = handleCancelTokenChange;

    let customsBtn = document.createElement("button");
    customsBtn.innerHTML = "Manage Custom Images";
    customsBtn.onclick = handleCustomsButton;
    
    for(let i = 0; i < labels.length; i++)
    {
        let label = createLabel(labels[i]);

        label.style.padding = "5%";
        placeBefore(selects[i], changeTokenBtn);
        placeBefore(label, selects[i]);
        selects[i].classList = "ddown ddownHide sDropdown";
        selects[i].id = labels[i];
        selects[i].style.width = "100%";

        let dropBtn = document.createElement("button");
        dropBtn.classList = `text-brass dropbtn ${labels[i]}`;
        dropBtn.id = `${labels[i]}Button`;
        dropBtn.onclick = handleShowSelect;
        placeBefore(dropBtn, selects[i]);

        let selectDiv = document.createElement("div");
        selectDiv.classList.add("ddown-content");
        selects[i].appendChild(selectDiv);
        selectDiv.id = `${labels[i]}Select`;

        //Each choice is {name, src}. The name comes from the image list's own key, never from
        //the picture's web address: uploaded pictures live in Firebase Storage
        //(".../o/images%2Ftokens%2Fgoblin-.png?alt=media..."), and cutting the name out of
        //that address saved junk like "images%2Ftokens%2Fgoblin-" as the token's name.
        let choices = [];

        switch(i)
        {
            case 0:
                for(let token of Object.keys(window.wholeCustom ?? {}))
                {
                    let custom = window.wholeCustom[token];
                    if(token != "hold" && custom?.src && custom?.name){choices.push({name : custom.name, src : custom.src, category : CHARACTER_CATEGORY});}
                }

                for(let token of Object.keys(window.imgs["tokens"] ?? {}))
                {
                    if(token != "invisible-"){choices.push({name : token, src : window.imgs["tokens"][token], category : tokenCategory(window.imgs, token)});}
                }

                choices.sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true, sensitivity: "base"}));

                dropBtn.innerHTML = token["name"] ?? "";
                break;
            
            case 1:
                for(let border of Object.keys(window.imgs["borders"] ?? {}))
                {
                    if(border != "invisible"){choices.push({name : border, src : window.imgs["borders"][border]});}
                }

                dropBtn.innerHTML = token["border"] ?? "";
                break;
        }

        for(let choice of choices)
        {
            let img = document.createElement("img");
            img.src = choice.src;
            img.onclick = changeSourceSelect;
            img.dataset.button = dropBtn.id; //Which dropdown button this picture fills in
            img.dataset.name = choice.name;
            img.classList.add("char");
            img.title = choice.name; //Name on hover
            img.onerror = function () {this.remove();}; //Skip pictures whose file is gone (showed as broken icons)
            if(choice.name == dropBtn.innerHTML){img.classList.add("picked");} //Highlight the current one
            if(choice.category){img.dataset.category = choice.category;}
            selectDiv.appendChild(img); 
        }

        //Character pictures: a category dropdown at the top, opening on the current picture's category
        if(i == 0)
        {
            selectDiv.classList.add("tokenChoices"); //Uploaded pictures cropped to a circle like the rest (Styles.css)
            let current = choices.find((c) => c.name == dropBtn.innerHTML);
            let filter = makeCategoryFilter(window.imgs, selectDiv, current?.category);
            selectDiv.prepend(filter);
            filter.onchange();
        }
    }

    document.getElementById("changeToken").appendChild(cancelBtn);
    placeBefore(customsBtn, changeTokenBtn);
}

/**
 * A picture in a dropdown was clicked: write its name on the dropdown button and close it.
 */
function changeSourceSelect()
{
    let select = document.getElementById(this.dataset.button);
    for(let img of Array.from(this.parentNode.getElementsByClassName("picked"))){img.classList.remove("picked");}
    this.classList.add("picked");
    select.innerHTML = this.dataset.name;
    select.click();
}

/**
 * Submit: saves the chosen picture and border to the controlled token on the map.
 */
function handleUpdateToken()
{
    //The token being controlled, by its real id (the heading's name lower-cased missed ids like "Mistah")
    let toUpdate = window.wholeChar[window.player]?.["currentToken"];
    let fields = window.wholeDB[toUpdate];
    if(!fields){alert("The token you're controlling isn't on the map any more."); handleCancelTokenChange(); return;}
    fields.border = `${document.getElementById("BorderButton").innerHTML}`;
    fields.name = `${document.getElementById("CharacterButton").innerHTML}`;

    setDoc(`currentMap/${toUpdate}/`, fields);
    handleCancelTokenChange();
}

/**
 * Removes everything Change Token added around the button and turns it back into "Change Token".
 */
function handleCancelTokenChange()
{
    let elements = changeTokenBtn.parentNode;
    let delPoint = "first";

    while(elements.childNodes.length > 1)
    {   
        switch(delPoint)
        {
            case "first":
                if(elements.firstChild.id == changeTokenBtn.id)
                {
                    delPoint = "last";
                }

                else{elements.removeChild(elements.firstChild)}
                break;
            
            case "last":
                if(elements.lastChild.id == changeTokenBtn.id)
                {
                    delPoint = "first";
                }

                else{elements.removeChild(elements.lastChild)}
                break;
        }
    }

    changeTokenBtn.innerHTML = "Change Token";
    changeTokenBtn.onclick = handleChangeToken;
}

/**
 * Opens or closes a picture dropdown (and closes any other open one).
 */
function handleShowSelect()
{
    let divs = document.getElementsByClassName("sDropdown");

    for(let div of divs)
    {
        if(div.id == this.classList[2])
        {
            if(div.classList.contains("ddownHide"))
            {
                div.classList.remove("ddownHide");
                div.classList.add("ddownShow");
            }
        
            else if(div.classList.contains("ddownShow"))
            {
                div.classList.remove("ddownShow");
                div.classList.add("ddownHide");
            }
        }

        else
        {
            div.classList.remove("ddownShow");
            div.classList.add("ddownHide");
        }
    }
    
}

/**
 * "Manage Custom Images": lists the player's uploaded images with Delete buttons, and a
 * form to upload a new one.
 */
function handleCustomsButton()
{
    handleCancelTokenChange();

    for(let custom of Object.keys(window.wholeCustom))
    {
        if(window.wholeCustom[custom]["player"] == window.player)
        {
            let personDiv = document.createElement("div");
            personDiv.classList.add("center");
            
            let person = document.createElement("img");
            person.id = window.wholeCustom[custom]["name"];
            person.src = window.wholeCustom[custom]["src"];
            person.classList = "char customImg";
            person.style.width = "73px";
            person.style.height = "73px";
            personDiv.appendChild(person);
            person.style.margin = "10px";

            let deleteBtn = document.createElement("button");
            deleteBtn.innerHTML = "Delete Custom Img";
            deleteBtn.onclick = handleDeleteCustom;
            deleteBtn.id = window.wholeCustom[custom]["name"];
            personDiv.appendChild(deleteBtn);
            placeBefore(personDiv, changeTokenBtn);
            deleteBtn.style.margin = "10px";
            deleteBtn.style.display = "inline";
            deleteBtn.style.width = "auto";
        }
    }

    let newDiv = document.createElement("div");
    newDiv.classList.add("center");
    
    let fileLabel = document.createElement("h6");
    fileLabel.innerHTML = "Upload Image: ";
    fileLabel.classList = "text-brass";
    fileLabel.style.margin = "5px";
    fileLabel.style.display = "inline";

    let tokenFileInput = document.createElement("input");
    tokenFileInput.type = "file";
    tokenFileInput.id = "CustomFileInput";
    tokenFileInput.accept = "image/*";
    tokenFileInput.style.margin = "5px";
    tokenFileInput.style.setProperty("width", "40%", "important");

    let br = document.createElement("span");
    br.style.display = "block";

    let nameLabel = document.createElement("h6");
    nameLabel.innerHTML = "Nickname: ";
    nameLabel.classList = "text-brass";
    nameLabel.style.margin = "5px";
    nameLabel.style.display = "inline";

    let tokenNameInput = document.createElement("input");
    tokenNameInput.type = "text";
    tokenNameInput.id = "Nickname";
    tokenNameInput.style.margin = "5px";
    tokenNameInput.style.width = "40%";

    newDiv.appendChild(fileLabel);
    newDiv.appendChild(tokenFileInput);
    newDiv.appendChild(br);
    newDiv.appendChild(nameLabel);
    newDiv.appendChild(tokenNameInput);

    changeTokenBtn.onclick = handleCreateCustom;
    changeTokenBtn.innerHTML = "Upload Image";

    let cancelBtn = document.createElement("button");
    cancelBtn.innerHTML = "Cancel";
    cancelBtn.onclick = handleCancelTokenChange;
    
    placeBefore(newDiv, changeTokenBtn);
    placeBefore(cancelBtn, changeTokenBtn);
    submitOnEnter(newDiv, changeTokenBtn); //Enter in the name box uploads
}

/**
 * Delete button in Manage Custom Images: removes that custom image, and any token on the
 * map still using it goes back to that character's standard picture ("<id>-").
 */
function handleDeleteCustom()
{
    deleteDoc(`customImages/${this.id}`);

    for(let token of Object.keys(window.wholeDB))
    {
        if(window.wholeDB[token]["name"] == this.id)
        {
            let newToken = window.wholeDB[token];
            newToken.name = `${newToken.id}-`;
            setDoc(`currentMap/${token}`, newToken);
        }
    }

    reload(.5);
}

/**
 * Uploads a new custom token picture: checks a file and nickname, compresses it to ~0.2 MB,
 * stores it in Firebase Storage and lists it under files/tokens/<nickname>-, then reloads.
 */
async function handleCreateCustom()
{
    let fileElement = document.getElementById("CustomFileInput");
    let nicknameInput = document.getElementById("Nickname").value;
    let dbPath;
    let storagePath;

    if (!fileElement.files || fileElement.files.length === 0) 
    {
        alert("Please select a file to upload first!");
        return;
    }

    if (!nicknameInput.trim()) 
    {
        alert("Please enter a nickname for this custom token!");
        return;
    }

    let nickname = clenseInput(nicknameInput);
    nickname = nickname + "-";
    dbPath = `files/tokens/${nickname}`;
    storagePath = `images/map/tokens/${nickname}`;

    // Setup Compression configuration boundaries
    const compressionOptions = 
    {
        maxSizeMB: 0.2,          
        maxWidthOrHeight: 1024,  
        useWebWorker: true
    };

    try 
    {
        const compressedFile = await imageCompression(fileElement.files[0], compressionOptions);
        
        // Match the token folder tree requirements
        const storageReference = sRef(storage, storagePath);

        console.log("Pushing compressed element to Cloud storage path: ", storagePath);
        const snapshot = await uploadBytes(storageReference, compressedFile);
        
        // Grab the static production link target
        const downloadURL = await getDownloadURL(snapshot.ref);

        // Update database maps pointing to our newly uploaded asset link
        setDoc(dbPath, downloadURL);
        setDoc(`files/tokenCategories/${nickname}`, CHARACTER_CATEGORY); //Player uploads are characters
        
        alert("Custom Token Successfully Uploaded! Now reloading to be able to apply");
        reload(.5);

    } 
    
    catch (error) 
    {
        console.error("Custom token upload transaction process broken: ", error);
        alert("Upload failed. Check logs for detail.");
    }
}

/**
 * Shows the DM's Interactive popup (picture + text) to this player in the #cover overlay.
 */
function displayInteractive()
{
    let data = window.wholeInteractive;
    if(!data || (!data["image"] && !data["text"])) //Cleared by the DM: close it if it's showing
    {
        if(document.getElementById("viewTitle") && !document.getElementById("cover")?.classList.contains("invisible") && !document.getElementById("viewTitle").classList.contains("invisible") && document.getElementById("viewBorder")?.classList.contains("invisible"))
        {
            document.getElementById("hideCover")?.click();
        }
        return;
    }

    //Only popups sent in the last 5 minutes (older ones, and ones from before this had a
    //time, are ignored), and each one only once on this device
    let at = parseInt(data["at"]);
    if(!at || Math.abs(Date.now() - at) > INTERACTIVE_LIFETIME){return;}
    let seen = null;
    try{seen = localStorage.getItem("interactiveSeen");}catch(e){}
    if(seen == String(at)){return;}
    try{localStorage.setItem("interactiveSeen", String(at));}catch(e){}

    let image = document.getElementById("viewToken");
    let text = document.getElementById("viewTitle");
    let done = document.getElementById("hideCover");
    let viewDiv = document.getElementById("cover");
    if(!image || !text || !done || !viewDiv){return;}

    //Set the popup up from scratch: only the picture, the text and Done
    for(let elm of viewDiv.children[0].children){elm.classList.add("invisible");}
    let quick = document.getElementById("quickDiv");
    if(quick?.children[0]){quick.children[0].classList.add("invisible");}
    document.getElementById("viewBorder")?.classList.add("invisible");
    document.getElementById("viewHp")?.classList.add("invisible");

    done.classList.remove("invisible");
    text.classList.remove("invisible");
    text.innerHTML = richHtml(data["text"] ?? ""); //Formatting kept, anything unsafe removed
    text.classList.add("richText");
    image.removeAttribute("style");

    if(data["image"])
    {
        image.classList.remove("invisible");
        image.src = data["image"];
    }

    viewDiv.classList = "";
    viewDiv.style.zIndex = "1011";
}

/**
 * A spell written with both versions ("... {@enter} 5.5e Version: ..."): {old, new} texts, or null.
 * pickedVersion is the one chosen at Select Targets for this use: {key, version: "5e" | "5.5e"}.
 */
let pickedVersion = null;
function versionsOf(text)
{
    let parts = String(text ?? "").split(/(?:\{@enter\}\s*)?\b5\.5e\s+Version\s*:\s*/i);
    if(parts.length < 2 || !parts[0].trim() || !parts[1].trim()){return null;}
    return {old: parts[0].replace(/\{@enter\}\s*$/i, "").trim(), new: parts.slice(1).join(" ").trim()};
}

/**
 * First click on Select Targets: puts the player in "using" mode (clicking tokens now
 * picks targets), adds a second Use button above the map, and continues in useAbility().
 */
function displaySelect()
{
    this.onclick = useAbility;
    if(window.player && window.player != "null"){setDoc(`playerChar/${window.player}/mode`, "using");}
    let otherCast = document.createElement("button");
    otherCast.classList = this.classList;
    otherCast.innerHTML = this.innerHTML;
    otherCast.onclick = useAbility;
    otherCast.id = "otherCast";
    placeBefore(otherCast, document.getElementById("grid"));
    this.click();
}

/**
 * No targets picked yet: show the target checklist. Otherwise run handleUseAction on the
 * highlighted tokens, return to "waiting" mode and clear the cards, highlights and search.
 */
function useAbility()
{
    let targets = document.getElementsByClassName("selected-temp");
    
    if(targets.length < 1)
    {
        if(document.getElementById("targetsDiv").style.display == "none")
        {
            handleTargetButton();
        }
    }

    else
    {
        if(!canAct()){return;} //Unconscious from drinking (the Drunk Campaign)

        //Both versions in one entry (Sleep, Counterspell...): ask which one, then cast it
        let key = spellLevel ? lastSpell : lastAbility;
        let entry = spellLevel ? db?.[spellLevel]?.[lastSpell] : db?.[curClass]?.[lastAbility];
        if(entry && versionsOf(richToCodes(entry["description"])) && pickedVersion?.key != key)
        {
            let button = this;
            showPopup({title: key, boxClass: "restPopup", message: "This has a 5e (2014) and a 5.5e (2024) version. Which one are you using?",
                buttons: [{label: "5.5e (2024)", value: "5.5e", primary: true}, {label: "5e (2014)", value: "5e"}]})
                .then((version) =>
                {
                    if(!version){return;} //Closed: nothing is cast, the targets stay picked
                    pickedVersion = {key, version};
                    useAbility.call(button);
                });
            return;
        }

        this.onclick = displaySelect;
        if(window.player && window.player != "null"){setDoc(`playerChar/${window.player}/mode`, "waiting");}
        handleUseAction(targets);
        pickedVersion = null; //Asked again next time
        actionDone(); //The Drunk Campaign: every 5th action is a drunk check
        emptyCards();
        document.getElementById("hideCover").click();
        emptyCards();
        for(let key = 0; key < targets.length; key++){targets[key].classList.remove("selected-temp");}
        if(targets[0]){targets[0].classList.remove("selected-temp");}
        searchBar[0].value = "";
        searchBar[0].innerHTML = "";
        for(let btn of document.getElementsByClassName("spell")){btn.classList.remove("selected");}
        for(let btn of document.getElementsByClassName("action")){btn.classList.remove("selected");}
        document.getElementById("otherCast").remove();
    }
}

/**
 * Switches the dice roller between Basic (XdY+Z boxes) and Checks / Saves / Misc
 * (a dropdown of stats from rolls.json, showing the chosen stat's bonus).
 */
function handleDiceSelect()
{
    let selects = document.getElementsByClassName("diceSelect");
    let display = document.getElementById("diceRoller");

    for(let select of selects){select.classList = "gridButton diceSelect";}
    this.classList = "gridButton diceSelect selected-dice";

    display.innerHTML = "";

    switch(this.innerHTML)
    {
        case "Basic":
            let numOfDice = document.createElement("input");
            numOfDice.id = "diceToRoll"; numOfDice.placeholder = "1"; display.appendChild(numOfDice);
            display.innerHTML += '<p>d</p>';
            
            let sides = document.createElement("input");
            sides.id = "sides"; sides.placeholder = "20"; display.appendChild(sides);
            display.innerHTML += '<p>+/-</p>';
            
            let modifier = document.createElement("input");
            modifier.id = "modifier"; modifier.placeholder = "0"; display.appendChild(modifier);
            
            for(let elm of display.childNodes){elm.style.display = "inline"; elm.style.margin = "5px"; if(elm.placeholder != ""){elm.value = elm.placeholder;}}
            break;
        
        case "Checks":
        case "Saves":
        case "Misc":
            let select = document.createElement("select");
            select.id = "statChoice";
            select.innerHTML = `<option value="none">${this.innerHTML}</option>`;
            select.onchange = updateStat;
            select.style.margin = "10px";
            select.style.display = "inline";

            for(let roll of window.wholeRolls["rolls"][this.innerHTML])
            {
                select.innerHTML += `<option value="${roll}">${toTitleCase(roll)}</option>`;
            }

            let mod = document.createElement("h6");
            mod.id = "diceMod";
            mod.style.display = "inline";
            mod.innerHTML = "+0";
            mod.style.margin = "10px";

            display.appendChild(select);
            display.appendChild(mod);
            break;
    }
}

/**
 * Clicking the quest card shows every other quest: incomplete ones below it, completed
 * ones above it. Clicking again hides them (handleDeleteQuests).
 */
function handleLoadQuests()
{
    let questDiv = document.getElementById("quest");
    
    document.getElementById("questInstructions").innerHTML="<em><b>Click To Hide Other Quests...</b></em>";
    this.onclick = handleDeleteQuests;

    for(let quest of Object.keys(window.wholeQuests ?? {}))
    {
        if(quest == QUEST_PLACEHOLDER){continue;}
        let questTitle, questText;

        if(!window.wholeQuests[quest]["activeQuest"]){ questTitle = window.wholeQuests[quest]["name"]; questText = window.wholeQuests[quest]["Desc"]; }
        else { continue; }

        let card = document.createElement("div");
        let cardBody = document.createElement("div");
        let title = document.createElement("h5");
        let text = document.createElement("p");
        
        card.classList = "card temp-Card";
        cardBody.classList = "card-body";
        title.classList = "card-title text-parchment";
        title.innerHTML = questTitle;
        text.innerHTML = richHtml(questText);
        text.classList = "card-text richText";
        card.appendChild(cardBody);
        cardBody.appendChild(title);
        cardBody.appendChild(text);

        if(window.wholeQuests[quest]["status"] == "incomplete")
        {
            card.classList.add("incomplete");
            cardBody.classList.add("incomplete");
            text.classList.add("incomplete");
            questDiv.appendChild(card);
        }

        else if (window.wholeQuests[quest]["status"] == "complete")
        {
            card.classList.add("complete");
            cardBody.classList.add("complete");
            text.classList.add("complete");
            placeBefore(card, this);
        }
    }
}

/**
 * Hides the extra quest cards again.
 */
function handleDeleteQuests()
{
    document.getElementById("questInstructions").innerHTML="<em><b>Click To See All Quest...</b></em>";
    this.onclick = handleLoadQuests;
    let temp = document.getElementsByClassName("temp-Card");

    while(true)
    {
        if(temp.length > 0)
        {
            temp[0].remove();
        }

        else
        {
            break;
        }
    }

}

/**
 * Dice roller: a stat was chosen; show its bonus next to the dropdown.
 */
function updateStat()
{
    let diceMod = document.getElementById("diceMod");
    let stat = document.getElementById("statChoice").value;
    
    if(!["deathSave", "Misc", "Saves", "Checks", "Basic"].includes(stat)){diceMod.innerHTML = `${toTitleCase(stat)}: ${window.wholeChar[window.player]["stats"][stat]}`;}
    else{diceMod.innerHTML = `${toTitleCase(stat)}: +0`;}
}

/**
 * Changes a token's HP in the local copy (saved later by handleUseAction).
 *   "+": heal, capped at max HP
 *   "-": damage, which uses up temp HP first, never below 0
 * If the ability's text mentions temporary hit points, it adds temp HP instead.
 */
function handleChangeHp(damage, token, modifier)
{
    if(discription.toLowerCase().includes("temporary hit point"))
    {
        let total = parseInt(token.tempHp);
        total += parseInt(damage);
        token.tempHp = `${total}`;
    }

    else
    {
        switch(modifier)
        {
            case "+":
                if(parseInt(token.currentHp) + parseInt(damage) <= token.maxHp)
                {
                    token.currentHp = `${parseInt(token.currentHp) + parseInt(damage)}`;
                }
                
                else
                {
                    token.currentHp = token.maxHp;
                }
                break;

            case "-":
                if(parseInt(damage) > 0){let id = Object.keys(window.wholeDB ?? {}).find((k) => window.wholeDB[k] === token); if(id){wakeOnDamage(id);}} //Asleep (Sleep): damage wakes it
                if(parseInt(token.tempHp) > 0)
                {
                    let full = parseInt(token.tempHp) + parseInt(token.currentHp);
                    full -= parseInt(damage);

                    if(full-parseInt(token.currentHp) < 0) 
                    {
                        token.tempHp = "0";
                        token.currentHp = `${full-parseInt(token.tempHp)}`;
                        break;
                    }

                    else
                    {
                        token.tempHp = `${full-parseInt(token.currentHp)}`;
                        break;
                    }
                }

                if(parseInt(token.currentHp) - parseInt(damage) >= 0)
                {
                    token.currentHp = `${parseInt(token.currentHp) - parseInt(damage)}`;
                }
                
                else
                {
                    token.currentHp = "0";
                }
                break;
        }
    }
}

/* ------------------------------------------------------------------------------------ *
 *  Portrait above the Sheet tab (js/portrait.js; sheet.html has the same)               *
 * ------------------------------------------------------------------------------------ */

/**
 * Whose portrait the Sheet tab shows: the same character as the sheet. That's your own, or
 * the player character whose token the DM controls. A monster token's sheet has no portrait.
 * Returns the character's key, or null for none.
 */
function portraitCharacter()
{
    let me = window.wholeChar?.[window.player];
    let tokenId = me?.["currentToken"];
    if(!tokenId || tokenId == window.player){return window.player;}
    if(window.wholeChar?.[`@${tokenId}`]){return `@${tokenId}`;} //A monster token: its own sheet ("@<id>", viMethods.js)
    let token = window.wholeDB?.[tokenId];
    //A monster without its sheet yet (its picture has a template, or an older one with a stat block)
    if(token && !window.wholeChar?.[tokenId] && (templateFor(token) || token["statBlock"])){giveTokenSheet(tokenId, token); return null;}
    if(window.player == DM_LOGIN && window.wholeChar?.[tokenId]?.["stats"]){return tokenId;}
    return window.player;
}

/**
 * A token that has no sheet yet: gives it its own copy of the template linked to its picture
 * (DM Site, Templates), or else a sheet made from its stat block. Each token keeps its own.
 * fresh: the token was just put on the map, so it also takes the template's HP and AC.
 */
const sheetsAsked = new Set();
function giveTokenSheet(id, token, fresh = false)
{
    if(sheetsAsked.has(id)){return;}
    let template = templateFor(token);
    if(!template && !token?.["statBlock"]){return;}
    sheetsAsked.add(id);
    let stats = template ? JSON.parse(JSON.stringify(template.stats)) : statBlockToSheet(token.statBlock);
    if(fresh && template)
    {
        for(let [field, value] of [["maxHp", stats.maxHp], ["currentHp", stats.maxHp], ["AC", stats.AC]])
        {
            if(value != null && value !== ""){setDoc(`currentMap/${id}/${field}`, String(value));}
        }
    }
    else{stats.currentHp = token.currentHp ?? stats.currentHp;}
    setDoc(`currentMap/${id}/stats`, stats);
}

/**
 * The DM's page, whenever the map changes: every token that has just been put on the map (by any
 * DM Site tool, a loaded board or a summon) and has no sheet gets its picture's template sheet.
 * Tokens already there when the page opened get theirs when they're first controlled.
 */
let tokensSeen = null;
export function applyTemplates(tokens = window.wholeDB)
{
    if(window.player != DM_LOGIN || !tokens){return;}
    let ids = Object.keys(tokens).filter((id) => tokens[id] && typeof tokens[id] == "object");
    if(tokensSeen == null){tokensSeen = new Set(ids); return;}
    for(let id of [...tokensSeen]){if(!ids.includes(id)){tokensSeen.delete(id); sheetsAsked.delete(id);}} //Deleted: the id can be used again
    for(let id of ids)
    {
        if(tokensSeen.has(id)){continue;}
        tokensSeen.add(id);
        let token = tokens[id];
        if(!token["stats"] && !window.wholeChar?.[id] && templateFor(token)){giveTokenSheet(id, token, true);}
    }
}

/** The map changed (a monster's sheet, HP...): redraw what follows the controlled character. */
export function refreshSheetViews()
{
    refreshTokenSwitch();
    if(firstRun){return;}
    showPortrait();
    showSlotBar();
    showTrackers();
    showEffects();
    checkSaveRequests();
}

const showPortrait = setUpPortrait(portraitCharacter); //Runs whenever characters change (setWholeCharCont)
const showSlotBar = setUpSlotBar(portraitCharacter); //The spell-slot table follows the same character as the Sheet tab
const showTrackers = setUpTrackers(portraitCharacter); //Racial, class, feat and the player's own trackers, under the spell slots
const showEffects = setUpEffects(() => window.wholeChar?.[window.player]?.["currentToken"] || window.player, showPopup); //Lasting effects on the controlled token (js/effects.js)
window.showEffects = () => {if(!firstRun){showEffects();}}; //Also when the turn order moves (parent.js)
