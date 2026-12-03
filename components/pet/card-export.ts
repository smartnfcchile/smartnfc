// Exporta el carnet digital a PNG en el navegador (Canvas 2D, sin dependencias ni servidor). Redibuja cada elemento
// con su posición, tipografía y colores reales en pantalla, escalado a CARD_EXPORT_WIDTH; así conserva el diseño
// aprobado. El QR se copia sin suavizado desde la misma imagen generada para la chapita.
export const CARD_EXPORT_WIDTH = 2000;

type Rect = { x: number; y: number; w: number; h: number };

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    // Fotos del Blob público (otro origen): se piden con CORS para no bloquear la exportación del lienzo.
    if (!src.startsWith("data:") && new URL(src, location.href).origin !== location.origin) img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("No se pudo cargar una imagen del carnet."));
    img.src = src;
  });
}

export async function exportCardPng(card: HTMLElement): Promise<Blob> {
  await document.fonts.ready;
  const box = card.getBoundingClientRect();
  const k = CARD_EXPORT_WIDTH / box.width;
  const canvas = document.createElement("canvas");
  canvas.width = CARD_EXPORT_WIDTH;
  canvas.height = Math.round(box.height * k);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Este navegador no permite generar la imagen.");
  const rel = (el: Element): Rect => { const r = el.getBoundingClientRect(); return { x: (r.left - box.left) * k, y: (r.top - box.top) * k, w: r.width * k, h: r.height * k }; };
  const radius = (el: Element) => (parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0) * k;
  const q = (sel: string) => card.querySelector(sel);

  // Fondo y recorte redondeado.
  const W = canvas.width, H = canvas.height;
  ctx.beginPath(); ctx.roundRect(0, 0, W, H, radius(card)); ctx.clip();
  const n = Math.hypot(W, H), len = (2 * W * H) / n, dx = (H / n) * len / 2, dy = (W / n) * len / 2;
  const g = ctx.createLinearGradient(W / 2 - dx, H / 2 - dy, W / 2 + dx, H / 2 + dy); // «to bottom right»
  g.addColorStop(0, "#1c1917"); g.addColorStop(0.5, "#292524"); g.addColorStop(1, "#78350f");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

  // Huella decorativa: mismos trazos del ícono, rotados como en pantalla.
  const paw = q("[data-card=paw]") as SVGSVGElement | null;
  if (paw) {
    const r = rel(paw), cs = getComputedStyle(paw), size = parseFloat(cs.width) * k;
    ctx.save(); ctx.translate(r.x + r.w / 2, r.y + r.h / 2); ctx.rotate(-18 * Math.PI / 180); ctx.scale(size / 24, size / 24); ctx.translate(-12, -12);
    ctx.strokeStyle = cs.color; ctx.lineWidth = 2; ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (const c of Array.from(paw.children)) {
      const p = new Path2D();
      if (c.tagName === "circle") p.arc(+c.getAttribute("cx")!, +c.getAttribute("cy")!, +c.getAttribute("r")!, 0, Math.PI * 2);
      else if (c.tagName === "path") p.addPath(new Path2D(c.getAttribute("d")!));
      ctx.stroke(p);
    }
    ctx.restore();
  }

  const fill = (el: Element) => { const r = rel(el); ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, radius(el)); return r; };
  // Imagen con object-fit: cover y la posición de object-position.
  const cover = (img: HTMLImageElement, r: Rect, pos = [0.5, 0.5]) => {
    const s = Math.max(r.w / img.naturalWidth, r.h / img.naturalHeight), w = img.naturalWidth * s, h = img.naturalHeight * s;
    ctx.drawImage(img, r.x + (r.w - w) * pos[0], r.y + (r.h - h) * pos[1], w, h);
  };
  // Texto: una línea por cada línea real en pantalla (incluye el código partido en dos), con su estilo computado.
  const text = (el: Element | null) => {
    if (!el) return;
    const cs = getComputedStyle(el), r = rel(el);
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${parseFloat(cs.fontSize) * k}px ${cs.fontFamily}`;
    ctx.fillStyle = cs.color; ctx.textBaseline = "middle";
    ctx.letterSpacing = `${(parseFloat(cs.letterSpacing) || 0) * k}px`;
    const raw = cs.textTransform === "uppercase" ? (el.textContent ?? "").toUpperCase() : (el.textContent ?? "");
    const node = Array.from(el.childNodes).find(c => c.nodeType === Node.TEXT_NODE && c.textContent?.trim());
    const lines: { t: string; y: number; x: number }[] = [];
    if (node && raw.length === (node.textContent ?? "").length) {
      const range = document.createRange();
      for (let i = 0; i < raw.length; i++) {
        range.setStart(node, i); range.setEnd(node, i + 1);
        const cr = range.getClientRects()[0]; if (!cr) continue;
        const y = (cr.top + cr.height / 2 - box.top) * k, last = lines[lines.length - 1];
        if (last && Math.abs(last.y - y) < 2) last.t += raw[i]; else lines.push({ t: raw[i], y, x: (cr.left - box.left) * k });
      }
    } else lines.push({ t: raw, y: r.y + r.h / 2, x: r.x });
    for (const l of lines) {
      let t = l.t.trimEnd();
      if (ctx.measureText(t).width > r.w + 1) { while (t && ctx.measureText(t + "…").width > r.w) t = t.slice(0, -1); t += "…"; } // truncate
      ctx.fillText(t, Math.max(l.x, r.x), l.y);
    }
    ctx.letterSpacing = "0px";
  };

  // Encabezado: logo, marca e insignia.
  const logo = q("[data-card=logo]") as HTMLImageElement | null;
  if (logo) { const r = fill(logo); ctx.fillStyle = "#fff"; ctx.fill(); ctx.save(); ctx.clip(); cover(await loadImage(logo.currentSrc || logo.src), r); ctx.restore(); }
  const brand = q("[data-card=brand]");
  if (brand) for (const t of Array.from(brand.querySelectorAll("[data-card-text]"))) text(t);
  const badge = q("[data-card=badge]");
  if (badge) { fill(badge); ctx.fillStyle = "rgba(245, 158, 11, 0.2)"; ctx.fill(); ctx.lineWidth = k; ctx.strokeStyle = "rgba(251, 191, 36, 0.3)"; ctx.stroke(); text(badge); }

  // Foto (o inicial) con su borde blanco.
  const photo = q("[data-card=photo]");
  if (photo) {
    const r = fill(photo), img = photo.querySelector("img");
    ctx.save(); ctx.clip();
    if (img) cover(await loadImage(img.currentSrc || img.src), r, [0.5, 0.6]);
    else { ctx.fillStyle = getComputedStyle(photo).backgroundColor; ctx.fillRect(r.x, r.y, r.w, r.h); }
    ctx.restore();
    if (!img) { const init = photo.querySelector("div"); if (init) { const cs = getComputedStyle(init); ctx.font = `${cs.fontWeight} ${parseFloat(cs.fontSize) * k}px ${cs.fontFamily}`; ctx.fillStyle = cs.color; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(init.textContent ?? "", r.x + r.w / 2, r.y + r.h / 2); ctx.textAlign = "start"; } }
    fill(photo); ctx.lineWidth = 2 * k; ctx.strokeStyle = "rgba(255, 255, 255, 0.8)"; ctx.stroke();
  }

  // Nombre y datos.
  text(q("[data-card=name]"));
  for (const el of Array.from(card.querySelectorAll("[data-card=row] > *"))) text(el);

  // QR: caja blanca y el mismo PNG del QR, sin suavizado para que siga siendo escaneable.
  const qrBox = q("[data-card=qr]"), qrImg = q("[data-card=qr] img") as HTMLImageElement | null;
  if (qrBox && qrImg) {
    fill(qrBox); ctx.fillStyle = "#fff"; ctx.fill();
    const r = rel(qrImg); ctx.imageSmoothingEnabled = false;
    ctx.drawImage(await loadImage(qrImg.src), r.x, r.y, r.w, r.h); ctx.imageSmoothingEnabled = true;
  }
  text(q("[data-card=code]"));

  // Pie.
  const foot = q("[data-card=footer]");
  if (foot) { const r = rel(foot); ctx.fillStyle = "rgba(0, 0, 0, 0.3)"; ctx.fillRect(r.x, r.y, r.w, r.h); text(foot); }

  return new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error("No se pudo generar la imagen.")), "image/png"));
}
