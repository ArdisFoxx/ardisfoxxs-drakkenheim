/**
 * Clickable tiles, with no other module required.
 *
 * A tile becomes clickable through its "Drakkenheim" settings (Tile config > Appearance), stored in
 * flags["ardisfoxxs-drakkenheim"].click = { enabled, target, sound }.
 *
 * `target` is a UUID (journal, journal page, scene, actor, item, table or macro) or the word "party".
 * A UUID from one of this module's compendiums opens the copy imported into the world when there is one.
 */
const MODULE_ID = "ardisfoxxs-drakkenheim";
const DRAG_LIMIT = 6; // Pixels the pointer may move and still count as a click

const t = (key, data) => game.i18n.format(`AFD.ClickTiles.${key}`, data ?? {});
const warn = (key, data) => { ui.notifications.warn(t(key, data)); };

let pressed = null;

export function init() {
  Hooks.on("canvasReady", activateListeners);
  Hooks.on("renderTileConfig", addConfigFields);
}

/* -------------------------------------------- */
/*  Clicking                                    */
/* -------------------------------------------- */

function activateListeners() {
  const view = canvas.app?.view;
  if ( !view || view.dataset.afdClickTiles ) return;
  view.dataset.afdClickTiles = "true";
  view.addEventListener("pointerdown", event => {
    const tile = event.button === 0 ? tileAt(event) : null;
    pressed = tile ? { tile, x: event.clientX, y: event.clientY } : null;
  });
  view.addEventListener("pointerup", event => {
    const start = pressed;
    pressed = null;
    if ( !start || (event.button !== 0) ) return;
    if ( Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_LIMIT ) return;
    if ( tileAt(event) === start.tile ) clickTile(start.tile);
  });
  view.addEventListener("pointermove", event => {
    view.classList.toggle("afd-clickable", !event.buttons && !!tileAt(event));
  });
}

/** The topmost clickable tile under the pointer, or null. Only while the Token layer's select tool is in use. */
function tileAt(event) {
  if ( !canvas.ready || !canvas.tokens.active || (game.activeTool !== "select") ) return null;
  if ( canvas.tokens.hover || canvas.notes?.hover ) return null;
  const point = canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY });
  let found = null;
  for ( const tile of canvas.scene.tiles ) {
    if ( tile.hidden || !tile.getFlag(MODULE_ID, "click")?.enabled || !contains(tile, point) ) continue;
    if ( !found || (tile.sort > found.sort) ) found = tile;
  }
  return found;
}

function contains(tile, point) {
  const { x, y, width, height } = bounds(tile);
  const angle = Math.toRadians(-(tile.rotation ?? 0));
  const dx = point.x - (x + (width / 2));
  const dy = point.y - (y + (height / 2));
  const rx = (dx * Math.cos(angle)) - (dy * Math.sin(angle));
  const ry = (dx * Math.sin(angle)) + (dy * Math.cos(angle));
  return (Math.abs(rx) <= (width / 2)) && (Math.abs(ry) <= (height / 2));
}

/** The unrotated rectangle of a tile, allowing for the texture anchor point that v14 positions tiles by. */
function bounds(tile) {
  const width = Math.abs(tile.width);
  const height = Math.abs(tile.height);
  if ( game.release.generation < 14 ) return { x: tile.x, y: tile.y, width, height };
  const { anchorX = 0, anchorY = 0 } = tile.texture;
  return { x: tile.x - (width * anchorX), y: tile.y - (height * anchorY), width, height };
}

async function clickTile(tile) {
  const { target, sound } = tile.getFlag(MODULE_ID, "click");
  if ( sound ) foundry.audio.AudioHelper.play({ src: sound, volume: 0.2, autoplay: true, loop: false }, false);
  if ( target ) await open(target);
}

/* -------------------------------------------- */
/*  Opening targets                             */
/* -------------------------------------------- */

/**
 * Open a document for the current user.
 * @param {string} target  A document UUID, or "party"
 */
export async function open(target) {
  target = target.trim();
  if ( target.toLowerCase() === "party" ) return openParty();
  const doc = await resolve(target);
  if ( !doc ) return;
  const parent = doc.documentName === "JournalEntryPage" ? doc.parent : doc;
  if ( doc.documentName === "Macro" ) return doc.execute();
  if ( doc.documentName === "Scene" ) {
    if ( doc.pack ) return warn("ImportFirst", { name: doc.name });
    if ( !doc.testUserPermission(game.user, "OBSERVER") && !doc.active ) return warn("NoPermission");
    return doc.view();
  }
  if ( !doc.testUserPermission(game.user, "OBSERVER") ) return warn("NoPermission");
  if ( parent.documentName !== "JournalEntry" ) return void parent.sheet.render(true);

  // Simple Quest shows journals from the world in its own window
  const page = doc === parent ? parent.pages.contents.sort((a, b) => a.sort - b.sort)[0] : doc;
  if ( !doc.pack && page && (typeof ui.simpleQuest?.openToPage === "function") ) return void ui.simpleQuest.openToPage(page.uuid);
  parent.sheet.render(true, { pageId: page?.id });
}

function openParty() {
  const party = game.actors.party ?? game.actors.find(a => a.type === "party");
  if ( !party ) return warn("NoParty");
  if ( !party.testUserPermission(game.user, "LIMITED") ) return warn("NoPermission");
  party.sheet.render(true);
}

/** Find the document for a UUID, preferring the copy of a compendium document that was imported into the world. */
async function resolve(uuid) {
  const match = uuid.match(/^Compendium\.([^.]+\.[^.]+)\.(\w+)\.(\w+)(?:\.JournalEntryPage\.(\w+))?$/);
  if ( match ) {
    const [, pack, documentName, id, pageId] = match;
    const source = `Compendium.${pack}.${documentName}.${id}`;
    const collection = game.collections.get(documentName);
    const copy = collection?.find(d => d._stats?.compendiumSource === source) ?? collection?.get(id);
    if ( copy ) return pageId ? (copy.pages.get(pageId) ?? copy) : copy;
    // Compendiums are readable by players, so only the GM may open a journal that has not been imported and shared
    if ( !game.user.isGM && (documentName !== "Macro") ) return void warn("NotImported");
  }
  let doc = null;
  try {
    doc = await fromUuid(uuid);
  } catch(err) {
    console.error(`${MODULE_ID} |`, err);
  }
  if ( !doc ) warn("NotFound", { uuid });
  return doc;
}

/* -------------------------------------------- */
/*  Tile configuration                          */
/* -------------------------------------------- */

function addConfigFields(app, element) {
  const root = element instanceof HTMLElement ? element : element[0];
  const tab = root.querySelector('.tab[data-tab="appearance"]') ?? root.querySelector(".tab");
  if ( !tab || root.querySelector(".afd-click-tiles") ) return;
  const click = app.document.getFlag(MODULE_ID, "click") ?? {};
  const { BooleanField, StringField, FilePathField } = foundry.data.fields;
  const name = key => `flags.${MODULE_ID}.click.${key}`;
  const fieldset = document.createElement("fieldset");
  fieldset.className = "afd-click-tiles";
  const legend = document.createElement("legend");
  legend.textContent = t("Legend");
  fieldset.append(
    legend,
    new BooleanField().toFormGroup({ label: t("Enabled") }, { name: name("enabled"), value: !!click.enabled }),
    new StringField().toFormGroup({ label: t("Target"), hint: t("TargetHint") }, { name: name("target"), value: click.target ?? "" }),
    new FilePathField({ categories: ["AUDIO"] }).toFormGroup({ label: t("Sound") }, { name: name("sound"), value: click.sound ?? "" })
  );
  const input = fieldset.querySelector(`[name="${name("target")}"]`);
  input.addEventListener("drop", event => {
    const { uuid } = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if ( !uuid ) return;
    event.preventDefault();
    event.stopPropagation();
    input.value = uuid;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  tab.append(fieldset);
}
