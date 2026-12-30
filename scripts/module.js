import * as clickTiles from "./click-tiles.js";

Hooks.once("init", () => {
  game.modules.get("ardisfoxxs-drakkenheim").api = { open: clickTiles.open };
  clickTiles.init();
});
