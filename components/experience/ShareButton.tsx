"use client";
// Compartir esta página: Web Share API cuando existe; si no, copia el enlace. Sin servicios de terceros.
// Siempre comparte la URL canónica, sin importar entorno, parámetros de seguimiento o identificadores de llavero.
import { useState } from "react";
import { Share2, Check } from "lucide-react";
import styles from "./experience.module.css";
import { EXPERIENCE_SHARE_URL } from "../../content/experience";

export default function ShareButton({ title, text }: { title: string; text: string }) {
  const [copied, setCopied] = useState(false);
  async function share() {
    const url = EXPERIENCE_SHARE_URL;
    if (navigator.share) {
      try { await navigator.share({ title, text, url }); } catch { /* cancelado por el usuario */ }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* sin portapapeles: no hacer nada */ }
  }
  return (
    <button type="button" onClick={share} className={styles.btnGhost}>
      {copied ? <Check size={18} aria-hidden /> : <Share2 size={18} aria-hidden />}
      {copied ? "Enlace copiado" : "Compartir esta página"}
    </button>
  );
}
