(function(RW){
'use strict';

const HMApp = RW.HMApp = RW.HMApp || {};

let genPanel = null;
let v3Panel = null;
let bound = false;

HMApp.onMapReady = function(mapCtx) {
  const genBody = document.getElementById('hmGenBody');
  const v3Body  = document.getElementById('hmV3Body');
  if (!genBody || !v3Body) return;

  genPanel = new RW.HMGeneratorPanel(genBody, mapCtx);
  v3Panel  = new RW.HMView3DPanel(v3Body, Object.assign({}, mapCtx, {
    getGeneratorLevel: () => genPanel ? genPanel.level : null
  }));
  genPanel.build();
  v3Panel.build();
};

// Rebuild localized captions after a language switch. Only the reference
// panel is re-created, so procedural-generator values stay untouched and the
// loaded image plus color assignments remain on the instance.
HMApp.refreshLanguage = function() {
  if (genPanel) {
    if (typeof genPanel.relocalize === 'function') genPanel.relocalize();
    if (genPanel.referencePanel && typeof genPanel.referencePanel.relocalize === 'function') {
      genPanel.referencePanel.relocalize();
    }
  }
  if (v3Panel && typeof v3Panel.relocalize === 'function') v3Panel.relocalize();
};

})(window.RWEditor = window.RWEditor || {});