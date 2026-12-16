/**
 * account.js — the Account page (account.html), opened from the name button at the top right.
 *
 * My Characters: every campaign this login is part of, with their characters in it.
 *   - In the live campaign they can Play any of their characters (switching takes the old
 *     character's token off the map and puts the new one's on; a character without a token
 *     goes to Change Token to make one).
 *   - In every campaign they can make a new character (e.g. a backup for when one dies),
 *     open its Sheet (sheet.html) or set up its Token (selection.html), rename it, or delete
 *     a backup (never the one they're playing there).
 *   - Import (sheetImport.js) replaces a character's sheet with one from D&D Beyond, Roll20 or
 *     a PDF; Import new makes a new character from one.
 * Change Password: the new password twice (they're already signed in, so no old one).
 *
 * Data: campaigns/<id>/players/<login>      the character they play there
 *       campaigns/<id>/characters/<login>   every character they own there (key -> true)
 *       campaigns/<id>/playerChar/<key>     the characters themselves
 */ 

"use strict";
import { get, ref } from 'https://www.gstatic.com/firebasejs/9.15.0/firebase-database.js';
import { updatePassword, signOut } from 'https://www.gstatic.com/firebasejs/9.15.0/firebase-auth.js';
import { toTitleCase, auth, database, setDoc, deleteDoc, login, character, campaign, DM_LOGIN, holdCampaignReload, blankCharacter, sampleStats, isValidKey, submitOnEnter } from './viMethods.js';
import { runImport, saveImport } from './sheetImport.js';

/** What else an import keeps on this site (shown in its preview). */
const DND_KEPT = "the skill tree (its bonuses are added on top), notes, favorites and the token";

holdCampaignReload(); //This page switches characters itself, then moves on

let screen = document.getElementById("accountScreen");
let campaigns = {};   //id -> {name, playing, owned: [keys], chars: {key: character}}
let status = {};      //Status lines kept across redraws (section id -> [text, isError])

if(!login)
{
    alert("You need to login before using this page. Click Ok and be redirected");
    window.location.href = "loginPage.html?account.html";
}

else
{
    await loadCampaigns();
    draw();
}

/** Reads every campaign this login has characters in (or is a player in). */
async function loadCampaigns()
{
    let list = (await get(ref(database, "campaignList"))).val() ?? {};
    let ids = new Set([...Object.keys(list), campaign]);
    campaigns = {};

    for(let id of ids)
    {
        if(!id){continue;}
        let playing = (await get(ref(database, `campaigns/${id}/players/${login}`))).val();
        let owned = Object.keys((await get(ref(database, `campaigns/${id}/characters/${login}`))).val() ?? {});
        if(!playing && owned.length == 0 && id != campaign){continue;} //Not in this campaign

        let chars = (await get(ref(database, `campaigns/${id}/playerChar`))).val() ?? {};
        if(playing && !owned.includes(playing))
        {
            owned.push(playing); //Older setups didn't keep a list: the one they play is theirs
            setDoc(`campaigns/${id}/characters/${login}/${playing}`, true);
        }

        let allPlayers = (await get(ref(database, `campaigns/${id}/players`))).val() ?? {};
        campaigns[id] = {
            name: list[id]?.["name"] ?? id,
            playing,
            owned: owned.filter((key) => chars[key]),
            chars,
            takenBy: (key) => Object.keys(allPlayers).find((l) => l != login && allPlayers[l] == key),
        };
    }
}

/** Builds the page. */
function draw()
{
    screen.innerHTML = "";

    if(login == DM_LOGIN)
    {
        let note = section("My Characters");
        note.insertBefore(paragraph("You're the DM in every campaign. Manage players' characters from the DM Site's Campaigns screen.", "campaignNote"), note.lastChild);
        screen.appendChild(note);
    }

    else
    {
        let ids = Object.keys(campaigns).sort((a, b) => (a == campaign ? -1 : b == campaign ? 1 : campaigns[a].name.localeCompare(campaigns[b].name)));
        for(let id of ids){screen.appendChild(campaignCard(id));}
    }

    screen.appendChild(passwordCard());
    if(location.hash){document.getElementById(location.hash.slice(1))?.scrollIntoView();}
}

/* ------------------------------------------------------------------------------------ *
 *  My Characters                                                                       *
 * ------------------------------------------------------------------------------------ */

function campaignCard(id)
{
    let info = campaigns[id];
    let live = id == campaign;
    let card = section(live ? `${info.name} <span class="loginBadge on">Live</span>` : info.name);
    card.id = live ? "characters" : `characters-${id}`;
    card.insertBefore(paragraph(live ? "You play one of these right now. Play switches to another." : "You can't play here until the DM makes this campaign live, but you can get characters ready.", "campaignNote"), card.lastChild);

    let list = document.createElement("div");
    list.classList = "loginList";
    let say = statusLine(card, id);

    for(let key of info.owned.sort((a, b) => (a == info.playing ? -1 : b == info.playing ? 1 : shown(info, a).localeCompare(shown(info, b)))))
    {
        list.appendChild(characterRow(id, key, say));
    } 

    if(info.owned.length == 0){list.appendChild(paragraph("No characters here yet.", "campaignNote"));}
    card.insertBefore(list, card.lastChild);

    //New character
    let line = document.createElement("div");
    line.classList = "campaignLine";
    let nameInput = document.createElement("input");
    nameInput.placeholder = "New character's name";
    let make = button("Make character", async () =>
    {
        make.disabled = true;
        try{await newCharacter(id, nameInput.value, say);}
        finally{make.disabled = false;}
    });
    let importNew = button("Import new", async () =>
    {
        importNew.disabled = true;
        try{await importNewCharacter(id, say);}
        catch(error){console.error(error); say(`Couldn't import: ${error?.message ?? error}`, true);}
        finally{importNew.disabled = false;}
    });
    importNew.title = "Make a new character from a D&D Beyond, Roll20 or PDF sheet";
    line.appendChild(nameInput);
    line.appendChild(make);
    line.appendChild(importNew);
    submitOnEnter(line, make);
    card.insertBefore(line, card.lastChild);
    return card;
}

function shown(info, key)
{
    return info.chars[key]?.["charName"] || key;
}

function characterRow(id, key, say)
{
    let info = campaigns[id];
    let live = id == campaign;
    let playing = info.playing == key;
    let row = document.createElement("div");
    row.classList = "loginRow";

    let who = document.createElement("div");
    who.classList = "loginWho";
    let level = info.chars[key]?.["lv"];
    who.innerHTML = `<span class="loginName"></span>` + (playing ? `<span class="loginBadge on">${live ? "Playing" : "Main"}</span>` : "") +
        `<span class="loginPlays">${level ? `Level ${level}` : ""}${info.chars[key]?.["token"] ? "" : (level ? " · " : "") + "No token yet"}</span>`;
    who.querySelector(".loginName").textContent = shown(info, key);
    row.appendChild(who);

    let buttons = document.createElement("div");
    buttons.classList = "loginButtons";

    if(live && !playing)
    {
        let taken = info.takenBy(key);
        let play = button("Play", () => switchTo(key, say));
        if(taken){play.disabled = true; play.title = `${taken} is playing this character.`;}
        buttons.appendChild(play);
    }

    let where = `campaign=${encodeURIComponent(id)}&char=${encodeURIComponent(key)}`;
    buttons.appendChild(button("Sheet", () => {window.location.href = `sheet.html?${where}`;}));
    buttons.appendChild(button("Token", () => {window.location.href = `selection.html?${where}`;}));
    let importBtn = button("Import", async () =>
    {
        importBtn.disabled = true;
        try{await importInto(id, key, say);}
        catch(error){console.error(error); say(`Couldn't import: ${error?.message ?? error}`, true);}
        finally{importBtn.disabled = false;}
    });
    importBtn.title = "Replace this sheet with one from D&D Beyond, Roll20 or a PDF";
    buttons.appendChild(importBtn);

    buttons.appendChild(button("Rename", () =>
    {
        let typed = prompt("New name for this character:", shown(info, key));
        if(typed == null){return;}
        typed = typed.replace(/[<>]/g, "").trim();
        if(typed == ""){say("The name can't be blank.", true); return;}
        setDoc(`campaigns/${id}/playerChar/${key}/charName`, typed);
        info.chars[key]["charName"] = typed;
        say(`Renamed to ${typed}.`);
        draw();
    }));

    if(!playing)
    {
        let del = button("Delete", async () =>
        {
            if(!confirm(`Delete ${shown(info, key)} from ${info.name}? Their whole character sheet is deleted and can't be brought back.`)){return;}
            if(info.takenBy(key)){say(`${info.takenBy(key)} is playing ${shown(info, key)}, so it can't be deleted.`, true); return;}
            let tokenId = info.chars[key]?.["token"]?.["id"];
            await deleteDoc(`campaigns/${id}/characters/${login}/${key}`);
            await deleteDoc(`campaigns/${id}/playerChar/${key}`);
            if(tokenId && tokenId == key){await deleteDoc(`campaigns/${id}/currentMap/${tokenId}`);}
            say(`${shown(info, key)} is deleted.`);
            await loadCampaigns();
            draw();
        });
        del.classList.add("danger");
        buttons.appendChild(del);
    }

    row.appendChild(buttons);
    return row;
}

/** A database key from a character's name: "Sir Reginald" -> "SirReginald" (numbered if taken). */
function characterKey(name, chars)
{
    let base = toTitleCase(name).replace(/[^A-Za-z0-9]/g, "");
    if(base == ""){return null;}
    let key = base;
    for(let n = 2; chars[key] || key == DM_LOGIN; n++){key = `${base}${n}`;}
    return key;
}

/**
 * Makes a blank character in a campaign (or, with `stats`, one with that sheet: an import).
 * In the live campaign with nobody played yet, it's played straight away.
 */
async function newCharacter(id, typed, say, stats = null)
{
    let info = campaigns[id];
    let name = String(typed ?? "").replace(/[<>]/g, "").trim();
    let key = characterKey(name, info.chars);
    if(!key || !isValidKey(key)){say("Type a name with letters or numbers.", true); return;}

    let made = blankCharacter(key, sampleStats(info.chars));
    made["charName"] = name;
    if(stats){made["stats"] = stats;}
    await setDoc(`campaigns/${id}/playerChar/${key}`, made);
    await setDoc(`campaigns/${id}/characters/${login}/${key}`, true);

    if(!info.playing) //Their first character here is the one they play
    {
        await setDoc(`campaigns/${id}/players/${login}`, key);
        if(id == campaign){window.location.href = "selection.html"; return;} //Give them a token
    }

    say(`Made ${name}.` + (id == campaign ? " Press Play when you want to switch to them." : ""));
    await loadCampaigns();
    draw();
}

/** Import: replaces one of their characters' sheets with one from D&D Beyond, Roll20 or a PDF. */
async function importInto(id, key, say)
{
    let info = campaigns[id];
    let base = `campaigns/${id}/playerChar/${key}`;
    let current = (await get(ref(database, base))).val() ?? info.chars[key];
    if(!current){say("That character doesn't exist any more.", true); return;}

    let result = await runImport({character: current, alsoKept: DND_KEPT});
    if(!result){return;}

    let tokenId = current["token"]?.["id"];
    let onMap = tokenId && isValidKey(tokenId) && (await get(ref(database, `campaigns/${id}/currentMap/${tokenId}`))).exists();
    await saveImport(base, current, result, onMap ? `campaigns/${id}/currentMap/${tokenId}` : null);
    say(`Imported ${result.charName || shown(info, key)}'s sheet.`);
    await loadCampaigns();
    draw();
}

/** Import new: makes a new character in a campaign from a D&D Beyond, Roll20 or PDF sheet. */
async function importNewCharacter(id, say)
{
    let info = campaigns[id];
    let blank = blankCharacter("New", sampleStats(info.chars));
    let result = await runImport({character: blank, isNew: true, alsoKept: DND_KEPT});
    if(!result){return;}
    await newCharacter(id, result.charName || "Imported Character", say, result.stats);
}

/**
 * Plays another of their characters in the live campaign: the old one's token leaves the
 * map, the new one's goes back where it was. No token yet -> Change Token to make one.
 */
async function switchTo(key, say)
{
    let info = campaigns[campaign];
    let taken = info.takenBy(key);
    if(taken){say(`${taken} is playing ${shown(info, key)}.`, true); return;}
    say(`Switching to ${shown(info, key)}...`);

    let map = (await get(ref(database, `campaigns/${campaign}/currentMap`))).val() ?? {};
    let oldKey = info.playing;
    let oldId = oldKey ? (info.chars[oldKey]?.["token"]?.["id"] ?? oldKey) : null;
    if(oldId && map[oldId] && isValidKey(oldId) && !["map", "spawnPoint"].includes(oldId))
    {
        let mapToken = map[oldId];
        await setDoc(`campaigns/${campaign}/playerChar/${oldKey}/token`, mapToken); //Remember where they were and their HP
        await deleteDoc(`campaigns/${campaign}/currentMap/${oldId}`);
    }

    let token = info.chars[key]?.["token"];
    if(token?.["id"]){await setDoc(`campaigns/${campaign}/currentMap/${token["id"]}`, token);}

    await setDoc(`campaigns/${campaign}/players/${login}`, key);
    window.location.href = token ? "index.html" : "selection.html";
}

/* ------------------------------------------------------------------------------------ *
 *  Change Password                                                                     *
 * ------------------------------------------------------------------------------------ */

/** The logins Worker (password-worker.js): lets a signed-in player set their own password. */
const PASSWORD_RELAY = "https://password-reset.vitheaxolotl.workers.dev";

async function workerReset(user, password)
{
    let response = await fetch(`${PASSWORD_RELAY}/reset`, {
        method: "POST",
        headers: {"Content-Type": "application/json", "Authorization": `Bearer ${await user.getIdToken()}`},
        body: JSON.stringify({name: user.email.split("@")[0], password}),
    });
    let data = await response.json().catch(() => ({}));
    if(!response.ok){throw new Error(data.error ?? `the Worker answered ${response.status}`);}
}

/** A password the way the login page sends it: padded to 6 with "." and title-cased. */
function loginPassword(password)
{
    password = String(password ?? "");
    while(password.length < 6){password += ".";}
    return toTitleCase(password);
}

function passwordCard()
{
    let card = section("Change Password");
    card.id = "password";
    let say = statusLine(card, "password");

    let line = document.createElement("div");
    line.classList = "campaignLine accountPasswords";
    let fields = ["New password", "New password again"].map((text) =>
    {
        let input = document.createElement("input");
        input.type = "password";
        input.placeholder = text;
        input.autocomplete = "new-password";
        line.appendChild(input);
        return input;
    });
    let [next, again] = fields;

    let change = button("Change password", async () =>
    {
        if(next.value.trim() == ""){say("Type a new password.", true); return;}
        if(next.value != again.value){say("The two new passwords don't match.", true); return;}

        change.disabled = true;
        try
        {
            let user = auth.currentUser;
            let password = loginPassword(next.value);
            try{await updatePassword(user, password);}
            catch(error)
            {
                //Firebase only lets a browser do this soon after logging in; otherwise the logins Worker does it
                if(error?.code != "auth/requires-recent-login"){throw error;}
                await workerReset(user, password);
            }

            //Log them out so they sign back in with the new password
            fields.forEach((f) => f.value = "");
            say("Your password is changed. Log in again with the new one...");
            await signOut(auth);
            setTimeout(() => {window.location.href = "loginPage.html?account.html";}, 1500);
        }
        catch(error)
        {
            let code = error?.code ?? error?.message ?? "";
            if(code == "auth/too-many-requests"){say("Too many tries. Wait a few minutes and try again.", true);}
            else{console.error(error); say(`Couldn't change it: ${code || error}`, true);}
        }
        finally{change.disabled = false;}
    });
    line.appendChild(change);
    submitOnEnter(line, change);
    card.insertBefore(line, card.lastChild);
    return card;
}

/* ------------------------------------------------------------------------------------ *
 *  Small builders                                                                      *
 * ------------------------------------------------------------------------------------ */

function section(title)
{
    let card = document.createElement("div");
    card.classList = "campaignSection bg-stone objectBorder accountSection";
    let heading = document.createElement("h4");
    heading.innerHTML = title;
    card.appendChild(heading);
    let line = document.createElement("p");
    line.classList = "campaignStatus";
    card.appendChild(line);
    return card;
}

/** The status line at the bottom of a card; keeps its text when the page redraws. */
function statusLine(card, keyName)
{
    let line = card.querySelector(".campaignStatus");
    if(status[keyName]){line.textContent = status[keyName][0]; line.classList.toggle("error", status[keyName][1]);}
    return (text, isError) =>
    {
        status[keyName] = [text, !!isError];
        line.textContent = text;
        line.classList.toggle("error", !!isError);
        let now = document.getElementById(card.id)?.querySelector(".campaignStatus");
        if(now && now != line){now.textContent = text; now.classList.toggle("error", !!isError);}
    };
}

function paragraph(text, cls)
{
    let p = document.createElement("p");
    p.classList = cls;
    p.textContent = text;
    return p;
}

function button(text, onclick)
{
    let b = document.createElement("button");
    b.classList = "rowButton";
    b.textContent = text;
    b.onclick = onclick;
    return b;
}
