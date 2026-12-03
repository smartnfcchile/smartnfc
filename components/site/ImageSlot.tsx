// Imagen definitiva o, mientras no exista el archivo, un espacio reservado con las dimensiones previstas.
import Image from "next/image";
import styles from "./site.module.css";

type Asset = { file: string; width: number; height: number; alt: string; ready: boolean; note: string };

export default function ImageSlot({ asset, priority, sizes = "(max-width: 719px) 100vw, 560px" }: { asset: Asset; priority?: boolean; sizes?: string }) {
  if (asset.ready) return <Image src={asset.file} alt={asset.alt} width={asset.width} height={asset.height} sizes={sizes} className={styles.slotImg} preload={priority} />;
  const dev = process.env.NODE_ENV !== "production";
  return (
    <div className={styles.slot} style={{ aspectRatio: `${asset.width} / ${asset.height}` }} role="img" aria-label={asset.alt}>
      {dev ? <span>{asset.note}<small>{asset.file.split("/").pop()} · {asset.width}×{asset.height}</small></span> : null}
    </div>
  );
}
