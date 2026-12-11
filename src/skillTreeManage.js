/**
 * skillTreeManage.js — the DM Site's skill tree screens (opened from Campaigns), in two modes:
 *   • Templates ("Manage Templates"): make, edit and delete templates, and load one into a campaign
 *   • One character ("Skill Tree" next to a player): their campaign's tree showing what they've
 *     unlocked, their version of unique skills, unlock / lock skills for them, extra points,
 *     tree on/off, reset, and what the tree has put on their sheet. Moving or adding skills
 *     here changes the campaign's tree for everyone.
 *
 * Templates (skillTemplates/<id>) are trees to start from. A campaign uses its own copy
 * (campaigns/<id>/skillTree), so editing one never changes another. See skillTreeCore.js for
 * what a tree holds.
 *
 * The screen, top to bottom:
 *   • the template tools (and, in Templates, which template is on the canvas)
 *   • the canvas: drag skills to move them; + Skill, Connect (click two skills to add or
 *     remove the line between them), Delete; zoom and full screen; the tree's own settings
 *   • the selected skill: name and text, picture, size, effects, linked abilities, and
 *     "Same for everyone" / "Unique per character" (unique skills are written per character)
 *   • (one character) their points, extra points, tree on/off, reset and bonuses
 * Save writes the canvas. For a campaign it then brings every character's sheet and
 * Favorites up to date (the players' Skill Tree tab does the same whenever it opens).
 */

"use strict";
import { ref, get, onValue, update } from 'https://www.gstatic.com/firebasejs/9.15.0/firebase-database.js';
import { uploadBytes, getDownloadURL, ref as sRef } from "https://www.gstatic.com/firebasejs/9.15.0/firebase-storage.js";
import imageCompression from 'https://cdn.jsdelivr.net/npm/browser-image-compression@2.0.2/dist/browser-image-compression.mjs';
import { database, storage } from '../js/viMethods.js';
import { richEditor, richToPlain } from '../js/richText.js';
import { fullScreenButton } from '../js/fullScreen.js';
import * as core from '../js/skillTreeCore.js';

const db = (path) => ref(database, path);
const write = (changes) => update(ref(database), changes); //Absolute paths, all at once
const clone = (v) => JSON.parse(JSON.stringify(v ?? null));
//Empty lists count as nothing (Firebase drops them too), so opening a skill doesn't look like a change
const stable = (tree) => JSON.stringify(tree ?? null, (k, v) => v && typeof v == "object" && !Array.isArray(v) && Object.keys(v).length == 0 ? undefined : v);
const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Opens the screen in `host`. `campaigns` is {id: {name}}, `liveCampaign` the id to start on,
 * `onDone` runs when the DM leaves.
 */
export function openSkillTreeManager(host, {campaigns = {}, liveCampaign = null, character = null, login = null, onDone} = {})
{
    let m = new Manager(host, campaigns, liveCampaign, onDone, character, login);
    m.start();
    return m;
}

class Manager
{
    constructor(host, campaigns, live, onDone, character, login)
    {
        this.host = host;
        this.campaigns = campaigns;
        this.live = live;
        this.onDone = onDone;
        this.character = character;   //One character's tree (null = templates)
        this.login = login;
        this.mode = character ? "character" : "templates";
        this.templates = {};
        this.target = character ? {kind: "campaign", id: live} : {kind: "template", id: null};
        this.tree = null;        //Working copy on the canvas (null = none)
        this.saved = "null";     //What was last loaded/saved, to spot unsaved changes
        this.selected = null;
        this.linkFrom = null;
        this.connecting = false;
        this.forChar = character; //Whose version of a unique skill is shown and edited
        this.chars = {};         //playerChar of the campaign on the canvas
        this.actions = {};
        this.zoom = 100;
    }

    async start()
    {
        this.build();
        this.templates = (await get(db("skillTemplates"))).val() ?? {};
        onValue(db("skillTemplates"), (snap) => {this.templates = snap.val() ?? {}; this.drawTargets(); this.drawTemplateTools();});
        this.loadActions();
        if(this.mode == "templates"){this.target.id = Object.keys(this.templates).sort((a, b) => this.templateName(a).localeCompare(this.templateName(b)))[0] ?? null;}
        await this.open(this.target);
    }

    templateName(id){return this.templates[id]?.name ?? id;}

    /** Every ability the site knows (for linking): the file plus the dashboard's extras. */
    async loadActions()
    {
        let list = {};
        try{list = await (await fetch("src/actions.json")).json();}catch(e){}
        let more = {};
        try{more = window.top.parent.wholeActions ?? {};}catch(e){}
        for(let [tag, entries] of Object.entries(more)){list[tag] = {...(list[tag] ?? {}), ...(entries ?? {})};}
        this.actions = list;
        if(this.selected){this.drawPanel();}
    }

    get dirty(){return stable(this.tree) != this.saved;}

    /* ---------------------------------------------------------------------------- *
     *  Layout                                                                      *
     * ---------------------------------------------------------------------------- */

    build()
    {
        let el = (tag, cls, html) => {let e = document.createElement(tag); if(cls){e.className = cls;} if(html != null){e.innerHTML = html;} return e;};
        this.el = el;
        let root = el("div", "stManager");
        root.id = "skillTreeManager";

        let head = el("div", "stHead campaignSection bg-stone objectBorder");
        this.heading = el("h4", "", this.mode == "templates" ? "Skill Tree Templates" : "Skill Tree");
        head.appendChild(this.heading);
        let editLine = el("div", "campaignLine stEditLine");
        editLine.append(this.mode == "templates" ? "Edit " : "");
        this.targetSelect = el("select", "stTarget");
        this.targetSelect.onchange = () => this.switchTo(this.targetSelect.value);
        this.targetSelect.hidden = this.mode != "templates";
        editLine.appendChild(this.targetSelect);
        this.dirtyNote = el("span", "stDirty", "");
        editLine.appendChild(this.dirtyNote);
        head.appendChild(editLine);
        this.templateTools = el("div", "stTemplateTools");
        head.appendChild(this.templateTools);
        this.status = el("p", "campaignStatus");
        head.appendChild(this.status);
        root.appendChild(head);

        this.body = el("div", "stBody");
        root.appendChild(this.body);

        let actions = el("div", "actionRow stActions");
        this.saveBtn = el("button", "actionBtn", "Save");
        this.saveBtn.onclick = () => this.save();
        let done = el("button", "actionBtn", "Done");
        done.onclick = () => {if(this.dirty && !confirm("Leave without saving your changes?")){return;} this.onDone?.();};
        actions.append(this.saveBtn, done);
        root.appendChild(actions);

        this.host.appendChild(root);
        this.root = root;
        document.addEventListener("keydown", (e) => {if(e.key == "Escape" && this.connecting){this.setConnecting(false);}});
    }

    say(text, isError)
    {
        this.status.innerHTML = text;
        this.status.classList.toggle("error", !!isError);
    }

    /** Templates: the list of templates to edit. */
    drawTargets()
    {
        let s = this.targetSelect;
        s.innerHTML = "";
        let ids = Object.keys(this.templates).sort((a, b) => this.templateName(a).localeCompare(this.templateName(b)));
        for(let id of ids)
        {
            let o = document.createElement("option");
            o.value = `template:${id}`;
            o.textContent = this.templateName(id);
            s.appendChild(o);
        }
        if(!ids.length){let o = document.createElement("option"); o.textContent = "No templates yet"; o.value = ""; s.appendChild(o);}
        s.disabled = !ids.length;
        if(this.target.kind == "template" && this.target.id){s.value = `template:${this.target.id}`;}
    }

    campaignName(id){return this.campaigns[id]?.name ?? id;}

    /** Templates: new / delete / load into a campaign. One character: save as template / load one in. */
    drawTemplateTools()
    {
        let box = this.templateTools;
        box.innerHTML = "";
        let button = (text, onclick) => {let b = this.el("button", "rowButton", text); b.type = "button"; b.onclick = onclick; return b;};
        let row1 = this.el("div", "campaignLine");

        if(this.mode == "templates")
        {
            row1.appendChild(button("New template", () => this.newTemplate()));
            if(this.tree){row1.appendChild(button("Copy as new template", () => this.saveAsTemplate()));}
            if(this.target.id){row1.appendChild(button("Delete this template", () => this.deleteTemplate()));}
        }
        else if(this.tree)
        {
            row1.append("Templates: ");
            row1.appendChild(button(`Save ${this.campaignName(this.live)}'s tree as a template`, () => this.saveAsTemplate()));
        }
        if(row1.childNodes.length){box.appendChild(row1);}

        let ids = Object.keys(this.templates);
        if(ids.length)
        {
            let row2 = this.el("div", "campaignLine");
            row2.append("Load ");
            let pickT = this.el("select");
            for(let id of ids){let o = document.createElement("option"); o.value = id; o.textContent = this.templateName(id); pickT.appendChild(o);}
            if(this.target.kind == "template" && this.target.id){pickT.value = this.target.id;}
            row2.appendChild(pickT);
            row2.append(" into ");
            let pickC = this.el("select");
            for(let id of Object.keys(this.campaigns)){let o = document.createElement("option"); o.value = id; o.textContent = this.campaignName(id); pickC.appendChild(o);}
            pickC.value = this.live;
            pickC.disabled = this.mode == "character"; //One character's screen: their campaign
            row2.appendChild(pickC);
            row2.appendChild(button("Load", () => this.loadTemplateInto(pickT.value, pickC.value)));
            box.appendChild(row2);
        }
    }

    /* ---------------------------------------------------------------------------- *
     *  Loading and saving                                                          *
     * ---------------------------------------------------------------------------- */

    async switchTo(value)
    {
        let [kind, ...rest] = value.split(":");
        let id = rest.join(":");
        if(this.dirty && !confirm("You have unsaved changes. Switch anyway and lose them?")){this.drawTargets(); return;}
        await this.open({kind, id});
    }

    async open(target)
    {
        this.target = target;
        this.selected = null;
        this.setConnecting(false, true);
        this.say("");
        if(target.kind == "campaign")
        {
            let [treeSnap, charsSnap] = await Promise.all([get(db(`campaigns/${target.id}/skillTree`)), get(db(`campaigns/${target.id}/playerChar`))]);
            this.tree = treeSnap.val();
            this.chars = {};
            for(let [key, data] of Object.entries(charsSnap.val() ?? {})){if(key != "null" && data && typeof data == "object" && data.stats){this.chars[key] = data;}}
        }
        else
        {
            this.tree = target.id ? clone(this.templates[target.id] ?? (await get(db(`skillTemplates/${target.id}`))).val()) : null;
            this.chars = {};
        }
        if(this.tree){this.tree.nodes ??= {}; this.tree.links ??= {}; this.tree.meter ??= {name: "", stat: ""};}
        this.saved = stable(this.tree);
        if(this.mode == "character")
        {
            let shown = this.chars[this.character]?.charName;
            this.heading.textContent = `${shown && shown != this.character ? `${shown} (${this.character})` : this.character}'s skill tree in ${this.campaignName(this.live)}`;
        }
        this.drawTargets();
        this.drawTemplateTools();
        this.drawBody();
    }

    /** Save the canvas. Campaigns then bring every character up to date. */
    async save()
    {
        if(!this.tree){this.say("Nothing to save yet.", true); return;}
        this.saveBtn.disabled = true;
        try
        {
            if(this.target.kind == "template")
            {
                await write({[`skillTemplates/${this.target.id}`]: core.layoutOnly(this.tree)});
                this.say(`Saved the ${esc(this.tree.name)} template. Campaigns that already use a copy keep theirs; use Load to give a campaign this version.`);
            }
            else
            {
                await write({[`campaigns/${this.target.id}/skillTree`]: this.tree});
                let n = await this.syncAll();
                this.say(`Saved ${esc(this.campaignName(this.target.id))}'s tree.` + (n ? ` Brought ${n} character${n == 1 ? "" : "s"} up to date (sheet bonuses and Favorites).` : ""));
            }
            this.saved = stable(this.tree);
            this.markDirty();
        }
        catch(error){this.say(`Couldn't save: ${esc(error?.message ?? error)}`, true);}
        finally{this.saveBtn.disabled = false;}
    }

    /**
     * Brings characters' sheets and Favorites in line with the saved tree (the same thing the
     * players' tab does when it opens). Reads each character fresh first. Returns how many changed.
     */
    async syncAll(only = null, campaignId = null)
    {
        let c = campaignId ?? (this.target.kind == "campaign" ? this.target.id : null);
        if(!c){return 0;}
        let saved = (await get(db(`campaigns/${c}/skillTree`))).val();
        if(!saved?.nodes){return 0;}
        let fresh = (await get(db(`campaigns/${c}/playerChar`))).val() ?? {};
        let mapNow = (await get(db(`campaigns/${c}/currentMap`))).val() ?? {};
        let changed = 0;

        for(let [key, data] of Object.entries(fresh))
        {
            if(only && key != only){continue;}
            if(key == "null" || !data?.stats){continue;}
            this.chars[key] = data;
            let writes = core.planSync(saved.off?.[key] ? {nodes: {}} : saved, key, data, this.actions);
            if(!writes.length){continue;}
            let changes = {};
            for(let w of writes)
            {
                if(w.token && !data.token){continue;}
                changes[`campaigns/${c}/${w.path}`] = w.value;
                let stat = w.path.match(/\/stats\/(AC|maxHp)$/)?.[1];
                if(stat && mapNow[key]){changes[`campaigns/${c}/currentMap/${key}/${stat}`] = w.value;}
            }
            await write(changes);
            changed++;
        }
        if(this.target.kind == "campaign" && this.target.id == c)
        {
            let fresher = (await get(db(`campaigns/${c}/playerChar`))).val() ?? {};
            for(let key of Object.keys(this.chars)){if(fresher[key]){this.chars[key] = fresher[key];}}
        }
        return changed;
    }

    async newTemplate()
    {
        let name = prompt("Name for the new template:", "New tree");
        if(!name?.trim()){return;}
        let id = this.templateId(name);
        if(this.dirty && !confirm("You have unsaved changes. Start a new template anyway?")){return;}
        await write({[`skillTemplates/${id}`]: core.blankTree(name.trim())});
        await this.open({kind: "template", id});
        this.say(`Made the ${esc(name.trim())} template. Add skills, then Save.`);
    }

    /** A free template id from a name. */
    templateId(name)
    {
        let base = core.keyFrom(name).toLowerCase().replace(/[^a-z0-9]+/g, "") || "tree";
        let id = base, n = 2;
        while(this.templates[id]){id = `${base}${n++}`;}
        return id;
    }

    async saveAsTemplate()
    {
        let name = prompt("Name for the template:", this.tree?.name ?? "New tree");
        if(!name?.trim()){return;}
        let id = this.templateId(name);
        let copy = core.layoutOnly(this.tree);
        copy.name = name.trim();
        await write({[`skillTemplates/${id}`]: copy});
        this.say(`Saved as the ${esc(copy.name)} template. Unique skills are blank in a template: they're written per character in a campaign.`);
    }

    async deleteTemplate()
    {
        let t = this.templates[this.target.id];
        if(!confirm(`Delete the ${t?.name ?? this.target.id} template? Campaigns using a copy keep theirs.`)){return;}
        await write({[`skillTemplates/${this.target.id}`]: null});
        this.saved = "null";
        this.tree = null;
        let next = Object.keys(this.templates).find((id) => id != this.target.id) ?? null;
        await this.open({kind: "template", id: next});
        this.say("Template deleted.");
    }

    /**
     * Gives a campaign a copy of a template. The campaign keeps its characters' unique skills,
     * who has the tree switched off, and everyone's unlocks (skills that aren't in the new tree
     * simply stop counting).
     */
    async loadTemplateInto(templateId, campaignId)
    {
        let template = this.templates[templateId];
        if(!template){return;}
        let current = (await get(db(`campaigns/${campaignId}/skillTree`))).val();
        if(current?.nodes && !confirm(`Replace ${this.campaignName(campaignId)}'s tree with the ${template.name} template? Characters keep their unique skills and unlocks where the skills still exist.`)){return;}
        if(this.target.kind == "campaign" && this.target.id == campaignId && this.dirty && !confirm("Your unsaved changes to this tree will be lost. Go on?")){return;}

        let copy = clone(template);
        if(current?.characters){copy.characters = current.characters;}
        if(current?.off){copy.off = current.off;}
        copy.templateFrom = templateId;
        await write({[`campaigns/${campaignId}/skillTree`]: copy});
        let n = await this.syncAll(null, campaignId);
        if(this.mode == "character"){await this.open({kind: "campaign", id: campaignId});}
        this.say(`${esc(this.campaignName(campaignId))} now uses a copy of ${esc(template.name)}.` + (n ? ` Updated ${n} character${n == 1 ? "" : "s"}.` : ""));
    }

    /** Start a campaign's tree: blank, or from the old Infused picture and file. */
    async startBlank()
    {
        this.tree = core.blankTree(`${this.campaignName(this.target.id)}`);
        this.markDirty();
        this.drawBody();
        this.say("Started a blank tree. Add skills, then Save.");
    }

    /**
     * One-time move of the old Infused tree (picture + src/skillTree.json) into this campaign
     * and the Infused template. Bonuses everyone already has are recorded as already on their
     * sheets (nothing changes on them), and anyone who has unlocked more skills than their level
     * gets the difference as extra points (from items).
     */
    async importOld()
    {
        let c = this.target.id;
        if(!confirm(`Build ${this.campaignName(c)}'s tree from the old Infused tree? Everyone keeps what they've unlocked; their sheets don't change.`)){return;}
        this.say("Importing…");
        try
        {
            let old = await (await fetch("src/skillTree.json")).json();
            let tree = core.treeFromOld(old, this.actions);
            tree.templateFrom = "infused";
            let fresh = (await get(db(`campaigns/${c}/playerChar`))).val() ?? {};

            //Each character first (so their pages never see the tree without these)
            let changes = {};
            let notes = [];
            for(let [key, data] of Object.entries(fresh))
            {
                if(key == "null" || !data?.stats){continue;}
                let unlocked = core.unlockedSet(tree, data.skillTree);
                let {fields} = core.bonusTotals(tree, key, unlocked);
                changes[`campaigns/${c}/playerChar/${key}/skillBonus`] = Object.keys(fields).length ? fields : null;
                let spent = core.pointInfo(tree, unlocked, 0, 0).spent;
                let extra = Math.max(0, spent - (parseInt(data.stats.lv) || 0));
                if(extra){changes[`campaigns/${c}/playerChar/${key}/skillPoints`] = extra; notes.push(`${key} +${extra}`);}
            }
            await write(changes);
            await write({[`campaigns/${c}/skillTree`]: tree, ...(this.templates.infused ? {} : {"skillTemplates/infused": core.layoutOnly(tree)})});
            await this.open({kind: "campaign", id: c});
            let n = await this.syncAll();
            this.say(`Imported the Infused tree.` + (notes.length ? ` Extra points for skills already unlocked past their level: ${esc(notes.join(", "))}.` : "") + (n ? ` Linked abilities were added to ${n} character${n == 1 ? "" : "s"}' Favorites.` : ""));
        }
        catch(error){this.say(`Import failed: ${esc(error?.message ?? error)}`, true);}
    }

    markDirty()
    {
        this.dirtyNote.textContent = this.dirty ? "Unsaved changes" : "";
    }

    /* ---------------------------------------------------------------------------- *
     *  The body: canvas, skill panel, characters                                    *
     * ---------------------------------------------------------------------------- */

    drawBody()
    {
        let body = this.body;
        body.innerHTML = "";
        this.markDirty();

        if(!this.tree)
        {
            let none = this.el("div", "campaignSection bg-stone objectBorder");
            if(this.mode == "templates")
            {
                none.innerHTML = `<h4>No templates yet</h4><p class="campaignNote">Make one with <b>New template</b>, or open a player's <b>Skill Tree</b> and save their campaign's tree as a template.</p>`;
                body.appendChild(none);
                return;
            }
            none.innerHTML = `<h4>${esc(this.campaignName(this.target.id))} has no skill tree</h4><p class="campaignNote">Players don't see a Skill Tree tab until it has one.</p>`;
            let line = this.el("div", "campaignLine");
            let blank = this.el("button", "rowButton", "Start a blank tree");
            blank.onclick = () => this.startBlank();
            line.appendChild(blank);
            let importBtn = this.el("button", "rowButton", "Import the old Infused tree");
            importBtn.onclick = () => this.importOld();
            line.appendChild(importBtn);
            none.appendChild(line);
            none.appendChild(this.el("p", "campaignNote", "Or use <b>Load</b> above to give it a copy of a template."));
            body.appendChild(none);
            return;
        }

        let cols = this.el("div", "stColumns");
        let left = this.el("div", "stLeft");
        let right = this.el("div", "stRight");
        cols.append(left, right);
        body.appendChild(cols);

        // --- Canvas ---
        let canvasCard = this.el("div", "campaignSection bg-stone objectBorder stCanvasCard");
        let bar = this.el("div", "stToolbar");
        let tool = (text, title, onclick, cls = "") => {let b = this.el("button", `rowButton ${cls}`, text); b.type = "button"; b.title = title; b.onclick = onclick; bar.appendChild(b); return b;};
        tool("+ Skill", "Add a skill (joined to the selected one, if any)", () => this.addNode());
        this.connectBtn = tool("Connect", "Click two skills to add or remove the line between them", () => this.setConnecting(!this.connecting));
        tool("Delete skill", "Delete the selected skill", () => this.deleteNode(), "stDanger");
        bar.appendChild(this.el("span", "stGap"));
        tool("−", "Zoom out", () => this.setZoom(this.zoom - 25));
        tool("+", "Zoom in", () => this.setZoom(this.zoom + 25));
        let fullBtn = tool("", "Full screen", () => {});
        canvasCard.appendChild(bar);
        this.hint = this.el("p", "campaignNote stHint", this.defaultHint());
        canvasCard.appendChild(this.hint);
        this.canvas = this.el("div", "stCanvas");
        canvasCard.appendChild(this.canvas);
        left.appendChild(canvasCard);
        fullScreenButton(fullBtn, canvasCard);
        this.drawCanvas();

        if(this.mode == "character"){left.appendChild(this.characterCard());}
        left.appendChild(this.settingsCard());

        // --- Selected skill ---
        this.panel = this.el("div", "campaignSection bg-stone objectBorder stPanel");
        right.appendChild(this.panel);
        this.drawPanel();
    }

    defaultHint()
    {
        if(this.mode == "character"){return `Bright = unlocked by ${esc(this.character)}, light ring = they could unlock next, dark = locked, ★ = unique per character. Drag skills to move them (for everyone in ${esc(this.campaignName(this.live))}); click one to edit it.`;}
        return "Drag skills to move them. Click one to edit it. ★ = unique per character (written per character in a campaign).";
    }

    /** One character: what they've unlocked, and what they could unlock next. */
    charState()
    {
        let data = this.chars[this.character] ?? {};
        let unlocked = core.unlockedSet(this.tree, data.skillTree);
        let points = core.pointInfo(this.tree, unlocked, data.stats?.lv, data.skillPoints);
        let available = new Set(Object.keys(this.tree.nodes).filter((id) => core.unlockProblem(this.tree, id, this.character, unlocked, points) == ""));
        return {data, unlocked, points, available};
    }

    setZoom(level)
    {
        this.zoom = Math.min(300, Math.max(50, level));
        let svg = this.canvas?.querySelector("svg");
        if(svg){svg.style.width = `${this.zoom}%`;}
    }

    setConnecting(on, quiet)
    {
        this.connecting = on;
        if(!on || !this.linkFrom){this.linkFrom = null;} //Connect starts fresh: click the two skills to join
        if(this.connectBtn){this.connectBtn.classList.toggle("on", on);}
        if(this.hint){this.hint.innerHTML = on ? (this.linkFrom ? "Click another skill to add or remove its line. Esc or Connect again to stop." : "Click the first skill.") : this.defaultHint();}
        if(!quiet && this.canvas){this.drawCanvas();}
    }

    drawCanvas()
    {
        let state = this.mode == "character" ? this.charState() : {};
        let svg = core.drawTree(this.canvas, this.tree, {editing: true, showState: this.mode == "character", unlocked: state.unlocked, available: state.available, selected: this.selected, character: this.forChar});
        svg.style.width = `${this.zoom}%`;
        if(this.linkFrom){svg.querySelector(`.stNode[data-id="${CSS.escape(this.linkFrom)}"]`)?.classList.add("linkFrom");}
        svg.querySelector(".stBackground").addEventListener("click", () => {if(!this.connecting){this.select(null);}});

        //Drag to move; a click without moving selects (or connects)
        for(let g of svg.querySelectorAll(".stNode"))
        {
            let id = g.dataset.id;
            g.addEventListener("pointerdown", (e) =>
            {
                if(e.button != 0){return;}
                e.preventDefault();
                let node = this.tree.nodes[id];
                let start = core.treePoint(svg, e);
                let from = {x: node.x, y: node.y};
                let moved = false;
                g.setPointerCapture(e.pointerId);

                let move = (ev) =>
                {
                    let p = core.treePoint(svg, ev);
                    let dx = p.x - start.x, dy = p.y - start.y;
                    if(!moved && Math.hypot(dx, dy) < 4){return;}
                    moved = true;
                    node.x = Math.round(Math.min(this.tree.width, Math.max(0, from.x + dx)) / 5) * 5;
                    node.y = Math.round(Math.min(this.tree.height, Math.max(0, from.y + dy)) / 5) * 5;
                    g.setAttribute("transform", `translate(${node.x} ${node.y})`);
                    for(let [lid, link] of Object.entries(this.tree.links))
                    {
                        if(link.a != id && link.b != id){continue;}
                        let line = svg.querySelector(`line[data-link="${CSS.escape(lid)}"]`);
                        let a = this.tree.nodes[link.a], b = this.tree.nodes[link.b];
                        line?.setAttribute("x1", a.x); line?.setAttribute("y1", a.y); line?.setAttribute("x2", b.x); line?.setAttribute("y2", b.y);
                    }
                };
                let up = () =>
                {
                    g.removeEventListener("pointermove", move);
                    g.removeEventListener("pointerup", up);
                    g.removeEventListener("pointercancel", up);
                    if(moved){this.markDirty(); return;}
                    this.clickNode(id);
                };
                g.addEventListener("pointermove", move);
                g.addEventListener("pointerup", up);
                g.addEventListener("pointercancel", up);
            });
            g.addEventListener("keydown", (e) => {if(e.key == "Enter" || e.key == " "){e.preventDefault(); this.clickNode(id);}});
        }
    }

    clickNode(id)
    {
        if(this.connecting)
        {
            if(!this.linkFrom || this.linkFrom == id){this.linkFrom = id; this.selected = id; this.setConnecting(true); this.drawPanel(); return;}
            this.toggleLink(this.linkFrom, id);
            return;
        }
        this.select(id);
    }

    select(id)
    {
        this.selected = id;
        this.drawCanvas();
        this.drawPanel();
    }

    toggleLink(a, b)
    {
        let found = Object.entries(this.tree.links).find(([, l]) => (l.a == a && l.b == b) || (l.a == b && l.b == a));
        if(found){delete this.tree.links[found[0]];}
        else{this.tree.links[core.newId("l")] = {a, b};}
        this.markDirty();
        this.drawCanvas();
    }

    addNode()
    {
        let near = this.tree.nodes[this.selected];
        let id = core.newId("s");
        let x = near ? Math.min(this.tree.width - 60, near.x + 150) : this.tree.width / 2;
        let y = near ? near.y : this.tree.height / 2;
        this.tree.nodes[id] = {x, y, r: 50, name: "New skill", desc: "", icon: ""};
        if(near){this.tree.links[core.newId("l")] = {a: this.selected, b: id};}
        this.markDirty();
        this.select(id);
    }

    deleteNode()
    {
        let id = this.selected;
        if(!id){this.say("Click a skill first, then Delete skill.", true); return;}
        let node = this.tree.nodes[id];
        if(!confirm(`Delete "${node.name || node.label || "this skill"}"? Anyone who unlocked it gets the point back when you Save.`)){return;}
        delete this.tree.nodes[id];
        for(let [lid, l] of Object.entries(this.tree.links)){if(l.a == id || l.b == id){delete this.tree.links[lid];}}
        for(let own of Object.values(this.tree.characters ?? {})){delete own?.[id];}
        this.selected = null;
        this.markDirty();
        this.drawCanvas();
        this.drawPanel();
    }

    /** The tree's own settings: name, meter, background and size. */
    settingsCard()
    {
        let card = this.el("details", "campaignSection bg-stone objectBorder stSettings");
        card.innerHTML = `<summary><h4>Tree settings</h4></summary>`;
        let t = this.tree;
        let row = (label, input, note) => {let r = this.el("label", "stField"); r.append(label, input); if(note){r.appendChild(this.el("small", "", note));} card.appendChild(r); return input;};
        let text = (value, on) => {let i = this.el("input"); i.value = value ?? ""; i.oninput = () => {on(i.value); this.markDirty();}; return i;};
        let number = (value, on) => {let i = this.el("input"); i.type = "number"; i.value = value; i.onchange = () => {on(parseInt(i.value) || 0); this.markDirty(); this.drawCanvas();}; return i;};

        row("Name ", text(t.name, (v) => t.name = v));
        row("Meter name ", text(t.meter?.name, (v) => {t.meter.name = v; if(v && !t.meter.stat){t.meter.stat = v == "Infusion Rate" ? "InfusedRate" : core.keyFrom(v).replace(/\s+/g, "");}}), "A % skills add to, like Infusion Rate. Leave empty for none.");
        row("Saved on the sheet as ", text(t.meter?.stat, (v) => t.meter.stat = core.keyFrom(v)), "Infusion Rate uses InfusedRate (it's what dice rolls read).");
        let colour = this.el("input");
        colour.type = "color";
        colour.value = /^#[0-9a-f]{6}$/i.test(t.background ?? "") ? t.background : "#4d4d45";
        colour.oninput = () => {t.background = colour.value; this.markDirty(); this.drawCanvas();};
        row("Background ", colour);
        row("Width ", number(t.width, (v) => t.width = Math.max(400, Math.min(6000, v))));
        row("Height ", number(t.height, (v) => t.height = Math.max(300, Math.min(6000, v))));
        return card;
    }

    /* ---------------------------------------------------------------------------- *
     *  The selected skill                                                          *
     * ---------------------------------------------------------------------------- */

    drawPanel()
    {
        let p = this.panel;
        if(!p){return;}
        p.innerHTML = "";
        let id = this.selected;
        let node = this.tree?.nodes?.[id];
        if(!node)
        {
            p.innerHTML = `<h4>Skill</h4><p class="campaignNote">Click a skill on the tree to edit it, or + Skill to add one.</p>`;
            return;
        }

        let el = this.el;
        let changed = (redraw = false) => {this.markDirty(); if(redraw){this.drawCanvas();}};
        p.appendChild(el("h4", "", node.unique ? "Skill (unique per character)" : "Skill"));

        //Same for everyone / unique
        let mode = el("div", "stToggle");
        for(let [value, label] of [[false, "Same for everyone"], [true, "Unique per character"]])
        {
            let b = el("button", "rowButton", label);
            b.type = "button";
            b.classList.toggle("on", !!node.unique == value);
            b.onclick = () => {if(!!node.unique == value){return;} node.unique = value || undefined; if(!value){delete node.unique;} changed(true); this.drawPanel();};
            mode.appendChild(b);
        }
        p.appendChild(mode);

        //Where the name, text, effects and abilities live: the skill, or this character's version
        let content = node;
        if(node.unique)
        {
            let label = el("label", "stField");
            label.append("Name you see ");
            let i = el("input");
            i.value = node.name ?? "";
            i.placeholder = "e.g. Infusion ability 1";
            i.oninput = () => {node.name = i.value; changed();};
            label.appendChild(i);
            p.appendChild(label);

            if(this.mode != "character")
            {
                p.appendChild(el("p", "campaignNote", "Each character's version is written from their Skill Tree button on the Campaigns screen. In a template these start blank."));
                content = null;
            }
            else
            {
                p.appendChild(el("p", "campaignNote", `Below is ${esc(this.character)}'s own version of this skill.`));
                ((this.tree.characters ??= {})[this.forChar] ??= {})[id] ??= {}; //(Empty until written: doesn't count as a change)
                content = this.tree.characters[this.forChar][id];
            }
        }
        else if(this.mode == "character")
        {
            p.appendChild(el("p", "campaignNote", `Shared: changes here apply to everyone in ${esc(this.campaignName(this.live))}.`));
        }

        if(this.mode == "character"){p.appendChild(this.unlockRow(id, node));}

        if(content)
        {
            let nameRow = el("label", "stField");
            nameRow.append(node.unique ? `${this.forChar}'s name for it ` : "Name ");
            let name = el("input");
            name.value = content.name ?? "";
            name.oninput = () => {content.name = name.value; changed();};
            nameRow.appendChild(name);
            p.appendChild(nameRow);

            p.appendChild(el("div", "stLabel", "Description"));
            let area = el("textarea", "stDesc");
            area.style.height = "180px";
            p.appendChild(area);
            richEditor(area);
            area.value = content.desc ?? "";
            area.addEventListener("input", () => {content.desc = area.value; changed();});

            p.appendChild(this.effectsBox(content, changed));
            p.appendChild(this.abilitiesBox(content, node, changed));
        }

        //Picture and size (shared)
        p.appendChild(this.iconBox(node, changed));
        let size = el("label", "stField");
        size.append("Size ");
        let range = el("input");
        range.type = "range"; range.min = "25"; range.max = "100"; range.value = node.r ?? 50;
        range.oninput = () => {node.r = parseInt(range.value); changed(true);};
        size.appendChild(range);
        p.appendChild(size);

        let flags = el("div", "stFlags");
        let check = (label, key, title) =>
        {
            let l = el("label", "stCheck");
            let c = el("input");
            c.type = "checkbox";
            c.checked = !!node[key];
            c.onchange = () => {if(c.checked){node[key] = true;} else{delete node[key];} changed(true);};
            l.title = title;
            l.append(c, ` ${label}`);
            flags.appendChild(l);
        };
        check("Starting skill (free)", "start", "Everyone has it from the start; the tree grows from here");
        check("Just a step on the path", "step", "Not listed with the player's abilities (like the old Empty circles)");
        p.appendChild(flags);
    }

    /** Numbers a skill adds: ability scores, other sheet stats and the meter. */
    effectsBox(content, changed)
    {
        let el = this.el;
        let box = el("div", "stEffects");
        box.appendChild(el("div", "stLabel", "Adds to the sheet"));
        content.effects ??= {};
        let grid = el("div", "stEffectGrid");
        let field = (key, label) =>
        {
            let l = el("label");
            let i = el("input");
            i.type = "number";
            i.value = parseInt(content.effects[key]) || "";
            i.placeholder = "0";
            i.oninput = () => {let n = parseInt(i.value) || 0; if(n){content.effects[key] = n;} else{delete content.effects[key];} changed();};
            l.append(label, i);
            grid.appendChild(l);
        };
        for(let a of core.ABILITIES){field(a, a.slice(0, 3));}
        field("All", "All 6");
        for(let [stat, label] of core.STAT_EFFECTS){field(stat, label);}
        if(this.tree.meter?.name){field("meter", `${this.tree.meter.name} %`);}
        box.appendChild(grid);
        box.appendChild(el("small", "campaignNote", "Leave at 0 for a skill that's only text."));
        return box;
    }

    /** Abilities the skill puts in the player's Favorites when unlocked. */
    abilitiesBox(content, node, changed)
    {
        let el = this.el;
        let box = el("div", "stAbilities");
        box.appendChild(el("div", "stLabel", "Adds to Favorites"));
        content.abilities ??= {};
        let list = el("ul", "stAbilityList");
        let draw = () =>
        {
            list.innerHTML = "";
            for(let [key, a] of Object.entries(content.abilities))
            {
                if(a.own){continue;}
                let li = el("li", "", `${esc(a.name)} <small>(${esc(a.tag)})</small> `);
                let x = el("button", "rowButton stDanger", "Remove");
                x.type = "button";
                x.onclick = () => {delete content.abilities[key]; changed(); draw();};
                li.appendChild(x);
                list.appendChild(li);
            }
            if(!list.children.length){list.innerHTML = `<li class="campaignNote">None linked.</li>`;}
        };
        draw();
        box.appendChild(list);

        //Pick an ability: tag, then name (typing suggests names)
        let line = el("div", "campaignLine");
        let tag = el("select");
        for(let t of Object.keys(this.actions).sort()){let o = document.createElement("option"); o.value = t; o.textContent = t; tag.appendChild(o);}
        tag.value = this.actions[this.tree.name] ? this.tree.name : (this.actions["Infused"] ? "Infused" : tag.value);
        let name = el("input");
        name.placeholder = "Ability name";
        let listId = core.newId("dl");
        name.setAttribute("list", listId);
        let options = el("datalist");
        options.id = listId;
        let fill = () => {options.innerHTML = ""; for(let n of Object.keys(this.actions[tag.value] ?? {}).sort()){let o = document.createElement("option"); o.value = n; options.appendChild(o);}};
        tag.onchange = fill;
        fill();
        let add = el("button", "rowButton stLinkBtn", "Link");
        add.type = "button";
        let note = el("small", "campaignNote", "");
        add.onclick = () =>
        {
            let found = core.findAbilityNamed(this.actions, tag.value, name.value.trim());
            if(!found){note.textContent = `No ability called "${name.value.trim()}" under ${tag.value}.`; return;}
            let key = core.newId("a");
            content.abilities[key] = {tag: tag.value, name: found.name ?? name.value.trim()};
            name.value = "";
            note.textContent = "";
            changed();
            draw();
        };
        //Same name as the skill? Offer it
        let match = Object.entries(this.actions).flatMap(([t, l]) => Object.keys(l ?? {}).filter((n) => n.toLowerCase() == String(content.name ?? "").trim().toLowerCase()).map((n) => [t, n]))[0];
        line.append(tag, name, options, add);
        box.appendChild(line);
        if(match && !Object.values(content.abilities).some((a) => a.name == match[1]))
        {
            let quick = el("button", "rowButton", `Link "${esc(match[1])}" (same name)`);
            quick.type = "button";
            quick.onclick = () => {content.abilities[core.newId("a")] = {tag: match[0], name: match[1]}; changed(); this.drawPanel();};
            box.appendChild(quick);
        }

        //A new ability from this skill's own name and text
        let own = el("label", "stCheck");
        let c = el("input");
        c.type = "checkbox";
        let ownKey = Object.keys(content.abilities).find((k) => content.abilities[k].own);
        c.checked = !!ownKey;
        c.onchange = () => {if(c.checked){content.abilities[core.newId("a")] = {own: true};} else{for(let [k, a] of Object.entries(content.abilities)){if(a.own){delete content.abilities[k];}}} changed();};
        own.append(c, ` Also make a new ability from this skill's name and text (in Favorites under "${esc(core.keyFrom(this.tree.abilityTag || this.tree.name || "Skill Tree"))}")`);
        box.appendChild(own);
        box.appendChild(note);
        return box;
    }

    /** The skill's picture: a built-in one, an upload, or none. */
    iconBox(node, changed)
    {
        let el = this.el;
        let box = el("div", "stIcon");
        box.appendChild(el("div", "stLabel", "Picture"));
        let row = el("div", "stIconRow");
        let preview = el("div", "stIconPreview");
        let show = () => {preview.innerHTML = node.icon ? `<img src="${esc(node.icon)}" alt="">` : "<span>none</span>";};
        show();
        row.appendChild(preview);

        let pick = el("div", "stIconPick");
        for(let name of [...core.BUILT_IN_ICONS, ""])
        {
            let b = el("button", "stIconChoice");
            b.type = "button";
            b.title = name || "No picture";
            b.innerHTML = name ? `<img src="images/skillIcons/${name}.png" alt="${name}">` : "∅";
            b.onclick = () => {node.icon = name ? `images/skillIcons/${name}.png` : ""; show(); changed(true);};
            pick.appendChild(b);
        }
        row.appendChild(pick);
        box.appendChild(row);

        let upload = el("label", "rowButton stUpload", "Upload picture");
        let file = el("input");
        file.type = "file";
        file.accept = "image/*";
        file.hidden = true;
        upload.appendChild(file);
        let note = el("small", "campaignNote", "");
        file.onchange = async () =>
        {
            if(!file.files?.[0]){return;}
            note.textContent = "Uploading…";
            try
            {
                let small = await imageCompression(file.files[0], {maxSizeMB: 0.2, maxWidthOrHeight: 256, useWebWorker: true});
                let snapshot = await uploadBytes(sRef(storage, `images/skillIcons/${core.newId("icon")}`), small);
                node.icon = await getDownloadURL(snapshot.ref);
                show();
                changed(true);
                note.textContent = "Uploaded. Save to keep it on the tree.";
            }
            catch(error){note.textContent = `Upload failed: ${error?.message ?? error}`;}
        };
        box.append(upload, note);
        return box;
    }

    /* ---------------------------------------------------------------------------- *
     *  Characters                                                                  *
     * ---------------------------------------------------------------------------- */

    /** One character: unlock or lock the selected skill for them (no rules: you're the DM). */
    unlockRow(id, node)
    {
        let el = this.el;
        let box = el("div", "stUnlockRow");
        let {unlocked, points} = this.charState();
        let who = esc(this.character);
        if(node.start){box.innerHTML = `<b>Starting skill:</b> ${who} always has it.`; return box;}

        let has = unlocked.has(id);
        box.innerHTML = has ? `<b>Unlocked</b> by ${who}. ` : `<b>Locked</b> for ${who}. `;
        if(!has)
        {
            let problem = core.unlockProblem(this.tree, id, this.character, unlocked, points);
            if(problem){box.appendChild(el("small", "campaignNote", `(For them: ${esc(problem)}) `));}
        }
        let b = el("button", "rowButton", has ? "Lock" : "Unlock for them");
        b.type = "button";
        b.onclick = async () =>
        {
            b.disabled = true;
            await write({[`campaigns/${this.live}/playerChar/${this.character}/skillTree/${id}`]: has ? null : "active"});
            await this.syncAll(this.character);
            this.say(`${has ? "Locked" : "Unlocked"} ${esc(node.name || node.label || "the skill")} for ${who}.` + (this.dirty ? " (Save your other changes so their sheet uses them too.)" : ""));
            this.drawCanvas();
            this.drawPanel();
            this.redrawCharacterCard();
        };
        box.appendChild(b);
        return box;
    }

    redrawCharacterCard()
    {
        let old = this.root.querySelector(".stCharCard");
        if(old){old.replaceWith(this.characterCard());}
    }

    /** One character: points, extra points, tree on/off, reset, sheet, and what the tree gives them. */
    characterCard()
    {
        let el = this.el;
        let key = this.character;
        let c = this.live;
        let card = el("div", "campaignSection bg-stone objectBorder stCharCard");
        let {data, unlocked, points} = this.charState();
        if(!data.stats)
        {
            card.innerHTML = `<h4>${esc(key)}</h4><p class="campaignNote">${esc(key)} has no character sheet in ${esc(this.campaignName(c))}.</p>`;
            return card;
        }
        let extra = parseInt(data.skillPoints) || 0;
        let off = !!this.tree.off?.[key];
        let uniqueIds = Object.keys(this.tree.nodes).filter((id) => this.tree.nodes[id].unique);
        let written = uniqueIds.filter((id) => this.tree.characters?.[key]?.[id]?.name).length;
        let shownName = data.charName || key;
        card.appendChild(el("h4", "", `${esc(shownName)}${this.login && this.login != shownName ? ` <small>(${esc(this.login)}'s character)</small>` : ""}`));

        let facts = el("table", "campaignPlayers stFacts");
        let fact = (label, value) => {let tr = el("tr"); tr.append(el("th", "", label), el("td", "", value)); facts.appendChild(tr); return tr.lastChild;};
        fact("Level", esc(data.stats.lv ?? "?"));
        fact("Skill points", `${points.spent} used of ${points.total} (${Math.max(0, points.left)} left)${points.left < 0 ? ` <b class="stOver">${-points.left} over</b>` : ""}`);
        let extraCell = fact("Extra points", "");
        let minus = el("button", "rowButton", "−"), plusBtn = el("button", "rowButton", "+"), shown = el("span", "stExtra", String(extra));
        let setExtra = async (n) =>
        {
            n = Math.max(0, n);
            await write({[`campaigns/${c}/playerChar/${key}/skillPoints`]: n || null});
            data.skillPoints = n;
            this.drawCanvas();
            this.redrawCharacterCard();
        };
        minus.onclick = () => setExtra(extra - 1);
        plusBtn.onclick = () => setExtra(extra + 1);
        extraCell.append(minus, shown, plusBtn, el("small", "campaignNote", " from items"));
        if(uniqueIds.length){fact("Unique skills written", `${written} of ${uniqueIds.length}`);}

        let bonus = data.skillBonus ?? {};
        let bonusLines = [];
        for(let a of core.ABILITIES){if(bonus[`${a}-ext`]){bonusLines.push(`${a} +${bonus[`${a}-ext`]}`);}}
        for(let [stat, label] of core.STAT_EFFECTS){if(bonus[stat]){bonusLines.push(`${label} ${bonus[stat] > 0 ? "+" : ""}${bonus[stat]}`);}}
        if(this.tree.meter?.stat && bonus[this.tree.meter.stat]){bonusLines.push(`${esc(this.tree.meter.name)} ${bonus[this.tree.meter.stat]}%`);}
        fact("On their sheet", bonusLines.length ? esc(bonusLines.join(", ")) : "Nothing yet");
        let favs = Object.values(data.skillFavorites ?? {}).flatMap((names) => Object.keys(names ?? {}));
        fact("In their Favorites", favs.length ? esc(favs.join(", ")) : "Nothing yet");
        card.appendChild(facts);

        let line = el("div", "campaignLine");
        let toggle = el("button", "rowButton", off ? "Give them the tree" : "Switch tree off");
        toggle.title = off ? "They get the Skill Tree tab again" : "Hides their Skill Tree tab and takes the tree's bonuses off their sheet";
        toggle.onclick = async () =>
        {
            if(this.dirty && !confirm("This saves your other changes to the tree too. Go on?")){return;}
            this.tree.off ??= {};
            if(off){delete this.tree.off[key];} else{this.tree.off[key] = true;}
            await this.save();
            this.drawBody();
        };
        let reset = el("button", "rowButton stDanger", "Reset their tree");
        reset.onclick = async () =>
        {
            if(!confirm(`Reset ${key}'s skill tree? They get all their points back, and the tree's bonuses and abilities come off.`)){return;}
            let keep = {};
            for(let id of core.startIds(this.tree)){keep[id] = "active";}
            if(!Object.keys(keep).length){keep.start1 = "active";}
            await write({[`campaigns/${c}/playerChar/${key}/skillTree`]: keep});
            await this.syncAll(key);
            this.say(`Reset ${esc(key)}'s tree.`);
            this.drawBody();
        };
        let sheet = el("button", "rowButton", "Open their sheet");
        sheet.title = "Their character sheet, in a new tab";
        sheet.onclick = () => window.open(`sheet.html?campaign=${encodeURIComponent(c)}&char=${encodeURIComponent(key)}`, "_blank");
        line.append(toggle, reset, sheet);
        card.appendChild(line);
        if(off){card.appendChild(el("p", "campaignNote", "The tree is switched off for them: no Skill Tree tab and no bonuses."));}
        return card;
    }
}
