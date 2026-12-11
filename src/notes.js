/**
 * notes.js — the Notes tab (notes.html, shown in an iframe on the dashboard).
 *
 * Each player has their own notes at playerChar/<Player>/notes, saved as
 *   { "<Title>": { "desc": "<text>", "pos": <order number 1, 2, 3...> }, ... }
 *
 * View mode: notes are shown as parchment cards in "pos" order, with an Edit/Add button.
 * Edit mode: every card turns into a title box + text box + order dropdown, with a trash
 * icon each, plus Create Note / Cancel / Upload Notes. Upload checks that the order
 * numbers are 1..N with no repeats, then replaces the whole notes object in one write.
 *
 * Every player also has a hidden note called "Placeholder" (pos 0). It's never shown, so it
 * can't be deleted by accident, and it's always saved back, so the notes path is never
 * empty (an empty path broke the page).
 */

"use strict"
import { ref, onValue } from 'https://www.gstatic.com/firebasejs/9.15.0/firebase-database.js';
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/9.15.0/firebase-auth.js';
import { toTitleCase, auth, database, setDoc, deleteDoc, reload, placeBefore, dbRef, character, submitOnEnter } from '../js/viMethods.js';
import { richEditor, richHtml } from '../js/richText.js';

let wholeNotes = {};
let player;
let notesRef;
let currentTitle;
let currentText;
let isFirstRead = true;
let display = document.getElementById("notesDisplay");
let deleteProtection = true;
const NOTE_PLACEHOLDER = "Placeholder";

/**
 * The player's notes without the hidden placeholder ({} if they have none).
 */
function visibleNotes()
{
    let notes = {};
    for(let key of Object.keys(wholeNotes ?? {}))
    {
        if(key != NOTE_PLACEHOLDER){notes[key] = wholeNotes[key];}
    }
    return notes;
}

// Once we know who is logged in, listen to their notes. Only the first read builds the
// page, so a save from another device doesn't wipe out edits in progress.
onAuthStateChanged(auth, (user) => 
{
    player = character; //This login's character in the live campaign
    
    notesRef = dbRef(`playerChar/${player}/notes`);
    onValue(notesRef, (snapshot) => 
    {
        const data = snapshot.val();
        wholeNotes = data;
        
        if(isFirstRead)
        {
            readNotes(player);
            createAddButton();
            isFirstRead = false;
        }
    });
});

/**
 * Leftover from an older version; looks up a button but does nothing with it.
 */
function init()
{
    let button = document.getElementById("enter");
}

/**
 * "Edit/Add Notes" was clicked: switch every card into edit mode.
 */
function handleAddButton()
{
    let notes = document.getElementsByClassName("notes");
    let addButton = document.getElementById("AddButton");

    /**addButton.parentNode.removeChild(addButton);
    while(notes.length > 0)
    {
        notes[0].parentNode.removeChild(notes[0]);
    }**/

    setAddScreen();
}

/**
 * Trash icon on a note. The first click anywhere only shows a warning (deleteProtection);
 * later clicks remove that note's card and drop the last number from every order
 * dropdown, since there is one fewer note. Nothing is saved until "Upload Notes".
 */
function handleDeleteButton()
{
    if(deleteProtection){alert("Are you sure you want to delete this note? Click trash again to confirm."); deleteProtection = false;}
    
    else
    {
        this.parentNode.parentNode.remove();
        
        fixOrderOptions(); //One fewer note, so one fewer order number
    }
}

/**
 * Edit mode: rebuilds each note card as editable fields with a trash icon, renames
 * the main button to "Upload Notes" and adds Create Note and Cancel (Cancel just reloads).
 */
function setAddScreen()
{
    for(let child of display.children)
    {
        if(child.tagName != 'DIV'){continue;}

        let title = child.id.slice(0, child.id.lastIndexOf("-div"));
        let text = wholeNotes[title]["desc"];
        let pos = child.dataset.order; //Its place in the list (1..N), not the saved number
        let display = child.children[0];

        while(display.children.length > 0)
        {
            display.children[0].remove();
        }

        display.classList = "card-body center";
        createEditableNote(title, text, pos, display);   
        display.appendChild(createDeleteButton());
    }

    let upload = document.getElementById("AddButton");
    upload.innerHTML = "Upload Notes";
    upload.onclick = addNote;
    submitOnEnter(document.body, upload); //Enter in a note's title box uploads (the text boxes keep Enter for new lines)

    let createNew = document.createElement("button");
    createNew.innerHTML = "Create Note";
    createNew.onclick = handleCreate;
    placeBefore(createNew, upload);

    let cancel = document.createElement("button");
    cancel.innerHTML = "Cancel";
    cancel.onclick = function(){reload(1);};
    placeBefore(cancel, upload);
}

/**
 * Adds the editing fields for one note into `display`: a title input, a text area,
 * and an order dropdown numbered 1..(number of notes).
 */
function createEditableNote(title, text, pos, display)
{
    let cardTitle = document.createElement("input");
    cardTitle.setAttribute("class", "card-title");
    cardTitle.value = title;
    cardTitle.style.width = "50vw";
    cardTitle.style.display = "block";
    display.appendChild(cardTitle);

    let cardText = document.createElement("textarea");
    cardText.setAttribute("class", "card-text");
    cardText.style.margin = "3px";
    cardText.value = text;
    cardText.style.display = "block";
    cardText.style.width = "50vw";
    cardText.style.height = "20vh";
    display.appendChild(cardText);
    richEditor(cardText); //Formatting toolbar

    let cardPos = document.createElement("select");
    cardPos.style.width = "5vw";
    cardPos.classList.add("center");
    cardPos.id = `${title}-pos`;
    let desc = document.createElement("option");
    desc.value = "";
    desc.innerHTML = "--Select the order you want the note in--";
    cardPos.appendChild(desc);

    for(let i = 1; i < Object.keys(visibleNotes()).length + 1; i++)
    {
        let option = document.createElement("option");
        option.value = `${i}`;
        option.innerHTML = `${i}`;
        cardPos.appendChild(option);
    }

    cardPos.value = `${pos}`;
    cardPos.style.display = "block";
    display.appendChild(cardPos);
}

/**
 * "Create Note": adds a blank "Title"/"Text" note, gives it the next order number,
 * and adds that new number to every other note's order dropdown.
 */
function handleCreate()
{
    let cardDiv = document.createElement("div");
    cardDiv.setAttribute("class", "card notes");
    cardDiv.id = `new-div`;
    let cardBody = document.createElement("div");
    cardBody.setAttribute("class", "card-body center");
    createEditableNote("Title", "Text", "", cardBody);
    cardDiv.appendChild(cardBody);
    cardBody.appendChild(createDeleteButton());
    placeBefore(cardDiv, this);
    
    fixOrderOptions();
    let newSelect = cardBody.querySelector("select");
    newSelect.value = `${newSelect.options.length - 1}`; //New note goes last
}

/**
 * Makes every note's order dropdown offer exactly 1..N (N = notes on the page), keeping
 * each one's choice if it's still in range.
 */
function fixOrderOptions()
{
    let selects = display.querySelectorAll("select");
    let count = selects.length;

    for(let select of selects)
    {
        let chosen = select.value;
        while(select.options.length > 1){select.lastChild.remove();} //Keep the "--Select--" line

        for(let i = 1; i <= count; i++)
        {
            let option = document.createElement("option");
            option.value = `${i}`;
            option.innerHTML = `${i}`;
            select.appendChild(option);
        }

        select.value = parseInt(chosen) <= count ? chosen : "";
    }
}

/**
 * Older helper that reset an edit form back to a blank title. Not called anywhere now.
 */
function setCardScreen(enter, title, pos, text)
{
    let deleteButton = document.getElementById("deleteButton");
    deleteButton.parentNode.removeChild(deleteButton);
    text.parentNode.removeChild(text);
    pos.parentNode.removeChild(pos);
    enter.innerHTML = "Enter";
    title.placeholder = "";
    title.value = "";
}

/**
 * Builds one read-only parchment card for a note (title + text paragraphs).
 */
function createNoteCard(title, text)
{
    let cardDiv = document.createElement("div");
    cardDiv.setAttribute("class", "card notes");
    cardDiv.id = `${title}-div`;
    let cardBody = document.createElement("div");
    cardBody.setAttribute("class", "card-body notes");
    let cardTitle = document.createElement("h5");
    cardTitle.setAttribute("class", "card-title");
    cardTitle.innerHTML = title;
    cardBody.appendChild(cardTitle);

    for(let i = 0; i < text.length; i++) //For each sentence in the card
    {
        let cardText = document.createElement("div");
        cardText.setAttribute("class", "card-text richText");
        cardText.style.margin = "3px";
        cardText.innerHTML = richHtml(text[i]); //Formatting kept, anything unsafe removed
        cardBody.appendChild(cardText);
    }
    
    cardDiv.appendChild(cardBody);
    return cardDiv;
}

/**
 * Adds the big "Edit/Add Notes" button under the notes.
 */
function createAddButton()
{
    let addButton = document.createElement("button");
    addButton.setAttribute("id", "AddButton");
    addButton.innerHTML = "Edit/Add Notes";
    addButton.style.height = "75px";
    addButton.onclick = handleAddButton;

    let noteDisplay = document.getElementById("notesDisplay");
    noteDisplay.appendChild(addButton);
}

/**
 * Makes the trash-can image used to remove a note in edit mode.
 */
function createDeleteButton()
{
    let deleteButton = document.createElement("img");
    deleteButton.setAttribute("src", "images/trashIcon.png");
    deleteButton.setAttribute("id", "deleteButton");
    deleteButton.onclick = handleDeleteButton;
    return deleteButton;
}

/**
 * "Upload Notes": reads every edit card back out of the page, checks the order numbers
 * are 1..N with no gaps or repeats (alerts if not), then replaces the player's whole
 * notes object in the database and reloads.
 */
async function addNote()
{
    let poses = [];
    let notes = {};
    let upload = true;

    try 
    {
        for(let child of display.children)
        {
            if(child.tagName != 'DIV'){continue;}
            
            let body = child.children[0];
            let title = body.querySelector("input.card-title").value;
            let text = body.querySelector("textarea").value; //The formatting box keeps its text here
            let pos = parseInt(body.querySelector("select").value);

            if(!poses.includes(pos)){poses.push(pos);}
            else{alert("Can't have repeating order positions."); upload = false;}

            notes[title] = {"desc" : text, "pos" : pos};
        }

        for(let i = 1; i < Object.keys(notes).length + 1; i++)
        {
            if(!poses.includes(i))
            {
                alert(`Missing note in the ${i} position of order`);
                upload = false;
            }
        }

        //Keep the hidden placeholder (a player can't have a real note with that title)
        if(notes[NOTE_PLACEHOLDER] != undefined){alert(`"${NOTE_PLACEHOLDER}" is a reserved title, please rename that note.`); upload = false;}
        notes[NOTE_PLACEHOLDER] = {"desc" : "Placeholder", "pos" : 0};

        if(upload)
        {
            setDoc(`playerChar/${player}/notes`, null);
            setDoc(`playerChar/${player}/notes`, notes);
            reload(1);
        }
    } 
    
    catch (e) 
    {
        console.error("Error adding document: ", e);
    }
}

/**
 * Clears the notes area and shows every note as a card, sorted by its "pos" number.
 */
async function readNotes() //Need to do manual
{
    display = document.getElementById("notesDisplay");
    display.innerHTML = "";
    let orderedNotes = {};

    let notes = visibleNotes(); //The hidden placeholder isn't shown

    //Sort by saved order number. Shown 1..N even if the saved numbers have gaps (older
    //saves put the placeholder at 1), so nothing goes missing.
    let keys = Object.keys(notes).sort((a, b) => (parseInt(notes[a]["pos"]) || 0) - (parseInt(notes[b]["pos"]) || 0));

    keys.forEach((key, index) =>
    {
        let card = createNoteCard(key, [notes[key]["desc"]]);
        card.dataset.order = `${index + 1}`;
        display.appendChild(card);
    });

    //for(let key of document.getElementsByClassName("card-body")){key.onclick = handleCardClick;}
}

window.onload = init;
