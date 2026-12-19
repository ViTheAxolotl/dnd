/**
 * sheetHost.js — sheet.html, the character sheet for any of a login's characters, in any
 * campaign (opened from the Account page: sheet.html?campaign=<id>&char=<key>).
 *
 * The sheet itself is stats.html, the same page the dashboard's Sheet tab shows. It reads
 * everything through window.top.parent, so this page plays the dashboard's part: it loads
 * that campaign's characters, map and pictures onto window (like parent.js does) with
 * window.player set to the chosen character, then opens the sheet in the frame.
 *
 * The + / - buttons zoom the sheet like the dashboard's Sheet tab, using (and saving) the
 * zoom the player set there: zoomSheetLevel on the character they play in the live campaign.
 * Like the Sheet tab it also has the character's portrait above the sheet (js/portrait.js) and
 * a full-screen button.
 */

"use strict";
import { onValue, get, ref } from 'https://www.gstatic.com/firebasejs/9.15.0/firebase-database.js';
import { database, dbRef, login, campaign, campaignOverride, editCharacter, SPELL_SERVICE, mergeSpells, mergeAbilities, setDoc, DM_LOGIN, DEFAULT_CAMPAIGN, mirrorSheets } from './viMethods.js';
import { setUpPortrait } from './portrait.js';
import { fullScreenButton, isFull } from './expandView.js';

window.wholeChar = {};
window.wholeDB = {};
window.wholeDisplay = {};
window.imgs = {};
window.wholeSpells = {};
window.wholeActions = {};
window.saveOrCheck = undefined; //The DM's save/check requests belong to the live dashboard

let who = document.getElementById("sheetWho");
let frame = document.getElementById("statSheet");
let zoomLevel = 100;

let template = new URLSearchParams(location.search).get("template"); //A monster template's sheet, from the DM Site (templates/<key>)

if(!login){window.location.href = "loginPage.html?account.html";}
else if(template && login != DM_LOGIN){who.textContent = "Only the DM can edit monster templates.";}
else if(template){start(`%${template}`);}
else if(!campaignOverride || !editCharacter){who.textContent = "That character isn't one of yours. Go back to My Characters and pick one.";}
else{start();}

async function start(character = editCharacter)
{
    window.player = character;
    let isTemplate = character.startsWith("%");
    setUpZoom();
    let showPortrait = setUpPortrait(() => character); //This page always shows the chosen character
    fullScreenButton(document.getElementById("sheetFullBtn"), document.getElementById("sheetBody"), {onChange: () => applySheetZoom(zoomLevel)});
    let campaignName = (await get(ref(database, `campaignList/${campaign}/name`))).val() ?? campaign;

    fetch('src/spells.json').then((r) => r.json()).then((json) =>
    {
        window.wholeSpells = json;
        return fetch(`${SPELL_SERVICE}/spells`).then((r) => r.ok ? r.json() : {}).then((extra) => mergeSpells(window.wholeSpells, extra)).catch(() => {});
    });
    fetch('src/actions.json').then((r) => r.json()).then((json) =>
    {
        window.wholeActions = json;
        return fetch(`${SPELL_SERVICE}/abilities`).then((r) => r.ok ? r.json() : {}).then((extra) => mergeAbilities(window.wholeActions, extra)).catch(() => {});
    });

    onValue(dbRef("files/"), (snapshot) => {window.imgs = snapshot.val() ?? {};});
    onValue(dbRef("display/"), (snapshot) => {window.wholeDisplay = snapshot.val() ?? {};});
    onValue(dbRef("currentMap/"), (snapshot) => {window.wholeDB = snapshot.val() ?? {};});

    let opened = false;
    let chars = {}, templates = {};
    let show = () =>
    {
        window.wholeChar = chars;
        mirrorSheets(window.wholeChar, null, templates); //A template's sheet as character "%<key>" (viMethods.js)
        let me = window.wholeChar[character];
        if(!me){who.textContent = isTemplate ? "That template doesn't exist any more, or has no sheet." : "That character doesn't exist any more."; return;}

        showPortrait();
        let shown = me["charName"] || character;
        who.textContent = isTemplate ? `${shown} template in ${campaignName}` : `${shown} in ${campaignName}`;
        document.getElementById("sheetTitle").textContent = shown;
        document.title = `${shown} - Character Sheet`;

        if(!opened) //The sheet reads the data once it opens, so open it after the first load
        {
            opened = true;
            frame.src = `stats.html?campaign=${encodeURIComponent(campaign)}`;
        }
    };
    onValue(dbRef("playerChar/"), (snapshot) => {chars = snapshot.val() ?? {}; show();});
    if(isTemplate){onValue(dbRef("templates/"), (snapshot) => {templates = snapshot.val() ?? {}; show();});}
}

/* ---------- Zoom (same as the dashboard's Sheet tab) ---------- */

/**
 * Shows the sheet at `level`% zoom: the frame is scaled down from its top-left corner and made
 * bigger by 100/level so it still fills the space; a negative bottom margin pulls the buttons
 * back up under it. (Same as applySheetZoom in mapControler.js.)
 */
function applySheetZoom(level)
{
    if(!level){return;}
    zoomLevel = level;
    let scale = level / 100;
    frame.style.transformOrigin = "left top";
    frame.style.transform = `scale(${scale})`;
    frame.style.width = `${100 / scale}%`;

    if(isFull(document.getElementById("sheetBody"))) //Full screen: down to just above the zoom buttons
    {
        let shownPx = Math.max(200, window.innerHeight - 90);
        frame.style.height = `${shownPx / scale}px`;
        frame.style.marginBottom = `-${shownPx / scale - shownPx}px`;
        return;
    }

    let layout = (100 / level) * 50 + 40;   //Height before scaling, in vh
    let shown = layout * scale;             //Height it takes on screen
    frame.style.height = `${layout}vh`;
    frame.style.marginBottom = `-${layout - shown}vh`;
}

/** Reads the player's sheet zoom (from their live character), keeps it in step, and hooks up + / -. */
async function setUpZoom()
{
    let path = null; //Where the live dashboard keeps their zoom: campaigns/<live>/playerChar/<their character>/zoomSheetLevel
    let level = 100;

    try
    {
        let live = (await get(ref(database, "activeCampaign"))).val() || DEFAULT_CAMPAIGN;
        let liveChar = login == DM_LOGIN ? DM_LOGIN : (await get(ref(database, `campaigns/${live}/players/${login}`))).val();
        if(liveChar){path = `campaigns/${live}/playerChar/${liveChar}/zoomSheetLevel`;}
    }
    catch(error){console.warn("Couldn't find the sheet zoom:", error);}

    if(path)
    {
        onValue(ref(database, path), (snapshot) =>
        {
            level = parseInt(snapshot.val()) || 100;
            applySheetZoom(level);
        });
    }

    let change = (step) =>
    {
        level = step > 0 ? Math.min(100, level + 10) : Math.max(30, level - 10);
        applySheetZoom(level);
        if(path){setDoc(path, level);} //campaigns/... paths aren't moved under a campaign
    };

    document.getElementById("sheetZoomIn").onclick = () => change(1);
    document.getElementById("sheetZoomOut").onclick = () => change(-1);
}
