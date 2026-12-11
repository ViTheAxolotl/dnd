/**
 * skillTree.js — the Skill Tree tab (skillTree.html, shown in an iframe on the dashboard).
 *
 * The tree comes from the campaign (campaigns/<id>/skillTree, made on the DM Site's Manage
 * Skill Tree screen; see skillTreeCore.js for what's in it). This page:
 *   • draws it: unlocked skills bright, ones you can unlock next with a light ring, the rest dark
 *   • points: one per level plus any extra the DM gave; the start skill is free
 *   • a skill can be unlocked once a skill joined to it by a line is unlocked
 *   • Reset gives every point back
 *   • keeps the sheet and Favorites matching the unlocked skills: bonuses are added to (or
 *     taken off) the sheet, and abilities linked to a skill go into Favorites
 *   • each unlocked skill's text can be copied into a box on the sheet
 * When the DM controls a player character's token, this shows that character's tree, and the
 * DM can unlock or lock any skill for them (no point or path rules) and reset it.
 */

"use strict";
import { onValue, ref, update, get } from 'https://www.gstatic.com/firebasejs/9.15.0/firebase-database.js';
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/9.15.0/firebase-auth.js';
import { auth, database, setDoc, dbRef, dbPath, character, login, DM_LOGIN } from '../js/viMethods.js';
import { richHtml, richToPlain } from './richText.js';
import * as core from './skillTreeCore.js';

let player = null;
let tree = null;          //The campaign's tree (null = none)
let me = null;            //playerChar/<player>
let actions = null;       //Every known ability, {tag: {name: ability}}
let loaded = {tree: false, me: false};
let syncing = false;
let dmControl = false;    //The DM looking at (and editing) a player's tree through their token

const host = () => document.getElementById("treeHost");
const hub = (() => {try{return window.top.parent;}catch(e){return null;}})(); //The dashboard

/** Every ability the site knows: the file, plus any the dashboard has added since. */
async function loadActions()
{
    let list = {};
    try{list = await (await fetch("src/actions.json")).json();}catch(e){}
    let more = hub?.wholeActions ?? {};
    for(let [tag, entries] of Object.entries(more)){list[tag] = {...(list[tag] ?? {}), ...(entries ?? {})};}
    actions = list;
    sync();
}

onAuthStateChanged(auth, async (user) =>
{
    if(!user)
    {
        alert("You need to login before using this resource. Click Ok and be redirected");
        window.location.href = "loginPage.html?skillTree.html";
        return;
    }

    player = character; //This login's character in the live campaign
    if(!player){showMessage("You don't have a character in this campaign yet."); return;}

    //The DM controlling a player character's token sees and edits that character's tree
    if(login == DM_LOGIN)
    {
        let token = (await get(dbRef(`playerChar/${DM_LOGIN}/currentToken`))).val();
        if(token && token != DM_LOGIN && (await get(dbRef(`playerChar/${token}/stats`))).exists())
        {
            player = token;
            dmControl = true;
        }
    }

    onValue(dbRef("skillTree"), (snapshot) => {tree = snapshot.val(); loaded.tree = true; render(); sync();});
    onValue(dbRef(`playerChar/${player}`), (snapshot) => {me = snapshot.val() ?? {}; loaded.me = true; render(); sync();});
});

function showMessage(text)
{
    host().innerHTML = `<p class="noSkillTree">${text}</p>`;
    document.getElementById("treeBar").hidden = true;
}

/** True when this character has a tree to show. */
function hasTree()
{
    return !!tree?.nodes && !tree.off?.[player];
}

/** The skills unlocked, points, and which skills could be unlocked now. */
function state()
{
    let unlocked = core.unlockedSet(tree, me?.skillTree);
    let points = core.pointInfo(tree, unlocked, me?.stats?.lv, me?.skillPoints);
    let available = new Set(Object.keys(tree.nodes).filter((id) => core.unlockProblem(tree, id, player, unlocked, points) == ""));
    return {unlocked, points, available};
}

function render()
{
    if(!loaded.tree || !loaded.me){return;}
    if(!hasTree()){showMessage(`${escapeHtml(player)} doesn't have a skill tree in this campaign.`); return;}
    document.getElementById("treeBar").hidden = false;

    let {unlocked, points, available} = state();
    core.drawTree(host(), tree, {character: player, unlocked, available, onNode: openSkill});
    setTreeZoom();

    document.getElementById("pointsLine").innerHTML = (dmControl ? `<span class="skillDmNote">${escapeHtml(me?.charName || player)}'s tree (you control their token): you can unlock or lock any skill.</span> ` : "") + `Skill points: <b>${Math.max(0, points.left)}</b> left <span class="dim">(${points.spent} of ${points.total} used)</span>` + (points.left < 0 ? ` <span class="skillOver">${-points.left} over${dmControl ? "" : ": ask your DM"}</span>` : "");
    drawSummary(unlocked);
}

/** "Currently Active": the bonuses, then each unlocked skill's text, then the meter. */
function drawSummary(unlocked)
{
    let {fields, skills} = core.bonusTotals(tree, player, unlocked);
    let stats = [];
    for(let ability of core.ABILITIES){if(fields[`${ability}-ext`]){stats.push(`<li>${ability}: +${fields[`${ability}-ext`]}</li>`);}}
    for(let [stat, label] of core.STAT_EFFECTS){if(fields[stat]){stats.push(`<li>${label}: ${fields[stat] > 0 ? "+" : ""}${fields[stat]}</li>`);}}
    document.getElementById("skillDisplay").innerHTML = stats.length ? `<p>Added to your sheet:</p><ul>${stats.join("")}</ul>` : "<p>No bonuses yet.</p>";

    //Skills worth reading about: not the start, not path-only steps, and not ones that are only numbers (those are listed above)
    let worthListing = (s) => !s.start && !s.step && String(s.desc ?? "").trim() && (s.unique || Object.keys(s.abilities ?? {}).length || !core.effectLines(tree, s.effects).length);
    let text = skills.filter(worthListing).map((s) => `<li><b>${escapeHtml(s.name)}</b>: <span class="richText">${richHtml(s.desc)}</span></li>`);
    let meter = tree.meter?.name && tree.meter?.stat ? `<h3>${escapeHtml(tree.meter.name)}: ${fields[tree.meter.stat] ?? 0}%</h3>` : "";
    document.getElementById("beast").innerHTML = (text.length ? `<p>Abilities</p><ul>${text.join("")}</ul>` : "") + meter;
}

function escapeHtml(text)
{
    return String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * Makes the sheet and Favorites match the unlocked skills (see planSync in skillTreeCore.js).
 * Everything is written in one go, so the next update already includes all of it (no
 * half-written state that could be counted twice).
 */
async function sync()
{
    if(syncing || !loaded.tree || !loaded.me || !actions || !player){return;}
    if(!tree?.nodes){return;} //No tree in this campaign (or not set up yet): leave the sheet alone
    let writes = core.planSync(tree.off?.[player] ? {nodes: {}} : tree, player, me, actions); //Switched off for this character: its bonuses come back off
    if(!writes.length){return;}

    let changes = {};
    for(let write of writes)
    {
        if(write.token && !me?.token){continue;} //No token to update
        changes[dbPath(write.path)] = write.value;
        let stat = write.path.match(/\/stats\/(AC|maxHp)$/)?.[1];
        if(stat && hub?.wholeDB?.[player]){changes[dbPath(`currentMap/${player}/${stat}`)] = write.value;} //Their token on the map
    }

    syncing = true;
    try
    {
        await update(ref(database), changes);
        //The Sheet tab only reads the character when it opens: reload it to show the new numbers
        if(writes.some((w) => w.path.includes("/stats/") || w.path.endsWith("/skillBonus")))
        {
            try{let sheet = hub?.document?.getElementById("statSheet"); if(sheet?.contentWindow && sheet.getAttribute("src")){sheet.contentWindow.location.reload();}}catch(e){}
        }
    }
    catch(error){console.error("Couldn't update the sheet from the skill tree:", error);}
    finally{syncing = false;}
}

/* ------------------------------------------------------------------------------------ *
 *  The popup                                                                           *
 * ------------------------------------------------------------------------------------ */

function popup(title, html)
{
    document.getElementById("cover").classList.remove("invisible");
    document.getElementById("viewTitles").innerHTML = title;
    document.getElementById("showInstruction").innerHTML = html;
    document.getElementById("skillExtras").innerHTML = "";
    document.getElementById("unlock").classList.add("invisible");
    document.getElementById("hideCovers").innerHTML = "Cancel";
}

function closePopup()
{
    document.getElementById("cover").classList.add("invisible");
}

/** A skill was clicked: what it does, and Unlock or Add to sheet. */
function openSkill(id)
{
    let node = core.resolveNode(tree, id, player);
    if(!node){return;}
    let {unlocked, points} = state();
    let blank = core.isBlank(node);

    popup(escapeHtml(blank ? (node.label || "Skill") : node.name || "Skill"), blank ? "<p>Your DM hasn't written this skill for you yet.</p>" : (richHtml(node.desc) || "<p>No description.</p>"));
    let extras = document.getElementById("skillExtras");
    let lines = core.effectLines(tree, node.effects);
    let links = Object.values(node.abilities ?? {}).map((a) => a.own ? node.name : a.name).filter(Boolean);
    if(lines.length && !blank){extras.insertAdjacentHTML("beforeend", `<p class="skillEffects">${lines.map(escapeHtml).join(" · ")}</p>`);}
    if(links.length && !blank){extras.insertAdjacentHTML("beforeend", `<p class="skillLinks">Adds to Favorites: ${links.map(escapeHtml).join(", ")}</p>`);}

    if(node.start){extras.insertAdjacentHTML("beforeend", `<p class="skillState">${dmControl ? "Their" : "Your"} starting skill: free.</p>`); document.getElementById("hideCovers").innerHTML = "Done";}
    else if(dmControl) //The DM: unlock or lock anything for them
    {
        let has = unlocked.has(id);
        let problem = has ? "" : core.unlockProblem(tree, id, player, unlocked, points);
        extras.insertAdjacentHTML("beforeend", `<p class="skillState">${has ? "Unlocked" : "Locked"} for ${escapeHtml(me?.charName || player)}.${problem ? ` <span class="dim">(For them: ${escapeHtml(problem)})</span>` : ""}</p>`);
        let unlock = document.getElementById("unlock");
        unlock.classList.remove("invisible");
        unlock.innerHTML = has ? "Lock" : "Unlock for them";
        unlock.onclick = () => {setDoc(`playerChar/${player}/skillTree/${id}`, has ? null : "active"); closePopup();};
    }
    else if(unlocked.has(id)){extras.insertAdjacentHTML("beforeend", `<p class="skillState">Unlocked.</p>`); document.getElementById("hideCovers").innerHTML = "Done";}
    else
    {
        let problem = core.unlockProblem(tree, id, player, unlocked, points);
        if(problem){extras.insertAdjacentHTML("beforeend", `<p class="skillState locked">${escapeHtml(problem)}</p>`);}
        else
        {
            let unlock = document.getElementById("unlock");
            unlock.classList.remove("invisible");
            unlock.innerHTML = `Unlock (${points.left - 1} point${points.left - 1 == 1 ? "" : "s"} left after)`;
            unlock.onclick = () => {setDoc(`playerChar/${player}/skillTree/${id}`, "active"); closePopup();};
        }
    }

    if(unlocked.has(id) && !blank && String(node.desc ?? "").trim()){extras.appendChild(addToSheetRow(node));}
}

/** "Add to sheet": copies the skill's name and text into one of the sheet's big boxes. */
function addToSheetRow(node)
{
    let row = document.createElement("div");
    row.className = "skillAddRow";
    let select = document.createElement("select");
    for(let [id, label] of core.SHEET_BOXES){let o = document.createElement("option"); o.value = id; o.textContent = label; select.appendChild(o);}
    select.value = "feats";
    let button = document.createElement("button");
    button.className = "gridButton";
    button.type = "button";
    button.textContent = "Add to sheet";
    let note = document.createElement("span");
    note.className = "skillAddNote";

    button.onclick = async () =>
    {
        let box = select.value;
        let label = core.SHEET_BOXES.find((b) => b[0] == box)[1];
        let current = String(me?.stats?.[box] ?? "");
        if(richToPlain(current).toLowerCase().includes(String(node.name).toLowerCase()))
        {
            note.textContent = `It's already in ${label}.`;
            return;
        }
        let added = `<div><b>${escapeHtml(node.name)}</b></div>${richHtml(node.desc)}`;
        await setDoc(`playerChar/${player}/stats/${box}`, current.trim() ? `${richHtml(current)}<div><br></div>${added}` : added);
        note.textContent = `Added to ${label}.`;
    };

    row.append("Copy into ", select, button, note);
    return row;
}

/** Reset: every skill but the start one is locked again, so every point comes back. */
function askReset()
{
    let {points} = state();
    popup(dmControl ? `Reset ${escapeHtml(me?.charName || player)}'s skill tree?` : "Reset your skill tree?", `<p>All ${points.spent} point${points.spent == 1 ? "" : "s"} come back to spend again. Bonuses from the tree come off your sheet, and abilities it added leave your Favorites.</p>`);
    let unlock = document.getElementById("unlock");
    unlock.classList.remove("invisible");
    unlock.innerHTML = "Reset";
    unlock.onclick = () =>
    {
        let keep = {};
        for(let id of core.startIds(tree)){keep[id] = "active";}
        if(!Object.keys(keep).length){keep.start1 = "active";} //(Firebase drops an empty list)
        setDoc(`playerChar/${player}/skillTree`, keep);
        closePopup();
    };
}

function showHelp()
{
    let meter = tree?.meter?.name ? ` Some skills raise your ${escapeHtml(tree.meter.name)}.` : "";
    popup("Skill Tree", `<p>You get one skill point each level${parseInt(me?.skillPoints) ? `, plus ${parseInt(me.skillPoints)} extra from your DM` : ""}. Your starting skill is free.</p>
        <p>Click a skill to see what it does. You can unlock a skill once a skill joined to it by a line is unlocked: those have a light ring.</p>
        <p>Bonuses go straight onto your sheet (shown in a different colour there), and abilities a skill gives go into your Favorites.${meter} Unlocked skills can copy their text into a box on your sheet.</p>
        <p>Reset gives you all your points back.</p>`);
    document.getElementById("hideCovers").innerHTML = "Done";
}

/**
 * Shows the tree at `level`% of the page width (50%–300%, kept on this device). Bigger than
 * 100% scrolls inside the tab. The dashboard's +/- buttons call this through the iframe.
 */
function setTreeZoom(level)
{
    if(level == undefined){try{level = parseInt(localStorage.getItem("skillTreeZoom")) || 100;}catch(e){level = 100;}}
    level = Math.min(300, Math.max(50, level));
    try{localStorage.setItem("skillTreeZoom", level);}catch(e){}

    let svg = host()?.querySelector("svg");
    if(svg){svg.style.width = `${level}%`;}
    document.getElementById("map").style.overflowX = level > 100 ? "auto" : "";
    return level;
}
window.setTreeZoom = setTreeZoom;

function init()
{
    document.getElementById("hideCovers").onclick = closePopup;
    document.getElementById("coverBackdrop").onclick = closePopup;
    document.addEventListener("keydown", (e) => {if(e.key == "Escape"){closePopup();}});
    document.getElementById("treeHelp").onclick = showHelp;
    document.getElementById("resetTree").onclick = askReset;
    loadActions();
    try{parent.skillsLoaded = true;}catch(e){}
}

init();
