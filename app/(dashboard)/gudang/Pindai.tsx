/*
 * Tujuan: Pindai barcode dengan kamera ponsel (owner Q153). Memakai pembaca barcode bawaan browser, tanpa pustaka tambahan.
 * Caller: ./bersama (CariBarang). Dependensi: BarcodeDetector + getUserMedia browser, components/ui/Dialog. Main Functions: Pindai (default), bisaPindai.
 * Side Effects: membuka kamera, dan mematikannya saat dialog ditutup atau kode terbaca.
 * ponytail: BarcodeDetector ada di Chrome Android; di iPhone dan komputer tombolnya tidak tampil, pakai alat pemindai atau ketik angkanya. Tambah pustaka pembaca bila petugas memakai iPhone.
 */
"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button, MessageStrip } from "@/components/fiori/core";
import Dialog from "@/components/ui/Dialog";

type Pembaca = { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
const kelas = () => (typeof window === "undefined" ? undefined : (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Pembaca }).BarcodeDetector);
export const bisaPindai = () => Boolean(kelas() && navigator.mediaDevices);

export default function Pindai({ onKode, onTutup }: { onKode: (kode: string) => void; onTutup: () => void }) {
    const judul = useId(), video = useRef<HTMLVideoElement>(null), [salah, setSalah] = useState(""), terima = useRef(onKode);
    useEffect(() => { terima.current = onKode; }, [onKode]);
    useEffect(() => {
        let hidup = true, aliran: MediaStream | null = null, jeda: ReturnType<typeof setTimeout> | undefined;
        void (async () => {
            try {
                const pembaca = new (kelas()!)({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "itf", "code_128"] });
                aliran = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
                if (!hidup || !video.current) { aliran.getTracks().forEach((t) => t.stop()); return; }
                video.current.srcObject = aliran;
                await video.current.play();
                const baca = async () => {
                    if (!hidup || !video.current) return;
                    const kode = (await pembaca.detect(video.current).catch(() => [])).map((x) => x.rawValue.trim()).find((k) => /^\d{8,14}$/.test(k));
                    if (!hidup) return;
                    if (kode) { navigator.vibrate?.(60); terima.current(kode); } else jeda = setTimeout(() => void baca(), 200);
                };
                void baca();
            } catch { if (hidup) setSalah("Kamera belum bisa dibuka. Izinkan kamera di pengaturan browser, atau ketik angka barcodenya."); }
        })();
        return () => { hidup = false; clearTimeout(jeda); aliran?.getTracks().forEach((t) => t.stop()); };
    }, []);
    return (
        <Dialog open onClose={onTutup} labelledBy={judul} className="fi-dialog">
            <header><h2 id={judul}>Pindai barcode</h2></header>
            <div className="fi-dialog-body">
                {salah ? <MessageStrip tone="neg">{salah}</MessageStrip> : <video ref={video} muted playsInline aria-label="Gambar kamera" style={{ width: "100%", aspectRatio: "4 / 3", objectFit: "cover", borderRadius: "var(--r-md)", background: "var(--track)" }} />}
                <p className="fi-small">Arahkan ke barcode sampai garisnya terlihat jelas.</p>
                <div className="fi-btnrow"><Button onClick={onTutup}>Tutup kamera</Button></div>
            </div>
        </Dialog>
    );
}
