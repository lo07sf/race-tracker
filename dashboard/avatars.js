// 跑者頭像（64×64 SVG）。正式版會搬到 dashboard/avatars.js 共用。
window.AVATARS = {
  turtle: { name: '烏龜', svg: `
    <circle cx="32" cy="32" r="32" fill="#dff3e3"/>
    <g fill="#7bbf6a">
      <ellipse cx="17" cy="22" rx="5.5" ry="4.2" transform="rotate(-30 17 22)"/><ellipse cx="47" cy="22" rx="5.5" ry="4.2" transform="rotate(30 47 22)"/>
      <ellipse cx="17" cy="47" rx="5.5" ry="4.2" transform="rotate(30 17 47)"/><ellipse cx="47" cy="47" rx="5.5" ry="4.2" transform="rotate(-30 47 47)"/>
      <path d="M29 52 L32 59 L35 52Z"/><ellipse cx="32" cy="12" rx="6" ry="7"/>
    </g>
    <circle cx="29.6" cy="10.5" r="1.3" fill="#1d3b22"/><circle cx="34.4" cy="10.5" r="1.3" fill="#1d3b22"/>
    <ellipse cx="32" cy="35" rx="17" ry="18.5" fill="#3f8f4e"/>
    <path d="M32 27.5 L38.5 31.2 L38.5 38.8 L32 42.5 L25.5 38.8 L25.5 31.2Z" fill="#6cbb6c"/>
    <g stroke="#2e6e3b" stroke-width="1.8" stroke-linecap="round">
      <path d="M32 27.5 V17"/><path d="M38.5 31.2 L47 26"/><path d="M38.5 38.8 L47 44"/><path d="M32 42.5 V53"/><path d="M25.5 38.8 L17 44"/><path d="M25.5 31.2 L17 26"/>
    </g>` },
  corgi: { name: '柯基', svg: `
    <circle cx="32" cy="32" r="32" fill="#ffe7cc"/>
    <path d="M13 32 L11 7 L29 20Z" fill="#e08a3c"/><path d="M51 32 L53 7 L35 20Z" fill="#e08a3c"/>
    <path d="M15.5 26 L14.5 12 L24.5 20Z" fill="#f7b9a6"/><path d="M48.5 26 L49.5 12 L39.5 20Z" fill="#f7b9a6"/>
    <ellipse cx="32" cy="37" rx="19" ry="17" fill="#e08a3c"/>
    <path d="M32 21 C29 29 21 39 21 46 C25 54 39 54 43 46 C43 39 35 29 32 21Z" fill="#fff"/>
    <circle cx="24.5" cy="35" r="2.4" fill="#222"/><circle cx="39.5" cy="35" r="2.4" fill="#222"/>
    <ellipse cx="32" cy="43.5" rx="3.4" ry="2.5" fill="#222"/>
    <path d="M28.5 47.5 Q32 50.5 35.5 47.5" fill="none" stroke="#222" stroke-width="1.6" stroke-linecap="round"/>` },
  wolf: { name: '狼', svg: `
    <circle cx="32" cy="32" r="32" fill="#e3e9f0"/>
    <path d="M14 30 L15 5 L29 18Z" fill="#5f6a7a"/><path d="M50 30 L49 5 L35 18Z" fill="#5f6a7a"/>
    <path d="M17 24 L17.5 12 L25 18.5Z" fill="#aab3c0"/><path d="M47 24 L46.5 12 L39 18.5Z" fill="#aab3c0"/>
    <path d="M32 56 L17 41 C13 32 16 19 32 17 C48 19 51 32 47 41Z" fill="#7d8898"/>
    <path d="M32 56 L22 43 C24 36 40 36 42 43Z" fill="#eef1f5"/>
    <path d="M20 37 C22 33 26 33 28 36 C25 38 22 38 20 37Z" fill="#eef1f5"/><path d="M44 37 C42 33 38 33 36 36 C39 38 42 38 44 37Z" fill="#eef1f5"/>
    <ellipse cx="25" cy="31" rx="3" ry="1.9" fill="#ffd24a" transform="rotate(15 25 31)"/><ellipse cx="39" cy="31" rx="3" ry="1.9" fill="#ffd24a" transform="rotate(-15 39 31)"/>
    <circle cx="25" cy="31" r="1" fill="#222"/><circle cx="39" cy="31" r="1" fill="#222"/>
    <path d="M28.5 44 H35.5 L32 48Z" fill="#222"/>` },
  antelope: { name: '羚羊', svg: `
    <circle cx="32" cy="32" r="32" fill="#f4ecdc"/>
    <g fill="none" stroke="#3b2f25" stroke-width="3.4" stroke-linecap="round">
      <path d="M27.5 19 C25 12 22 7 19 3"/><path d="M36.5 19 C39 12 42 7 45 3"/>
    </g>
    <g stroke="#f4ecdc" stroke-width="1"><path d="M23.5 11 l3 -1.6"/><path d="M25.5 15 l3 -1.4"/><path d="M40.5 11 l-3 -1.6"/><path d="M38.5 15 l-3 -1.4"/></g>
    <ellipse cx="16" cy="27" rx="8.5" ry="3.6" fill="#c98d4f" transform="rotate(-22 16 27)"/><ellipse cx="48" cy="27" rx="8.5" ry="3.6" fill="#c98d4f" transform="rotate(22 48 27)"/>
    <ellipse cx="16" cy="27" rx="5.5" ry="1.8" fill="#f0cfa6" transform="rotate(-22 16 27)"/><ellipse cx="48" cy="27" rx="5.5" ry="1.8" fill="#f0cfa6" transform="rotate(22 48 27)"/>
    <path d="M32 58 C24 58 22.5 47 22.5 36 C22.5 24 26 18.5 32 18.5 C38 18.5 41.5 24 41.5 36 C41.5 47 40 58 32 58Z" fill="#c98d4f"/>
    <path d="M26 28 C27 36 28 44 29 50 L35 50 C36 44 37 36 38 28 C36 31 34 32 32 32 C30 32 28 31 26 28Z" fill="#f5e6cf"/>
    <circle cx="26" cy="32" r="2.3" fill="#2a211a"/><circle cx="38" cy="32" r="2.3" fill="#2a211a"/>
    <ellipse cx="32" cy="52" rx="5.5" ry="4" fill="#f5e6cf"/><ellipse cx="32" cy="51" rx="2.6" ry="1.6" fill="#3b2f25"/>` },
  cheetah: { name: '獵豹', svg: `
    <circle cx="32" cy="32" r="32" fill="#fff3d1"/>
    <circle cx="15.5" cy="18" r="6.5" fill="#e8a93a"/><circle cx="48.5" cy="18" r="6.5" fill="#e8a93a"/>
    <circle cx="15.5" cy="18" r="3.2" fill="#5a3b1a"/><circle cx="48.5" cy="18" r="3.2" fill="#5a3b1a"/>
    <circle cx="32" cy="35" r="20.5" fill="#f0b84a"/>
    <ellipse cx="32" cy="45" rx="9.5" ry="7.5" fill="#fff4dc"/>
    <g fill="#6b4a1f"><circle cx="27" cy="21" r="1.5"/><circle cx="32" cy="19" r="1.5"/><circle cx="37" cy="21" r="1.5"/><circle cx="20.5" cy="28" r="1.5"/><circle cx="43.5" cy="28" r="1.5"/><circle cx="18.5" cy="37" r="1.4"/><circle cx="45.5" cy="37" r="1.4"/></g>
    <g fill="none" stroke="#222" stroke-width="2.2" stroke-linecap="round"><path d="M26.5 35 C25.5 40 26.5 44 29 47.5"/><path d="M37.5 35 C38.5 40 37.5 44 35 47.5"/></g>
    <circle cx="26" cy="32" r="2.6" fill="#222"/><circle cx="38" cy="32" r="2.6" fill="#222"/>
    <circle cx="26.8" cy="31.2" r=".8" fill="#fff"/><circle cx="38.8" cy="31.2" r=".8" fill="#fff"/>
    <path d="M29 41 H35 L32 44.5Z" fill="#222"/>` },
  selfie: { name: '自拍', svg: `
    <circle cx="32" cy="32" r="32" fill="#e4edfb"/>
    <rect x="15" y="22" width="34" height="24" rx="5" fill="#3d6fd0"/>
    <path d="M25 22 L27.5 17.5 H36.5 L39 22Z" fill="#3d6fd0"/>
    <circle cx="32" cy="34" r="7.5" fill="#e4edfb"/><circle cx="32" cy="34" r="4.5" fill="#3d6fd0"/>
    <circle cx="43.5" cy="27" r="1.6" fill="#e4edfb"/>` },
  // 自拍處理後的示意頭像（插畫，非真人）
  me: { name: '我的照片', svg: `
    <circle cx="32" cy="32" r="32" fill="#cfe0f7"/>
    <path d="M12 64 C12 50 21 44 32 44 C43 44 52 50 52 64Z" fill="#4a5a75"/>
    <rect x="27.5" y="37" width="9" height="9" rx="3" fill="#f1c7a1"/>
    <ellipse cx="32" cy="29" rx="12" ry="14" fill="#f6d2b0"/>
    <path d="M19.5 28 C19 15 27 12 33 12.5 C41 13 46 18 44.5 28 C42 22 36 20 30 21 C25 22 22 24 19.5 28Z" fill="#2f2620"/>
    <circle cx="27" cy="30" r="1.5" fill="#2f2620"/><circle cx="37" cy="30" r="1.5" fill="#2f2620"/>
    <path d="M28.5 36 Q32 38.5 35.5 36" fill="none" stroke="#b06a4f" stroke-width="1.5" stroke-linecap="round"/>` },
};
window.avatarSvg = (id, size = 48) => `<svg viewBox="0 0 64 64" width="${size}" height="${size}" style="display:block;border-radius:50%">${AVATARS[id].svg}</svg>`;
window.avatarImg = (id, size = 48) => `<img alt="" width="${size}" height="${size}" style="display:block;border-radius:50%" src="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' + AVATARS[id].svg + '</svg>')}">`;
