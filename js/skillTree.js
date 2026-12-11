/**
 * skillTree.js — the Skill Tree tab (skillTree.html, shown in an iframe).
 *
 * The tree is one big picture with an HTML <map>: every circle on it is an <area>
 * whose title is the skill's id (e.g. "Strength1", "all2", "start1", or a special
 * infusion like "ferret3"). On load, every circle gets a dark "hide.png" cover.
 * Unlocked skills (saved at playerChar/<Player>/skillTree/<id> = "active") have their
 * cover made see-through.
 *
 * Below the tree it totals the bonuses: +1 to an ability score per ability circle
 * ("all" gives +1 to all six), plus the special infusions, whose names, descriptions
 * and infusion % come from src/skillTree.json. The total infusion % is saved to
 * the character's stats as InfusedRate.
 */

"use strict";
import { ref, onValue } from 'https://www.gstatic.com/firebasejs/9.15.0/firebase-database.js';
import { onAuthStateChanged} from 'https://www.gstatic.com/firebasejs/9.15.0/firebase-auth.js';
import { toTitleCase, auth, database, setDoc, deleteDoc, reload, dbRef, character } from '../js/viMethods.js';

let player;
let wholeSkills;
let skills;
let skillDesc;
let infused = {};
let infusedRate = 0;

/**
 * A circle's id is the skill name plus a one-digit number ("Strength1"); this drops the number.
 */
function getSkillName(skill)
{
    return skill.slice(0, skill.length - 1);
}

// HTML image-map coordinates are fixed pixels for the original 1920px-wide picture.
// This keeps the clickable circles lined up when the picture is shown at another size,
// by rescaling every <area>'s coords whenever the window resizes.
class ResponsiveImageMap {
    constructor(map, img, width) {
        this.img = img;
        this.originalWidth = width;
        this.areas = [];

        for (const area of map.getElementsByTagName('area')) {
            this.areas.push({
                element: area,
                originalCoords: area.coords.split(',')
            });
        }

        window.addEventListener('resize', e => this.resize(e));
        this.resize();
        summonDarkness(map, img)
    }

    resize() 
    {
        const ratio = this.img.offsetWidth / this.originalWidth;

        for (const area of this.areas) 
        {
            const newCoords = [];

            for (const originalCoord of area.originalCoords) 
            {
                newCoords.push(Math.round(originalCoord * ratio));
            }

            area.element.coords = newCoords.join(',');
        }

        placeCovers(this.img);
        return true;
    };
}



// The special-skill descriptions (src/skillTree.json), keyed by character. Loaded once;
// everything that reads skillDesc waits for this first.
const skillDescReady = fetch('src/skillTree.json').then(res => res.json()).then((json) => {skillDesc = json;}).catch((error) => {console.error("Couldn't load the skill trees:", error); skillDesc = {};});

/** Replaces the tree with a note when this character has no skill tree. */
function showNoSkillTree()
{
    let map = document.getElementById("map");
    if(map.dataset.noTree){return;}
    map.dataset.noTree = "1";
    map.innerHTML = `<h4 class="noSkillTree">${toTitleCase(player ?? "This character")} doesn't have a skill tree in this campaign.</h4>`;
}

// Once logged in, listen to this player's unlocked skills and recalculate every bonus
// from scratch each time they change. A brand-new player starts with "start1" unlocked.
onAuthStateChanged(auth, (user) => 
{
    if (!user) 
    {
        alert("You need to login before using this resource. Click Ok and be redirected");
        window.location.href = "loginPage.html?skillTree.html"; 
    } 

    else
    {
        player = character; //This login's character in the live campaign
        
        let skillRef = dbRef(`playerChar/${player}/skillTree`);
        onValue(skillRef, async (snapshot) => 
        {
            await skillDescReady; //The skill descriptions must be loaded first

            //Only some characters have a skill tree (e.g. none in Drunk): show a note, change nothing
            if(!skillDesc?.[player])
            {
                showNoSkillTree();
                return;
            }

            const data = snapshot.val();
            wholeSkills = data;
            skills = {"Strength" : 0, "Dexterity" : 0, "Constitution" : 0, "Intelligence" : 0, "Wisdom" : 0, "Charisma" : 0};

            if(data == null)
            {
                setDoc(`playerChar/${player}/skillTree/start1`, "active");
            }

            else
            {
                for(let key of Object.keys(wholeSkills))
                {
                    let skill = getSkillName(key);
                    document.getElementById(key).style.opacity = "0";
                    
                    if(Object.keys(skills).includes(`${skill}`))
                    {
                        changeSkill(1, skill);
                    }

                    else
                    {
                        switch(skill)
                        {
                            case "all":
                                for(let skill of Object.keys(skills))
                                {
                                    changeSkill(1, skill);
                                }
                                break;

                            case "start":
                                break;

                            case "empty":
                                infused[skill] = "This needs unlocked before you can progress further.";
                                break;

                            default:
                                infused[skillDesc[player][key]["name"]] = skillDesc[player][key]["desc"];
                                infusedRate += skillDesc[player][key]["infusionRate"];
                                if(skillDesc[player][key]["name"] == "Longer Ferret Mode"){changeSkill(1, "Dexterity");}
                                break;
                        }
                    }
                }
                setDoc(`playerChar/${player}/stats/InfusedRate`, `${infusedRate}`);
            }

            updateDisplay();
        });
    }
});

/**
 * Sets up the clickable image map, the popup's Cancel/Unlock buttons, and loads the
 * special-skill descriptions from skillTree.json. parent.skillsLoaded tells the dashboard
 * this tab finished loading so it can hide the tab again.
 */
function init()
{
    let map = document.getElementById('tree');
    let image = document.getElementById('skillImg');
    new ResponsiveImageMap(map, image, 1920);
    setTreeZoom(); //This device's saved zoom
    image.addEventListener("load", () => window.dispatchEvent(new Event("resize"))); //Sizes are only right once the picture is in
    document.getElementById("hideCovers").onclick = function(){handleButtonClick(this);};
    //Clicking outside the popup or pressing Esc is the same as Cancel
    document.getElementById("coverBackdrop").onclick = () => document.getElementById("hideCovers").click();
    document.addEventListener("keydown", (e) => {if(e.key == "Escape" && !document.getElementById("cover").classList.contains("invisible")){document.getElementById("hideCovers").click();}});
    document.getElementById("unlock").onclick = function(){handleButtonClick(this);};
    parent.skillsLoaded = true;
}

/**
 * Puts a dark round cover (images/hide.png) over every circle on the tree, positioned
 * from each <area>'s x,y,radius. The covers are what the player actually clicks.
 */
function summonDarkness(map, image)
{
    for(let token of map.children)
    {
        var newImage = document.createElement("img");
        newImage.src = 'images/hide.png';
        newImage.classList.add("skillCover"); //No frame (see .skillCover in Styles.css)
        newImage.style.border = "none";
        newImage.style.margin = "0px";
        newImage.style.position = "absolute";
        newImage.id = token.title;
        newImage.area = token;
        document.getElementById("map").appendChild(newImage);
        newImage.onclick = handleClick;
    }
    placeCovers(image);
}

/**
 * Moves every cover onto its circle, from the <area> coords (already scaled to the picture's
 * current size). Runs again whenever the picture changes size (window resize or zoom).
 */
function placeCovers(image)
{
    for(let cover of document.querySelectorAll("#map img.skillCover"))
    {
        if(!cover.area){continue;}
        let [x, y, radius] = cover.area.coords.split(",").map((n) => parseInt(n));
        x += image.offsetLeft; y += image.offsetTop;
        cover.style.width = (radius*2) + "px";
        cover.style.height = (radius*2) + "px";
        cover.style.left = (x - radius) + "px";
        cover.style.top = (y - radius) + "px";
    }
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

    let image = document.getElementById("skillImg");
    if(!image){return level;}
    image.style.width = `${level}%`;
    image.style.height = "auto";
    document.getElementById("map").style.overflowX = level > 100 ? "auto" : ""; //Wider than the page: scroll sideways inside the tab
    window.dispatchEvent(new Event("resize")); //Re-fits the circles and covers
    return level;
}
window.setTreeZoom = setTreeZoom;

/**
 * A cover was clicked. If that skill is already unlocked (cover see-through), clicking
 * it un-learns the skill. Otherwise it opens the popup describing the skill.
 */
function handleClick()
{
    if(this.style.opacity == "0")
    {
        deleteDoc(`playerChar/${player}/skillTree/${this.id}`, "active");
        reload(1);
    }

    else
    {
        handleButtonClick(this.id);
    }
}

/**
 * Adds `modifier` to the running bonus total for one ability score.
 */
function changeSkill(modifier, skill)
{
    skills[skill] = skills[skill] + modifier;
}

/**
 * Writes the summary under the tree: the ability-score bonuses, then any special
 * infusion abilities with the total infusion %.
 */
function updateDisplay()
{
    let skillDisplay = document.getElementById("skillDisplay");
    let abilityDisplay = document.getElementById("beast");
    let stat = "";
    let abilities = "";

    for(let key of Object.keys(skills))
    {
        stat += `<li>${key}: +${skills[key]}</li>`;
    }

    skillDisplay.innerHTML = `<p>Plus to Stats:</p> <p><ul>${stat}</ul></p>`;   

    if(Object.keys(infused).length > 0)
    {
        for(let key of Object.keys(infused))
        {
            abilities += `<li>${key}: ${infused[key]}</li>`;
        }
    
        abilityDisplay.innerHTML = `<p>Abilities<ul>${abilities}</ul></p><h3>${abilityDisplay.title} ${infusedRate}%</h3>`;
    }
}

/**
 * Runs the popup (#cover). Depending on what was clicked:
 *   helpBtn    -> explains how the tree works
 *   hideCovers -> Cancel: closes the popup
 *   unlock     -> saves the skill as "active" and reloads
 *   a circle   -> shows that skill's name and what it gives, ready to Unlock
 */
function handleButtonClick(elm)
{
    let viewDiv = document.getElementById("cover");
    viewDiv.classList = "";
    viewDiv.style.zIndex = "1011";
    let viewTitle = document.getElementById("viewTitles");
    let showInstructions = document.getElementById("showInstruction");

    switch(elm.id)
    {
        case "helpBtn":
            viewTitle.innerHTML = "Tech Tree";
            showInstructions.innerHTML = "This is your tech tree, each level up after level one gives you one point to spend on the tree. Once unlocked it can't be undone in game, by clicking on one of the circles it will tell you what it unlocks. If you change your mind about unlocking it, click cancel. If you want to unlock it, click unlock. All your current changes will display underneath the chart.";
            break;
        
        case "hideCovers":
            viewDiv.classList = "invisible";
            break;
        
        case "unlock":
            setDoc(`playerChar/${player}/skillTree/${elm.title}`, "active");
            viewDiv.classList = "invisible";
            reload(1);
            break;
        
        default:
            document.getElementById("unlock").title = elm;
            document.getElementById("unlock").classList.remove("invisible");
            let skill = getSkillName(toTitleCase(elm));
            
            if(Object.keys(skills).includes(`${skill}`))
            {
                viewTitle.innerHTML = skill;
                showInstructions.innerHTML = `+1 to ${skill} ability score.`;
            }

            else
            {
                switch(skill)
                {
                    case "All":
                        viewTitle.innerHTML = skill;
                        showInstructions.innerHTML = `+1 to all 6 ability scores.`;
                        break;

                    case "Start":
                        viewTitle.innerHTML = "Starting";
                        showInstructions.innerHTML = `This is unlocked for Level 1.`;
                        break;

                    case "Empty":
                        viewTitle.innerHTML = "Empty";
                        showInstructions.innerHTML = `This needs unlocked before you can progress further.`;
                        break;

                    default:
                        viewTitle.innerHTML = skillDesc[player][elm]["name"];
                        showInstructions.innerHTML = skillDesc[player][elm]["desc"];
                        break;
                }
            }
            break;
    }
}

init();