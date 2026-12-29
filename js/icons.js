// Alle Symbole der App (Linien, 24 x 24). Neues Symbol: Zeile ergänzen, dann icon("name") benutzen.
const P = {
  kamera: '<path d="M4 8h3l1.6-2.5h6.8L17 8h3a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.2" r="3.6"/>',
  bild: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="8.7" cy="9.7" r="1.5"/><path d="m4 17 5-4.5 3.5 3 3-2.5 5 4.2"/>',
  zahnrad: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
  zurueck: '<path d="m14.5 5-7 7 7 7"/>',
  pfeil: '<path d="m9.5 5 7 7-7 7"/>',
  haken: '<path d="m5 12.8 4.6 4.7L19.2 7"/>',
  kreuz: '<path d="m6 6 12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  muell: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.9 12.5h9.2L17.5 7M10.2 10.8v5.4M13.8 10.8v5.4"/>',
  auge: '<path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.9"/>',
  auge_zu: '<path d="M3 9.5C4.8 12 8 14.8 12 14.8s7.2-2.8 9-5.3M12 14.8V18M7.2 13.8l-1.4 2.6M16.8 13.8l1.4 2.6"/>',
  magnet: '<path d="M5 4h4v8a3 3 0 0 0 6 0V4h4v8a7 7 0 0 1-14 0zM5 8h4M15 8h4"/>',
  magnet_aus: '<path d="M5 6v6a7 7 0 0 0 11.3 5.5M9 10v2a3 3 0 0 0 4.4 2.6M15 11V4h4v8c0 .8-.1 1.5-.4 2.2M15 8h4M4 3.5l16 17"/>',
  zurueck_nehmen: '<path d="M8.5 5 4.5 9l4 4M5 9h9.5a5 5 0 0 1 0 10H9"/>',
  liste: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.7" cy="6.5" r=".9"/><circle cx="4.7" cy="12" r=".9"/><circle cx="4.7" cy="17.5" r=".9"/>',
  mehr: '<circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/>',
  moebel: '<path d="M3.5 8.5 12 4.5l8.5 4v8L12 20.5l-8.5-4zM3.5 8.5l8.5 4 8.5-4M12 12.5v8"/>',
  strecke: '<path d="M4 7.5v9M20 7.5v9M4 12h16M7 9.5 4.3 12 7 14.5M17 9.5l2.7 2.5-2.7 2.5"/>',
  hoehe: '<path d="M7.5 4h9M7.5 20h9M12 4v16M9.5 7 12 4.3 14.5 7M9.5 17l2.5 2.7 2.5-2.7"/>',
  wand: '<path d="M4 4v16h16M4 16l5-5h11M9 4v7"/>',
  wand_strecke: '<path d="M4 4h16v13H4zM8 10.5h8M8 8.5v4M16 8.5v4M2.5 20h19"/>',
  wandabstand: '<path d="M5 3.5v17M9 12h10M12 9l-3 3 3 3"/><circle cx="19" cy="12" r="1.5"/>',
  objekt: '<path d="M3.5 9 10 6l6.5 3v6.5L10 18.5l-6.5-3zM3.5 9l6.5 3 6.5-3M10 12v6.5M19 3v5M16.5 5.5h5"/>',
  masse: '<path d="M3.5 14.5 14.5 3.5l6 6L9.5 20.5zM7 11l2 2M10 8l3 3M13 5l2 2"/>',
  drehen: '<path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5M19.5 3.5v4h-4"/>',
  hoch: '<path d="M12 20V5M6.5 10.5 12 5l5.5 5.5"/>',
  runter: '<path d="M12 4v15M6.5 13.5 12 19l5.5-5.5"/>',
  links: '<path d="M20 12H5M10.5 6.5 5 12l5.5 5.5"/>',
  rechts: '<path d="M4 12h15M13.5 6.5 19 12l-5.5 5.5"/>',
  farbe: '<path d="M12 3.5c4.5 4.7 6.5 7.6 6.5 10.3a6.5 6.5 0 0 1-13 0c0-2.7 2-5.6 6.5-10.3z"/><path d="M9 14.5a3 3 0 0 0 2.6 2.7"/>',
  auf_moebel: '<path d="M4 20v-7h16v7M8.5 13V8h7v5M12 1.5V5M10.2 3.5 12 5.2l1.8-1.7"/>',
  auf_boden: '<path d="M3 20h18M8 20v-6h8v6M12 3v7M9 7.5l3 3 3-3"/>',
  stoss: '<path d="M3.5 6.5h7v11h-7zM15 6.5h5.5v11H15zM12.8 9v1.5M12.8 13.5V15"/>',
  ziel: '<circle cx="12" cy="12" r="7"/><path d="M12 2.5V8M12 16v5.5M2.5 12H8M16 12h5.5"/>',
  laden: '<path d="M12 4v11M7 10.5l5 5 5-5M4.5 19.5h15"/>',
  hochladen: '<path d="M12 16V5M7 9.5l5-5 5 5M4.5 19.5h15"/>',
  pdf: '<path d="M6 3.5h8l4.5 4.5v12.5H6zM14 3.5V8h4.5M9 12.5h6.5M9 16h6.5"/>',
  lupe: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5M10.5 8v5M8 10.5h5"/>',
  einpassen: '<path d="M4 9V4.5h4.5M20 9V4.5h-4.5M4 15v4.5h4.5M20 15v4.5h-4.5"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5"/><circle cx="12" cy="7.8" r=".6"/>',
  warnung: '<path d="M12 4 2.8 19.5h18.4zM12 10v4.5"/><circle cx="12" cy="17" r=".6"/>',
  board: '<rect x="3" y="6" width="18" height="12" rx="1.2"/><path d="M3 12h18M9 6v12M15 6v12"/><path d="M3.3 6.3h5.4v5.4H3.3zM9.3 12.3h5.4v5.4H9.3zM15.3 6.3h5.4v5.4h-5.4z" fill="currentColor" stroke="none"/>',
  kalibrieren: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><circle cx="12" cy="12" r="3.5"/>',
  handy: '<rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M11 18.5h2"/>',
  handy_quer: '<rect x="2.5" y="7" width="19" height="10" rx="2.2"/><path d="M18.5 11v2"/>',
  winkel: '<path d="M4 19.5h16.5M4 19.5 16 6"/><path d="M11.5 19.5a7.5 7.5 0 0 0-2.4-5.6"/>',
  abstand: '<path d="M3 12h18M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
  schuetzen: '<path d="M12 3.5 5 6v5.5c0 4.3 2.9 7.3 7 9 4.1-1.7 7-4.7 7-9V6zM9 12l2.2 2.2L15.2 10"/>',
  ruhig: '<path d="M8.5 4.5v15M15.5 4.5v15"/>',
  bleistift: '<path d="m4.5 19.5.9-4L16 4.9l3.1 3.1L8.5 18.6zM13.8 7.1l3.1 3.1"/>',
  offline: '<path d="M7 18.5a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.3 3.9 3.9 0 0 1-.4 7.7zM9.5 13.5l2 2 3.5-3.7"/>',
  daten: '<ellipse cx="12" cy="6" rx="7.5" ry="2.8"/><path d="M4.5 6v12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V6M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/>',
  tabelle: '<rect x="3.5" y="5" width="17" height="14" rx="1.8"/><path d="M3.5 10h17M3.5 14.5h17M10 5v14"/>',
  ebenen: '<path d="M4 7.5h9M11 16.5h9M8.5 10v4M7 12.5l1.5 1.7 1.5-1.7"/><path d="M3 5h11v2.5H3zM10 16.5h11V19H10z"/>',
};

export function icon(name, groesse) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("class", "icon");
  s.setAttribute("aria-hidden", "true");
  if (groesse) { s.style.width = s.style.height = groesse + "px"; }
  if (!P[name]) console.warn("Symbol fehlt:", name);
  s.innerHTML = P[name] || "";
  return s;
}
export const ICON_NAMEN = Object.keys(P);
