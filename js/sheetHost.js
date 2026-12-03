/**
 * sheetHost.js — sheet.html, the character sheet for any of a login's characters, in any
 * campaign (opened from the Account page: sheet.html?campaign=<id>&char=<key>).
 *
 * The sheet itself is stats.html, the same page the dashboard's Sheet tab shows. It reads
 * everything through window.top.parent, so this page plays the dashboard's part: it loads
 * that campaign's characters, map and pictures onto window (like parent.js does) with
 * window.player set to the chosen character, then opens the sheet in the frame.
 */

"use strict";
import { onValue, get, ref } from 'https://www.gstatic.com/firebasejs/9.15.0/firebase-database.js';
import { database, dbRef, login, campaign, campaignOverride, editCharacter, SPELL_SERVICE, mergeSpells, mergeAbilities } from './viMethods.js';

window.wholeChar = {};
window.wholeDB = {};
window.wholeDisplay = {};
window.imgs = {};
window.wholeSpells = {};
window.wholeActions = {};
window.saveOrCheck = undefined; //The DM's save/check requests belong to the live dashboard

let who = document.getElementById("sheetWho");
let frame = document.getElementById("statSheet");

if(!login){window.location.href = "loginPage.html?account.html";}
else if(!campaignOverride || !editCharacter){who.textContent = "That character isn't one of yours. Go back to My Characters and pick one.";}
else{start();}

async function start()
{
    window.player = editCharacter;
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
    onValue(dbRef("playerChar/"), (snapshot) =>
    {
        window.wholeChar = snapshot.val() ?? {};
        let me = window.wholeChar[editCharacter];
        if(!me){who.textContent = "That character doesn't exist any more."; return;}

        let shown = me["charName"] || editCharacter;
        who.textContent = `${shown} in ${campaignName}`;
        document.getElementById("sheetTitle").textContent = shown;
        document.title = `${shown} - Character Sheet`;

        if(!opened) //The sheet reads the data once it opens, so open it after the first load
        {
            opened = true;
            frame.src = `stats.html?campaign=${encodeURIComponent(campaign)}`;
        }
    });
}
