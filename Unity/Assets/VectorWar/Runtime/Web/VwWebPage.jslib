mergeInto(LibraryManager.library, {
  // Reports the lobby state (JSON) to the page around the game; see WebGLTemplates/VectorWar.
  VwWebPage_Publish: function (json) {
    document.dispatchEvent(new CustomEvent("vectorwar", { detail: JSON.parse(UTF8ToString(json)) }));
  }
});
