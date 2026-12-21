/**
 * dmSite.js — the DM's control panel (dmSite.html, the DmSite tab; only Vi can use it).
 *
 * The page starts as a grid of buttons. Clicking one removes the buttons (hideButtons,
 * which also checks the user really is Vi) and builds that tool in #story. "Done"
 * reloads the page back to the button grid.
 *
 *   Add Token / Remove Token  add a token, or edit/delete tokens on the map
 *   Preset Tokens / Summons   saved monsters/NPCs (preset/) and the DM's summons
 *                             (playerChar/Vi/summons/summonPreset): edit them or drop them on the map
 *   Quick Change              every token's HP and AC in one list
 *   Turn Order                set who goes when (currentTO/) and start the turn counter
 *   Change / Save / Load Map  switch the map picture; save the whole board under a name
 *                             (listed in lists/) or load a saved one
 *   Interactive               push a picture + text popup to every player
 *   Quests                    edit the quest list players see
 *   Refresh Screens           reload the pages of the players you tick (or everyone)
 *   Upload Image              add a token/push/item/map picture to Firebase Storage
 *   Open Page                 open this panel in its own browser tab
 *
 * All data comes from the dashboard through window.top.parent (filled by parent.js).
 */

import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/9.15.0/firebase-app.js';
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, updatePassword, deleteUser, signOut } from 'https://www.gstatic.com/firebasejs/9.15.0/firebase-auth.js';
import { toTitleCase, auth, database, setDoc, deleteDoc, returnHpImage, placeBefore, createLabel, wait, storage, tokenCategory, tokenCategoryList, makeCategoryFilter, UNCATEGORIZED, CHARACTER_CATEGORY, ALL_CATEGORIES, dbRef, login, DM_LOGIN, campaign, firebaseConfig, signedIn, watch, readOnce, authReady, blankCharacter, sampleStats, findSpell, submitOnEnter, templateKey, showPopup } from '../js/viMethods.js';
import { richEditor } from '../js/richText.js';
import { openSkillTreeManager } from './skillTreeManage.js';
import { parseStatBlock, statBlockToPreset, statBlockToSheet, allyTokenKey, favoritesFromStatBlock, open5eToParsed, blockIdFromLink, dandwikiPageFromLink, dandwikiToParsed } from './statBlock.js';
import { uploadBytes, getDownloadURL, deleteObject, ref as sRef } from "https://www.gstatic.com/firebasejs/9.15.0/firebase-storage.js";
import imageCompression from 'https://cdn.jsdelivr.net/npm/browser-image-compression@2.0.2/dist/browser-image-compression.mjs';

const QUEST_PLACEHOLDER = "Placeholder"; //Hidden quest that keeps playerChar/Vi/quests from being empty
const REFRESH_ALL = "All"; //Refresh Screens value meaning every player
let fiveButtons = [];
let db;
let div = document.getElementById("story");
let preOrSumm;
let presetKey; //Key of the preset/summon being edited (null when creating a new one)
let editDiv;
let curCharacter;
let temp;
let mode;
let user;

/* Discord tile: which webhook every page posts to (viMethods.js sendDiscordMessage).
 * playerChar/Vi/discordChannel is "public" (webhook) or "private" (testingWebhook, the default). */
function showDiscordChannel(button, channel)
{
    let isPublic = (channel ?? window.top.parent.wholeChar?.["Vi"]?.["discordChannel"]) == "public";
    button.querySelector("b").textContent = `Discord: ${isPublic ? "Public" : "Private"}`;
    button.querySelector("small").textContent = isPublic ? "Messages Go to the Players' Channel. Click for Private" : "Messages Go to Your Private Channel. Click for Public";
    button.classList.toggle("dmTileOn", isPublic);
}

/** Reads one value straight from the database (not the dashboard's copy, which this page may not have). */
async function readValue(path)
{
    try{return (await readOnce(path))?.val?.() ?? null;}
    catch(e){return null;}
}

async function switchDiscordChannel(button)
{
    let current = await readValue("playerChar/Vi/discordChannel");
    let toPublic = current != "public";
    let webhook = await readValue("playerChar/Vi/webhook") ?? window.top.parent.wholeChar?.["Vi"]?.["webhook"];
    if(toPublic && !webhook){return showPopup({title: "Discord", message: "There's no public webhook saved (playerChar/Vi/webhook)."});}
    let channel = toPublic ? "public" : "private";
    let vi = window.top.parent.wholeChar?.["Vi"];
    if(vi){vi["discordChannel"] = channel;} //Locally too, so messages switch straight away
    await setDoc(`playerChar/Vi/discordChannel`, channel);
    showDiscordChannel(button, channel);
}

/**
 * Connects each DM button (by its id) to its tool, and keeps a list of them so
 * hideButtons() can clear them away.
 */
function init()
{
    for(let button of document.getElementsByTagName("button"))
    {
        switch(button.id)
        {
            case "add":
                fiveButtons.push(button);
                button.onclick = handleAdd;
                break;

            case "remove":
                fiveButtons.push(button);
                button.onclick = handleRemove;
                break;

            case "pre":
                fiveButtons.push(button);
                button.onclick = handlePreset;
                break;

            case "templates":
                fiveButtons.push(button);
                button.onclick = handleTemplates;
                break;
            
            case "sum":
                fiveButtons.push(button);
                button.onclick = handleSummons;
                break;

            case "quick":
                fiveButtons.push(button);
                button.onclick = handleQuick;
                break;

            case "turnO":
                fiveButtons.push(button);
                button.onclick = handleTurn;
                break;

            case "changeMap":
                fiveButtons.push(button);
                button.onclick = handleChangeMap;
                break;

            case "maps":
                fiveButtons.push(button);
                button.onclick = handleSavedMaps;
                break;


            
            case "interactive":
                fiveButtons.push(button);
                button.onclick = handleInteractive;
                break;
            
            case "quest":
                fiveButtons.push(button);
                button.onclick = handleQuest;
                break;

            case "generate":
                fiveButtons.push(button);
                button.onclick = handleGenerate;
                break;

            case "refresh":
                fiveButtons.push(button);
                button.onclick = handleRefresh;
                break;

            case "discord":
                fiveButtons.push(button);
                showDiscordChannel(button);
                watch("playerChar/Vi/discordChannel", (snapshot) => showDiscordChannel(button, snapshot.val() ?? "private")); //Straight from the database
                button.onclick = () => switchDiscordChannel(button);
                break;

            case "pictures":
                fiveButtons.push(button);
                button.onclick = handlePictures;
                break;

            case "openPage":
                fiveButtons.push(button);
                button.onclick = handleOpenPage;
                break;


            case "campaigns":
                fiveButtons.push(button);
                button.onclick = handleCampaigns;
                break;

            case "paste":
                fiveButtons.push(button);
                button.onclick = handlePasteStatBlock;
                break;
        }
    }
}

/**
 * Reloads the page with "#run:<methodName>" in the address (so a tool can run after reload).
 */
function refreshAndRun(methodName) 
{
    window.location.hash = `run:${methodName}`;
    window.location.reload();
}

/**
 * Security check: if the logged-in account isn't Vi, show an error and reload.
 */
function getUser()
{
    if(!signedIn){alert("Wrong Credentails!!!"); location.reload();}
    else{user = login;}
    if(user != DM_LOGIN){alert("Wrong Credentails!!!"); location.reload();}
}

/**
 * "Add Token": shows the edit form for a brand-new token (defaults: invisible picture,
 * 20 HP, square D5). Saving it adds it to the map.
 */
function handleAdd()
{
    hideButtons();

    mode = "add";
    curCharacter = {border: "invisible", currentHp: "20", map: "", maxHp: "20", tempHp: "0", isSummon : false, name: "invisible-", id: "invisible", title: " ", xPos: "5", yPos: "D", ac: "10"};
    makeToken(curCharacter);
    editDiv = document.getElementById("invisible-div");
    temp = curCharacter.name;
    handleEdit();

    let reset = document.getElementById("reset");
    reset.onclick = handleDone;
}

/**
 * Adds a small preview of a token (picture, border ring, HP bar) to the panel.
 * Clicking the ring offers edit / delete for that token.
 */
function makeToken(key) 
{
    let token = [document.createElement("div"), document.createElement("img"), document.createElement("img"), document.createElement("img")];
    token[0].id = `${key.id}-div`;
    token[0].classList = "bg-oak-deep objectBorder tokenCard"; //tokenCard: its picture is centred top to bottom (Styles.css)
    token[0].style.margin = "5px";
    token[0].style.position = "relative";
    token[0].style.minHeight = "calc(12vh + 10px)"; //Pictures are 12vh (Styles.css #story .tokens)
    token[0].style.minWidth = "82px";
    token[0].style.paddingLeft = "calc(12vh + 25px)"; //Keeps every row of fields clear of the picture (which sits 10px in from the border)
    token[1].src = window.top.parent.imgs["tokens"][key.name];
    token[1].id = key.name;
    token[1].classList = `tokens ${key.name} char`;
    token[2].src = window.top.parent.imgs["borders"][key.border];
    token[2].id = key.border;
    token[2].classList = `tokens ${key.id} border_`;
    token[1].onload = function(){if(this.naturalWidth != 73 || this.naturalHeight != 73){this.classList.add("customImg");}}; //An uploaded picture sits inside the ring (Styles.css)
    token[3].src = returnHpImage(key.maxHp, key.tempHp, key.currentHp) ?? ""; //Its HP bar (this was a second copy of the picture, drawn over the ring)
    token[3].onerror = function(){this.style.visibility = "hidden";};
    token[3].id = "hp";
    token[3].classList = `tokens ${key.name} hp`;
    token[2].onclick = handleDeleteOrEdit;

    token[0].appendChild(token[1]);
    token[0].appendChild(token[2]);
    token[0].appendChild(token[3])

    //Its id, so tokens sharing a picture (several goblins, monsters on the generic picture) can be told apart.
    //The id sits on the left next to the picture, the buttons centred on the same line (Styles.css .tokenRow).
    let label = document.createElement("span");
    label.classList = "tokenId";
    label.textContent = key.id;
    token[0].appendChild(label);
    token[0].classList.add("tokenRow");

    div.appendChild(token[0]); 
}

/**
 * "Remove Token": shows every token on the map; click one's ring to edit or delete it.
 */
function handleRemove()
{
    hideButtons();
    mode = undefined; //Clear "add"/"preset" left over from the last tool, or Edit shows the filler token

    for(let key of Object.keys(window.top.parent.wholeDB))
    {
        if(key != "invisible" && typeof window.top.parent.wholeDB[key] == "object") //Skip the map setting, it isn't a token
        {
            makeToken(window.top.parent.wholeDB[key]);
        }
    }

    addDone();
}

/**
 * Clicked a token's ring: adds "edit" and "delete" buttons next to it
 * (removing any from a previously clicked token).
 */
function handleDeleteOrEdit()
{
    let currentDiv = this.parentElement;
    let currentEOrD = document.getElementsByClassName("eOrD");
    let editB = document.createElement("button");
    let deleteB = document.createElement("button");

    if(currentEOrD.length > 0)
    {
        for(let i = 0; i < 2; i++)
        {
            currentEOrD[0].parentElement.removeChild(currentEOrD[0]);
        }
    }

    editDiv = currentDiv;
    editB.innerHTML = "Edit";
    editB.onclick = handleEdit;
    temp = this.classList[1];
    editB.classList = `eOrD ${this.classList[1]} rowButton`;
    editB.id = "edit";
    deleteB.innerHTML = "Delete";
    deleteB.onclick = deleteToken;
    deleteB.classList = `eOrD ${this.classList[1]} rowButton`;
    currentDiv.appendChild(editB);
    currentDiv.appendChild(deleteB);
}

/**
 * Removes the chosen token from the map (currentMap/<id>), then redraws the list.
 */
function deleteToken()
{
    for(let key of Object.keys(window.top.parent.wholeDB))
    {
        if(key == this.classList[1])
        {
            try
            { 
                deleteDoc(`currentMap/${window.top.parent.wholeDB[key].id}`);
            }
            
            catch (e) 
            {
                console.error("Error adding document: ", e);
            }
        }
    }
    
    resetDelete();
}
 
/**
 * Shows the edit form for a token: border and picture dropdowns (the preview updates as
 * you pick), max/current/temp HP, title (status keywords), x/y position, summon flag and AC.
 * In preset mode it edits a saved preset instead, and its first button puts it on the map.
 */
function handleEdit()
{
    let names = ["border", "name", "maxHp", "currentHp", "title", "xPos", "yPos", "tempHp", "isSummon", "ac"];
    let txtFeilds = [];
    let buttons = [document.createElement("button"), document.createElement("button")];
    let buttonsName = ["Upload", "Back"];
    let currentEOrD = document.getElementsByClassName("eOrD");
    let pickers = [];

    //The list's one-line layout (id + buttons) doesn't suit the form: the row goes back to normal,
    //with the id as a line above the fields
    editDiv?.classList?.remove("tokenRow");

    if(currentEOrD.length > 0)
    {
        for(let i = 0; i < 2; i++)
        {
            currentEOrD[0].parentElement.removeChild(currentEOrD[0]);
        }
    }

    for(let i = 0; i < 2; i++)
    {
        buttons[i].innerHTML = buttonsName[i];
        buttons[i].classList = "rowButton";
    }

    buttons[0].id = "edit"; //Other tools find these two by id
    buttons[0].onclick = addToken;
    buttons[1].onclick = resetDelete;
    buttons[1].id = "reset";

    if(temp != undefined)
    {
        if(mode != "preset" && mode != "add")
        {
            //temp is the token's id (the map key). Look it up directly: matching on name breaks for
            //numbered copies (goblin1's name is still "goblin-") and for tokens whose picture changed.
            let found = window.top.parent.wholeDB[temp];

            if(found == undefined)
            {
                for(let key of Object.keys(window.top.parent.wholeDB))
                {
                    if(window.top.parent.wholeDB[key].id == temp || window.top.parent.wholeDB[key].name == temp + "-")
                    {
                        found = window.top.parent.wholeDB[key];
                    }
                }
            }

            if(found != undefined){curCharacter = found;}
        }

        else if(mode == "preset")
        {
            for(let key of Object.keys(db[preOrSumm]))
            {
                if(db[preOrSumm][key].name == temp)
                {
                    curCharacter = db[preOrSumm][key];
                }
            } 

            buttons[0].classList.add(curCharacter.name);
            buttons[0].onclick = function () {let id = this.classList[0].slice(0, this.classList[0].length - 1); setDoc(`currentMap/${id}`, db[preOrSumm][id]);};
            buttons[1].onclick = resetPreset;
        }
    }
    
    for(let i = 0; i < 10; i++)
    {
        let label = createLabel(names[i]);
        
        if(i == 0 || i == 1)
        {
            //Border / picture: a button that opens a grid of the actual pictures (like Change Token
            //on the stats tab). The chosen key lives in a hidden input so addToken() reads it as before.
            txtFeilds[i] = document.createElement("input");
            txtFeilds[i].type = "hidden";
            txtFeilds[i].name = names[i];
            pickers.push(makeImagePicker(names[i], i == 0 ? "borders" : "tokens", txtFeilds[i]));
        }

        else if(i == 2 || i == 3 || i == 7)
        {
            txtFeilds[i] = document.createElement("input");
            txtFeilds[i].name = names[i];
            txtFeilds[i].type = "number";
            txtFeilds[i].min = "0";
            txtFeilds[i].step = "1";
            txtFeilds[i].onchange = handleChangeCurrent;
        }

        else
        {
            txtFeilds[i] = document.createElement("input");
        }
        
        txtFeilds[i].style.width = "75px";
        txtFeilds[i].id = names[i];
        txtFeilds[i].style.margin = "5px";
        //Label and box kept together, so a line break never leaves "xPos:" at the end of one line and its box on the next
        let pair = document.createElement("span");
        pair.classList = "editPair";
        pair.appendChild(label);
        pair.appendChild(txtFeilds[i]);
        if(i == 0 || i == 1){pair.appendChild(pickers[i].button);}
        editDiv.appendChild(pair);
    }

    txtFeilds[0].value = curCharacter.border;
    txtFeilds[1].value = curCharacter.name;
    txtFeilds[2].value = curCharacter.maxHp;
    txtFeilds[3].value = curCharacter.currentHp;
    txtFeilds[4].value = curCharacter.title;
    txtFeilds[5].value = curCharacter.xPos;
    txtFeilds[6].value = curCharacter.yPos;
    txtFeilds[7].value = curCharacter.tempHp;
    txtFeilds[8].value = curCharacter.isSummon;
    let curAC = curCharacter.AC ?? curCharacter.ac; //Map tokens store it as AC
    txtFeilds[9].value = (curAC == undefined || curAC === "" || curAC == "undefined") ? "10" : curAC;
    pickers.forEach(p => {p.setValue(p.input.value); editDiv.appendChild(p.panel);}); //Grids go on their own line under the fields
    let buttonRow = document.createElement("div"); //Centers edit/back under the form
    buttonRow.style.textAlign = "center";
    buttonRow.style.whiteSpace = "nowrap";
    buttons.forEach(em => {buttonRow.appendChild(em)});
    editDiv.appendChild(buttonRow);
    if(!editDiv.dataset.enterHooked){editDiv.dataset.enterHooked = "1"; submitOnEnter(editDiv, () => document.getElementById("edit"));} //Enter = Upload
}

/**
 * Builds a picture picker for the token form: a button showing the current choice and a
 * scrolling grid of every picture in imgs[kind] ("tokens" or "borders"). Picking one stores
 * its key in `input`, updates the button and the token preview, and closes the grid.
 * Opening one picker closes any other. Outside the token form, pass {preview: false} and an
 * onPick(key, url) to hear about the choice instead.
 */
function makeImagePicker(fieldName, kind, input, {preview = true, onPick = null} = {})
{
    let images = window.top.parent.imgs[kind] ?? {};
    let button = document.createElement("button");
    let panel = document.createElement("div");

    button.type = "button";
    button.classList = "pickerBtn";
    button.id = `${fieldName}Picker`;
    button.style.margin = "5px";

    panel.classList = kind == "tokens" ? "imgPicker tokenChoices" : "imgPicker"; //tokenChoices: uploaded pictures cropped to a circle (Styles.css)
    panel.id = `${fieldName}PickerGrid`;

    let keys = Object.keys(images).sort((a, b) => a.localeCompare(b, undefined, {numeric: true, sensitivity: "base"}));

    for(let key of keys)
    {
        let img = document.createElement("img");
        img.src = images[key];
        img.title = key;
        img.alt = key;
        img.dataset.key = key;
        img.loading = "lazy";
        img.onerror = function () {this.remove();}; //Skip pictures whose file is gone
        img.onclick = function () {setValue(key); panel.classList.remove("open");};
        if(kind == "tokens"){img.dataset.category = tokenCategory(window.top.parent.imgs, key);}
        panel.appendChild(img);
    }

    //Token pictures get a category dropdown at the top of the grid. It opens on the
    //current picture's category until you pick a different category yourself.
    let filter = null;
    let filterTouched = false;
    let filterChange = () => {};

    if(kind == "tokens")
    {
        filter = makeCategoryFilter(window.top.parent.imgs, panel, ALL_CATEGORIES);
        filterChange = filter.onchange; //Shows only the chosen category
        filter.onchange = function () {filterChange(); filterTouched = true;}; //Only runs when you change it
        panel.prepend(filter);
    }

    function setValue(key)
    {
        input.value = key;
        button.innerHTML = `${key} &#9662;`;
        button.title = key;

        for(let img of panel.children){img.classList.toggle("picked", img.dataset.key == key);}

        if(onPick){onPick(key, images[key]);}
        if(!preview){return;}

        //Update the preview: child 0 is the picture, child 1 the border ring (see makeToken)
        let previewImg = editDiv.childNodes[kind == "borders" ? 1 : 0];
        if(previewImg && images[key])
        {
            let hpLayer = editDiv.childNodes[2]; //makeToken fills the HP layer with the picture too, and it sits on top
            if(kind == "tokens" && hpLayer && hpLayer.src == previewImg.src){hpLayer.src = images[key];}
            previewImg.src = images[key];
            previewImg.classList.remove("invisible");
        }
    }

    button.onclick = function ()
    {
        let opening = !panel.classList.contains("open");
        for(let other of document.getElementsByClassName("imgPicker")){other.classList.remove("open");}
        if(opening)
        {
            if(filter && !filterTouched)
            {
                filter.value = input.value ? tokenCategory(window.top.parent.imgs, input.value) : ALL_CATEGORIES;
                filterChange();
            }
            panel.classList.add("open");
            let picked = panel.querySelector(".picked");
            if(picked){picked.scrollIntoView({block: "nearest"});}
        }
    };

    return {button, panel, input, setValue};
}

/**
 * Max, current or temp HP changed: cap current HP at max HP and update the preview HP bar.
 */
function handleChangeCurrent()
{
    let maxField = document.getElementById("maxHp");
    let currentField = document.getElementById("currentHp");

    if(parseInt(currentField.value) > parseInt(maxField.value))
    {
        currentField.value = maxField.value; //Always cap current HP (not whichever box was edited)
    }

    this.parentNode.childNodes[2].src = updateHpPic(maxField.value, currentField.value);
}

/**
 * Returns the HP-bar picture for the form's HP values. Passes the temp HP *value*
 * (blank counts as 0): passing the box itself always showed the temp HP bar.
 */
function updateHpPic(maxHp, currentHp)
{
    let tempHp = document.getElementById("tempHp").value.trim();
    if(tempHp == "" || parseInt(tempHp) == 0){tempHp = "0";}
    return returnHpImage(maxHp, tempHp, currentHp);
}

/**
 * Throws away the current tool's contents by replacing #story with a fresh empty one.
 */
function resetState()
{
    let aboveDiv = div.parentElement;
    div.remove();
    div = document.createElement("div");
    div.id = "story";
    div.classList = "bg-oak text-parchment col-md-12 col-sm-12";
    placeBefore(div, aboveDiv.childNodes[1]);
}

/**
 * After 1.5s (to let the save land), redraw the Remove Token list.
 */
function resetDelete()
{
    setTimeout(() => {resetState(); handleRemove();}, 1500);
}

/**
 * After 1.5s, redraw the Quick Change Hp list.
 */
function resetQuick()
{
    setTimeout(() => {resetState(); handleQuick();}, 1500);
}

/**
 * After 1.5s, redraw the Preset Tokens list.
 */
function resetPreset()
{
    setTimeout(() => {resetState(); handlePreset();}, 1500);
}

/**
 * After 1.5s, redraw the Summons list.
 */
function resetSummons()
{
    setTimeout(() => {resetState(); handleSummons();}, 1500);
}

/**
 * "Quick Change Hp": lists every visible token with its position, an editable current-HP
 * box, its max HP, an editable AC box and an Upload button each.
 */
function handleQuick()
{
    hideButtons();

    let curDate = new Date().toLocaleTimeString();
    let date = document.createElement("h3");
    date.innerHTML = `Current HP and AC at time of ${curDate}`;
    div.appendChild(date);

    for(let key of Object.keys(window.top.parent.wholeDB))
    {
        if(typeof window.top.parent.wholeDB[key] != "object"){continue;} //Skip the map setting (currentMap/map), it isn't a token
        if(key != "invisible" && window.top.parent.wholeDB[key].border != "invisible")
        {
            makeToken(window.top.parent.wholeDB[key]);
            let currentDiv = document.getElementById(`${window.top.parent.wholeDB[key].id}-div`);
            let names = ["xPos", "yPos", "currentHp", "maxHp", "AC"];
            let feilds = [document.createElement("h6"), document.createElement("h6"), document.createElement("input"), document.createElement("h6"), document.createElement("input")]
            
            feilds[0].innerHTML = window.top.parent.wholeDB[key].xPos;
            feilds[1].innerHTML = window.top.parent.wholeDB[key].yPos;
            feilds[2].value = window.top.parent.wholeDB[key].currentHp;
            feilds[2].id = "newHp_" + window.top.parent.wholeDB[key].id;
            feilds[2].style.width = "60px";
            feilds[3].innerHTML = window.top.parent.wholeDB[key].maxHp;
            feilds[4].value = window.top.parent.wholeDB[key].AC ?? "";
            feilds[4].id = "newAc_" + window.top.parent.wholeDB[key].id;
            feilds[4].style.width = "45px";

            for(let i = 0; i < feilds.length; i++)
            {
                let label = createLabel(names[i]);

                label.style.margin = `5px`;

                feilds[i].style.display = "inline";
                currentDiv.appendChild(label);
                currentDiv.appendChild(feilds[i]);
            }

            let upload = makeRowButton("Upload", quickUpdate);
            upload.id = window.top.parent.wholeDB[key].id;
            currentDiv.appendChild(upload);
            submitOnEnter(currentDiv, upload); //Enter in the HP or AC box saves that token
        }
    }

    addDone();
}

/**
 * Saves the new current HP and AC for one token from the Quick Change Hp list. Only those are
 * written, so temp HP, summon flag and everything else on the token stay as they are. A changed
 * AC also goes on the token's sheet, if it has one, so the two match.
 */
function quickUpdate()
{
    let i = this.id;
    let newHp = document.getElementById('newHp_' + i);
    let newAc = document.getElementById('newAc_' + i);
    let token = window.top.parent.wholeDB?.[i];

    if(parseInt(newHp.value) < parseInt(token?.currentHp))
    {
        for(let [id, e] of Object.entries(token?.effects ?? {})){if(e?.mods?.endsOnDamage){delete token.effects[id]; deleteDoc(`currentMap/${i}/effects/${id}`);}} //Asleep (Sleep): damage wakes it
    }
    setDoc(`currentMap/${i}/currentHp`, newHp.value);

    let ac = newAc?.value.trim();
    if(ac && ac != String(token?.AC ?? ""))
    {
        setDoc(`currentMap/${i}/AC`, ac);
        if(token?.stats && typeof token.stats == "object"){setDoc(`currentMap/${i}/stats/AC`, ac);}
    }

    resetQuick();
}

/**
 * "Preset Tokens" (or "Summons", depending on preOrSumm): lists the saved tokens with
 * Edit / Delete / Upload (= put on the map) buttons, and a Create New button.
 */
function handlePreset()
{
    hideButtons();
    if(preOrSumm == undefined){preOrSumm = 0;}
    moveMonsterPresets(); //Monsters (with a stat block) are templates now, not presets
    db = [window.top.parent.wholePre ?? {}, window.top.parent.wholeSummons ?? {}];

    for(let token of Object.keys(db[preOrSumm]))
    {
        let entry = db[preOrSumm][token];

        //Only list whole tokens. The summons list also holds leftover scraps with just a
        //position (from the old isSummon:"false" bug); one of those used to crash this screen
        //before its buttons (and Done) were added.
        if(token == "isSummonOn" || entry == null || typeof entry != "object" || typeof entry.name != "string")
        {
            continue;
        }

        if(entry.id == undefined){entry.id = token;} //makeToken names the row after the id
        makeToken(entry);
        let currentDiv = document.getElementById(`${db[preOrSumm][token].id}-div`);
        let names = ["Edit", "Delete", "Upload"]; //Upload = put it on the map
        let feilds = [];

        for(let i = 0; i < names.length; i++)
        {
            //Each button already says what it does, so no "Edit:" style label in front of it
            feilds[i] = makeRowButton(names[i]);
            //The entry's own key, not its picture name: purifier1..purifier4 all use the
            //"purifier" picture, so the name would point every button at purifier.
            feilds[i].dataset.key = token;
            currentDiv.appendChild(feilds[i]);
        }

        feilds[0].onclick = addPreset;
        feilds[1].onclick = deletePreset;
        feilds[2].onclick = addToMap;
    }
    
    let addButton = document.createElement("button");
    addButton.innerHTML = "Create New";
    addButton.onclick = function () {addPreset();};

    if(preOrSumm == 1){addActions(makeSummonToggle(), addButton);}
    else{addActions(addButton);}
}

/**
 * Delete on a preset or summon row: deletes that entry and redraws the list.
 */
function deletePreset()
{
    let key = this.dataset.key;

    if(preOrSumm == 1)
    {
        deleteDoc(`playerChar/Vi/summons/${key}`); //Summons live straight under summons/ (there's no summonPreset folder)
        resetSummons();
    }

    else
    {
        deleteDoc(`preset/${key}`);
        resetPreset();
    }
}

/**
 * Opens the edit form for a preset. Called with no token (Create New) it starts from a
 * blank invisible token.
 */
function addPreset()
{
    let token;
     
    if(this?.dataset?.key == undefined) //Create New (not a row's Edit button)
    {
        token = {border : "invisible", currentHp : "20", maxHp : "20", tempHp : "0", isSummon: false, map : "", name : "invisible-", title : " ", xPos : "1", yPos : "A", ac: "10"};
        if(preOrSumm == 1){token["isSummon"] = true};
        db[preOrSumm]["invisible"] = token;
        presetKey = null; //New entry: Upload picks a key from its picture name
    }
    else
    {
        presetKey = this.dataset.key;
        token = db[preOrSumm][presetKey];
        if(token.id == undefined){token.id = presetKey;}
    }

    resetState();
    makeToken(token);
    editDiv = document.getElementById(`${token.id}-div`);
    temp = token.name;
    mode = "preset";
    handleEdit();
    mode = "";
    let editBtn = document.getElementById("edit");
    editBtn.onclick = updatePreset;
    editBtn.innerHTML = "Upload";
    document.getElementById("reset").onclick = resetPreset; //Back returns to the list (the form's Upload / Back are this screen's buttons)
}

/**
 * Saves the edited preset (to preset/) or summon (to playerChar/Vi/summons/) and redraws the list.
 */
function updatePreset()
{
    mode = "preset";
    addToken();
    mode = undefined;
    resetPreset();
}

/**
 * Puts a preset onto the map. If its id is already taken it adds a number
 * (goblin -> goblin1 -> goblin2 ...) so several copies can be on the map.
 */
function addToMap()
{
    let key = this.dataset.key;
    let token = JSON.parse(JSON.stringify(db[preOrSumm][key])); //A copy, so the preset itself keeps its own id
    delete token.stats; //Its sheet comes from the template linked to its picture (DM Site, Templates)
    let id = token.id ?? key;
    
    if(Object.keys(window.top.parent.wholeDB).includes(id))
    {
        id = id + "1";

        while(Object.keys(window.top.parent.wholeDB).includes(id))
        {
            id = id.slice(0, id.length - 1) + (parseInt(id.charAt(id.length - 1)) + 1);
        }
    }

    token["id"] = id;
    setDoc(`currentMap/${id}`, token);
}

/* ------------------------------------------------------------------------------------ *
 *  Templates                                                                            *
 *  A monster template (templates/<key>) is a character sheet linked to a token picture *
 *  ("picture", e.g. "thug-"). Every token put on the map with that picture gets its own *
 *  copy of the sheet (mapControler.js applyTemplates); editing or deleting the template *
 *  never changes tokens already on the map. Import Token saves its monster as one.     *
 * ------------------------------------------------------------------------------------ */

/** The sheet page for a template, in a new tab. */
function openTemplate(key)
{
    window.open(`sheet.html?template=${encodeURIComponent(key)}&campaign=${encodeURIComponent(campaign)}`, "_blank");
}

/** A template's name: its sheet's, else its picture's. */
function templateName(t, key)
{
    return t?.stats?.name || toTitleCase(String(t?.picture ?? key).replace(/-$/, ""));
}

/**
 * Monsters used to be saved as presets with a stat block (and a sheet). Moves each one to a
 * template for its picture (unless that picture already has one) and takes it out of presets.
 */
function moveMonsterPresets()
{
    let presets = window.top.parent.wholePre ?? {};
    let templates = window.top.parent.wholeTemplates ?? {};

    for(let [key, preset] of Object.entries(presets))
    {
        if(!preset || typeof preset != "object" || (!preset.statBlock && !preset.stats) || !preset.name){continue;}
        let tKey = templateKey(preset.name);
        if(!templates[tKey])
        {
            let template = {picture: preset.name, stats: preset.stats ?? statBlockToSheet(preset.statBlock)};
            if(preset.statBlock){template.statBlock = preset.statBlock;}
            if(preset.title?.trim() && !template.stats.name){template.stats.name = preset.title.trim();}
            templates[tKey] = template;
            setDoc(`templates/${tKey}`, template);
        }
        delete presets[key];
        deleteDoc(`preset/${key}`);
    }
}

/**
 * "Templates": every monster template with its picture, Edit (opens its sheet in a new tab)
 * and Delete, and Create New (pick a picture; it opens a blank sheet for it).
 */
function handleTemplates()
{
    hideButtons();
    moveMonsterPresets();
    let templates = window.top.parent.wholeTemplates ?? {};
    let images = window.top.parent.imgs?.["tokens"] ?? {};

    let title = document.createElement("h3");
    title.textContent = "Templates";
    div.appendChild(title);
    let help = document.createElement("p");
    help.textContent = "Each template is a character sheet linked to a token picture. Every token put on the map with that picture gets its own copy of the sheet. Changing or deleting a template doesn't change tokens already on the map.";
    div.appendChild(help);

    let keys = Object.keys(templates).filter((k) => templates[k] && typeof templates[k] == "object")
        .sort((a, b) => templateName(templates[a], a).localeCompare(templateName(templates[b], b)));
    if(keys.length == 0)
    {
        let none = document.createElement("p");
        none.textContent = "No templates yet. Create one, or import a monster with Import Token.";
        div.appendChild(none);
    }

    for(let key of keys)
    {
        let t = templates[key];
        let row = document.createElement("div");
        row.id = `template-${key}`;
        row.classList = "bg-oak-deep objectBorder tokenCard tokenRow templateRow";
        let pic = document.createElement("img");
        pic.src = images[t.picture] ?? "";
        pic.alt = t.picture ?? "";
        pic.classList = "templatePic";
        pic.onerror = function () {this.style.visibility = "hidden";};
        let label = document.createElement("span");
        label.classList = "tokenId";
        label.innerHTML = `${templateName(t, key)} <small>(picture: ${t.picture ?? "none"})</small>`;
        let edit = makeRowButton("Edit", () => openTemplate(key));
        let del = makeRowButton("Delete");
        let timer;
        del.onclick = () =>
        {
            if(!del.classList.contains("armed"))
            {
                del.classList.add("armed");
                del.innerHTML = "Click again to delete";
                clearTimeout(timer);
                timer = setTimeout(() => {del.classList.remove("armed"); del.innerHTML = "Delete";}, 4000);
                return;
            }
            clearTimeout(timer);
            deleteDoc(`templates/${key}`);
            delete templates[key];
            row.remove();
        };
        row.append(pic, label, edit, del);
        div.appendChild(row);
    }

    let create = document.createElement("button");
    create.innerHTML = "Create New";
    create.onclick = () => {resetState(); hideButtons(); drawNewTemplate();};
    addActions(create);
}

/** Create New template: pick its token picture, then it opens a blank sheet for it. */
function drawNewTemplate()
{
    let templates = window.top.parent.wholeTemplates ?? {};
    let title = document.createElement("h3");
    title.textContent = "New Template";
    let help = document.createElement("p");
    help.textContent = "Pick the token picture this template is for. Every token put on the map with that picture will get a copy of its sheet.";
    let input = document.createElement("input");
    input.type = "hidden";
    input.id = "templatePicture";
    let status = document.createElement("p");
    status.id = "templateStatus";
    let preview = document.createElement("img");
    preview.classList = "templatePic";
    preview.hidden = true;
    let picker = makeImagePicker("templatePicture", "tokens", input, {preview: false, onPick: (key, src) =>
    {
        preview.src = src;
        preview.hidden = false;
        let taken = templates[templateKey(key)];
        status.innerHTML = taken ? `<b>${templateName(taken, key)}</b> already uses this picture: Create opens it.` : "";
    }});
    picker.button.innerHTML = "Pick a picture &#9662;";

    div.append(title, help, preview, picker.button, picker.panel, input, status);

    let create = document.createElement("button");
    create.innerHTML = "Create";
    create.onclick = () =>
    {
        let picture = input.value;
        if(!picture){status.textContent = "Pick a picture first."; return;}
        let key = templateKey(picture);
        if(!templates[key])
        {
            let template = {picture, stats: {name: toTitleCase(picture.replace(/-$/, "")), currentHp: "10", maxHp: "10", AC: "10"}};
            templates[key] = template;
            setDoc(`templates/${key}`, template);
        }
        openTemplate(key);
        resetState();
        handleTemplates();
    };
    let back = document.createElement("button");
    back.innerHTML = "Back";
    back.onclick = () => {resetState(); handleTemplates();};
    addActions(create, back);
}

/**
 * "Summons": adds a Turn Summons On/Off switch (when on, a player's summons appear with
 * them on the map) and then lists the summon presets like handlePreset().
 */
function handleSummons()
{
    if(preOrSumm == undefined){preOrSumm = 1;}
    handlePreset(); //Adds the Turn Summons On/Off switch to its button row
}

/**
 * The Summons screen's on/off switch: green with a lit dot and "Summons: On" when players'
 * summons appear with them on the map, red with "Summons: Off" when they don't. Click to flip it.
 */
function makeSummonToggle()
{
    let on = !!window.top.parent.wholeSummons?.["isSummonOn"];
    let button = document.createElement("button");
    button.classList.add("summonSwitch");

    let paint = () =>
    {
        button.classList.toggle("on", on);
        button.classList.toggle("off", !on);
        button.innerHTML = `<span class="switchDot"></span>Summons: ${on ? "On" : "Off"}`;
        button.title = on ? "Players' summons show up with them on the map. Click to turn them off." : "Players' summons are hidden. Click to turn them on.";
        button.setAttribute("aria-pressed", on ? "true" : "false");
    };

    button.onclick = () =>
    {
        on = !on;
        setDoc(`playerChar/Vi/summons/isSummonOn`, on);
        paint();
    };

    paint();
    return button;
}

/**
 * "Turn Order": every row in the turn order as editable boxes: Name, Order and a Current Turn
 * choice (only one row can have it). + Add Row adds a blank row to fill in, Remove drops one,
 * and Save writes the whole list (see uploadTO).
 */
function handleTurn()
{
    hideButtons();
    let make = (tag, props = {}) => Object.assign(document.createElement(tag), props);
    let screen = make("div", {id: "turnScreen"});
    screen.appendChild(make("h3", {textContent: "Turn Order"}));

    let head = make("div", {className: "toHead"});
    for(let text of ["Name", "Order", "Current Turn", ""]){head.appendChild(make("span", {textContent: text}));}
    screen.appendChild(head);

    let rows = make("div", {id: "toRows"});
    screen.appendChild(rows);

    let addButton = make("button", {className: "rowButton toAdd", textContent: "+ Add Row"});
    addButton.onclick = () =>
    {
        let row = addTORow(rows, {charName: "", position: nextTOPosition(rows), selected: "false"});
        row.querySelector(".toName").focus();
    };
    screen.appendChild(addButton);

    let status = make("p", {className: "toStatus"});
    screen.appendChild(status);

    let saveButton = make("button", {innerHTML: "Save"});
    saveButton.onclick = () => uploadTO(rows, status, saveButton);
    screen.appendChild(addActions(saveButton));
    submitOnEnter(screen, saveButton); //Enter in any box saves the turn order
    div.appendChild(screen);

    //The current list, in order (it's read when the screen opens, so it's up to date)
    let current = Object.entries(window.top.parent.wholeTO ?? {}).filter(([key, row]) => key != "Var" && row?.charName);
    current.sort(([, a], [, b]) => (parseFloat(a.position) || 0) - (parseFloat(b.position) || 0));
    for(let [, row] of current){addTORow(rows, row);}
    if(current.length == 0){addButton.onclick();}
}

/**
 * One editable turn-order row: Name, Order, a Current Turn choice and Remove.
 */
function addTORow(rows, row)
{
    let make = (tag, props = {}) => Object.assign(document.createElement(tag), props);
    let line = make("div", {className: "bg-stone objectBorder toRow"});

    let name = make("input", {className: "toName", placeholder: "Name", value: row?.charName ?? ""});
    let order = make("input", {className: "toOrder", type: "number", min: 1, step: 1, value: row?.position ?? ""});
    let pick = make("label", {className: "toCurrent", title: "Whose turn it is"});
    let current = make("input", {type: "radio", name: "toCurrentTurn", checked: String(row?.selected) == "true"});
    pick.appendChild(current);
    pick.appendChild(make("span", {textContent: "Current"}));
    let remove = make("button", {className: "rowButton", textContent: "Remove"});
    remove.onclick = () => line.remove();

    for(let part of [name, order, pick, remove]){line.appendChild(part);}
    rows.appendChild(line);
    return line;
}

/** The next free Order number (one past the highest). */
function nextTOPosition(rows)
{
    let numbers = [...rows.querySelectorAll(".toOrder")].map((box) => parseInt(box.value)).filter(Number.isFinite);
    return numbers.length ? Math.max(...numbers) + 1 : 1;
}

/**
 * Saves the turn order from the rows: replaces currentTO/ with them (blank rows are skipped),
 * resets the turn counter to 1, gives each character an empty slot in currentTO/Var/<name> for
 * tracking running spells and abilities, and clears everyone's rage flag. Names must be unique.
 */
async function uploadTO(rows, status, saveButton)
{
    let say = (text) => {status.textContent = text; status.classList.add("error");};
    let entries = [];

    for(let line of rows.querySelectorAll(".toRow"))
    {
        let name = line.querySelector(".toName").value.replace(/\s+/g, " ").trim();
        let position = line.querySelector(".toOrder").value.trim();
        if(name == "" && position == ""){continue;} //An unused blank row
        if(name == ""){say("Every row needs a name (or remove the empty one)."); return;}
        if(/[.#$\[\]\/]/.test(name)){say(`"${name}": names can't have . # $ [ ] or / in them.`); return;}
        if(!/^\d+$/.test(position)){say(`Give ${name} an Order number.`); return;}
        if(entries.some((e) => e.charName.toLowerCase() == name.toLowerCase())){say(`${name} is in the list twice.`); return;}
        entries.push({charName: name, position, selected: line.querySelector(".toCurrent input").checked ? "true" : "false"});
    }

    saveButton.disabled = true;
    status.classList.remove("error");
    status.textContent = "Saving…";

    await deleteDoc("currentTO/"); //Var goes with it: the turn counter starts again
    let saves = [setDoc("currentTO/Var/currentTurn", 1)];
    for(let entry of entries)
    {
        saves.push(setDoc(`currentTO/${entry.charName}`, entry));
        saves.push(setDoc(`currentTO/Var/${entry.charName}`, {"temp": "temp"}));
    }
    for(let person of Object.keys(window.top.parent.wholeChar ?? {})){saves.push(setDoc(`playerChar/${person}/rage`, false));}
    await Promise.all(saves);

    status.textContent = `Saved ${entries.length} row${entries.length == 1 ? "" : "s"}.`;
    handleDone();
}

/**
 * "Change Map": a big preview of the chosen map, a scrolling grid of every map picture
 * (with names) to pick from, and a Change button. Opens on the map that's showing now.
 */
function handleChangeMap()
{
    hideButtons();

    let maps = window.top.parent.imgs["mapName"];
    let keys = Object.keys(maps).sort((a, b) => a.localeCompare(b, undefined, {numeric: true, sensitivity: "base"}));
    let current = window.top.parent.wholeDB["map"];
    if(maps[current] == undefined){current = keys[0];}

    let chosen = document.createElement("input"); //Holds the picked map's name for updateMap()
    chosen.type = "hidden";
    chosen.id = "select";

    let previewBox = document.createElement("figure");
    previewBox.classList = "mapPreview";
    let preview = document.createElement("img");
    let previewName = document.createElement("figcaption");
    previewBox.appendChild(preview);
    previewBox.appendChild(previewName);

    let grid = document.createElement("div");
    grid.classList = "imgPicker open mapGrid";

    function pick(key)
    {
        chosen.value = key;
        preview.src = maps[key];
        preview.alt = key;
        previewName.innerHTML = key == window.top.parent.wholeDB["map"] ? `${key} (showing now)` : key;
        for(let cell of grid.children){cell.classList.toggle("picked", cell.dataset.key == key);}
    }

    for(let key of keys)
    {
        let cell = document.createElement("figure");
        let img = document.createElement("img");
        let name = document.createElement("figcaption");

        cell.dataset.key = key;
        cell.title = key;
        img.src = maps[key];
        img.alt = key;
        img.loading = "lazy";
        img.onerror = function () {cell.remove();}; //Skip maps whose picture is gone
        name.innerHTML = key;

        cell.appendChild(img);
        cell.appendChild(name);
        cell.onclick = function () {pick(key);};
        grid.appendChild(cell);
    }

    let button = document.createElement("button");
    button.innerHTML = "Upload";
    button.onclick = updateMap;

    div.appendChild(previewBox);
    div.appendChild(grid);
    div.appendChild(chosen);
    pick(current);
    let picked = grid.querySelector(".picked");
    if(picked){picked.scrollIntoView({block: "nearest"});}
    addActions(button);
}

/**
 * Saves the chosen map picture (currentMap/map) so every player's map switches.
 */
function updateMap()
{
    setDoc(`currentMap/map`, document.getElementById("select").value);

    handleDone();
}

/**
 * Adds a dropdown of saved boards (from lists/), filled in after 1.5s once they've loaded.
 */
function listSelect()
{
    let collectionNames = [];
    watch(`lists/`, (snapshot) => 
    {
        const data = snapshot.val();
        for(let point of Object.keys(data))
        {
            collectionNames.push(point);
        }
    });

    let selectNames = document.createElement("select");

    setTimeout(() => 
    {
        for(let cName of collectionNames)
        {
            if(cName != "currentMap")
            {
                let option = document.createElement("option");
                option.value = cName;
                option.text = cName;
                selectNames.appendChild(option); 
            }  
        }
    }, 1500);

    selectNames.classList = "center blo";
    selectNames.id = "selectNames";

    div.appendChild(selectNames);
}

/**
 * "Saved Maps": Save, Load and Delete in one place. Pick a saved board from the list to Load
 * or Delete it, or Save the current map: under a new name typed in the box, or over the
 * picked save when the box is empty.
 */
function handleSavedMaps()
{
    hideButtons();
    div.appendChild(Object.assign(document.createElement("h3"), {textContent: "Saved Maps"}));
    listSelect();

    let nameLine = document.createElement("div"); //Label and box centred together
    nameLine.style.textAlign = "center";
    let label = createLabel("Save as");
    label.style.margin = "5px";
    let saveName = document.createElement("input");
    saveName.id = "saveName";
    saveName.style.margin = "5px";
    saveName.placeholder = "New name (empty: overwrite the picked save)";
    saveName.style.minWidth = "320px";
    nameLine.appendChild(label);
    nameLine.appendChild(saveName);
    div.appendChild(nameLine);

    let make = (text, action) => Object.assign(document.createElement("button"), {innerHTML: text, onclick: action});
    let saveBtn = make("Save", handleUploadeSave);
    addActions(make("Load", loadMap), saveBtn, make("Delete", deleteMap));
    submitOnEnter(nameLine, saveBtn); //Enter in the name box saves
}

/**
 * "Save Map": pick an existing save to overwrite or type a new save name.
 */
function handleSave()
{
    hideButtons();
    listSelect();

    let saveName = document.createElement("input");
    let label = createLabel(`Save Name`);
    let button = document.createElement("button");
    
    let nameLine = document.createElement("div"); //Label and box centred together
    nameLine.style.textAlign = "center";
    label.style.margin = "5px";
    saveName.id = "saveName";
    saveName.style.margin = "5px";
    button.innerHTML = "Save";
    button.onclick = handleUploadeSave;
    
    nameLine.appendChild(label);
    nameLine.appendChild(saveName);
    div.appendChild(nameLine);
    addActions(button);
    submitOnEnter(nameLine, button);
}

/**
 * Copies every token on the current map into the save (a top-level database path named
 * after the save) and records the name in lists/. An empty name overwrites the picked save.
 */
function handleUploadeSave()
{
    let saveName = document.getElementById("saveName");
    let selectNames = document.getElementById("selectNames");
    let cName = saveName.value.trim();

    //Saved maps sit next to the campaign's own data, so these names would overwrite it
    if(RESERVED_MAP_NAMES.includes(cName))
    {
        alert(`"${cName}" is used by the site itself. Please pick another name for this map.`);
        return;
    }

    if(saveName.value == "")
    {
        cName = selectNames[selectNames.selectedIndex].value;
        emptyCollection(cName);
    }

    for(let key of Object.keys(window.top.parent.wholeDB))
    {
        setDoc(`${cName}/${key}`, window.top.parent.wholeDB[key]);
    }

    setDoc(`${cName}/${Object.keys(window.top.parent.wholeDB)[0]}`, window.top.parent.wholeDB[Object.keys(window.top.parent.wholeDB)[0]]);

    window.top.parent.wholeDB[Object.keys(window.top.parent.wholeDB)[0]]

    setDoc(`lists/${cName}`, {name : `${cName}`});

    handleDone();
}

/**
 * Deletes everything at the top-level database path `cName`.
 */
function emptyCollection(cName)
{
    deleteDoc(`${cName}/`);
}

/**
 * Deletes the whole turn order (currentTO/).
 */
function emptyTOCollection()
{
    deleteDoc(`currentTO/`);
}

/**
 * "Load Map": pick a saved board and Load it.
 */
function handleLoad()
{
    hideButtons();
    listSelect();

    let goButton = document.createElement("button");

    goButton.innerHTML = "Load";
    goButton.onclick = loadMap;
    addActions(goButton);
}

/**
 * Clears the current map and copies every token from the chosen save onto it.
 */
async function loadMap()
{
    let selectNames = document.getElementById("selectNames");
    if(!selectNames || selectNames.selectedIndex < 0){return;}
    let cName = selectNames[selectNames.selectedIndex].value;
    let button = this instanceof HTMLElement ? this : null;
    if(button){button.disabled = true; button.innerHTML = "Loading…";}

    //Waits for the saved board itself (it used to copy whatever had arrived after 90ms, often
    //nothing, so Load had to be clicked several times; and its listener kept overwriting the map)
    let saved = null;
    try{saved = (await readOnce(`${cName}/`))?.val?.() ?? null;}catch(e){console.error(e);}
    if(!saved || typeof saved != "object")
    {
        if(button){button.disabled = false; button.innerHTML = "Load";}
        showPopup({title: "Load", message: `Couldn't read the saved board "${cName}". Try again.`});
        return;
    }

    //One write replaces the whole map, so there's no moment with a half-built board
    await setDoc("currentMap", saved);
    window.top.parent.wholeDB = saved;
    handleDone();
}

/**
 * "Delete Map": pick a saved board and delete it.
 */
function handleDelete()
{
    hideButtons();
    listSelect();

    let goButton = document.createElement("button");

    goButton.innerHTML = "Delete";
    goButton.onclick = deleteMap;
    addActions(goButton);
}

/**
 * Deletes the chosen saved board and its entry in lists/.
 */
function deleteMap()
{
    let selectNames = document.getElementById("selectNames");
    let cName = "";
    if(selectNames.selectedIndex < 0){return;}
    cName = selectNames[selectNames.selectedIndex].value;
    if(!confirm(`Delete the saved map "${cName}"? This can't be undone.`)){return;}

    selectNames.remove(selectNames.selectedIndex);
    deleteDoc(cName);
    deleteDoc(`lists/${cName}`);
}

/**
 * "Interactive": push a popup to every player: some text and a picture, picked from the push
 * pictures, any token picture, or an image link. A preview shows what they'll see.
 */
function handleInteractive()
{
    hideButtons();
    let make = (tag, props = {}) => Object.assign(document.createElement(tag), props);
    let screen = make("div", {id: "interactiveScreen"});
    screen.appendChild(make("h3", {textContent: "Send Players a Popup"}));

    let textBox = make("div", {className: "iField"}); //A div, not a label: a label would pull clicks away from the formatting box
    textBox.appendChild(make("span", {textContent: "Text"}));
    let text = make("textarea", {id: "iText", placeholder: "What the players should read (optional)"});
    textBox.appendChild(text);
    screen.appendChild(textBox);
    richEditor(text); //Formatting toolbar

    // --- Where the picture comes from ---
    let sourceBox = make("label", {className: "iField"});
    sourceBox.appendChild(make("span", {textContent: "Picture"}));
    let source = make("select", {id: "iSource"});
    for(let [value, label] of [["none", "No picture"], ["push", "A popup picture"], ["tokens", "A token picture"], ["url", "An image link"]])
    {
        source.appendChild(make("option", {value, textContent: label}));
    }
    sourceBox.appendChild(source);
    screen.appendChild(sourceBox);

    let chosen = {url: ""}; //The picture that will be sent
    let previewBox = make("figure", {className: "iPreview"});
    let previewImg = make("img", {alt: "Preview"});
    let previewNote = make("figcaption", {textContent: "No picture"});
    previewImg.onerror = () => {previewImg.style.display = "none"; previewNote.textContent = "That picture didn't load. Check the link.";};
    previewBox.appendChild(previewImg);
    previewBox.appendChild(previewNote);
    let show = (url, note) =>
    {
        chosen.url = url ?? "";
        previewImg.style.display = chosen.url ? "" : "none";
        if(chosen.url){previewImg.src = chosen.url;}
        previewNote.textContent = note;
    };
    show("", "No picture");

    // One picker per folder, plus a link box: only the chosen one shows
    let parts = {};
    for(let kind of ["push", "tokens"])
    {
        let input = make("input", {type: "hidden"});
        let picker = makeImagePicker(`i${kind}`, kind, input, {preview: false, onPick: (key, url) => show(url, key)});
        picker.button.innerHTML = `Choose a ${kind == "push" ? "popup" : "token"} picture &#9662;`;
        let holder = make("div", {className: "iPart"});
        holder.appendChild(picker.button);
        holder.appendChild(picker.panel);
        parts[kind] = {holder, input};
        screen.appendChild(holder);
    }

    let urlHolder = make("div", {className: "iPart"});
    let urlInput = make("input", {id: "iURL", type: "url", placeholder: "https://… (a link straight to a picture)"});
    urlInput.oninput = () => {let url = urlInput.value.trim(); show(url, url ? "From the link" : "No picture");};
    urlHolder.appendChild(urlInput);
    parts["url"] = {holder: urlHolder};
    screen.appendChild(urlHolder);

    source.onchange = () =>
    {
        for(let [kind, part] of Object.entries(parts)){part.holder.style.display = kind == source.value ? "" : "none";}
        for(let picker of document.getElementsByClassName("imgPicker")){picker.classList.remove("open");}
        if(source.value == "none"){show("", "No picture");}
        else if(source.value == "url"){urlInput.oninput();}
        else
        {
            let key = parts[source.value].input.value;
            show(key ? window.top.parent.imgs[source.value]?.[key] : "", key || "Pick one above");
        }
    };
    source.onchange();

    screen.appendChild(previewBox);

    let sendButton = make("button", {innerHTML: "Send"});
    sendButton.onclick = () => handleUploadInteractive(text.value, chosen.url);
    let clearButton = make("button", {innerHTML: "Clear Popup", title: "Take the popup off everyone's screen and stop it showing again"});
    clearButton.onclick = async () => {await deleteDoc("playerChar/Vi/interactive"); clearButton.innerHTML = "Cleared"; clearButton.disabled = true;};
    screen.appendChild(addActions(sendButton, clearButton));
    submitOnEnter(screen, sendButton); //Enter in the link box sends (the text box keeps Enter for new lines)
    div.appendChild(screen);
}

/**
 * Sends the popup: every player's page shows the text and picture (playerChar/Vi/interactive).
 */
function handleUploadInteractive(text, image)
{
    if(!String(text ?? "").trim() && !image){alert("Add some text or a picture first."); return;}
    setDoc("playerChar/Vi/interactive", {"image": `${image ?? ""}`, "text": `${text ?? ""}`, "at": Date.now()}); //Players ignore it after 5 minutes
    handleDone();
}

/**
 * Builds one editable quest card: title, description, status, an Active Quest checkbox
 * and a delete icon. "empty" makes a blank one.
 */
function createQuestCard(quest)
{
    let card = document.createElement("div");
    let cardBody = document.createElement("div");
    let title = document.createElement("input");
    let text = document.createElement("textarea");
    let status = document.createElement("input");
    let active = document.createElement("input");
    let deleteBtn = document.createElement("img");
    let spacer = document.createElement("span");
    let desc = createLabel("Desc");

    if(quest != "empty")
    {
        card.id = `${window.top.parent.wholeQuests[quest]["name"]}-div`;
        title.id = `${window.top.parent.wholeQuests[quest]["name"]}-title`;
        text.id = `${window.top.parent.wholeQuests[quest]["name"]}-text`;
        status.id = `${window.top.parent.wholeQuests[quest]["name"]}-status`;
        active.id = `${window.top.parent.wholeQuests[quest]["name"]}-activeQuest`;
        deleteBtn.id = `${window.top.parent.wholeQuests[quest]["name"]}-delete`;

        title.value = window.top.parent.wholeQuests[quest]["name"];
        text.value = window.top.parent.wholeQuests[quest]["Desc"];
        status.value = window.top.parent.wholeQuests[quest]["status"];
        active.checked = window.top.parent.wholeQuests[quest]["activeQuest"];
    }

    else
    {
        card.id = `empty-div`;
        title.id = `empty-title`;
        text.id = `empty-text`;
        status.id = `empty-status`;
        active.id = `empty-activeQuest`;
        deleteBtn.id = `empty-delete`;
    }

    card.classList = "card text-parchment bg-oak-deep";
    cardBody.classList = "card-body";
    
    title.classList = "basicMargin text-parchment";
    title.style.display = "inline";
    
    text.classList = "basicMargin card-text";
    text.style.display = "inline";
    text.style.width = "30vw";
    text.style.height = "15vw";

    status.style.display = "inline";
    status.classList = "basicMargin";

    active.type = "checkbox";
    active.style.display = "inline";
    active.classList = "basicMargin";

    deleteBtn.src = "images/trashIcon.png";
    deleteBtn.onclick = handleDeleteQuest;
    deleteBtn.classList = "basicMargin";
    spacer.style.display = "block";

    desc.style.transform = "translateY(-7.5vw)";

    card.appendChild(cardBody);
    cardBody.appendChild(createLabel("Title"));
    cardBody.appendChild(title);
    cardBody.appendChild(document.createElement("div"));
    cardBody.appendChild(desc);
    cardBody.appendChild(text);
    richEditor(text); //Formatting toolbar (the quest text is still read from the textarea by its id)
    cardBody.appendChild(document.createElement("div"));
    cardBody.appendChild(createLabel("Status"));
    cardBody.appendChild(status);
    cardBody.appendChild(document.createElement("div"));
    cardBody.appendChild(createLabel("Active Quest"));
    cardBody.appendChild(active);
    cardBody.appendChild(document.createElement("div"));
    cardBody.appendChild(deleteBtn);

    return card;
}

/**
 * Removes a quest card from the editor (saved when Upload is pressed).
 */
function handleDeleteQuest()
{
    this.parentElement.parentElement.remove();
}

/**
 * Adds a blank quest card above the button row.
 */
function handleCreateQuest()
{
    placeBefore(createQuestCard("empty"), this.closest(".actionRow") ?? this); //New card goes above the button row
}

/**
 * Reads every quest card and replaces the whole quest list (playerChar/Vi/quests).
 */
function uploadQuests()
{
    let children = div.children;
    let quests = {};

    for(let child of children)
    {
        if(!child.id.includes("-div")){continue;}
        
        let quest = child.id.slice(0, child.id.indexOf("-div"));

        quests[document.getElementById(`${quest}-title`).value] = 
        {
            "Desc" : document.getElementById(`${quest}-text`).value,
            "activeQuest" : document.getElementById(`${quest}-activeQuest`).checked,
            "name" : document.getElementById(`${quest}-title`).value,
            "status" : document.getElementById(`${quest}-status`).value
        }
    }

    //The hidden placeholder keeps playerChar/Vi/quests from ever being empty
    quests[QUEST_PLACEHOLDER] = {"Desc" : "Placeholder", "activeQuest" : false, "name" : QUEST_PLACEHOLDER, "status" : "placeholder"};
    setDoc("playerChar/Vi/quests", quests);
    wait(4, handleDone); //Give the save a moment before reloading
}

/**
 * "Quests": shows every quest as an editable card with Create / Upload / Done buttons.
 */
function handleQuest()
{
    hideButtons();
    
    let buttons = ["Create", "Upload"];
    let actionButtons = [];

    for(let quest of Object.keys(window.top.parent.wholeQuests ?? {}))
    {
        if(quest == QUEST_PLACEHOLDER){continue;} //Hidden: it only keeps the quest list from being empty
        div.appendChild(createQuestCard(quest));
    }

    for(let button of buttons)
    {
        let btn = document.createElement("button");
        btn.innerHTML = button;
        btn.id = button;

        switch(button)
        {
            case "Create":
                btn.onclick = handleCreateQuest;
                break;

            case "Upload":
                btn.onclick = uploadQuests;
                break;
        }

        actionButtons.push(btn);
    }

    addActions(...actionButtons);
}

/**
 * "Generate": downloads spells.json and actions.json, the site's spell and ability lists with
 * every player's favourites merged in (to update the site's files with).
 */
function handleGenerate()
{
    hideButtons();
    removeBrokenPlayers();
    backupFavorites();
    setTimeout(handleDone, 2500); //After both downloads have started
}

/**
 * Deletes player entries that aren't real players: named "null" or "undefined" (written by
 * code that saved something before it knew who the player was, e.g. {mode: "waiting"}), or
 * with nothing in them. Real players are left alone, favourites or not.
 */
function removeBrokenPlayers()
{
    let players = window.top.parent.wholeChar ?? {};

    for(let [key, value] of Object.entries(players))
    {
        if(key == "null" || key == "undefined" || !value || typeof value != "object")
        {
            deleteDoc(`playerChar/${key}`);
            delete players[key];
        }
    }
}

/**
 * Merges every player's favourite spells and actions into copies of the site's spell and action
 * lists and downloads them as spells.json and actions.json. A favourite under a tag the list
 * doesn't have goes under Misc. Players with no favourites (or a broken entry) are skipped.
 * Only new names are added: a player's own copy of a spell or ability the site already has
 * (Mish's Unarmed Strike with her Tavern Brawler feat) never replaces the site's version.
 */
function backupFavorites()
{
    let top = window.top.parent;
    let spells = JSON.parse(JSON.stringify(top.wholeSpells ?? {}));
    let actions = JSON.parse(JSON.stringify(top.wholeActions ?? {}));
    let real = (list) => Object.entries(list && typeof list == "object" ? list : {}).filter(([name, entry]) => name != "hold" && entry && typeof entry == "object");

    for(let player of Object.values(top.wholeChar ?? {}))
    {
        let favorites = player?.["favorites"];
        if(!favorites || typeof favorites != "object"){continue;}

        for(let [level, list] of real(favorites["spells"]))
        {
            for(let [name, spell] of real(list)){if(!spells[level]?.[name]){(spells[level] ??= {})[name] = spell;}}
        }

        for(let [tag, list] of real(favorites["actions"]))
        {
            let to = actions[tag] && tag != "hold" ? tag : "Misc";
            for(let [name, action] of real(list)){if(!actions[to]?.[name]){(actions[to] ??= {})[name] = action;}}
        }
    }

    let download = (data, name) =>
    {
        let url = URL.createObjectURL(new Blob([JSON.stringify(data)], {type: "application/json"}));
        let link = Object.assign(document.createElement("a"), {href: url, download: name});
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    };

    download(spells, "spells.json");
    setTimeout(() => download(actions, "actions.json"), 600); //(Two at once can be blocked)
}

/**
 * "Token Art": three choices, each its own screen: Upload a picture (token, map, item or popup),
 * Categorize token pictures, or Delete token pictures.
 */
function handlePictures()
{
    hideButtons();
    let screen = document.createElement("div");
    screen.id = "pictureChoice";
    screen.appendChild(Object.assign(document.createElement("h3"), {textContent: "Token Art"}));

    let pick = (text, note, action) =>
    {
        let button = Object.assign(document.createElement("button"), {className: "gridButton dmChoice"});
        button.appendChild(Object.assign(document.createElement("b"), {textContent: text}));
        button.appendChild(Object.assign(document.createElement("span"), {textContent: note}));
        button.onclick = () => {screen.remove(); action();};
        return button;
    };

    let choices = document.createElement("div");
    choices.className = "dmButtons dmChoices3";
    choices.appendChild(pick("Upload", "Add a token, map, item or popup picture", handleUploadImage));
    choices.appendChild(pick("Categorize", "Sort token pictures into categories", () => handleManageTokens("categorize")));
    choices.appendChild(pick("Delete", "Remove token pictures for good", () => handleManageTokens("delete")));
    screen.appendChild(choices);
    screen.appendChild(addActions()); //Inside the screen, so it goes when a choice is picked
    div.appendChild(screen);
}

/**
 * "Upload Image": a form to choose the type (token / push / item / map), a name and a file.
 */
function handleUploadImage()
{
    // 1. Wipe out the main control grid layout buttons 
    hideButtons();

    // --- STEP 3: CHOOSE ASSET TYPE DROPDOWN (<select>) ---
    let selectLabel = document.createElement("label");
    selectLabel.innerHTML = "Select Image Type: ";
    selectLabel.style.fontWeight = "bold";
    selectLabel.style.margin = "10px";

    let assetSelect = document.createElement("select");
    assetSelect.id = "dm-asset-type-select";
    assetSelect.style.margin = "10px";
    assetSelect.style.padding = "5px";

    // Set options exactly as requested
    let choices = [
        { value: "token", display: "Token Image" },
        { value: "push", display: "Push Image" },
        { value: "item", display: "Item Image" },
        { value: "map", display: "Map Image" }
    ];

    choices.forEach(choice => {
        let option = document.createElement("option");
        option.value = choice.value;
        option.text = choice.display;
        assetSelect.appendChild(option);
    });

    // --- STEP 4: TRACKING NAME INPUT (<input type="text">) ---
    let nameLabel = document.createElement("label");
    nameLabel.innerHTML = "File Name / Label: ";
    nameLabel.style.fontWeight = "bold";
    nameLabel.style.margin = "10px";

    let assetNameInput = document.createElement("input");
    assetNameInput.type = "text";
    assetNameInput.id = "dm-asset-name-input";
    assetNameInput.placeholder = "couch (No -, it adds it for you)";
    assetNameInput.style.margin = "10px";
    assetNameInput.style.padding = "5px";

    // --- STEP 5: FILE SELECTOR (<input type="file">) ---
    let fileLabel = document.createElement("label");
    fileLabel.innerHTML = "Choose File: ";
    fileLabel.style.fontWeight = "bold";
    fileLabel.style.margin = "10px";

    let assetFileInput = document.createElement("input");
    assetFileInput.type = "file";
    assetFileInput.id = "dm-asset-file-input";
    assetFileInput.accept = "image/*"; // Handshakes with system to filter to graphics
    assetFileInput.style.margin = "10px";

    // --- CATEGORY (token pictures only): an existing one, or type a new one ---
    let categoryRow = document.createElement("div");
    categoryRow.id = "dm-category-row";

    let categoryLabel = document.createElement("label");
    categoryLabel.innerHTML = "Category: ";
    categoryLabel.style.fontWeight = "bold";
    categoryLabel.style.margin = "10px";

    let categorySelect = makeCategoryChoice("dm-category-select", "dm-category-new");
    categoryRow.appendChild(categoryLabel);
    categoryRow.appendChild(categorySelect.select);
    categoryRow.appendChild(categorySelect.newName);

    assetSelect.onchange = () => {categoryRow.style.display = assetSelect.value == "token" ? "" : "none";};

    // --- STEP 6: UPLOAD EXECUTION TRIGGER (<button>) ---
    let uploadBtn = document.createElement("button");
    uploadBtn.id = "dm-upload-btn";
    uploadBtn.innerHTML = "Upload";

    // Empty template for your upcoming Firebase Storage integration execution block
    uploadBtn.onclick = uploadImage;

    // --- STEP 7: APARTMENT STRUCTURE WRAPPER & INJECTION ---
    let formWrapper = document.createElement("div");
    formWrapper.id = "dm-upload-form-wrapper";
    formWrapper.style.padding = "20px";
    formWrapper.style.textAlign = "left";

    // Grouping structure elements cleanly with linebreaks to stack symmetrically
    formWrapper.appendChild(selectLabel);
    formWrapper.appendChild(assetSelect);
    formWrapper.appendChild(document.createElement("br"));

    formWrapper.appendChild(nameLabel);
    formWrapper.appendChild(assetNameInput);
    formWrapper.appendChild(document.createElement("br"));

    formWrapper.appendChild(fileLabel);
    formWrapper.appendChild(assetFileInput);
    formWrapper.appendChild(document.createElement("br"));

    formWrapper.appendChild(categoryRow);

    // Append the whole setup box to your global 'story' div workspace element 
    div.appendChild(formWrapper);

    // 8. Upload and Done share the tool's button row
    addActions(uploadBtn);
    submitOnEnter(formWrapper, uploadBtn); //Enter in the name boxes uploads
}

/**
 * Uploads the chosen picture: compresses it, stores it in Firebase Storage, and records
 * its link under files/<type>/<name>. Items also ask for a description.
 */
/**
 * Token Art's Categorize and Delete screens (opened from the Token Art choice). Both show one
 * category (or All) and let you click pictures to select them (click again to unselect):
 *   - "categorize": choose where they go (an existing category or "+ New category…") and press
 *     Change, which saves files/tokenCategories/<picture> = <category>
 *   - "delete": press Delete twice, which deletes each picture's image file from Firebase Storage
 *     and removes it from files/tokens and files/tokenCategories
 */
function handleManageTokens(mode = "categorize")
{
    hideButtons();
    drawTokenCategories(ALL_CATEGORIES, mode);
}

/**
 * Draws (or redraws) a Token Art screen ("categorize" or "delete"), showing `showing` in the filter.
 */
function drawTokenCategories(showing, mode = "categorize")
{
    let deleting = mode == "delete";
    document.getElementById("categoryScreen")?.remove();
    let screen = document.createElement("div");
    screen.id = "categoryScreen";
    let imgs = window.top.parent.imgs;
    let tokens = imgs["tokens"] ?? {};
    let names = Object.keys(tokens).sort((a, b) => a.localeCompare(b, undefined, {numeric: true, sensitivity: "base"}));

    let title = document.createElement("h3");
    title.textContent = deleting ? "Delete Token Art" : "Categorize Token Art";
    let help = document.createElement("p");
    help.classList = "categoryHelp";
    help.innerHTML = deleting
        ? "Click the pictures to delete, then press <b>Delete</b> twice. This removes them for good."
        : "Click pictures to select them, choose a category below and press <b>Change</b>.";

    //Top line: which category to show, how many are selected, select all / clear
    let topLine = document.createElement("div");
    topLine.classList = "categoryTopLine";
    let showLabel = createLabel("Show");
    let count = document.createElement("span");
    count.classList = "categoryCount";

    let grid = document.createElement("div");
    grid.classList = "imgPicker open categoryGrid";

    function updateCount()
    {
        let picked = grid.querySelectorAll("figure.picked").length;
        count.innerHTML = picked == 1 ? "1 selected" : `${picked} selected`;
    }

    for(let name of names)
    {
        let cell = document.createElement("figure");
        let img = document.createElement("img");
        let caption = document.createElement("figcaption");
        let category = tokenCategory(imgs, name);

        cell.dataset.key = name;
        cell.dataset.category = category;
        cell.title = `${name} (${category})`;
        img.src = tokens[name];
        img.alt = name;
        img.loading = "lazy";
        caption.innerHTML = `${name}<small>${category}</small>`;

        cell.appendChild(img);
        cell.appendChild(caption);
        cell.onclick = function () {cell.classList.toggle("picked"); updateCount();};
        grid.appendChild(cell);
    }

    let filter = makeCategoryFilter(imgs, grid, showing);
    let selectShown = makeRowButton("Select all shown", () =>
    {
        for(let cell of grid.querySelectorAll("figure")){if(cell.style.display != "none"){cell.classList.add("picked");}}
        updateCount();
    });
    let clear = makeRowButton("Clear", () => {grid.querySelectorAll("figure.picked").forEach((c) => c.classList.remove("picked")); updateCount();});

    topLine.appendChild(showLabel);
    topLine.appendChild(filter);
    topLine.appendChild(count);
    topLine.appendChild(selectShown);
    topLine.appendChild(clear);

    //Bottom line: where the selected pictures go
    let moveLine = document.createElement("div");
    moveLine.classList = "categoryTopLine";
    let moveChoice = makeCategoryChoice("cat-move-select", "cat-move-new");
    moveLine.appendChild(createLabel("Move selected to"));
    moveLine.appendChild(moveChoice.select);
    moveLine.appendChild(moveChoice.newName);

    let upload = document.createElement("button");
    upload.innerHTML = "Change";
    upload.onclick = function ()
    {
        let picked = Array.from(grid.querySelectorAll("figure.picked"));
        if(picked.length == 0){alert("Select some pictures first."); return;}

        let category = readCategoryChoice("cat-move-select", "cat-move-new");
        if(category == null){return;}

        imgs["tokenCategories"] = imgs["tokenCategories"] ?? {};
        for(let cell of picked)
        {
            setDoc(`files/tokenCategories/${cell.dataset.key}`, category);
            imgs["tokenCategories"][cell.dataset.key] = category; //Show it straight away
        }

        drawTokenCategories(filter.value, mode); //Redraw so new categories show in the dropdowns
    };

    //Delete: the first click arms it ("Click again to delete 3"), a second click within
    //4 seconds deletes. Selecting or unselecting a picture disarms it.
    let deleteBtn = document.createElement("button");
    deleteBtn.innerHTML = "Delete";
    deleteBtn.classList.add("deleteBtn");
    let armedTimer = null;

    function disarm()
    {
        clearTimeout(armedTimer);
        armedTimer = null;
        deleteBtn.classList.remove("armed");
        deleteBtn.innerHTML = "Delete";
    }

    grid.addEventListener("click", disarm);
    topLine.addEventListener("click", (e) => {if(e.target.tagName == "BUTTON"){disarm();}}); //Select all shown / Clear

    deleteBtn.onclick = async function ()
    {
        let names = Array.from(grid.querySelectorAll("figure.picked")).map((c) => c.dataset.key).filter((n) => n != PROTECTED_TOKEN);

        if(names.length == 0)
        {
            deleteBtn.innerHTML = grid.querySelector(`figure.picked[data-key="${PROTECTED_TOKEN}"]`) ? `${PROTECTED_TOKEN} can't be deleted` : "Select pictures first";
            clearTimeout(armedTimer);
            armedTimer = setTimeout(disarm, 2500);
            return;
        }

        if(!deleteBtn.classList.contains("armed"))
        {
            let inUse = tokensUsingPictures(names);
            deleteBtn.classList.add("armed");
            deleteBtn.innerHTML = `Click again to delete ${names.length}` + (inUse > 0 ? ` (${inUse} in use)` : "");
            clearTimeout(armedTimer);
            armedTimer = setTimeout(disarm, 4000);
            return;
        }

        disarm();
        deleteBtn.disabled = true;
        deleteBtn.innerHTML = "Deleting…";
        let failed = await deleteTokenPictures(names);
        deleteBtn.disabled = false;

        if(failed.length > 0){alert(`Couldn't delete: ${failed.join(", ")}. Check the console for details.`);}
        drawTokenCategories(filter.value, mode);
    };

    screen.appendChild(title);
    screen.appendChild(help);
    screen.appendChild(topLine);
    screen.appendChild(grid);
    if(!deleting){screen.appendChild(moveLine);}
    div.appendChild(screen);
    filter.onchange();
    updateCount();
    screen.appendChild(addActions(deleting ? deleteBtn : upload)); //Inside the screen so a redraw replaces them
    if(!deleting){submitOnEnter(screen, upload);} //Enter in the new category box = Change (never a delete)
}

/** Names a saved map can't use: they're the campaign's own sections (or shared ones). */
const RESERVED_MAP_NAMES = ["files", "logins", "campaignList", "activeCampaign", "campaigns", "players", "playerChar",
    "currentMap", "currentTO", "preset", "templates", "lists", "display", "bubbles", "rulers", "customImages"];

/* ------------------------------------------------------------------------------------ *
 *  Campaigns                                                                           *
 * ------------------------------------------------------------------------------------ */

let campaignListData = {};   //campaignList: id -> {name}
let loginsData = {};         //logins: Login -> true, "disabled" (can't sign in) or "deleted" (blocked and hidden)
let openLoginPanel = null;   //{name, kind} of the Password/Delete panel open on the Campaigns screen
let livePlayers = {};        //campaigns/<live>/players: Login -> character

watch("campaignList", (snapshot) =>
{
    campaignListData = snapshot.val() ?? {};
    refreshCampaignScreen();
    let deskLine = document.getElementById("dmCampaign"); //The desk's heading names the campaign that's running
    if(deskLine && campaign){deskLine.textContent = `Campaign: ${campaignName(campaign)}`;}
});
watch("logins", (snapshot) => {loginsData = snapshot.val() ?? {}; refreshCampaignScreen();});
watch(`campaigns/${campaign}/players`, (snapshot) => {livePlayers = snapshot.val() ?? {}; refreshCampaignScreen();});
let liveOwned = {};          //campaigns/<live>/characters: Login -> {character: true}, every character each login has here (backups too)
watch(`campaigns/${campaign}/characters`, (snapshot) => {liveOwned = snapshot.val() ?? {}; refreshCampaignScreen();});

/** A campaign's display name. */
function campaignName(id)
{
    return campaignListData[id]?.["name"] ?? id;
}

/**
 * Redraws the Campaigns screen if it's open, unless you're typing in it.
 */
function refreshCampaignScreen()
{
    let screen = document.getElementById("campaignScreen");
    if(!screen){return;}
    let typing = screen.contains(document.activeElement) && ["INPUT", "SELECT"].includes(document.activeElement.tagName);
    if(!typing){drawCampaigns();}
}

/**
 * "Campaigns": switch which campaign is live (everyone's pages follow), create a new
 * campaign, manage who plays which character in the live campaign, and create logins.
 */
function handleCampaigns()
{
    hideButtons();
    drawCampaigns();
    syncFirebaseLogins();
}

let firebaseDisabled = {}; //Login -> true when its Firebase account is switched off

/**
 * Asks the logins Worker for every account in Firebase, adds any the site's list is missing
 * (older logins made before the list existed) and notes which are switched off in Firebase.
 */
async function syncFirebaseLogins()
{
    let data;
    try{data = await accountWorker("list", {});}
    catch(error){console.warn("Couldn't list the Firebase logins:", error?.code ?? error); return;}

    firebaseDisabled = {};
    for(let account of data.logins ?? [])
    {
        let name = toTitleCase(account.name);
        if(name == DM_LOGIN){continue;}
        if(account.disabled){firebaseDisabled[name] = true;}
        if(loginsData[name] === undefined){await setDoc(`logins/${name}`, account.disabled ? "disabled" : true);}
    }

    refreshCampaignScreen();
}

/** The stat block relay (statblock-worker.js on Cloudflare Workers): loads WorldAnvil blocks by link. Put your Worker's address here. */
const STATBLOCK_RELAY = "https://statblock.vitheaxolotl.workers.dev";
const OPEN5E = "https://api.open5e.com/v2/creatures/";

/**
 * "Paste Stat Block": paste a monster's stat block (from WorldAnvil etc.), sort it, check the
 * preview, then save it. Saving makes a Preset Token (generic ally picture, the monster's name,
 * HP and AC, with the whole stat block stored on it so the Sheet tab shows it when you control
 * the token) and a favourites folder named after the monster with its spells and abilities.
 */
function handlePasteStatBlock()
{
    hideButtons();
    let parsed = null;

    let screen = document.createElement("div");
    screen.id = "statPasteScreen";

    // --- Load a WorldAnvil block or a D&D Wiki creature by link (through the Workers) ---
    let linkSection = campaignSection("Load from a WorldAnvil or D&D Wiki link");
    let linkLine = document.createElement("div");
    linkLine.classList = "campaignLine";
    let linkInput = document.createElement("input");
    linkInput.placeholder = "https://www.worldanvil.com/block/1191121 or https://www.dandwiki.com/wiki/Watcher_(5e_Creature)";
    linkInput.id = "statLinkInput";
    let linkBtn = makeRowButton("Load");
    linkLine.appendChild(linkInput);
    linkLine.appendChild(linkBtn);
    linkSection.appendChild(linkLine);
    let linkStatus = campaignStatus(linkSection);
    screen.appendChild(linkSection);

    // --- One search: Open5e (the standard 5e monsters) and D&D Wiki (homebrew, through the stat block Worker) ---
    let searchSection = campaignSection("Search Open5e and D&D Wiki");
    let searchLine = document.createElement("div");
    searchLine.classList = "campaignLine";
    let searchInput = document.createElement("input");
    searchInput.placeholder = "e.g. owlbear or watcher";
    searchInput.id = "statSearchInput";
    let searchBtn = makeRowButton("Search");
    searchLine.appendChild(searchInput);
    searchLine.appendChild(searchBtn);
    searchSection.appendChild(searchLine);
    let results = document.createElement("div");
    results.id = "statSearchResults";
    searchSection.appendChild(results);
    let searchStatus = campaignStatus(searchSection);
    screen.appendChild(searchSection);

    let section = campaignSection("Or paste a stat block");
    let box = document.createElement("textarea");
    box.id = "statPasteBox";
    box.placeholder = "Paste the whole stat block here, starting from the name…";
    section.appendChild(box);

    let line = document.createElement("div");
    line.classList = "campaignLine";
    let sortBtn = makeRowButton("Sort it");
    let saveBtn = makeRowButton("Save");
    saveBtn.disabled = true;
    line.appendChild(sortBtn);
    line.appendChild(saveBtn);
    section.appendChild(line);
    let topStatus = campaignStatus(section);
    screen.appendChild(section);

    let preview = document.createElement("div");
    submitOnEnter(preview, () => saveBtn); //Enter in the stat block form saves it
    preview.id = "statPastePreview";
    preview.classList = "bg-stone objectBorder";
    preview.style.display = "none";
    screen.appendChild(preview);

    //A second Save (and the same status line) under the form, so a long monster doesn't mean scrolling back up
    let bottomLine = document.createElement("div");
    bottomLine.classList = "campaignLine statBottomSave";
    bottomLine.style.display = "none";
    let bottomSave = makeRowButton("Save", () => saveBtn.click());
    bottomLine.appendChild(bottomSave);
    let bottomStatus = document.createElement("p");
    bottomStatus.classList = "campaignStatus";
    let bottomHolder = document.createElement("div");
    bottomHolder.appendChild(bottomLine);
    bottomHolder.appendChild(bottomStatus);
    screen.appendChild(bottomHolder);

    let status = (text, isError) =>
    {
        topStatus(text, isError);
        bottomStatus.innerHTML = text;
        bottomStatus.classList.toggle("error", !!isError);
    };

    //Both Save buttons are on or off together, and the bottom one only shows with the form
    let setSave = (disabled) =>
    {
        saveBtn.disabled = disabled;
        bottomSave.disabled = disabled;
        bottomLine.style.display = preview.style.display == "none" ? "none" : "";
        if(preview.style.display == "none"){bottomStatus.innerHTML = "";}
    };
    div.appendChild(screen);
    addDone(); //Done at the bottom goes back to the DM buttons, like every other tool

    box.oninput = () => {setSave(true);}; //Changed text needs sorting again

    sortBtn.onclick = () =>
    {
        parsed = parseStatBlock(box.value);
        setSave(true);

        if(!parsed.name || (!parsed.hp && !parsed.ac))
        {
            preview.style.display = "none";
            setSave(true);
            status("Couldn't find a name, HP or AC. Paste the whole stat block, starting from the name.", true);
            return;
        }

        drawStatPreview(preview, parsed);
        setSave(false);
        status("Sorted. Check the details below, then save.");
    };

    saveBtn.onclick = async () =>
    {
        if(!parsed){return;}
        parsed = readStatForm(preview, parsed); //Whatever was changed in the form
        if(!parsed.name){status("It needs a name.", true); return;}
        setSave(true);
        status("Saving…");

        try
        {
            //The monster's own picture (from WorldAnvil / Open5e / D&D Wiki) if there is one and it's ticked,
            //else the picture chosen under Token (the generic ally to start with)
            let picture = document.getElementById("statPictureKey")?.value || allyTokenKey(window.top.parent.imgs?.["tokens"]);
            let pictureNote = "";
            if(parsed.image && document.getElementById("statUsePicture")?.checked)
            {
                try
                {
                    let saved = await saveMonsterPicture(parsed);
                    picture = saved.key;
                    pictureNote = saved.uploaded ? `Its picture was saved as the token picture <b>${saved.key}</b>.` : `It uses the token picture <b>${saved.key}</b> you already had.`;
                }
                catch(error)
                {
                    console.error(error);
                    pictureNote = `Couldn't get its picture (${error.message}), so it uses <b>${picture}</b>.`;
                }
            }

            //A template for its picture: every token put on the map with that picture gets a copy
            let templates = window.top.parent.wholeTemplates ?? {};
            let tKey = templateKey(picture);
            let taken = templates[tKey];
            if(taken && taken.statBlock?.name != parsed.name)
            {
                status(`The picture <b>${picture}</b> already has the template <b>${taken.stats?.name ?? tKey}</b>. Pick another picture under Token (or delete that template), then save again.`, true);
                setSave(false);
                return;
            }
            let stats = statBlockToSheet(parsed);
            let template = JSON.parse(JSON.stringify({picture, stats, statBlock: parsed})); //(no undefined values: the database refuses them)
            await setDoc(`templates/${tKey}`, template);
            templates[tKey] = template;

            //And a Preset Token, so it can be put on the map from Preset Tokens. It has no sheet of
            //its own (the template gives it one when it's placed), so moveMonsterPresets leaves it be.
            //Importing the same monster again updates its preset instead of adding another.
            let token = statBlockToPreset(parsed, picture);
            delete token.statBlock;
            delete token.stats;
            token.border = document.getElementById("statBorder")?.value || "red";
            let presets = window.top.parent.wholePre ?? {};
            let id = Object.keys(presets).find((k) => presets[k]?.name == picture && presets[k]?.title == token.title);
            if(!id)
            {
                let base = camelKey(parsed.name, "monster");
                id = base;
                for(let n = 1; presets[id] != undefined; n++){id = `${base}${n}`;}
            }
            token.id = id;
            await setDoc(`preset/${id}`, token);
            presets[id] = token;
            let folder = await saveMonsterFolder(parsed);

            let notes = [`Saved <b>${parsed.name}</b> as a template for the picture <b>${picture}</b> (HP ${stats.maxHp}, AC ${stats.AC}), and to Preset Tokens as <b>${id}</b>. Every token you put on the map with that picture gets its sheet.`];
            if(pictureNote){notes.push(pictureNote);}
            notes.push(`Folder <b>${parsed.name}</b> ${folder.created ? "created" : "updated"}: ${folder.spells} spell${folder.spells == 1 ? "" : "s"}, ${folder.abilities} abilit${folder.abilities == 1 ? "y" : "ies"}.`);
            if(folder.missing.length > 0){notes.push(`Not in the spell list or on Open5e, so left out: ${folder.missing.join(", ")}.`);}
            notes.push("Going back to the DM buttons…");
            status(notes.join(" "));
            wait(5, handleDone); //Time to read the notes above, then back to the start
        }

        catch(error)
        {
            console.error(error);
            status(`Couldn't save: ${error.message}`, true);
            setSave(false);
        }
    };

    //Shows a sorted monster (from any of the three ways in) and lets it be saved
    let show = (monster, note) =>
    {
        parsed = monster;
        drawStatPreview(preview, parsed);
        setSave(false);
        status(note);
        preview.scrollIntoView({behavior: "smooth", block: "start"});
    };

    let loadLink = async () =>
    {
        let wikiPage = dandwikiPageFromLink(linkInput.value);
        if(wikiPage){return loadWiki(wikiPage, linkBtn, linkStatus);}
        let id = blockIdFromLink(linkInput.value);
        if(!id){linkStatus("That doesn't look like a WorldAnvil block link (…/block/1234567) or a D&D Wiki page (dandwiki.com/wiki/…).", true); return;}
        if(STATBLOCK_RELAY.includes("YOUR-NAME")){linkStatus("Set STATBLOCK_RELAY (just above the Paste Stat Block code in src/dmSite.js) to your Worker's address first.", true); return;}

        linkBtn.disabled = true;
        linkStatus("Loading…");

        try
        {
            let response = await fetch(`${STATBLOCK_RELAY}?id=${id}`);
            let data = await response.json().catch(() => ({}));
            if(!response.ok || !data.text){throw new Error(data.error ?? `The relay answered ${response.status}.`);}

            box.value = data.text;
            let monster = parseStatBlock(data.text);
            monster.image = data.image ?? null; //A picture the block's author uploaded, if any
            if(!monster.name || (!monster.hp && !monster.ac)){linkStatus("Loaded, but couldn't sort it. The text is in the paste box below: check it and click Sort it.", true); return;}
            linkStatus(`Loaded block ${id}.`);
            show(monster, "Sorted. Check the details below, then save.");
        }

        catch(error)
        {
            console.error(error);
            linkStatus(`Couldn't load it: ${error.message}`, true);
        }

        finally{linkBtn.disabled = false;}
    };

    //A D&D Wiki creature page, read from the page the wiki shows (it works out HP, saves and skills itself)
    //(from a link, or a search result: `button` is turned off while it loads, `say` shows how it went)
    let loadWiki = async (page, button, say) =>
    {
        button.disabled = true;
        say("Loading from D&D Wiki…");

        try
        {
            let response = await fetch(`${STATBLOCK_RELAY}/dandwiki?page=${encodeURIComponent(page)}`);
            let data = await response.json().catch(() => ({}));
            if(!response.ok || !data.html){throw new Error(data.error ?? `The stat block Worker answered ${response.status}.`);}

            let doc = new DOMParser().parseFromString(data.html, "text/html");
            let monster = dandwikiToParsed(doc, data.title ?? page);
            if(!monster.name || (!monster.hp && !monster.ac)){say("Loaded, but that page doesn't have a creature stat block on it.", true); return;}
            //Its picture comes through the same Worker, which only fetches pictures shown on that page
            if(monster.image){monster.imageRelay = `${STATBLOCK_RELAY}/dandwiki?page=${encodeURIComponent(page)}&image=${encodeURIComponent(monster.image)}`;}
            say(`Loaded ${data.title ?? page} from D&D Wiki.`);
            show(monster, "Sorted. Check the details below, then save.");
        }

        catch(error)
        {
            console.error(error);
            say(`Couldn't load it: ${error.message}`, true);
        }

        finally{button.disabled = false;}
    };

    //Both sites at once; each group of results shows as soon as all are in. One site failing
    //still shows the other's results, with a note.
    let search = async () =>
    {
        let term = searchInput.value.trim();
        results.innerHTML = "";
        if(term.length < 2){searchStatus("Type at least 2 letters.", true); return;}

        searchBtn.disabled = true;
        searchStatus("Searching Open5e and D&D Wiki…");

        let fromOpen5e = fetch(`${OPEN5E}?name__icontains=${encodeURIComponent(term)}&limit=25&fields=key,name,challenge_rating,document`).then(async (response) =>
        {
            if(!response.ok){throw new Error(`Open5e answered ${response.status}.`);}
            return (await response.json())?.results ?? [];
        });
        let fromWiki = fetch(`${STATBLOCK_RELAY}/dandwiki/search?q=${encodeURIComponent(term)}`).then(async (response) =>
        {
            let data = await response.json().catch(() => ({}));
            if(!response.ok || !Array.isArray(data.results)){throw new Error(data.error ?? `The stat block Worker answered ${response.status}.`);}
            return data.results;
        });
        let [open5e, wiki] = await Promise.allSettled([fromOpen5e, fromWiki]);

        //A heading and its buttons, for one site
        let group = (heading, list, label, load) =>
        {
            if(list.length == 0){return;}
            results.appendChild(Object.assign(document.createElement("p"), {className: "statResultHeading", textContent: heading}));
            let row = document.createElement("div");
            row.classList = "statResultList";
            for(let c of list)
            {
                let button = makeRowButton("", () => load(c, button));
                button.textContent = label(c);
                button.classList.add("statResult");
                row.appendChild(button);
            }
            results.appendChild(row);
        };

        let crText = (cr) => cr == 0.125 ? "1/8" : cr == 0.25 ? "1/4" : cr == 0.5 ? "1/2" : cr;
        let o = open5e.status == "fulfilled" ? open5e.value : [];
        let w = wiki.status == "fulfilled" ? wiki.value : [];
        group(`Open5e (standard 5e): ${o.length}${o.length == 25 ? " (the first 25)" : ""}`, o, (c) =>
        {
            let source = c.document?.display_name ?? c.document?.name ?? "";
            return `${c.name} · CR ${crText(c.challenge_rating) ?? "?"}${source ? ` · ${source}` : ""}`;
        }, (c, button) => loadCreature(c.key, button));
        group(`D&D Wiki (homebrew): ${w.length}${w.length == 30 ? " (the first 30)" : ""}`, w, (c) => c.name, (c, button) => loadWiki(c.page, button, searchStatus));

        let notes = [];
        if(open5e.status == "rejected"){console.error(open5e.reason); notes.push(`Couldn't search Open5e: ${open5e.reason?.message ?? open5e.reason}`);}
        if(wiki.status == "rejected"){console.error(wiki.reason); notes.push(`Couldn't search D&D Wiki: ${wiki.reason?.message ?? wiki.reason}`);}
        let count = o.length + w.length;
        let summary = count == 0 ? (notes.length == 2 ? "" : "Nothing found.") : `${count} found${o.length == 25 || w.length == 30 ? " (add more letters to narrow it)" : ""}. Click one to load it.`;
        searchStatus([summary, ...notes].filter(Boolean).join(" "), notes.length > 0 && count == 0);
        searchBtn.disabled = false;
    };

    let loadCreature = async (key, button) =>
    {
        button.disabled = true;
        searchStatus("Loading…");

        try
        {
            let response = await fetch(`${OPEN5E}${encodeURIComponent(key)}/`);
            if(!response.ok){throw new Error(`Open5e answered ${response.status}.`);}
            let monster = open5eToParsed(await response.json());
            box.value = "";
            searchStatus(`Loaded ${monster.name}${monster.source ? ` from ${monster.source}` : ""}.`);
            show(monster, "Loaded from Open5e. Check the details below, then save.");
        }

        catch(error)
        {
            console.error(error);
            searchStatus(`Couldn't load it: ${error.message}`, true);
        }

        finally{button.disabled = false;}
    };

    linkBtn.onclick = loadLink;
    linkInput.onkeydown = (e) => {if(e.key == "Enter"){loadLink();}};
    searchBtn.onclick = search;
    searchInput.onkeydown = (e) => {if(e.key == "Enter"){search();}};
}

/**
 * Saves a monster's picture (WorldAnvil / Open5e, fetched through the Worker since a page can't
 * download pictures from another site) as a token picture, the same way Upload Image does:
 * shrunk to 73px, stored at images/map/tokens/<name>-, listed in files/tokens and filed under the
 * Monsters category (or an existing one like it). A picture with that name already there is reused.
 * Resolves {key, uploaded}.
 */
async function saveMonsterPicture(parsed)
{
    let imgs = window.top.parent.imgs ?? {};
    let key = `${camelKey(parsed.name, "monster")}-`;
    if(imgs["tokens"]?.[key]){return {key, uploaded: false};}

    let response = await fetch(parsed.imageRelay ?? `${STATBLOCK_RELAY}/image?url=${encodeURIComponent(parsed.image)}`);
    if(!response.ok)
    {
        let data = await response.json().catch(() => ({}));
        throw new Error(data.error ?? `the Worker answered ${response.status}`);
    }

    let blob = await response.blob();
    let file = new File([blob], `${key}.${(blob.type.split("/")[1] ?? "png").replace("jpeg", "jpg")}`, {type: blob.type || "image/png"});
    let small = await imageCompression(file, {maxSizeMB: 0.4, maxWidthOrHeight: 73, useWebWorker: true}); //Same as Upload Image's tokens
    let snapshot = await uploadBytes(sRef(storage, `images/map/tokens/${key}`), small);
    let url = await getDownloadURL(snapshot.ref);

    let category = tokenCategoryList(imgs).find((c) => /monster|enem|creature|foe/i.test(c)) ?? "Monsters";
    await setDoc(`files/tokens/${key}`, url);
    await setDoc(`files/tokenCategories/${key}`, category);
    (imgs["tokens"] ??= {})[key] = url; //Usable straight away
    (imgs["tokenCategories"] ??= {})[key] = category;
    return {key, uploaded: true};
}

/** "Arcane Guardian" -> "arcaneGuardian" (fallback if the name has no letters or numbers). */
function camelKey(text, fallback)
{
    let words = String(text).replace(/[^A-Za-z0-9 ]/g, " ").trim().split(/\s+/).filter(Boolean);
    return words.map((w, k) => k == 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()).join("") || fallback;
}

/**
 * Puts the monster's spells and abilities in the DM's favourites folder named after it,
 * making the folder if there isn't one. Spells are copied from the site's spell list;
 * abilities are filed under the monster's name. New favourites are kept out of the DM's
 * main folder, so they only show in the monster's folder.
 * Returns {created, spells, abilities, missing}.
 */
async function saveMonsterFolder(parsed)
{
    let base = `playerChar/${DM_LOGIN}/favorites`;
    let favorites = window.top.parent.wholeChar?.[DM_LOGIN]?.["favorites"] ?? {};
    let folders = favorites["folders"] ?? {};
    let id = Object.keys(folders).find((key) => String(folders[key]?.["name"] ?? "").trim().toLowerCase() == parsed.name.trim().toLowerCase());
    let created = id === undefined;

    if(created)
    {
        let key = camelKey(parsed.name, "folder");
        id = key;
        for(let n = 2; folders[id]; n++){id = key + n;}
    }

    let wanted = favoritesFromStatBlock(parsed, window.top.parent.wholeSpells);

    //Spells not in the list yet: look them up on Open5e through the Worker (it adds them), then try again
    if(wanted.missing.length > 0)
    {
        await Promise.all(wanted.missing.map((name) => findSpell(name.replace(/\s*\(.*?\)/g, ""), window.top.parent.wholeSpells)));
        wanted = favoritesFromStatBlock(parsed, window.top.parent.wholeSpells);
    }
    let saves = [setDoc(`${base}/folders/${id}/name`, parsed.name)];

    for(let s of wanted.spells)
    {
        if(!favorites["spells"]?.[s.level]?.[s.name])
        {
            saves.push(setDoc(`${base}/spells/${s.level}/${s.name}`, s.spell));
            saves.push(setDoc(`${base}/notInMain/spells/${s.level}/${s.name}`, true));
        }
        saves.push(setDoc(`${base}/folders/${id}/spells/${s.level}/${s.name}`, true));
    }

    for(let a of wanted.abilities)
    {
        if(!favorites["actions"]?.[a.tag]?.[a.name])
        {
            saves.push(setDoc(`${base}/actions/${a.tag}/${a.name}`, {description: a.description, level: a.tag, name: a.name}));
            saves.push(setDoc(`${base}/notInMain/actions/${a.tag}/${a.name}`, true));
        }
        saves.push(setDoc(`${base}/folders/${id}/actions/${a.tag}/${a.name}`, true));
    }

    await Promise.all(saves);
    return {created, spells: wanted.spells.length, abilities: wanted.abilities.length, missing: wanted.missing};
}

/**
 * Fills the preview panel with what was found, as a form: every field can be changed before
 * saving (readStatForm reads it back). Text only: nothing pasted is run as HTML. Traits,
 * actions and so on are one row each (name + text) with + Add / ✕ to add or remove one.
 */
function drawStatPreview(panel, p)
{
    panel.innerHTML = "";
    panel.style.display = "block";
    panel.classList.add("statForm");
    let make = (tag, props = {}) => Object.assign(document.createElement(tag), props);

    let title = make("h4");
    title.textContent = `${p.name}${p.cr ? ` (CR ${p.cr})` : ""}`;
    panel.appendChild(title);

    // --- The token: a preview, then its picture and border. The picture it found (if any) is
    // ticked to start with; picking another picture unticks it. The border starts red.
    let imgs = window.top.parent.imgs ?? {};
    let tokenBox = make("div", {className: "statToken"});
    let tokenRow = make("div", {className: "statTokenRow"});
    let look = make("div", {className: "statTokenLook"});
    let pic = make("img", {className: "statTokenPic", alt: p.name});
    let ring = make("img", {className: "statTokenRing", alt: ""});
    look.appendChild(pic);
    look.appendChild(ring);
    tokenRow.appendChild(look);
    let choices = make("div", {className: "statTokenChoices"});
    tokenRow.appendChild(choices);
    tokenBox.appendChild(tokenRow);

    let pictureKey = make("input", {type: "hidden", id: "statPictureKey"});
    let borderKey = make("input", {type: "hidden", id: "statBorder"});
    tokenBox.appendChild(pictureKey);
    tokenBox.appendChild(borderKey);

    let found = null; //The "use the picture it found" tick box
    let ready = false;
    let showPicture = () => {pic.src = found?.checked ? p.image : (imgs["tokens"]?.[pictureKey.value] ?? "");};

    if(p.image)
    {
        let line = make("label", {className: "statFound"});
        found = make("input", {type: "checkbox", id: "statUsePicture", checked: true});
        found.onchange = showPicture;
        line.appendChild(found);
        line.appendChild(document.createTextNode(" Use the picture it found"));
        choices.appendChild(line);
        let test = new Image(); //A link that doesn't load: drop the offer and use a picture of yours
        test.onerror = () => {line.remove(); found.checked = false; found = null; showPicture();};
        test.src = p.image;
    }

    let pickLine = (label, picker) =>
    {
        let line = make("div", {className: "statPickLine"});
        line.appendChild(make("span", {textContent: label}));
        line.appendChild(picker.button);
        choices.appendChild(line);
        tokenBox.appendChild(picker.panel);
    };

    let picturePicker = makeImagePicker("statPicture", "tokens", pictureKey, {preview: false, onPick: () =>
    {
        if(ready && found){found.checked = false;} //Picking one of yours means using it
        showPicture();
    }});
    let borderPicker = makeImagePicker("statBorder", "borders", borderKey, {preview: false, onPick: (key, url) => {ring.src = url ?? "";}});
    pickLine("Picture:", picturePicker);
    pickLine("Border:", borderPicker);

    picturePicker.setValue(allyTokenKey(imgs["tokens"]));
    borderPicker.setValue(imgs["borders"]?.["red"] ? "red" : "invisible");
    ready = true;
    showPicture();
    panel.appendChild(tokenBox);

    // --- Simple fields: label + box ---
    let grid = make("div", {className: "statGrid"});
    let field = (key, label, value, wide) =>
    {
        let row = make("label", {className: `statField${wide ? " statWide" : ""}`});
        row.appendChild(make("span", {textContent: label}));
        let input = make("input", {value: value ?? ""});
        input.dataset.key = key;
        row.appendChild(input);
        grid.appendChild(row);
    };

    field("name", "Name", p.name);
    field("cr", "Challenge Rating", p.cr);
    field("size", "Size", p.size);
    field("type", "Type", p.type);
    field("alignment", "Alignment", p.alignment);
    field("ac", "Armor Class", p.ac);
    field("acNote", "Armor (e.g. natural armor)", p.acNote);
    field("hp", "Hit Points", p.hp);
    field("hitDice", "Hit Dice", p.hitDice);
    field("speed", "Speed", p.speed);
    field("proficiency", "Proficiency Bonus", p.proficiency);
    field("savingThrows", "Saving Throws", p.savingThrows);
    field("skills", "Skills", p.skills);
    field("damageVulnerabilities", "Damage Vulnerabilities", p.damageVulnerabilities);
    field("damageResistances", "Damage Resistances", p.damageResistances);
    field("damageImmunities", "Damage Immunities", p.damageImmunities);
    field("conditionImmunities", "Condition Immunities", p.conditionImmunities);
    field("senses", "Senses", p.senses);
    field("languages", "Languages", p.languages);
    field("environments", "Environments (comma separated)", (p.environments ?? []).join(", "));
    panel.appendChild(grid);

    // --- Ability scores: six number boxes (modifiers are worked out on save) ---
    let scores = make("div", {className: "statScores"});
    for(let ability of ["Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"])
    {
        let cell = make("label", {className: "statField"});
        cell.appendChild(make("span", {textContent: ability.slice(0, 3).toUpperCase()}));
        let input = make("input", {type: "number", min: 1, max: 30, value: p.abilities?.[ability]?.score ?? ""});
        input.dataset.ability = ability;
        cell.appendChild(input);
        scores.appendChild(cell);
    }
    panel.appendChild(scores);

    // --- Spellcasting: one line per frequency ---
    let spellBox = make("label", {className: "statField statWide"});
    spellBox.appendChild(make("span", {textContent: "Spells (one line each, like \"At will: mage hand, light\" or \"1/day: fireball\")"}));
    let spells = make("textarea", {className: "statSpells", value: (p.spellcasting ?? []).map((s) => `${s.frequency}: ${s.spells.join(", ")}`).join("\n")});
    spellBox.appendChild(spells);
    panel.appendChild(spellBox);

    // --- Lists of name + text: traits, actions... ---
    for(let [key, label] of [["traits", "Traits"], ["actions", "Actions"], ["bonusActions", "Bonus Actions"], ["reactions", "Reactions"], ["legendaryActions", "Legendary Actions"], ["lairActions", "Lair Actions"]])
    {
        let section = make("div", {className: "statList"});
        section.dataset.key = key;
        section.appendChild(make("h5", {textContent: label}));
        let rows = make("div");
        section.appendChild(rows);

        let addRow = (entry) =>
        {
            let row = make("div", {className: "statEntry"});
            let name = make("input", {className: "statEntryName", placeholder: "Name", value: entry?.name ?? ""});
            let text = make("textarea", {className: "statEntryText", placeholder: "What it does", value: entry?.description ?? ""});
            let remove = make("button", {className: "gridButton statRemove", textContent: "✕", title: `Remove this from ${label}`});
            remove.onclick = () => row.remove();
            row.appendChild(name);
            row.appendChild(remove);
            row.appendChild(text);
            richEditor(text); //Formatting toolbar
            rows.appendChild(row);
        };

        for(let entry of p[key] ?? []){addRow(entry);}
        let add = make("button", {className: "gridButton statAdd", textContent: `+ Add to ${label}`});
        add.onclick = () => addRow(null);
        section.appendChild(add);
        panel.appendChild(section);
    }

    // --- Lore ---
    let loreBox = make("div", {className: "statField statWide"}); //A div, not a label: a label would pull clicks away from the formatting box
    loreBox.appendChild(make("span", {textContent: "Lore"}));
    let lore = make("textarea", {className: "statLore", value: p.description ?? ""});
    loreBox.appendChild(lore);
    richEditor(lore); //Formatting toolbar
    panel.appendChild(loreBox);

    if(p.source){panel.appendChild(make("p", {className: "statNote", textContent: `Source: ${p.source}`}));}
    if(p.unsorted?.length){panel.appendChild(make("p", {className: "statNote", textContent: `Couldn't place (add these above if they matter): ${p.unsorted.join(" | ")}`}));}

    //Typing in the name keeps the heading in step
    let nameBox = grid.querySelector('input[data-key="name"]');
    let crBox = grid.querySelector('input[data-key="cr"]');
    let retitle = () => {title.textContent = `${nameBox.value.trim() || "(no name)"}${crBox.value.trim() ? ` (CR ${crBox.value.trim()})` : ""}`;};
    nameBox.oninput = retitle;
    crBox.oninput = retitle;
}

/**
 * Reads the preview form back into a monster (the same shape parseStatBlock gives), keeping
 * anything the form doesn't show (its picture, source).
 */
function readStatForm(panel, original)
{
    let out = {...original, abilities: {}, spellcasting: [], unsorted: []};

    for(let input of panel.querySelectorAll(".statGrid input[data-key]"))
    {
        let value = input.value.replace(/\s+/g, " ").trim();
        if(input.dataset.key == "environments"){out.environments = value ? value.split(",").map((e) => e.trim()).filter(Boolean) : [];}
        else{out[input.dataset.key] = value;}
    }

    for(let input of panel.querySelectorAll(".statScores input[data-ability]"))
    {
        let score = parseInt(input.value);
        if(!Number.isFinite(score)){continue;}
        let mod = Math.floor((score - 10) / 2);
        out.abilities[input.dataset.ability] = {score, mod: (mod >= 0 ? "+" : "") + mod};
    }

    for(let line of panel.querySelector(".statSpells").value.split("\n"))
    {
        let match = line.match(/^\s*([^:]+):\s*(.+)$/);
        if(!match){continue;}
        let spells = match[2].split(",").map((s) => s.trim()).filter(Boolean);
        if(spells.length){out.spellcasting.push({frequency: match[1].trim(), spells});}
    }

    for(let section of panel.querySelectorAll(".statList"))
    {
        out[section.dataset.key] = [...section.querySelectorAll(".statEntry")].map((row) => ({
            name: row.querySelector(".statEntryName").value.trim(),
            description: row.querySelector(".statEntryText").value.trim(),
        })).filter((entry) => entry.name || entry.description).map((entry) => ({name: entry.name || "Unnamed", description: entry.description}));
    }

    out.description = panel.querySelector(".statLore").value.trim();
    return out;
}

/**
 * A titled section for the Campaigns screen.
 */
function campaignSection(title)
{
    let section = document.createElement("div");
    section.classList = "campaignSection bg-stone objectBorder";
    let heading = document.createElement("h4");
    heading.innerHTML = title;
    section.appendChild(heading);
    return section;
}

/**
 * A small status line under a section (results and problems, instead of popups).
 */
function campaignStatus(section)
{
    let status = document.createElement("p");
    status.classList = "campaignStatus";
    section.appendChild(status);
    return (text, isError) => {status.innerHTML = text; status.classList.toggle("error", !!isError);};
}

/**
 * Draws (or redraws) the Campaigns screen.
 */
function drawCampaigns()
{
    let old = document.getElementById("campaignScreen");
    let keepStatus = {};
    if(old){old.querySelectorAll(".campaignStatus").forEach((p, i) => keepStatus[i] = [p.innerHTML, p.classList.contains("error")]); old.remove();}

    let screen = document.createElement("div");
    screen.id = "campaignScreen";
    let ids = Object.keys(campaignListData).sort((a, b) => campaignName(a).localeCompare(campaignName(b)));
    if(!ids.includes(campaign)){ids.unshift(campaign);}

    // --- Live campaign ---
    let live = campaignSection(`Live campaign: <b>${campaignName(campaign)}</b>`);
    let liveLine = document.createElement("div");
    liveLine.classList = "campaignLine";
    let liveSelect = document.createElement("select");
    for(let id of ids)
    {
        let option = document.createElement("option");
        option.value = id;
        option.text = campaignName(id) + (id == campaign ? " (live)" : "");
        liveSelect.appendChild(option);
    }
    liveSelect.value = campaign;
    let liveStatus;
    let switchBtn = makeRowButton("Switch", () =>
    {
        if(liveSelect.value == campaign){liveStatus(`${campaignName(campaign)} is already live.`); return;}
        liveStatus(`Switching everyone to ${campaignName(liveSelect.value)}…`);
        setDoc("activeCampaign", liveSelect.value); //Every page (this one too) reloads into it
    });
    liveLine.appendChild(liveSelect);
    liveLine.appendChild(switchBtn);
    live.appendChild(liveLine);
    let liveNote = document.createElement("p");
    liveNote.classList = "campaignNote";
    liveNote.innerHTML = "Switching moves every player's page to that campaign. Each login plays their own character there.";
    live.appendChild(liveNote);
    liveStatus = campaignStatus(live);

    // --- New campaign ---
    let create = campaignSection("New campaign");
    let createLine = document.createElement("div");
    createLine.classList = "campaignLine";
    let newName = document.createElement("input");
    newName.placeholder = "Campaign name";
    newName.id = "newCampaignName";
    let createStatus;
    let createBtn = makeRowButton("Create", async () =>
    {
        createBtn.disabled = true;
        try{await createCampaign(newName.value, createStatus);}
        finally{createBtn.disabled = false;}
    });
    createLine.appendChild(newName);
    createLine.appendChild(createBtn);
    submitOnEnter(createLine, createBtn);
    create.appendChild(createLine);
    let createNote = document.createElement("p");
    createNote.classList = "campaignNote";
    createNote.innerHTML = `Copies the starting map, every player and their characters, and your Discord webhooks from ${campaignName(campaign)}. Pictures are shared by all campaigns.`;
    create.appendChild(createNote);
    createStatus = campaignStatus(create);

    // --- Players in the live campaign ---
    let players = campaignSection(`Players in ${campaignName(campaign)}`);
    let chars = window.top.parent.wholeChar ?? {};
    let table = document.createElement("table");
    table.classList = "campaignPlayers";
    table.innerHTML = "<tr><th>Login</th><th>Plays</th><th>Characters</th><th></th></tr>";
    let playersStatus;
    let logins = Object.keys(livePlayers).filter((l) => l != DM_LOGIN).sort((a, b) => a.localeCompare(b));

    for(let player of [DM_LOGIN, ...logins])
    {
        let row = document.createElement("tr");
        let current = player == DM_LOGIN ? DM_LOGIN : livePlayers[player];

        let loginCell = document.createElement("td");
        loginCell.innerHTML = player;

        let charCell = document.createElement("td");
        let charSelect = document.createElement("select");
        let choices = Object.keys(chars).filter((c) => c != DM_LOGIN);
        if(player == DM_LOGIN){choices = [DM_LOGIN];}
        if(!choices.includes(current)){choices.unshift(current);}
        for(let c of choices.sort((a, b) => a.localeCompare(b)))
        {
            let option = document.createElement("option");
            option.value = c;
            let taken = Object.keys(livePlayers).find((l) => l != player && livePlayers[l] == c);
            option.text = c + (chars[c] ? "" : " (missing)") + (taken ? ` (${taken})` : "");
            charSelect.appendChild(option);
        }
        charSelect.value = current;
        charSelect.disabled = player == DM_LOGIN;
        charCell.appendChild(charSelect);

        //Every character this login has in the campaign (the one they play and any backups);
        //Skill Tree opens the one picked here. Names are changed on each character's sheet.
        let nameCell = document.createElement("td");
        let ownSelect = document.createElement("select");
        let owned = [...new Set([current, ...Object.keys(liveOwned[player] ?? {})])].filter((c) => c && chars[c]);
        for(let c of owned.sort((a, b) => a.localeCompare(b)))
        {
            let option = document.createElement("option");
            option.value = c;
            let shown = chars[c]?.["charName"];
            option.text = (shown && shown != c ? `${shown} (${c})` : c) + (c == current ? " - playing" : "");
            ownSelect.appendChild(option);
        }
        if(!owned.length){let option = document.createElement("option"); option.text = "None"; option.value = ""; ownSelect.appendChild(option); ownSelect.disabled = true;}
        ownSelect.value = owned.includes(current) ? current : (owned[0] ?? "");
        nameCell.appendChild(ownSelect);

        let buttonCell = document.createElement("td");
        buttonCell.appendChild(makeRowButton("Save", () =>
        {
            let pick = charSelect.value;
            let taken = Object.keys(livePlayers).find((l) => l != player && livePlayers[l] == pick);
            if(taken){playersStatus(`${pick} is already played by ${taken}. Give ${taken} another character first.`, true); return;}
            if(!chars[pick]){playersStatus(`There's no character called ${pick} in ${campaignName(campaign)}.`, true); return;}

            if(player != DM_LOGIN && pick != current){setDoc(`campaigns/${campaign}/players/${player}`, pick);}
            playersStatus(`Saved ${player}: plays ${pick}.`);
        }));

        buttonCell.appendChild(makeRowButton("Skill Tree", () =>
        {
            if(!ownSelect.value){playersStatus(`${player} has no character to open.`, true); return;}
            openSkillTrees({character: ownSelect.value, login: player});
        }));

        if(player != DM_LOGIN)
        {
            buttonCell.appendChild(makeRowButton("Remove", () =>
            {
                deleteDoc(`campaigns/${campaign}/players/${player}`); //Only unlinks; the character stays
                playersStatus(`${player} removed from ${campaignName(campaign)}. ${current}'s character is kept.`);
            }));
        }

        row.appendChild(loginCell);
        row.appendChild(charCell);
        row.appendChild(nameCell);
        row.appendChild(buttonCell);
        table.appendChild(row);
    }

    players.appendChild(table);

    //Add a login that isn't in this campaign yet
    let addLine = document.createElement("div");
    addLine.classList = "campaignLine";
    let addSelect = document.createElement("select");
    let outside = Object.keys(loginsData).filter((l) => l != DM_LOGIN && !livePlayers[l] && !loginBlocked(l)).sort((a, b) => a.localeCompare(b));
    if(outside.length == 0)
    {
        let option = document.createElement("option");
        option.text = "Everyone's already in";
        option.value = "";
        addSelect.appendChild(option);
        addSelect.disabled = true;
    }
    for(let l of outside)
    {
        let option = document.createElement("option");
        option.value = l;
        option.text = l;
        addSelect.appendChild(option);
    }
    let addBtn = makeRowButton("Add player", () =>
    {
        let who = addSelect.value;
        if(!who){return;}
        let key = chars[who] && !Object.values(livePlayers).includes(who) ? who : null;

        if(key == null) //Make a blank character named after them (or the first free name)
        {
            key = who;
            for(let n = 2; chars[key]; n++){key = `${who}${n}`;}
            setDoc(`playerChar/${key}`, blankCharacter(key, sampleStats(chars)));
        }

        setDoc(`campaigns/${campaign}/players/${who}`, key);
        playersStatus(`${who} added to ${campaignName(campaign)}, playing ${key}` + (chars[who] ? "." : ` (a new blank character; they pick its picture when they log in).`));
    });
    addSelect.disabled = addSelect.disabled || outside.length == 0;
    addBtn.disabled = outside.length == 0;
    addLine.appendChild(createLabel("Add"));
    addLine.appendChild(addSelect);
    addLine.appendChild(addBtn);
    players.appendChild(addLine);
    playersStatus = campaignStatus(players);

    // --- Two columns: logins on the left, campaigns on the right ---
    let columns = document.createElement("div");
    columns.classList = "campaignColumns";
    let loginCol = document.createElement("div");
    loginCol.classList = "campaignColumn";
    loginCol.innerHTML = "<h3 class='campaignColumnTitle'>Logins</h3>";
    for(let section of drawLoginSections()){loginCol.appendChild(section);}
    let campaignCol = document.createElement("div");
    campaignCol.classList = "campaignColumn";
    campaignCol.innerHTML = "<h3 class='campaignColumnTitle'>Campaigns</h3>";
    campaignCol.appendChild(live);
    campaignCol.appendChild(create);
    campaignCol.appendChild(players);
    campaignCol.appendChild(skillTreeSection());
    columns.appendChild(loginCol);
    columns.appendChild(campaignCol);

    screen.appendChild(columns);
    div.appendChild(screen);
    screen.querySelectorAll(".campaignStatus").forEach((p, i) => {if(keepStatus[i]){p.innerHTML = keepStatus[i][0]; p.classList.toggle("error", keepStatus[i][1]);}});
    screen.appendChild(addActions());
}

/**
 * Campaigns screen: the live campaign's skill tree, and the button to the Manage Skill Tree
 * screen (templates, the tree editor, characters' points).
 */
function skillTreeSection()
{
    let section = campaignSection(`Skill trees`);
    let note = document.createElement("p");
    note.classList = "campaignNote";
    note.textContent = "Checking…";
    readOnce(`campaigns/${campaign}/skillTree/name`).then((snap) =>
    {
        note.innerHTML = (snap.val() ? `${campaignName(campaign)} uses its own copy of <b>${snap.val()}</b>.` : `${campaignName(campaign)} has no skill tree yet: players don't see the Skill Tree tab.`) + " Each player's tree is under their <b>Skill Tree</b> button above.";
    }).catch(() => {note.textContent = "";});
    let line = document.createElement("div");
    line.classList = "campaignLine";
    line.appendChild(makeRowButton("Manage Templates", () => openSkillTrees()));
    section.appendChild(note);
    section.appendChild(line);
    return section;
}

/**
 * Swaps the Campaigns screen for the skill tree screen: templates (no character), or one
 * character's tree in the live campaign. Done reloads the DM Site.
 */
function openSkillTrees({character = null, login = null} = {})
{
    document.getElementById("campaignScreen")?.remove();
    for(let row of document.querySelectorAll(".actionRow")){row.remove();}
    openSkillTreeManager(div, {campaigns: campaignListData, liveCampaign: campaign, character, login, onDone: () => window.location.reload()});
}

/** True when this login can't sign in (disabled or deleted from the site). */
function loginBlocked(name)
{
    return loginsData[name] == "disabled" || loginsData[name] == "deleted";
}

/**
 * The Logins column: make a new login, then every login with its
 * Password, Disable/Enable and Delete buttons.
 */
function drawLoginSections()
{
    // --- New login ---
    let newLogin = campaignSection("New login");
    let loginLine = document.createElement("div");
    loginLine.classList = "campaignLine";
    let loginNameInput = document.createElement("input");
    loginNameInput.placeholder = "Login name (e.g. Ben)";
    loginNameInput.id = "newLoginName";
    let loginPassInput = document.createElement("input");
    loginPassInput.placeholder = "Password";
    loginPassInput.id = "newLoginPassword";
    let loginStatus;
    let loginBtn = makeRowButton("Create", async () =>
    {
        loginBtn.disabled = true;
        try{await createLogin(loginNameInput.value, loginPassInput.value, loginStatus); loginNameInput.value = ""; loginPassInput.value = "";}
        catch(e){}
        finally{loginBtn.disabled = false;}
    });
    loginLine.appendChild(loginNameInput);
    loginLine.appendChild(loginPassInput);
    loginLine.appendChild(loginBtn);
    submitOnEnter(loginLine, loginBtn);
    newLogin.appendChild(loginLine);
    let loginNote = document.createElement("p");
    loginNote.classList = "campaignNote";
    loginNote.innerHTML = "They use this name and password in every campaign. Add them to a campaign under Players.";
    newLogin.appendChild(loginNote);
    loginStatus = campaignStatus(newLogin);

    // --- Every login ---
    let list = campaignSection("Accounts");
    let rows = document.createElement("div");
    rows.classList = "loginList";
    let listStatus;
    let names = Object.keys(loginsData).filter((n) => loginsData[n] != "deleted");
    if(!names.includes(DM_LOGIN)){names.push(DM_LOGIN);}
    names.sort((a, b) => a == DM_LOGIN ? -1 : b == DM_LOGIN ? 1 : a.localeCompare(b));

    for(let name of names)
    {
        let row = document.createElement("div");
        row.classList = "loginRow";
        let disabled = loginsData[name] == "disabled" || firebaseDisabled[name] == true;
        if(disabled){row.classList.add("disabled");}

        let who = document.createElement("div");
        who.classList = "loginWho";
        let plays = name == DM_LOGIN ? "Dungeon Master" : livePlayers[name] ? `Plays ${livePlayers[name]}` : `Not in ${campaignName(campaign)}`;
        let badge = name == DM_LOGIN ? "dm" : disabled ? "off" : "on";
        let badgeText = {"dm" : "DM", "off" : "Disabled", "on" : "Active"}[badge];
        who.innerHTML = `<span class="loginName">${name}</span><span class="loginBadge ${badge}">${badgeText}</span><span class="loginPlays">${plays}</span>`;
        row.appendChild(who);

        let buttons = document.createElement("div");
        buttons.classList = "loginButtons";
        let toggle = (kind) => {openLoginPanel = openLoginPanel?.name == name && openLoginPanel?.kind == kind ? null : {name, kind}; drawCampaigns();};
        buttons.appendChild(makeRowButton("Password", () => toggle("password")));

        if(name != DM_LOGIN)
        {
            buttons.appendChild(makeRowButton(disabled ? "Enable" : "Disable", async () =>
            {
                let firebaseNote = "";
                try{await accountWorker("disable", {name, disabled : !disabled}); firebaseDisabled[name] = !disabled;}
                catch(error){firebaseNote = ` (Firebase's own switch didn't change: ${error.code})`;}
                await setDoc(`logins/${name}`, disabled ? true : "disabled");
                listStatus((disabled ? `${name} can log in again.` : `${name} is disabled: they're logged out and can't log back in until you Enable them.`) + firebaseNote, firebaseNote != "");
            }));
            let del = makeRowButton("Delete", () => toggle("delete"));
            del.classList.add("danger");
            buttons.appendChild(del);
        }

        row.appendChild(buttons);
        if(openLoginPanel?.name == name){row.appendChild(loginPanel(name, openLoginPanel.kind, (text, isError) => listStatus(text, isError)));}
        rows.appendChild(row);
    }

    list.appendChild(rows);
    listStatus = campaignStatus(list);
    return [newLogin, list];
}

/**
 * The panel under a login for changing its password or deleting it. Firebase only lets
 * the site do this while signed in as that login, so it needs their current password.
 */
function loginPanel(name, kind, status)
{
    let panel = document.createElement("div");
    panel.classList = "loginPanel";
    let current = document.createElement("input");
    current.type = "text";
    current.placeholder = kind == "password" && name != DM_LOGIN ? "Current password (blank = reset)" : "Their current password";
    current.classList = "loginCurrent";
    current.autocomplete = "off";
    panel.appendChild(current);

    if(kind == "password")
    {
        let next = document.createElement("input");
        next.type = "text";
        next.placeholder = "New password";
        next.classList = "loginNew";
        next.autocomplete = "off";
        panel.appendChild(next);
        let save = makeRowButton("Change", async () =>
        {
            if(next.value.trim() == ""){status("Type the new password.", true); return;}
            save.disabled = true;
            try
            {
                if(current.value.trim() == ""){await resetPassword(name, loginPassword(next.value));} //Forgotten: the DM's reset Worker
                else{await withLogin(name, current.value, (user) => updatePassword(user, loginPassword(next.value)));}
                openLoginPanel = null;
                status(`${name}'s password is changed.`);
                drawCampaigns();
            }
            catch(error){status(loginError(name, error), true);}
            finally{save.disabled = false;}
        });
        panel.appendChild(save);
        submitOnEnter(panel, save);
    }

    else
    {
        current.remove(); //The Worker deletes it; no password needed
        let go = makeRowButton("Delete " + name, async () =>
        {
            if(!confirm(`Delete the login ${name}? They're taken out of every campaign (their characters are kept).`)){return;}
            go.disabled = true;
            try
            {
                let full = true;
                let why = "";
                try{await accountWorker("delete", {name});}
                catch(error) //The Worker couldn't, so at least switch the account off
                {
                    full = false;
                    why = error?.code ?? String(error);
                    try{await accountWorker("disable", {name, disabled : true});}catch(e){}
                }

                for(let id of new Set([...Object.keys(campaignListData), campaign]))
                {
                    await deleteDoc(`campaigns/${id}/players/${name}`); //Only unlinks; characters stay
                }

                await setDoc(`logins/${name}`, full ? null : "deleted");
                openLoginPanel = null;
                status(full ? `${name} is deleted.` : `${name} is removed from the site and their Firebase account is disabled, but not deleted (${why}). You can remove it in the Firebase console under Authentication.`, !full);
                drawCampaigns();
            }
            catch(error){status(loginError(name, error), true);}
            finally{go.disabled = false;}
        });
        go.classList.add("danger");
        panel.appendChild(go);
    }

    let cancel = makeRowButton("Cancel", () => {openLoginPanel = null; drawCampaigns();});
    panel.appendChild(cancel);
    let note = document.createElement("p");
    note.classList = "campaignNote";
    note.innerHTML = kind == "password"
        ? (name == DM_LOGIN ? "Type your current password and the new one." : "Don't know their current password? Leave it blank and the new one is set through your password-reset Worker.") + " Same rules as logging in (capitals don't matter)."
        : "Removes the account from Firebase and takes them out of every campaign. Their characters are kept.";
    panel.appendChild(note);
    return panel;
}

/** A password the way the login page sends it: padded to 6 with "." and title-cased. */
function loginPassword(password)
{
    password = String(password ?? "");
    while(password.length < 6){password += ".";}
    return toTitleCase(password);
}

/**
 * The logins Worker (password-worker.js on Cloudflare): resets passwords without the old one,
 * flips Firebase's disabled switch and makes new logins. Only works for the DM.
 */
const PASSWORD_RELAY = "https://password-reset.vitheaxolotl.workers.dev";

/** Sends a job (reset, disable or create) to the logins Worker, proving it's the DM with Vi's Firebase sign-in. */
async function accountWorker(job, body)
{
    let token = await (await authReady)?.getIdToken();
    if(!token){throw {code : "Not signed in. Log in as Vi again."};}

    let response;
    try
    {
        response = await fetch(`${PASSWORD_RELAY}/${job}`, {
            method: "POST",
            headers: {"Content-Type": "application/json", "Authorization": `Bearer ${token}`},
            body: JSON.stringify(body),
        });
    }
    catch(error){throw {code : "couldn't reach the logins Worker"};}

    let data = await response.json().catch(() => ({}));
    if(!response.ok){throw {code : data.error ?? `the Worker answered ${response.status}`, exists : data.exists};}
    return data;
}

/** Sets a player's new password through the logins Worker (no old password needed). */
async function resetPassword(name, password)
{
    if(name == DM_LOGIN){throw {code : "no-password"};}
    await accountWorker("reset", {name, password});
}

/** Signs in as a login on a second Firebase connection (so the DM stays signed in), runs action, signs out. */
async function withLogin(name, password, action)
{
    if(String(password ?? "").trim() == ""){throw {code : "no-password"};}
    let app = getApps().find((a) => a.name == "loginMaker") ?? initializeApp(firebaseConfig, "loginMaker");
    let makerAuth = getAuth(app);
    let credential = await signInWithEmailAndPassword(makerAuth, `${name}@ForgottenRealms.com`, loginPassword(password));
    try{await action(credential.user);}
    finally{if(makerAuth.currentUser){await signOut(makerAuth);}}
}

/** A readable message for a failed password change or delete. */
function loginError(name, error)
{
    let code = error?.code ?? String(error);
    if(code == "no-password"){return `Type ${name}'s current password.`;}
    if(["auth/wrong-password", "auth/invalid-credential", "auth/invalid-login-credentials"].includes(code)){return `That isn't ${name}'s current password.`;}
    if(code == "auth/user-not-found"){return `${name} has no Firebase account (it may already be deleted).`;}
    if(code == "auth/too-many-requests"){return "Firebase has paused tries for a bit after too many wrong passwords. Try again in a few minutes.";}
    console.error(error);
    return `Couldn't do that for ${name}: ${code}`;
}

/**
 * Creates a new campaign from the live one: a copy of its starting map (which also
 * becomes the new campaign's map), every player and their character (each player's
 * token goes on the new map), and the DM account with its Discord webhooks, but not
 * its summons, quests or Interactive. Presets, saved maps, turn order
 * and the display start empty. Pictures are shared, so nothing to copy there.
 */
async function createCampaign(name, status)
{
    name = String(name ?? "").replace(/[.#$\[\]\/]/g, " ").replace(/\s+/g, " ").trim();
    if(name == ""){status("Type a name for the new campaign.", true); return;}
    if(Object.keys(campaignListData).some((id) => campaignName(id).toLowerCase() == name.toLowerCase())){status(`There's already a campaign called ${name}.`, true); return;}

    //An id from the name: "Curse of Strahd" -> "curseOfStrahd"
    let words = name.replace(/[^A-Za-z0-9 ]/g, "").split(" ").filter((w) => w != "");
    let base = words.map((w, i) => i == 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()).join("") || "campaign";
    let id = base;
    for(let n = 2; campaignListData[id] || id == campaign; n++){id = `${base}${n}`;}

    status(`Creating ${name}…`);
    let source = (await readOnce("")).val() ?? {};
    let startingMap = source["startingMap"] ?? {"map" : "grid"};
    let currentMap = JSON.parse(JSON.stringify(startingMap));
    let playerChar = {};

    for(let key of Object.keys(source["playerChar"] ?? {}))
    {
        let copy = JSON.parse(JSON.stringify(source["playerChar"][key]));

        if(key == DM_LOGIN)
        {
            for(let skip of ["summons", "quests", "interactive", "playerRefresh"]){delete copy[skip];}
            copy["summons"] = {"isSummonOn" : false};
            copy["quests"] = {"Placeholder" : {"Desc" : "Placeholder", "activeQuest" : false, "name" : "Placeholder", "status" : "placeholder"}};
        }

        else if(copy["token"]?.["id"])
        {
            currentMap[copy["token"]["id"]] = copy["token"]; //Their token, where it was
        }

        playerChar[key] = copy;
    }

    let players = JSON.parse(JSON.stringify(source["players"] ?? {}));
    players[DM_LOGIN] = DM_LOGIN;

    await setDoc(`campaigns/${id}`, {
        "startingMap" : startingMap,
        "currentMap" : currentMap,
        "playerChar" : playerChar,
        "players" : players,
        "lists" : {"currentMap" : {"name" : "currentMap"}, "startingMap" : {"name" : "startingMap"}},
        "customImages" : {"hold" : {"name" : "hold", "player" : "none", "src" : "hold"}}
    });
    await setDoc(`campaignList/${id}`, {"name" : name});
    status(`Created ${name}. Pick it under Live campaign and press Switch to play it.`);
}

/**
 * Creates a login in Firebase Authentication: <Name>@ForgottenRealms.com with the
 * password padded and capitalised exactly like the login page does. Uses a second
 * Firebase connection so the DM stays signed in. Then lists it under logins/.
 */
async function createLogin(name, password, status)
{
    name = toTitleCase(String(name ?? "").replace(/[^A-Za-z0-9]/g, ""));
    password = String(password ?? "");
    if(name == ""){status("Type a login name (letters and numbers only).", true); throw new Error("no name");}
    if(password.trim() == ""){status("Type a password.", true); throw new Error("no password");}

    //Same rules as loginSite.js: pad to 6 characters with ".", then capitalise
    while(password.length < 6){password += ".";}
    password = toTitleCase(password);

    let app = getApps().find((a) => a.name == "loginMaker") ?? initializeApp(firebaseConfig, "loginMaker");
    let makerAuth = getAuth(app);

    try
    {
        await createUserWithEmailAndPassword(makerAuth, `${name}@ForgottenRealms.com`, password);
        await signOut(makerAuth);
        await setDoc(`logins/${name}`, true);
        status(`Created login ${name}. Add them to a campaign under Players.`);
    }

    catch(error)
    {
        if(error?.code == "auth/admin-restricted-operation") //Sign-ups are off in Firebase: the Worker makes it instead
        {
            try
            {
                await accountWorker("create", {name, password});
                await setDoc(`logins/${name}`, true);
                status(`Created login ${name}. Add them to a campaign under Players.`);
            }
            catch(workerError)
            {
                if(!workerError?.exists){status(`Couldn't create ${name}: ${workerError?.code ?? workerError}`, true); throw workerError;}
                await reviveLogin(name, status);
            }
        }

        else if(error?.code == "auth/email-already-in-use")
        {
            await reviveLogin(name, status);
        }

        else
        {
            console.error("Creating the login failed:", error);
            status(`Couldn't create ${name}: ${error?.code ?? error}`, true);
            throw error;
        }
    }
}

/** A login that already exists in Firebase: list it again and turn its account back on (it may have been deleted from the site). */
async function reviveLogin(name, status)
{
    try{await accountWorker("disable", {name, disabled : false}); firebaseDisabled[name] = false;}catch(e){}
    await setDoc(`logins/${name}`, true);
    status(`${name} already has a login, so it's been added back to the list (with their old password; use Password to change it).`);
}

/** The site needs this picture (hidden tokens use it), so Manage Tokens never deletes it. */
const PROTECTED_TOKEN = "invisible-";

/**
 * How many tokens on the current map, in presets or in summons use any of these pictures
 * (they'll show the Unknown picture once it's deleted).
 */
function tokensUsingPictures(names)
{
    let count = 0;
    let lists = [window.top.parent.wholeDB, window.top.parent.wholePre, window.top.parent.wholeSummons];

    for(let list of lists)
    {
        for(let token of Object.values(list ?? {}))
        {
            if(token && typeof token == "object" && names.includes(token.name)){count++;}
        }
    }

    return count;
}

/**
 * Deletes token pictures for good: the image file in Firebase Storage (found from its
 * link), then its entries in files/tokens and files/tokenCategories. If the file can't be
 * deleted (other than already being gone), the picture is left listed so nothing is
 * orphaned. Returns the names that failed.
 */
async function deleteTokenPictures(names)
{
    let imgs = window.top.parent.imgs;
    let failed = [];

    for(let name of names)
    {
        let link = imgs["tokens"]?.[name];

        try
        {
            if(typeof link == "string" && link.includes("firebasestorage")){await deleteObject(sRef(storage, link));}
        }

        catch(error)
        {
            if(error?.code != "storage/object-not-found") //Already gone is fine
            {
                console.error(`Deleting the image for ${name} failed:`, error);
                failed.push(name);
                continue;
            }
        }

        deleteDoc(`files/tokens/${name}`);
        deleteDoc(`files/tokenCategories/${name}`);
        delete imgs["tokens"]?.[name];        //Show it straight away
        delete imgs["tokenCategories"]?.[name];
    }

    return failed;
}

/**
 * A category dropdown for choosing where pictures go: every existing category,
 * then "+ New category…", which shows a box to type a new name.
 * Returns {select, newName}; read the choice with readCategoryChoice().
 */
function makeCategoryChoice(selectId, newId, start)
{
    let select = document.createElement("select");
    select.id = selectId;
    select.style.margin = "10px";
    select.style.padding = "5px";

    let categories = tokenCategoryList(window.top.parent.imgs);
    if(!categories.includes(UNCATEGORIZED)){categories.push(UNCATEGORIZED);}

    for(let category of categories)
    {
        let option = document.createElement("option");
        option.value = category;
        option.text = category;
        select.appendChild(option);
    }

    let newOption = document.createElement("option");
    newOption.value = "__new__";
    newOption.text = "+ New category…";
    select.appendChild(newOption);

    let newName = document.createElement("input");
    newName.type = "text";
    newName.id = newId;
    newName.placeholder = "New category name";
    newName.style.margin = "10px";
    newName.style.padding = "5px";
    newName.style.display = "none";

    select.onchange = () => {newName.style.display = select.value == "__new__" ? "" : "none"; if(select.value == "__new__"){newName.focus();}};
    select.value = start ?? UNCATEGORIZED;

    return {select, newName};
}

/**
 * The category chosen with makeCategoryChoice(), or null (with a message) if
 * "+ New category…" was picked and no name typed. New names are tidied:
 * "dungeon props" -> "Dungeon Props", and match an existing category whatever its capitals.
 */
function readCategoryChoice(selectId, newId)
{
    let select = document.getElementById(selectId);
    if(select.value != "__new__"){return select.value;}

    let typed = document.getElementById(newId).value.replace(/[.#$\[\]\/]/g, " ").replace(/\s+/g, " ").trim();
    if(typed == ""){alert("Type a name for the new category."); return null;}

    typed = typed.split(" ").map((word) => word[0].toUpperCase() + word.slice(1)).join(" ");
    let existing = tokenCategoryList(window.top.parent.imgs).find((c) => c.toLowerCase() == typed.toLowerCase());
    return existing ?? typed;
}

/**
 * Resolves to the picture file's real size in pixels: {width, height}.
 */
function getImageSize(file)
{
    return new Promise((resolve) =>
    {
        let img = new Image();
        img.onload = () => {resolve({width: img.naturalWidth, height: img.naturalHeight}); URL.revokeObjectURL(img.src);};
        img.onerror = () => resolve({width: 0, height: 0});
        img.src = URL.createObjectURL(file);
    });
}

async function uploadImage()
{
    let type = document.getElementById("dm-asset-type-select").value;
    let name = document.getElementById("dm-asset-name-input").value;
    let files = document.getElementById("dm-asset-file-input").files;
    let dbPath, storagePath;
    let desc = "";
    let toUpload;

    if (!files || files.length === 0) 
    {
        alert("Please select a file first!");
        return;
    }

    let options = 
    {
        maxSizeMB: 0.4,          // Max size 200KB (Perfect for tokens/sheets)
        maxWidthOrHeight: 1024, // Keeps it crisp but not massive
        useWebWorker: true
    };

    let category = null;

    switch (type)
    {
        case "token":
            category = readCategoryChoice("dm-category-select", "dm-category-new");
            if(category == null){return;} //"New category" picked but no name typed
            dbPath = `files/tokens/${name}-`;
            storagePath = `images/map/tokens/${name}-`;
            options.maxWidthOrHeight = 73;
            break;

        case "push":
            dbPath = `files/push/${name}`;
            storagePath = `images/push/${name}`;
            break;  

        case "item":
            dbPath = `files/items/${name}`;
            storagePath = `images/items/${name}`;
            desc = prompt("Please write the description of said item:", "Placeholder.");
            break;

        case "map":
            dbPath = `files/mapName/${name}`;
            storagePath = `images/map/${name}`;
            options.maxWidthOrHeight = 2030;
            //Maps must stay 2030px: tokens are placed for a 2030px grid. With the 0.4MB limit
            //a detailed map (grass, stone) got shrunk to ~1300px and the grid no longer lined up.
            options.maxSizeMB = 4;
            break;
    }

    if(type == "map")
    {
        let size = await getImageSize(files[0]);
        if(size.width != 2030 || size.height != 2030)
        {
            let goOn = confirm(`This map is ${size.width} x ${size.height} pixels. Maps need to be 2030 x 2030 (the size of images/grid.png) or tokens won't line up with its squares. Upload anyway?`);
            if(!goOn){return;}
        }
    }

    try {
        const compressedFile = await imageCompression(files[0], options);
        
        // --- STEP 2: UPLOAD TO STORAGE ---
        // Saving it as the player's name ensures they only ever have ONE file (saves space)
        const storageRef = sRef(storage, storagePath);
        
        const snapshot = await uploadBytes(storageRef, compressedFile);
        
        // --- STEP 3: GET THE PERMANENT URL ---
        toUpload = await getDownloadURL(snapshot.ref);

        if(type == "item")
        {
            toUpload = {"desc": desc, "img": toUpload};
        }

        setDoc(dbPath, toUpload);
        if(type == "token"){setDoc(`files/tokenCategories/${name}-`, category);}
        alert("Upload Complete");
    } 
    
    catch (error) 
    {
        console.error("Compression or upload crashed:", error);
        return;
    }
}

/**
 * Opens this DM panel in a new browser tab.
 */
function handleOpenPage()
{
    let window = document.createElement("a");
    window.href = "dmSite.html";
    window.target = "_blank";
    window.click();
    handleDone();
}

/**
 * "Done": reloads back to the button grid (after 1s).
 */
function handleDone()
{
    setInterval(() => {location.reload();}, 1000);
}

/**
 * Clears the DM button grid before a tool is shown. Also runs the Vi-only check.
 */
function hideButtons()
{
    getUser(); 
    document.getElementById("dmMenu")?.remove(); //The group headings go with the buttons

    if(fiveButtons != [])
    {
        for(let button of fiveButtons)
        {
            button.remove();
        }

        fiveButtons = [];
    }
}

/**
 * Adds a Done button under the current tool.
 */
function addDone()
{
    return addActions();
}

/**
 * Adds the tool's bottom button row: the given buttons, then Done, all the same size and
 * centred together (.actionRow). Every DM tool uses this so its buttons match.
 * Returns the row, so things can be placed above it.
 */
function addActions(...buttons)
{
    let row = document.createElement("div");
    row.classList = "actionRow";

    let doneButton = document.createElement("button");
    doneButton.id = "done";
    doneButton.innerHTML = "Done";
    doneButton.onclick = handleDone;

    for(let button of [...buttons, doneButton])
    {
        button.classList.add("actionBtn");
        button.style.removeProperty("margin");
        button.style.removeProperty("width");
        button.style.removeProperty("padding");
        button.style.removeProperty("display");
        row.appendChild(button);
    }

    div.appendChild(row);
    return row;
}

/**
 * Makes a small button for inside a list row (a token, turn-order row...). All of them
 * share .rowButton so they're the same size everywhere.
 */
function makeRowButton(text, onclick)
{
    let button = document.createElement("button");
    button.innerHTML = text;
    button.classList = "rowButton";
    if(onclick){button.onclick = onclick;}
    return button;
}

/**
 * Saves the token from the edit form. A new token whose id is taken gets a number added.
 * It goes to currentMap/<id>, or preset/<id> when editing presets.
 * The isSummon box is text, so it's saved as a real true/false: the string "false" would
 * count as true everywhere the site checks isSummon.
 */
function addToken()
{
    let b = document.getElementById("border").value;
    let c = document.getElementById("currentHp").value;
    let mH = document.getElementById("maxHp").value;
    let tH = document.getElementById("tempHp").value;
    let n = document.getElementById("name").value;
    let t = document.getElementById("title").value;
    let x = document.getElementById("xPos").value;
    let y = document.getElementById("yPos").value;
    let s = document.getElementById("isSummon").value;
    let ac = document.getElementById("ac").value;
    if(ac.trim() == "" || ac == "undefined"){ac = "10";}
    let id = n.slice(0, n.indexOf("-"));

    //Editing a token already on the map: save over that token, not one named after its picture
    //(goblin1 and an Arcane Guardian with the generic ally picture have ids unlike their pictures)
    if(mode != "add" && mode != "preset" && curCharacter?.id && window.top.parent.wholeDB?.[curCharacter.id]){id = curCharacter.id;}
    
    if(Object.keys(window.top.parent.wholeDB).includes(id) && mode == "add")
    {
        id = id + "1";

        while(Object.keys(window.top.parent.wholeDB).includes(id))
        {
            id = id.slice(0, id.length - 1) + (parseInt(id.charAt(id.length - 1)) + 1);
        }

        mode = "none";
    }

    s = (s === true || `${s}`.trim().toLowerCase() == "true"); //Text box -> true/false

    let table = `currentMap/${id}`;
    if(mode == "preset")
    {
        let list = db[preOrSumm] ?? {};

        if(presetKey){id = presetKey;} //Editing: save over the same entry, even if its picture changed
        else
        {
            //New: don't overwrite an existing entry with the same picture (goblin -> goblin1...)
            let base = id;
            let number = 1;
            while(list[id] != undefined && id != "invisible"){id = `${base}${number}`; number++;}
        }

        if(preOrSumm == 1)
        {
            table = `playerChar/Vi/summons/${id}`;
            s = true; //Everything on the Summons list is a summon
        }

        else
        {
            table = `preset/${id}`;
        }
    }
 
    //The edit form has no stat block fields: keep the one already on this token (from Paste Stat Block)
    let existing = table.startsWith("preset/") ? window.top.parent.wholePre?.[id]
        : table.startsWith("playerChar/Vi/summons/") ? window.top.parent.wholeSummons?.[id]
        : window.top.parent.wholeDB?.[id];
    let keep = existing?.statBlock ? {statBlock : existing.statBlock} : {};
    if(existing?.stats){keep.stats = existing.stats;} //Its character sheet (monsters: js/viMethods.js "Token and template sheets")

    setDoc(table,
    {
        ...keep,
        border : b,
        currentHp : c,
        maxHp : mH,
        tempHp : tH,
        isSummon : s,
        map : "",
        id : `${id}`,
        name : n,
        title : t,
        xPos : x,
        yPos : y,
        AC : ac
    });

    resetDelete();
}

/**
 * "Refresh Screens": tick the players whose pages should reload (or Everyone), then Refresh.
 */
function handleRefresh()
{
    hideButtons();

    let screen = document.createElement("div");
    screen.id = "refreshScreen";
    let section = campaignSection("Refresh Screens");
    let help = document.createElement("p");
    help.classList = "campaignNote";
    help.innerHTML = "Tick whose page should reload. Everyone includes your own page.";
    section.appendChild(help);

    let list = document.createElement("div");
    list.classList = "refreshList";
    let makeBox = (value, text, cls) =>
    {
        let label = document.createElement("label");
        label.classList = "refreshItem " + cls;
        let box = document.createElement("input");
        box.type = "checkbox";
        box.value = value;
        label.appendChild(box);
        label.appendChild(document.createTextNode(text));
        list.appendChild(label);
        return box;
    };

    //Each login in the live campaign (the page listens for the character they play there)
    let everyone = makeBox(REFRESH_ALL, "Everyone", "refreshAll");
    let players = Object.keys(livePlayers).filter((l) => l != DM_LOGIN && livePlayers[l]).sort((a, b) => a.localeCompare(b));
    let boxes = [makeBox(DM_LOGIN, `${DM_LOGIN}`, "refreshPlayer"), ...players.map((l) => makeBox(livePlayers[l], l, "refreshPlayer"))];

    everyone.onchange = () => boxes.forEach((b) => b.checked = everyone.checked);
    boxes.forEach((b) => b.onchange = () => everyone.checked = boxes.length > 0 && boxes.every((x) => x.checked));
    section.appendChild(list);
    let status = campaignStatus(section);

    let refresh = document.createElement("button");
    refresh.innerHTML = "Refresh";
    refresh.onclick = () =>
    {
        let picked = boxes.filter((b) => b.checked).map((b) => b.value);
        let names = boxes.filter((b) => b.checked).map((b) => b.parentNode.textContent);
        if(picked.length == 0 && !everyone.checked){status("Tick at least one player.", true); return;}
        handleRefreshUpload(everyone.checked ? REFRESH_ALL : picked);
        status(everyone.checked ? "Refreshing everyone's page." : `Refreshing ${names.join(", ")}.`);
    };

    screen.appendChild(section);
    div.appendChild(screen);
    screen.appendChild(addActions(refresh));
}

/**
 * Asks pages to reload through playerChar/Vi/playerRefresh, which parent.js watches:
 * {target: "All", at} for everyone, or {targets: [characters], at} for a few. The time
 * stamp lets each page reload once (it remembers the last one it handled).
 */
function handleRefreshUpload(who)
{
    if(who == REFRESH_ALL){setDoc("playerChar/Vi/playerRefresh", {"target" : REFRESH_ALL, "at" : Date.now()});}
    else{setDoc("playerChar/Vi/playerRefresh", {"targets" : who, "at" : Date.now()});}
}

init(); //Hook up the DM buttons
