/* ==========================================================================
   GDAS screen templates: shared shell and helpers.
   Static preview only. Sample data is invented; no API calls are made.
   ========================================================================== */
(function () {
  'use strict';

  /* ---------- Icons (stroke icons, 24px grid) ---------- */
  const ICONS = {
    leaf: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/>',
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
    dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    approvals: '<path d="m9 11 3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
    cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
    package: '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
    stethoscope: '<path d="M4.8 2.3A.3.3 0 1 0 5 2H4a2 2 0 0 0-2 2v5a6 6 0 0 0 12 0V4a2 2 0 0 0-2-2h-1a.2.2 0 1 0 .3.3"/><path d="M8 15v1a6 6 0 0 0 12 0v-4"/><circle cx="20" cy="10" r="2"/>',
    file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
    'file-text': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
    sprout: '<path d="M7 20h10"/><path d="M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/>',
    kanban: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 7v7"/><path d="M12 7v4"/><path d="M16 7v9"/>',
    wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
    banknote: '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    chart: '<path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
    settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    maximize: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
    'chevron-down': '<path d="m6 9 6 6 6-6"/>',
    'chevron-right': '<path d="m9 18 6-6-6-6"/>',
    'chevron-left': '<path d="m15 18-6-6 6-6"/>',
    more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
    'more-v': '<circle cx="12" cy="12" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="12" cy="19" r="1"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    minus: '<path d="M5 12h14"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    export: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    'check-circle': '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    'x-circle': '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
    lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
    rain: '<path d="M4 14.9A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.5 8.2"/><path d="M16 14v6M8 14v6M12 16v6"/>',
    droplet: '<path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/>',
    wind: '<path d="M17.7 7.7a2.5 2.5 0 1 1 1.8 4.3H2"/><path d="M9.6 4.6A2 2 0 1 1 11 8H2"/><path d="M12.6 19.4A2 2 0 1 0 14 16H2"/>',
    thermometer: '<path d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z"/>',
    calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    'arrow-up-right': '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
    'arrow-right': '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    'trend-up': '<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
    'trend-down': '<path d="m22 17-8.5-8.5-5 5L2 7"/><path d="M16 17h6v-6"/>',
    printer: '<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect width="12" height="8" x="6" y="14"/>',
    mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
    sms: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/><path d="M8 12h.01M12 12h.01M16 12h.01"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
    filter: '<path d="M22 3H2l8 9.46V19l4 2v-8.54z"/>',
    scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
    pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
    camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
    pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    store: '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/><path d="M22 7v3a2 2 0 0 1-2 2 2.7 2.7 0 0 1-2-1 2.7 2.7 0 0 1-4 0 2.7 2.7 0 0 1-4 0 2.7 2.7 0 0 1-4 0 2.7 2.7 0 0 1-2 1 2 2 0 0 1-2-2V7"/>',
    shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
    key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
    eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
    'eye-off': '<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><path d="m2 2 20 20"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
    piggy: '<path d="M19 5c-1.5 0-2.8 1.4-3 2-3.5-1.5-11-.3-11 5 0 1.8 0 3 2 4.5V20h4v-2h3v2h4v-4c1-.5 1.7-1 2-2h2v-4h-2c0-1-.5-1.5-1-2V5z"/><path d="M2 9v1c0 1.1.9 2 2 2h1"/><path d="M16 11h.01"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    scale: '<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
    bug: '<path d="m8 2 1.88 1.88"/><path d="M14.12 3.88 16 2"/><path d="M9 7.13v-1a3 3 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"/><path d="M12 20v-9"/><path d="M6.53 9C4.6 8.8 3 7.1 3 5"/><path d="M6 13H2"/><path d="M3 21c0-2.1 1.7-3.9 3.8-4"/><path d="M20.97 5c0 2.1-1.6 3.8-3.5 4"/><path d="M22 13h-4"/><path d="M17.2 17c2.1.1 3.8 1.9 3.8 4"/>',
    flask: '<path d="M10 2v7.53a2 2 0 0 1-.21.9L4.72 20.55a1 1 0 0 0 .9 1.45h12.76a1 1 0 0 0 .9-1.45l-5.07-10.13A2 2 0 0 1 14 9.53V2"/><path d="M8.5 2h7"/><path d="M7 16h10"/>',
    history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
    transfer: '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
    clipboard: '<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
    receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M8 7h8M8 11h8M8 15h5"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    tag: '<path d="M12.59 2.59A2 2 0 0 0 11.17 2H4a2 2 0 0 0-2 2v7.17a2 2 0 0 0 .59 1.42l8.7 8.7a2.43 2.43 0 0 0 3.42 0l6.58-6.58a2.43 2.43 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r="1"/>',
    percent: '<path d="M19 5 5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
    card: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/>',
    cash: '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
    bank: '<path d="M3 22h18"/><path d="M6 18v-7M10 18v-7M14 18v-7M18 18v-7"/><path d="m12 2 8 5H4z"/>',
    credit: '<path d="M12 2v20"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
    weight: '<circle cx="12" cy="5" r="3"/><path d="M6.5 8a2 2 0 0 0-1.9 1.46L2.1 18.5A2 2 0 0 0 4 21h16a2 2 0 0 0 1.93-2.54L19.4 9.5A2 2 0 0 0 17.48 8Z"/>',
    pill: '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>',
    seed: '<path d="M12 22c4-3 7-7 7-11a7 7 0 0 0-14 0c0 4 3 8 7 11Z"/><path d="M12 22V9"/>',
    spray: '<path d="M3 3h.01M7 5h.01M11 7h.01M3 7h.01M7 9h.01M3 11h.01"/><rect width="4" height="4" x="15" y="5"/><path d="m19 9 2 2v10c0 .6-.4 1-1 1h-6c-.6 0-1-.4-1-1V11l2-2"/><path d="m13 14 8-2"/><path d="m13 19 8-2"/>',
    tool: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
    basket: '<path d="m15 11-1 9"/><path d="m19 11-4-7"/><path d="M2 11h20"/><path d="m3.5 11 1.6 7.4a2 2 0 0 0 2 1.6h9.8a2 2 0 0 0 2-1.6l1.7-7.4"/><path d="M4.5 15.5h15"/><path d="m5 11 4-7"/><path d="m9 11 1 9"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
    hash: '<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/>',
    globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
    monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8M12 17v4"/>',
    phone: '<rect width="14" height="20" x="5" y="2" rx="2"/><path d="M12 18h.01"/>',
    tablet: '<rect width="16" height="20" x="4" y="2" rx="2"/><path d="M12 18h.01"/>',
    star: '<path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"/>',
    layers: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>',
    sparkle: '<path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>'
  };

  function icon(name, size, extra) {
    const s = size || 18;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"' + (extra ? ' ' + extra : '') + '>' + (ICONS[name] || ICONS.info) + '</svg>';
  }

  /* ---------- Navigation and roles ---------- */
  const PAGES = {
    dashboard:   { href: 'dashboard.html',   label: 'Dashboard',     icon: 'dashboard',   module: 'Operations overview' },
    'store-home':{ href: 'store-home.html',  label: 'Home',          icon: 'home',        module: 'Store home' },
    approvals:   { href: 'approvals.html',   label: 'Approvals',     icon: 'approvals',   module: 'Approvals', badge: 9 },
    pos:         { href: 'pos.html',         label: 'Point of sale', icon: 'cart',        module: 'Point of sale' },
    inventory:   { href: 'inventory.html',   label: 'Inventory',     icon: 'package',     module: 'Inventory' },
    advisory:    { href: 'advisory.html',    label: 'Advisory',      icon: 'stethoscope', module: 'Advisory' },
    purchasing:  { href: 'purchasing.html',  label: 'Purchasing',    icon: 'file-text',   module: 'Purchasing' },
    supply:      { href: 'supply.html',      label: 'Supply',        icon: 'truck',       module: 'Produce supply' },
    farms:       { href: 'farms.html',       label: 'Farms',         icon: 'sprout',      module: 'Farm monitoring' },
    'farm-tasks':{ href: 'farm-tasks.html',  label: 'Farm tasks',    icon: 'kanban',      module: 'Farm tasks' },
    finance:     { href: 'finance.html',     label: 'Finance',       icon: 'wallet',      module: 'Finance' },
    payroll:     { href: 'payroll.html',     label: 'Payroll',       icon: 'banknote',    module: 'Payroll' },
    customers:   { href: 'customers.html',   label: 'Customers',     icon: 'users',       module: 'Customers' },
    reports:     { href: 'reports.html',     label: 'Reports',       icon: 'chart',       module: 'Reports' },
    settings:    { href: 'settings.html',    label: 'Settings',      icon: 'settings',    module: 'Settings' }
  };

  const ROLES = {
    ADMIN: {
      label: 'Admin', user: 'Adaeze Okafor', initials: 'AO', av: 'a1', money: 'full', home: 'dashboard', location: 'All locations', search: true,
      nav: ['dashboard', 'approvals', 'pos', 'inventory', 'advisory', 'purchasing', 'supply', 'farms', 'farm-tasks', 'finance', 'payroll', 'customers', 'reports', 'settings'],
      mobile: ['dashboard', 'approvals', 'inventory', 'finance']
    },
    OPS_MANAGER: {
      label: 'Operations manager', user: 'Tunde Bakare', initials: 'TB', av: 'a3', money: 'partial', home: 'dashboard', location: 'All locations', search: true,
      nav: ['dashboard', 'approvals', 'pos', 'inventory', 'advisory', 'purchasing', 'supply', 'farms', 'farm-tasks', 'finance', 'payroll', 'customers', 'reports'],
      mobile: ['dashboard', 'approvals', 'purchasing', 'payroll']
    },
    STORE_ATTENDANT: {
      label: 'Store attendant', user: 'Bisi Adeyemi', initials: 'BA', av: 'a4', money: 'none', home: 'store-home', location: 'Cathedral store', search: false,
      nav: ['store-home', 'pos', 'advisory', 'customers', 'inventory'],
      mobile: ['store-home', 'pos', 'advisory', 'customers']
    },
    SUPPLY_OFFICER: {
      label: 'Supply officer', user: 'Chinedu Eze', initials: 'CE', av: 'a2', money: 'none', home: 'supply', location: 'Produce supply', search: false,
      nav: ['supply', 'inventory', 'reports'],
      mobile: ['supply', 'inventory', 'reports']
    },
    FARM_MANAGER: {
      label: 'Farm manager', user: 'Funmi Alade', initials: 'FA', av: 'a5', money: 'none', home: 'farms', location: 'Akure farm', search: false,
      nav: ['farms', 'farm-tasks', 'inventory', 'advisory', 'reports'],
      mobile: ['farms', 'farm-tasks', 'inventory', 'advisory']
    }
  };

  const store = {
    get(k, d) { try { return localStorage.getItem(k) || d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* preview only */ } }
  };

  const qsRole = new URLSearchParams(location.search).get('role');
  if (qsRole && ROLES[qsRole]) store.set('gdas-role', qsRole);
  const roleKey = ROLES[store.get('gdas-role', 'ADMIN')] ? store.get('gdas-role', 'ADMIN') : 'ADMIN';
  const role = ROLES[roleKey];

  /* ---------- Formatting ---------- */
  // Money is held as integer kobo in the templates (never floats).
  function naira(kobo, opts) {
    const o = opts || {};
    const neg = kobo < 0; const k = Math.abs(Math.round(kobo));
    const whole = Math.floor(k / 100); const frac = k % 100;
    const s = '₦' + whole.toLocaleString('en-NG') + (o.noKobo ? '' : '.' + String(frac).padStart(2, '0'));
    return neg ? '−' + s : s;
  }
  function kg(grams) { return (grams / 1000).toLocaleString('en-NG', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + ' kg'; }
  function watTime() {
    try { return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()); }
    catch (e) { return '09:00'; }
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  /* ---------- Hydration: icons + role rules ---------- */
  function hydrate(root) {
    const r = root || document;
    r.querySelectorAll('i[data-icon]').forEach(el => {
      if (el.dataset.done) return;
      el.innerHTML = icon(el.dataset.icon, +el.dataset.size || 18);
      el.dataset.done = '1';
    });
    applyRole(r);
    labelTables(r);
  }

  /* On phones, tables become stacked cards. Each cell gets its column name as a label. */
  function labelTables(root) {
    (root || document).querySelectorAll('table.table:not(.no-cards)').forEach(t => {
      const heads = [...t.querySelectorAll('thead th')].map(th => th.textContent.trim());
      if (!heads.length) return;
      t.classList.add('cards');
      t.querySelectorAll('tbody tr').forEach(tr => {
        [...tr.children].forEach((td, i) => {
          if (!td.hasAttribute('data-label')) td.setAttribute('data-label', heads[i] || '');
          if (i > 0 && /^[—–-]?$/.test(td.textContent.trim()) && !td.querySelector('input,select,button')) td.setAttribute('data-empty', ''); else td.removeAttribute('data-empty');
        });
      });
    });
  }
  let relabelQueued = false;
  new MutationObserver(() => {
    if (relabelQueued) return;
    relabelQueued = true;
    requestAnimationFrame(() => { relabelQueued = false; labelTables(document); });
  }).observe(document.documentElement, { childList: true, subtree: true });

  function lockNote(text) {
    return '<span class="lock-note">' + icon('lock', 12) + esc(text || 'Hidden for your role') + '</span>';
  }

  function applyRole(r) {
    const money = role.money; // full | partial | none
    // Elements only some roles may see at all
    r.querySelectorAll('[data-roles]').forEach(el => {
      const allowed = el.dataset.roles.split(/[\s,]+/);
      if (!allowed.includes(roleKey)) el.remove();
    });
    r.querySelectorAll('[data-hide-roles]').forEach(el => {
      if (el.dataset.hideRoles.split(/[\s,]+/).includes(roleKey)) el.remove();
    });
    if (money === 'none') {
      // Columns are removed outright (API omits the field; no empty columns)
      r.querySelectorAll('[data-money-col]').forEach(el => el.remove());
      r.querySelectorAll('[data-money]').forEach(el => {
        if (el.dataset.masked) return;
        el.innerHTML = lockNote(el.dataset.money || 'Hidden for your role');
        el.dataset.masked = '1';
      });
      r.querySelectorAll('[data-money-card]').forEach(el => {
        if (el.dataset.masked) return;
        el.classList.remove('brand'); if (el.classList.contains('kpi')) el.classList.add('white');
        el.innerHTML = '<div class="lock-panel"><span class="lp-ico">' + icon('lock', 16) + '</span><div><div class="medium">' +
          esc(el.dataset.moneyCard || 'Money details') + ' not shown for your role</div><div class="small muted mt-4">Costs, prices and profit are removed by the server for ' + esc(role.label.toLowerCase()) + 's. Admin and the Operations manager can see them.</div></div></div>';
        el.dataset.masked = '1';
      });
    }
    if (money !== 'full') {
      // Admin-only finance (consolidated P&L, cash position, credit limits, piggery)
      r.querySelectorAll('[data-admin-money]').forEach(el => {
        if (el.dataset.masked) return;
        el.innerHTML = '<div class="lock-panel"><span class="lp-ico">' + icon('lock', 16) + '</span><div><div class="medium">' +
          esc(el.dataset.adminMoney || 'This panel') + ' is Admin only</div><div class="small muted mt-4">' +
          (roleKey === 'OPS_MANAGER' ? 'Operations manager access is partial (D20): unit totals and summaries only.' : 'Not available for your role.') + '</div></div></div>';
        el.dataset.masked = '1';
      });
      r.querySelectorAll('[data-admin-money-inline]').forEach(el => {
        if (el.dataset.masked) return;
        el.innerHTML = lockNote('Admin only'); el.dataset.masked = '1';
      });
    }
  }

  /* ---------- Shell ---------- */
  function buildShell() {
    const body = document.body;
    const pageKey = body.dataset.page;
    if (!pageKey) return;
    const page = PAGES[pageKey] || { module: body.dataset.module || 'GDAS' };
    body.classList.add('app');
    if (store.get('gdas-rail', '') === 'open') body.classList.add('rail-open');

    const unread = 4;
    const header = document.createElement('header');
    header.className = 'topbar';
    header.innerHTML =
      '<a class="brandmark" href="index.html" title="Screen index"><span class="logo">' + icon('leaf', 16) + '</span><span>GDAS</span></a>' +
      '<span class="brand-module">' + esc(body.dataset.module || page.module) + '</span>' +
      '<span class="preview-ribbon hide-md" title="Static template for review. Not connected to live data.">Template preview</span>' +
      '<div class="topbar-right">' +
        (role.search ? '<label class="pill hide-md">' + icon('search', 15) + '<input type="search" placeholder="Search products, customers, PO-…" aria-label="Global search"><span class="kbd">/</span></label>' : '') +
        '<button class="pill hide-sm" id="locBtn" aria-haspopup="true">' + icon('pin', 15) + '<span id="locLabel">' + esc(role.location) + '</span>' + icon('chevron-down', 14) + '</button>' +
        '<span class="pill hide-sm" title="Business time (Africa/Lagos, WAT)">' + icon('clock', 15) + '<span id="clock" class="tnum">' + watTime() + '</span> WAT</span>' +
        '<button class="icon-btn lg hide-md" id="fsBtn" aria-label="Full screen">' + icon('maximize', 16) + '</button>' +
        '<button class="pill" id="notifBtn" aria-label="Notifications, ' + unread + ' unread">' + icon('bell', 15) + '<span class="hide-sm">Notifications</span><span class="count-dot">' + unread + '</span></button>' +
        '<button class="avatar-btn" id="userBtn" aria-haspopup="true" aria-label="User menu"><span class="avatar ' + role.av + '">' + role.initials + '</span></button>' +
      '</div>';

    const rail = document.createElement('nav');
    rail.className = 'rail';
    rail.setAttribute('aria-label', 'Main');
    const navHtml = role.nav.filter(k => k !== 'settings').map(k => {
      const p = PAGES[k];
      const mob = role.mobile.includes(k) ? ' mobile-primary' : '';
      const badge = p.badge ? '<span class="rail-badge">' + p.badge + '</span>' : '';
      return '<a href="' + p.href + '" class="' + (k === pageKey ? 'on' : '') + mob + '" data-tip="' + esc(p.label) + '" aria-label="' + esc(p.label) + '"' + (k === pageKey ? ' aria-current="page"' : '') + '>' + icon(p.icon, 19) + '<span class="rail-label">' + esc(p.label) + '</span>' + badge + '</a>';
    }).join('');
    const settings = role.nav.includes('settings')
      ? '<a href="settings.html" class="' + (pageKey === 'settings' ? 'on' : '') + '" data-tip="Settings" aria-label="Settings">' + icon('settings', 19) + '<span class="rail-label">Settings</span></a>' : '';
    rail.innerHTML =
      '<div class="rail-group">' + navHtml +
        '<button class="rail-more" id="moreBtn" aria-label="More">' + icon('menu', 19) + '<span class="rail-label">More</span></button>' +
      '</div>' +
      '<div class="rail-group rail-bottom">' + settings +
        '<a href="login.html" data-tip="Sign out" aria-label="Sign out">' + icon('logout', 19) + '<span class="rail-label">Sign out</span></a>' +
        '<button id="railToggle" aria-label="Expand or collapse menu">' + icon(body.classList.contains('rail-open') ? 'chevron-left' : 'chevron-right', 18) + '<span class="rail-label">Collapse</span></button>' +
      '</div>';

    body.prepend(rail);
    body.prepend(header);

    // Page access check
    const main = document.querySelector('main.page');
    if (main && !role.nav.includes(pageKey) && pageKey !== 'settings') {
      const home = PAGES[role.home];
      main.innerHTML = '<div class="card"><div class="empty"><div class="e-ico">' + icon('lock', 26) + '</div><h3>' + esc(page.label || 'This screen') + ' is not available to the ' + esc(role.label.toLowerCase()) + ' role</h3>' +
        '<p>The menu only shows what your role can use. You are previewing as <b>' + esc(role.label) + '</b>. Switch role from the user menu (top right) to preview this screen.</p>' +
        '<a class="btn btn-dark" href="' + home.href + '">' + icon('arrow-right', 16) + 'Go to ' + esc(home.label.toLowerCase()) + '</a></div></div>';
    }

    buildOverlays();
    wireShell();
    setInterval(() => { const c = document.getElementById('clock'); if (c) c.textContent = watTime(); }, 30000);
  }

  /* ---------- Notifications, menus, overlays ---------- */
  const NOTIFS = [
    { t: 'general', av: 'a3', i: 'TB', html: '<b>Tunde Bakare</b> approved <b>PO-2026-000014</b> (Agro Supplies Ltd). It is ready to send.', time: '12 min ago', kind: 'Purchasing', unread: true },
    { t: 'alerts', ico: 'alert', tone: 'warn', html: '<b>Low stock</b> at Cathedral store: NPK 15-15-15 fertiliser 50 kg (6 bags left, reorder at 10).', time: '35 min ago', kind: 'Inventory', unread: true },
    { t: 'tasks', av: 'a5', i: 'FA', html: '<b>Funmi Alade</b> recorded a harvest on <b>Akure · Plot A3</b>: 214.500 kg tomatoes.', time: '1 h ago', kind: 'Farms', unread: true, file: 'Harvest_A3_29Nov.jpg' },
    { t: 'alerts', ico: 'shield', tone: 'bad', html: '<b>Restricted product</b> in a sale at Oda store needs Admin confirmation.', time: '1 h ago', kind: 'Sales', unread: true },
    { t: 'general', av: 'a2', i: 'CE', html: '<b>Chinedu Eze</b> logged 36.000 kg waste on <b>SO-2026-000231</b> (pickup damage).', time: '2 h ago', kind: 'Supply' },
    { t: 'tasks', av: 'a4', i: 'BA', html: '<b>Bisi Adeyemi</b> submitted an expense report with 2 receipt photos.', time: '3 h ago', kind: 'Finance', file: 'Receipt_fuel_generator.pdf' },
    { t: 'general', ico: 'mail', tone: 'info', html: 'Weekly sales and inventory summary is scheduled for <b>Sat 5 Dec, 18:00 WAT</b> (Admin only).', time: 'Yesterday', kind: 'System' }
  ];

  function notifItem(n) {
    const lead = n.av ? '<span class="avatar ' + n.av + '">' + n.i + '</span>' : '<span class="list-ico ' + (n.tone || '') + '">' + icon(n.ico, 16) + '</span>';
    const file = n.file ? '<div class="attachment"><span class="file-ico">' + icon('file', 15) + '</span><div class="grow"><div class="medium ellipsis">' + esc(n.file) + '</div><div class="xs muted">Attachment</div></div><button class="icon-btn" aria-label="Download">' + icon('download', 14) + '</button></div>' : '';
    return '<div class="notif ' + (n.unread ? 'unread' : '') + '">' + lead + '<div class="grow"><div class="notif-text">' + n.html + '</div><div class="notif-meta">' + n.time + ' · ' + n.kind + '</div>' + file + '</div></div>';
  }

  function buildOverlays() {
    const wrap = document.createElement('div');
    wrap.innerHTML =
      '<div class="backdrop" id="backdrop"></div>' +
      '<aside class="drawer" id="notifDrawer" role="dialog" aria-modal="true" aria-label="Notifications">' +
        '<div class="drawer-head"><div class="row"><h3 style="font-size:17px;font-weight:600">Notifications</h3><span class="chip">4 new</span></div><button class="icon-btn" data-close-drawer aria-label="Close">' + icon('x', 16) + '</button></div>' +
        '<div style="padding:0 18px"><div class="seg" id="notifTabs"><button class="on" data-f="all">All</button><button data-f="general">General</button><button data-f="alerts">Alerts</button><button data-f="tasks">Tasks</button></div></div>' +
        '<div class="drawer-body" id="notifList"></div>' +
        '<div style="padding:12px 18px;border-top:1px solid var(--line)" class="row between"><button class="btn btn-sm btn-ghost" id="markRead">' + icon('check', 14) + 'Mark all as read</button><span class="xs muted">Email · SMS · in-app</span></div>' +
      '</aside>' +
      '<div class="menu" id="userMenu" role="menu"></div>' +
      '<div class="menu" id="locMenu" role="menu"></div>' +
      '<div class="menu" id="moreMenu" role="menu"></div>' +
      '<div class="toast-zone" id="toasts"></div>';
    document.body.appendChild(wrap);
    renderNotifs('all');

    const um = document.getElementById('userMenu');
    um.innerHTML =
      '<div class="row" style="padding:10px"><span class="avatar lg ' + role.av + '">' + role.initials + '</span><div><div class="medium">' + esc(role.user) + '</div><div class="small muted">' + esc(role.label) + ' · ' + esc(role.location) + '</div></div></div>' +
      '<div class="menu-sep"></div>' +
      '<div class="menu-label">Preview as role</div>' +
      Object.keys(ROLES).map(k => '<button class="menu-item ' + (k === roleKey ? 'on' : '') + '" data-role="' + k + '">' + icon(k === roleKey ? 'check-circle' : 'user', 16) + ROLES[k].label + '</button>').join('') +
      '<div class="menu-sep"></div>' +
      '<button class="menu-item" id="themeBtn">' + icon('moon', 16) + 'Switch light / dark theme</button>' +
      '<a class="menu-item" href="settings.html">' + icon('user', 16) + 'Profile, password and 2-step verification</a>' +
      '<a class="menu-item" href="index.html">' + icon('grid', 16) + 'All template screens</a>' +
      '<a class="menu-item" href="login.html">' + icon('logout', 16) + 'Sign out</a>';

    const locs = roleKey === 'ADMIN' || roleKey === 'OPS_MANAGER'
      ? ['All locations', 'Cathedral store', 'Oda store', 'Akure farm', 'Ibadan farm', 'Produce supply', 'Piggery']
      : [role.location];
    document.getElementById('locMenu').innerHTML = '<div class="menu-label">Location</div>' +
      locs.map(l => '<button class="menu-item ' + (l === role.location ? 'on' : '') + '" data-loc="' + esc(l) + '">' + icon('pin', 15) + esc(l) + '</button>').join('') +
      (locs.length === 1 ? '<div class="xs muted" style="padding:6px 10px">Your account is assigned to one location.</div>' : '');

    const extra = role.nav.filter(k => !role.mobile.includes(k));
    document.getElementById('moreMenu').innerHTML = '<div class="menu-label">More</div>' +
      extra.map(k => '<a class="menu-item" href="' + PAGES[k].href + '">' + icon(PAGES[k].icon, 16) + PAGES[k].label + '</a>').join('') +
      '<div class="menu-sep"></div><a class="menu-item" href="login.html">' + icon('logout', 16) + 'Sign out</a>';
  }

  function renderNotifs(f) {
    const list = document.getElementById('notifList');
    if (!list) return;
    const items = NOTIFS.filter(n => f === 'all' || n.t === f);
    list.innerHTML = items.map(notifItem).join('') || '<div class="empty"><p>Nothing here yet.</p></div>';
  }

  function placeMenu(menu, anchor, alignRight) {
    const r = anchor.getBoundingClientRect();
    menu.style.top = (r.bottom + window.scrollY + 8) + 'px';
    if (alignRight) { menu.style.right = Math.max(8, document.documentElement.clientWidth - r.right) + 'px'; menu.style.left = 'auto'; }
    else { menu.style.left = r.left + 'px'; menu.style.right = 'auto'; }
  }

  function closeMenus() { document.querySelectorAll('.menu.open').forEach(m => m.classList.remove('open')); }

  function openDrawer() { document.getElementById('notifDrawer').classList.add('open'); document.getElementById('backdrop').classList.add('open'); }
  function closeDrawer() { const d = document.getElementById('notifDrawer'); if (d) d.classList.remove('open'); const b = document.getElementById('backdrop'); if (b) b.classList.remove('open'); }

  function wireShell() {
    const $ = id => document.getElementById(id);
    $('notifBtn').addEventListener('click', openDrawer);
    $('backdrop').addEventListener('click', closeDrawer);
    document.querySelectorAll('[data-close-drawer]').forEach(b => b.addEventListener('click', closeDrawer));
    $('notifTabs').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      $('notifTabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      renderNotifs(b.dataset.f);
    });
    $('markRead').addEventListener('click', () => {
      NOTIFS.forEach(n => { n.unread = false; });
      renderNotifs('all');
      const dot = document.querySelector('#notifBtn .count-dot'); if (dot) dot.remove();
      toast('All notifications marked as read');
    });
    $('userBtn').addEventListener('click', e => { e.stopPropagation(); const m = $('userMenu'); const was = m.classList.contains('open'); closeMenus(); if (!was) { placeMenu(m, e.currentTarget, true); m.classList.add('open'); } });
    $('locBtn') && $('locBtn').addEventListener('click', e => { e.stopPropagation(); const m = $('locMenu'); const was = m.classList.contains('open'); closeMenus(); if (!was) { placeMenu(m, e.currentTarget, true); m.classList.add('open'); } });
    $('moreBtn').addEventListener('click', e => {
      e.stopPropagation(); const m = $('moreMenu'); const was = m.classList.contains('open'); closeMenus();
      if (!was) { m.style.position = 'fixed'; m.style.bottom = '76px'; m.style.top = 'auto'; m.style.right = '10px'; m.style.left = 'auto'; m.classList.add('open'); }
    });
    $('userMenu').addEventListener('click', e => {
      const b = e.target.closest('[data-role]');
      if (b) { store.set('gdas-role', b.dataset.role); const u = new URL(location.href); u.searchParams.delete('role'); location.href = u.toString(); }
    });
    $('locMenu').addEventListener('click', e => {
      const b = e.target.closest('[data-loc]'); if (!b) return;
      $('locLabel').textContent = b.dataset.loc;
      $('locMenu').querySelectorAll('.menu-item').forEach(x => x.classList.toggle('on', x === b));
      closeMenus(); toast('Showing ' + b.dataset.loc);
    });
    $('themeBtn').addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next; store.set('gdas-theme', next);
    });
    $('fsBtn') && $('fsBtn').addEventListener('click', () => {
      if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
    });
    $('railToggle').addEventListener('click', () => {
      document.body.classList.toggle('rail-open');
      const open = document.body.classList.contains('rail-open');
      store.set('gdas-rail', open ? 'open' : '');
      $('railToggle').innerHTML = icon(open ? 'chevron-left' : 'chevron-right', 18) + '<span class="rail-label">Collapse</span>';
    });
    document.addEventListener('click', e => { if (!e.target.closest('.menu')) closeMenus(); });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') { closeMenus(); closeDrawer(); closeAllModals(); }
      if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
        const s = document.querySelector('.topbar input[type=search]'); if (s) { e.preventDefault(); s.focus(); }
      }
    });
  }

  /* ---------- Modals, tabs, toasts ---------- */
  function openModal(id) { const m = document.getElementById(id); if (!m) return; m.classList.add('open'); document.getElementById('backdrop') && document.getElementById('backdrop').classList.add('open'); const f = m.querySelector('input, button:not([data-close]), select, textarea'); if (f) setTimeout(() => f.focus(), 60); }
  function closeModal(id) { const m = typeof id === 'string' ? document.getElementById(id) : id; if (m) m.classList.remove('open'); if (!document.querySelector('.modal-wrap.open') && !document.querySelector('.drawer.open')) { const b = document.getElementById('backdrop'); if (b) b.classList.remove('open'); } }
  function closeAllModals() { document.querySelectorAll('.modal-wrap.open').forEach(m => closeModal(m)); }

  function confirmDialog(o) {
    return new Promise(resolve => {
      let m = document.getElementById('gdasConfirm');
      if (!m) { m = document.createElement('div'); m.className = 'modal-wrap'; m.id = 'gdasConfirm'; document.body.appendChild(m); }
      m.innerHTML = '<div class="modal" role="alertdialog" aria-modal="true"><div class="modal-head"><div class="row-top"><span class="list-ico ' + (o.tone || 'brand') + '">' + icon(o.icon || 'info', 18) + '</span><div><h3>' + esc(o.title) + '</h3><p class="small muted mt-4">' + (o.body || '') + '</p></div></div></div>' +
        '<div class="modal-foot"><button class="btn btn-outline" data-x="0">Cancel</button><button class="btn ' + (o.danger ? 'btn-danger' : 'btn-dark') + '" data-x="1">' + esc(o.ok || 'Confirm') + '</button></div></div>';
      openModal('gdasConfirm');
      m.onclick = e => {
        const b = e.target.closest('[data-x]');
        if (b) { closeModal(m); resolve(b.dataset.x === '1'); }
        else if (e.target === m) { closeModal(m); resolve(false); }
      };
    });
  }

  function toast(msg, ico) {
    const z = document.getElementById('toasts') || (() => { const d = document.createElement('div'); d.className = 'toast-zone'; d.id = 'toasts'; document.body.appendChild(d); return d; })();
    const t = document.createElement('div'); t.className = 'toast'; t.innerHTML = icon(ico || 'check-circle', 16) + esc(msg);
    z.appendChild(t); setTimeout(() => t.remove(), 2600);
  }

  function wireCommon(root) {
    const r = root || document;
    r.querySelectorAll('[data-open]').forEach(b => { if (b.dataset.w) return; b.dataset.w = 1; b.addEventListener('click', () => openModal(b.dataset.open)); });
    r.querySelectorAll('[data-close]').forEach(b => { if (b.dataset.w) return; b.dataset.w = 1; b.addEventListener('click', () => closeModal(b.closest('.modal-wrap'))); });
    r.querySelectorAll('.modal-wrap').forEach(m => { if (m.dataset.w) return; m.dataset.w = 1; m.addEventListener('click', e => { if (e.target === m) closeModal(m); }); });
    // Tabs / segmented controls that switch panels: <div data-tabs="group"> buttons[data-tab]; panels [data-panel="group:name"]
    r.querySelectorAll('[data-tabs]').forEach(t => {
      if (t.dataset.w) return; t.dataset.w = 1;
      t.addEventListener('click', e => {
        const b = e.target.closest('[data-tab]'); if (!b) return;
        t.querySelectorAll('[data-tab]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', x === b); });
        const g = t.dataset.tabs;
        document.querySelectorAll('[data-panel^="' + g + ':"]').forEach(p => { p.hidden = p.dataset.panel !== g + ':' + b.dataset.tab; });
      });
    });
    // Simple toggles of .on inside segmented controls without panels
    r.querySelectorAll('.seg:not([data-tabs])').forEach(s => {
      if (s.dataset.w) return; s.dataset.w = 1;
      s.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; s.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); });
    });
    r.querySelectorAll('[data-toast]').forEach(b => { if (b.dataset.wt) return; b.dataset.wt = 1; b.addEventListener('click', () => toast(b.dataset.toast)); });
  }

  /* ---------- Charts ---------- */
  function bars(el, data, o) {
    const opt = o || {};
    const max = opt.max || Math.max.apply(null, data.map(d => d.v)) * 1.12;
    el.classList.add('bars');
    if (opt.height) el.style.height = opt.height + 'px';
    el.innerHTML = data.map(d =>
      '<div class="bar-col"><div class="bar-track"><div class="bar ' + (d.hi ? 'hi' : '') + (d.cls ? ' ' + d.cls : '') + '" style="height:' + Math.max(2, (d.v / max) * 100) + '%" title="' + esc(d.title || (d.l + ': ' + d.v)) + '">' +
      (d.tag ? '<span class="bar-tag">' + esc(d.tag) + '</span>' : '') + '</div></div><span class="bar-label">' + esc(d.l) + '</span></div>').join('');
  }

  function smoothPath(pts) {
    let d = 'M' + pts[0][0] + ',' + pts[0][1];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
      const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
      d += ' C' + c1x.toFixed(1) + ',' + c1y.toFixed(1) + ' ' + c2x.toFixed(1) + ',' + c2y.toFixed(1) + ' ' + p2[0].toFixed(1) + ',' + p2[1].toFixed(1);
    }
    return d;
  }

  let gid = 0;
  function line(el, series, o) {
    const opt = o || {};
    const w = opt.w || 520, h = opt.h || 150, pad = 10;
    const all = series.reduce((a, s) => a.concat(s.values), []);
    const min = opt.min != null ? opt.min : Math.min.apply(null, all) * 0.9;
    const max = opt.max != null ? opt.max : Math.max.apply(null, all) * 1.06;
    let svg = '<svg class="line-chart" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" role="img" aria-label="' + esc(opt.label || 'Trend chart') + '">';
    for (let g = 0; g <= 3; g++) { const y = pad + (h - pad * 2) * g / 3; svg += '<line x1="0" x2="' + w + '" y1="' + y + '" y2="' + y + '" stroke="var(--line)" stroke-dasharray="3 4"/>'; }
    series.forEach((s, si) => {
      const n = s.values.length;
      const pts = s.values.map((v, i) => [i * (w / (n - 1)), pad + (h - pad * 2) * (1 - (v - min) / (max - min))]);
      const id = 'lg' + (++gid);
      const col = s.color || 'var(--brand-bright)';
      if (!s.noFill) {
        svg += '<defs><linearGradient id="' + id + '" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="' + (s.fill || '#4cae1b') + '" stop-opacity=".28"/><stop offset="1" stop-color="' + (s.fill || '#4cae1b') + '" stop-opacity="0"/></linearGradient></defs>';
        svg += '<path d="' + smoothPath(pts) + ' L' + w + ',' + h + ' L0,' + h + ' Z" fill="url(#' + id + ')"/>';
      }
      svg += '<path d="' + smoothPath(pts) + '" fill="none" stroke="' + col + '" stroke-width="' + (s.width || 2.4) + '" ' + (s.dash ? 'stroke-dasharray="5 5"' : '') + ' vector-effect="non-scaling-stroke" stroke-linecap="round"/>';
      if (opt.dots && si === 0) pts.forEach((p, i) => { if (opt.dots === 'last' && i !== pts.length - 1) return; svg += '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="4" fill="var(--surface)" stroke="' + col + '" stroke-width="2.4" vector-effect="non-scaling-stroke"/>'; });
    });
    svg += '</svg>';
    el.innerHTML = svg + (opt.labels ? '<div class="chart-axis">' + opt.labels.map(l => '<span>' + esc(l) + '</span>').join('') + '</div>' : '');
  }

  function gauge(el, pct, o) {
    const opt = o || {};
    const n = 34, cx = 130, cy = 128, r1 = 78, r2 = 116;
    let svg = '<svg viewBox="0 0 260 140" width="100%" role="img" aria-label="' + esc((opt.label || 'Progress') + ' ' + pct + '%') + '">';
    for (let k = 0; k < n; k++) {
      const a = Math.PI + (k / (n - 1)) * Math.PI;
      const on = k / (n - 1) <= pct / 100;
      const x1 = cx + r1 * Math.cos(a), y1 = cy + r1 * Math.sin(a), x2 = cx + r2 * Math.cos(a), y2 = cy + r2 * Math.sin(a);
      const shade = on ? (k < n * 0.33 ? '#2f850c' : k < n * 0.66 ? '#4cae1b' : '#7cc94e') : 'var(--surface-3)';
      svg += '<line x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) + '" stroke="' + shade + '" stroke-width="7" stroke-linecap="round"/>';
    }
    svg += '</svg>';
    el.classList.add('gauge');
    el.innerHTML = svg + '<div class="gauge-value"><b>' + pct + '</b><span class="muted">%</span><div class="xs muted">' + esc(opt.caption || '') + '</div></div>';
  }

  function spark(el, values) {
    const max = Math.max.apply(null, values);
    el.classList.add('spark');
    el.innerHTML = values.map((v, i) => '<span style="height:' + (v / max * 100) + '%;opacity:' + (0.45 + 0.55 * (i / values.length)) + '"></span>').join('');
  }

  /* ---------- Isometric farm plot illustration ---------- */
  function plot(el, o) {
    const opt = o || {};
    const cols = opt.cols || 10, rows = opt.rows || 10, tw = opt.tile || 32, th = tw * 0.5, depth = opt.depth || 34;
    let s = opt.seed || 11;
    const rnd = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
    const padTop = tw * 2.2, padSide = tw * 0.8;
    const ox = rows * tw / 2 + padSide, oy = padTop;
    const W = (cols + rows) * tw / 2 + padSide * 2, H = (cols + rows) * th / 2 + depth + padTop + 26;
    const P = (i, j) => [ox + (i - j) * tw / 2, oy + (i + j) * th / 2];
    const top = P(0, 0), right = P(cols, 0), bottom = P(cols, rows), left = P(0, rows);
    const pt = p => p[0].toFixed(1) + ',' + p[1].toFixed(1);
    const dn = p => [p[0], p[1] + depth];
    const uid = 'pl' + (++gid);
    let svg = '<svg class="plot" viewBox="0 0 ' + W.toFixed(0) + ' ' + H.toFixed(0) + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="' + esc(opt.label || 'Illustration of a farm plot') + '">';
    svg += '<defs>' +
      '<linearGradient id="' + uid + 'l" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#5a3a20"/><stop offset=".22" stop-color="#7a5131"/><stop offset="1" stop-color="#9a6a42"/></linearGradient>' +
      '<linearGradient id="' + uid + 'r" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#47301b"/><stop offset=".22" stop-color="#63412a"/><stop offset="1" stop-color="#7d5536"/></linearGradient>' +
      '<linearGradient id="' + uid + 't" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#8fcf5a"/><stop offset="1" stop-color="#5fa830"/></linearGradient>' +
      '<filter id="' + uid + 'b"><feGaussianBlur stdDeviation="8"/></filter></defs>';
    svg += '<ellipse cx="' + ((left[0] + right[0]) / 2) + '" cy="' + (bottom[1] + depth + 6) + '" rx="' + ((right[0] - left[0]) * 0.52) + '" ry="' + (th * 2) + '" fill="rgba(30,40,20,.22)" filter="url(#' + uid + 'b)"/>';
    svg += '<polygon points="' + [left, bottom, dn(bottom), dn(left)].map(pt).join(' ') + '" fill="url(#' + uid + 'l)"/>';
    svg += '<polygon points="' + [bottom, right, dn(right), dn(bottom)].map(pt).join(' ') + '" fill="url(#' + uid + 'r)"/>';
    // soil strata pebbles
    for (let k = 0; k < 26; k++) {
      const side = rnd() < .5; const t = rnd(); const d = depth * (0.35 + rnd() * 0.55);
      const a = side ? left : bottom, b = side ? bottom : right;
      const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t + d;
      svg += '<ellipse cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" rx="' + (1.5 + rnd() * 2.5).toFixed(1) + '" ry="' + (1 + rnd() * 1.3).toFixed(1) + '" fill="rgba(255,235,200,.18)"/>';
    }
    svg += '<polygon points="' + [top, right, bottom, left].map(pt).join(' ') + '" fill="url(#' + uid + 't)"/>';
    // furrows
    for (let j = 1; j < rows; j++) { const a = P(0, j), b = P(cols, j); svg += '<line x1="' + a[0] + '" y1="' + a[1] + '" x2="' + b[0] + '" y2="' + b[1] + '" stroke="rgba(60,90,30,.22)" stroke-width="1"/>'; }

    const kind = opt.kind || 'mixed';
    const pals = {
      tree: ['#2c7a1b', '#3a8f22', '#4ea32a', '#2a6b18', '#5fb33a', '#357f1f'],
      crop: ['#7bc94b', '#8fd65d', '#6ab83d', '#a2df72'],
      lettuce: ['#9ad86a', '#b5e68b', '#86cc55']
    };
    const cells = [];
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) cells.push([i, j]);
    cells.sort((a, b) => (a[0] + a[1]) - (b[0] + b[1]));
    const pathRow = opt.path != null ? opt.path : -1;
    cells.forEach(c => {
      const i = c[0], j = c[1];
      if (j === pathRow) return;
      const p = P(i + 0.5, j + 0.5);
      const x = p[0] + (rnd() - .5) * 3, y = p[1] + (rnd() - .5) * 2;
      let k = kind;
      if (kind === 'mixed') k = (i + j * 0.6) < cols * 0.75 ? 'tree' : (j < rows * 0.5 ? 'crop' : 'tomato');
      if (k === 'tree') {
        const col = pals.tree[Math.floor(rnd() * pals.tree.length)];
        const r = tw * (0.36 + rnd() * 0.16);
        svg += '<ellipse cx="' + x + '" cy="' + y + '" rx="' + (r * .95) + '" ry="' + (r * .45) + '" fill="rgba(20,40,10,.25)"/>';
        if (rnd() < .35) {
          const hgt = r * (2.6 + rnd());
          svg += '<polygon points="' + x + ',' + (y - hgt) + ' ' + (x + r * .8) + ',' + (y - r * .25) + ' ' + (x - r * .8) + ',' + (y - r * .25) + '" fill="' + col + '"/>';
          svg += '<polygon points="' + x + ',' + (y - hgt) + ' ' + (x + r * .8) + ',' + (y - r * .25) + ' ' + x + ',' + (y - r * .1) + '" fill="rgba(0,0,0,.14)"/>';
        } else {
          const cy = y - r * 1.05;
          svg += '<circle cx="' + x + '" cy="' + cy + '" r="' + r + '" fill="' + col + '"/>';
          svg += '<circle cx="' + (x + r * .35) + '" cy="' + (cy + r * .25) + '" r="' + (r * .7) + '" fill="rgba(0,0,0,.12)"/>';
          svg += '<circle cx="' + (x - r * .3) + '" cy="' + (cy - r * .35) + '" r="' + (r * .5) + '" fill="rgba(255,255,255,.18)"/>';
        }
      } else if (k === 'lettuce' || k === 'crop') {
        const pal = pals[k === 'lettuce' ? 'lettuce' : 'crop'];
        const r = tw * (k === 'lettuce' ? .34 : .26);
        svg += '<ellipse cx="' + x + '" cy="' + (y + 1) + '" rx="' + r * 1.1 + '" ry="' + r * .5 + '" fill="rgba(20,40,10,.22)"/>';
        for (let l = 0; l < 5; l++) {
          const ang = (l / 5) * 360 + rnd() * 30;
          svg += '<ellipse cx="' + x + '" cy="' + (y - r * .55) + '" rx="' + r * .95 + '" ry="' + r * .42 + '" transform="rotate(' + ang.toFixed(0) + ' ' + x + ' ' + (y - r * .55) + ')" fill="' + pal[l % pal.length] + '"/>';
        }
        svg += '<circle cx="' + x + '" cy="' + (y - r * .7) + '" r="' + r * .35 + '" fill="#c9ef9f"/>';
      } else if (k === 'tomato') {
        const r = tw * .27;
        svg += '<line x1="' + x + '" y1="' + y + '" x2="' + x + '" y2="' + (y - r * 3.1) + '" stroke="#8a6a44" stroke-width="1.4"/>';
        svg += '<ellipse cx="' + x + '" cy="' + y + '" rx="' + r + '" ry="' + r * .45 + '" fill="rgba(20,40,10,.22)"/>';
        svg += '<circle cx="' + x + '" cy="' + (y - r * 1.4) + '" r="' + r * 1.05 + '" fill="#3f9522"/>';
        svg += '<circle cx="' + (x - r * .2) + '" cy="' + (y - r * 2.1) + '" r="' + r * .8 + '" fill="#52a92c"/>';
        const nFruit = 1 + Math.floor(rnd() * 3);
        for (let f = 0; f < nFruit; f++) svg += '<circle cx="' + (x + (rnd() - .5) * r * 1.4) + '" cy="' + (y - r * (0.9 + rnd() * 1.2)) + '" r="' + (r * .3) + '" fill="' + (rnd() < .6 ? '#e0452f' : '#f08a24') + '"/>';
      }
    });
    svg += '</svg>';
    el.insertAdjacentHTML('afterbegin', svg);
  }

  /* ---------- Boot ---------- */
  function boot() {
    buildShell();
    hydrate(document);
    wireCommon(document);
    document.dispatchEvent(new CustomEvent('gdas:ready'));
  }

  window.GDAS = {
    role: roleKey, roleInfo: role, ROLES: ROLES, PAGES: PAGES,
    icon: icon, hydrate: hydrate, wire: wireCommon, naira: naira, kg: kg, esc: esc,
    bars: bars, line: line, gauge: gauge, spark: spark, plot: plot,
    openModal: openModal, closeModal: closeModal, confirm: confirmDialog, toast: toast,
    canSeeMoney: role.money !== 'none', isAdmin: roleKey === 'ADMIN'
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
