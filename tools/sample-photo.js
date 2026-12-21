// Test photos for development and screenshots: a letter with real text in
// perspective on a desk. In the browser console: await import("/tools/sample-photo.js")
// then await feedSamples([{}, { desk: "light" }]). Not part of the app.
window.makeSample = async function ({ desk = "wood", q = [[520, 640], [2180, 760], [2330, 3010], [330, 2900]], seed = 1, W = 2700, H = 3600, dark = 1 } = {}) {
  const PW = 1240, PH = 1754;
  const pc = document.createElement("canvas"); pc.width = PW; pc.height = PH;
  const g = pc.getContext("2d");
  g.fillStyle = "#fbfaf6"; g.fillRect(0, 0, PW, PH);
  g.fillStyle = "#1a1a1a";
  const font = (s, b) => { g.font = (b ? "bold " : "") + s + "px Georgia, 'Times New Roman', serif"; };
  font(34, true); g.fillText("Stadtwerke Musterstadt GmbH", 110, 150);
  font(22); g.fillText("Hauptstraße 12 · 12345 Musterstadt", 110, 185);
  g.fillStyle = "#1d4ed8"; g.fillRect(110, 205, 1020, 4); g.fillStyle = "#1a1a1a";
  font(24);
  ["Erika Mustermann", "Lindenweg 7", "54321 Beispielhausen"].forEach((s, i) => g.fillText(s, 110, 290 + i * 34));
  g.fillText("Musterstadt, 14. März 2026", 790, 290);
  font(30, true); g.fillText("Jahresabrechnung Strom 2025", 110, 470);
  font(24);
  const para = [
    "Sehr geehrte Frau Mustermann,",
    "",
    "vielen Dank für Ihr Vertrauen. Mit diesem Schreiben erhalten Sie die",
    "Abrechnung für den Zeitraum vom 01.01.2025 bis 31.12.2025. Ihr Verbrauch",
    "betrug 2.418 kWh; das sind 6 % weniger als im Vorjahr. Die Grundgebühr",
    "bleibt unverändert, der Arbeitspreis beträgt 31,45 Cent je kWh.",
    "",
    "Gesamtbetrag der Abrechnung:                 812,34 €",
    "Bereits gezahlte Abschläge:                  780,00 €",
    "Nachzahlung:                                     32,34 €",
    "",
    "Bitte überweisen Sie den Betrag bis zum 31. März 2026 auf das unten",
    "genannte Konto. Für Rückfragen erreichen Sie uns werktags von 8 bis 18 Uhr.",
    "",
    "Please note: an English summary of this statement is available on request.",
    "We appreciate your business and look forward to serving you in 2026.",
    "",
    "Mit freundlichen Grüßen",
    "",
    "Ihr Kundenservice",
  ];
  para.forEach((s, i) => g.fillText(s, 110, 560 + i * 40));
  g.strokeStyle = "#555"; g.lineWidth = 2; g.strokeRect(110, 1420, 1020, 150);
  font(20); g.fillText("Bankverbindung: Musterbank · IBAN DE00 0000 0000 0000 0000 00 · BIC MUSTDEXX", 130, 1470);
  g.fillText("Kundennummer 4711-0815 · Vertragskonto 99 123 456", 130, 1510);
  font(18); g.fillStyle = "#666"; g.fillText("Seite 1 von 1", 1010, 1680);
  const P = g.getImageData(0, 0, PW, PH).data;

  // homography page (u, v) -> photo, and its inverse via solving
  const hom = (src, dst) => {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) { const [u, v] = src[i], [x, y] = dst[i]; A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); b.push(x); A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); b.push(y); }
    for (let c = 0; c < 8; c++) { let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r; [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]]; for (let r = 0; r < 8; r++) { if (r === c) continue; const f = A[r][c] / A[c][c]; for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k]; b[r] -= f * b[c]; } }
    return b.map((v, i) => v / A[i][i]);
  };
  // photo -> page
  const m = hom(q, [[0, 0], [PW, 0], [PW, PH], [0, PH]]);
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const out = document.createElement("canvas"); out.width = W; out.height = H;
  const og = out.getContext("2d"), img = og.createImageData(W, H), O = img.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4;
    // the desk
    let r, gg, bb;
    if (desk === "wood") {
      const grain = Math.sin(x * 0.004 + Math.sin(y * 0.0013) * 3) * 0.5 + Math.sin(x * 0.03 + y * 0.002) * 0.15;
      r = 120 + grain * 25; gg = 78 + grain * 16; bb = 45 + grain * 10;
    } else { r = 205; gg = 198; bb = 186; }
    const dn = m[6] * x + m[7] * y + 1, u = (m[0] * x + m[1] * y + m[2]) / dn, v = (m[3] * x + m[4] * y + m[5]) / dn;
    if (u >= 0 && v >= 0 && u < PW - 1 && v < PH - 1) {
      const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0, p = (y0 * PW + x0) * 4, p2 = p + PW * 4;
      for (let c = 0; c < 3; c++) {
        const val = P[p + c] * (1 - fx) * (1 - fy) + P[p + 4 + c] * fx * (1 - fy) + P[p2 + c] * (1 - fx) * fy + P[p2 + 4 + c] * fx * fy;
        if (c === 0) r = val; else if (c === 1) gg = val; else bb = val;
      }
    } else {
      // a soft shadow of the page on the desk (to the bottom right)
      const du = (m[0] * (x - 30) + m[1] * (y - 40) + m[2]) / (m[6] * (x - 30) + m[7] * (y - 40) + 1), dv = (m[3] * (x - 30) + m[4] * (y - 40) + m[5]) / (m[6] * (x - 30) + m[7] * (y - 40) + 1);
      if (du >= 0 && dv >= 0 && du < PW && dv < PH) { r *= 0.7; gg *= 0.7; bb *= 0.7; }
    }
    // warm light from the top left, a darker band (a hand's shadow), noise
    const light = (1.05 - 0.21 * (x / W) - 0.21 * (y / H)) * dark;
    const band = 1 - 0.28 * Math.exp(-Math.pow((x + y * 0.6 - 2600) / 420, 2));
    const n = (rnd() - 0.5) * 14;
    O[o] = r * light * band * 1.04 + n; O[o + 1] = gg * light * band * 0.98 + n; O[o + 2] = bb * light * band * 0.86 + n; O[o + 3] = 255;
  }
  og.putImageData(img, 0, 0);
  // a little camera blur
  const b2 = document.createElement("canvas"); b2.width = W; b2.height = H;
  const bg2 = b2.getContext("2d"); bg2.filter = "blur(1.2px)"; bg2.drawImage(out, 0, 0);
  const blob = await new Promise((ok) => b2.toBlob(ok, "image/jpeg", 0.9));
  return new File([blob], "sample-" + desk + ".jpg", { type: "image/jpeg" });
};
// feed files into the app's photo picker
window.feedSamples = async function (list) {
  const dt = new DataTransfer();
  for (const o of list) dt.items.add(await window.makeSample(o));
  const input = document.querySelector('input[type=file][multiple]');
  input.files = dt.files;
  input.dispatchEvent(new Event("change"));
  return dt.files.length;
};
